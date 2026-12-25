import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { Scorecard, WsBallEvent, WsServerEvent } from '@krikbuzz/shared';
import type { EventBus, EventHandler } from '../bus/index.js';
import type { DbPool } from '../db/pool.js';
import { mapBallRow, type BallRow, type MatchRow } from '../engine/simulator.js';

const HEARTBEAT_INTERVAL_MS = 30_000;

interface WsClientState {
  ws: WebSocket;
  matchId: string;
  state: 'REPLAYING' | 'LIVE';
  pendingBuffer: WsServerEvent[];
  lastSentSeq: number;
  isAlive: boolean;
}

interface MatchRoom {
  clients: Set<WsClientState>;
  pendingJoins: number;
  handler: EventHandler;
  subscribePromise?: Promise<void>;
}

function oversToLegalBalls(overs: string): number {
  const [wholeRaw, remRaw] = overs.split('.');
  const whole = Number.parseInt(wholeRaw ?? '0', 10);
  const rem = Number.parseInt(remRaw ?? '0', 10);
  if (!Number.isFinite(whole) || !Number.isFinite(rem)) return 0;
  return whole * 6 + rem;
}

function buildReplayScorecard(
  match: MatchRow,
  ball: ReturnType<typeof mapBallRow>,
): Scorecard {
  const battingTeam = ball.innings === 1 ? match.team_a : match.team_b;
  const bowlingTeam = ball.innings === 1 ? match.team_b : match.team_a;
  return {
    battingTeam,
    bowlingTeam,
    runs: ball.scoreAfter.runs,
    wickets: ball.scoreAfter.wickets,
    legalBalls: oversToLegalBalls(ball.scoreAfter.overs),
    overs: ball.scoreAfter.overs,
    runRate: ball.scoreAfter.runRate,
    target: ball.innings === 2 && ball.cycleId === match.cycle_id ? match.target : null,
  };
}

export class MatchWsHub {
  private readonly wss: WebSocketServer;
  private readonly pool: DbPool;
  private readonly eventBus: EventBus;
  private readonly rooms = new Map<string, MatchRoom>();
  private readonly heartbeatTimer: NodeJS.Timeout;

  constructor(server: HttpServer, pool: DbPool, eventBus: EventBus) {
    this.pool = pool;
    this.eventBus = eventBus;
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws, req) => {
      void this.handleConnection(ws, req);
    });

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref?.();
  }

  private runHeartbeat(): void {
    for (const room of Array.from(this.rooms.values())) {
      for (const client of Array.from(room.clients)) {
        if (!client.isAlive) {
          this.removeClient(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }

  private async ensureRoom(matchId: string): Promise<MatchRoom> {
    let room = this.rooms.get(matchId);
    if (!room) {
      const handler: EventHandler = (event) => {
        this.deliverToRoom(matchId, event);
      };
      room = {
        clients: new Set<WsClientState>(),
        pendingJoins: 1,
        handler,
      };
      this.rooms.set(matchId, room);
      room.subscribePromise = this.eventBus.subscribe(matchId, handler);
      try {
        await room.subscribePromise;
      } catch (err) {
        room.pendingJoins -= 1;
        if (room.clients.size === 0 && room.pendingJoins <= 0) {
          this.rooms.delete(matchId);
        }
        throw err;
      }
      return room;
    }

    room.pendingJoins += 1;
    if (room.subscribePromise) {
      await room.subscribePromise;
    }
    return room;
  }

  private deliverToRoom(matchId: string, event: WsServerEvent): void {
    const room = this.rooms.get(matchId);
    if (!room || room.clients.size === 0) return;

    // Serialize JSON at most once per broadcast event across all LIVE sockets.
    let serialized: string | null = null;

    for (const client of room.clients) {
      if (client.state === 'REPLAYING') {
        client.pendingBuffer.push(event);
        continue;
      }

      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (event.type === 'ball') {
        if (event.seq <= client.lastSentSeq) {
          continue;
        }
        client.lastSentSeq = event.seq;
      }

      if (serialized === null) {
        serialized = JSON.stringify(event);
      }
      client.ws.send(serialized);
    }
  }

  private async handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const rawUrl = req.url ?? '/ws';
    const url = new URL(rawUrl, 'http://localhost');
    const matchId = (url.searchParams.get('matchId') ?? '').trim();
    const sinceRaw = url.searchParams.get('since') ?? '0';
    const parsedSince = Number.parseInt(sinceRaw, 10);
    const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? parsedSince : 0;

    if (!matchId) {
      ws.close(4004, 'Match not found');
      return;
    }

    let client: WsClientState | null = null;
    let joinedRoom: MatchRoom | null = null;
    let joinAccounted = false;

    try {
      const matchRes = await this.pool.query<MatchRow>(
        'SELECT * FROM matches WHERE id = $1',
        [matchId],
      );
      if (matchRes.rowCount === 0) {
        ws.close(4004, 'Match not found');
        return;
      }
      if (ws.readyState !== WebSocket.OPEN) return;

      const match = matchRes.rows[0];
      const room = await this.ensureRoom(matchId);
      joinedRoom = room;
      joinAccounted = true;

      if (ws.readyState !== WebSocket.OPEN) {
        room.pendingJoins -= 1;
        joinAccounted = false;
        this.cleanupRoomIfEmpty(matchId, room);
        return;
      }

      // Step 1 & 2: Initialize client in REPLAYING state and register immediately
      // so any live events emitted during the DB replay query are captured in pendingBuffer.
      client = {
        ws,
        matchId,
        state: 'REPLAYING',
        pendingBuffer: [],
        lastSentSeq: since,
        isAlive: true,
      };
      room.clients.add(client);
      room.pendingJoins -= 1;
      joinAccounted = false;

      ws.on('pong', () => {
        if (client) client.isAlive = true;
      });
      ws.on('close', () => {
        if (client) this.removeClient(client);
      });
      ws.on('error', () => {
        if (client) this.removeClient(client);
      });

      // Step 4: Query Postgres for missed balls strictly after `since`.
      const replayRes = await this.pool.query<BallRow>(
        `
        SELECT *
        FROM balls
        WHERE match_id = $1 AND seq > $2
        ORDER BY seq ASC
        `,
        [matchId, since],
      );

      // Step 5: Stream each missed ball to the socket, updating lastSentSeq.
      for (const row of replayRes.rows) {
        if (ws.readyState !== WebSocket.OPEN) {
          this.removeClient(client);
          return;
        }
        const ball = mapBallRow(row);
        const event: WsBallEvent = {
          type: 'ball',
          seq: ball.seq,
          ball,
          scorecard: buildReplayScorecard(match, ball),
        };
        ws.send(JSON.stringify(event));
        client.lastSentSeq = ball.seq;
      }

      if (ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        return;
      }

      // Step 6 & 7 (synchronous, atomic in Node event loop):
      // Drain pendingBuffer in FIFO order with seq deduplication, then transition to LIVE.
      for (const buffered of client.pendingBuffer) {
        if (ws.readyState !== WebSocket.OPEN) break;
        if (buffered.type === 'ball') {
          if (buffered.seq <= client.lastSentSeq) {
            continue;
          }
          client.lastSentSeq = buffered.seq;
        }
        ws.send(JSON.stringify(buffered));
      }
      client.pendingBuffer = [];
      client.state = 'LIVE';
    } catch (err) {
      console.error('[ws] Connection setup failed:', err);
      if (joinAccounted && joinedRoom) {
        joinedRoom.pendingJoins -= 1;
        this.cleanupRoomIfEmpty(matchId, joinedRoom);
      }
      if (client) {
        this.removeClient(client);
      }
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1011, 'Internal server error');
      }
    }
  }

  private removeClient(client: WsClientState): void {
    const room = this.rooms.get(client.matchId);
    if (!room) return;
    room.clients.delete(client);
    this.cleanupRoomIfEmpty(client.matchId, room);
  }

  private cleanupRoomIfEmpty(matchId: string, room: MatchRoom): void {
    if (room.clients.size > 0 || room.pendingJoins > 0) return;
    if (this.rooms.get(matchId) !== room) return;
    this.rooms.delete(matchId);
    void this.eventBus.unsubscribe(matchId, room.handler).catch((err) => {
      console.error('[ws] Failed to unsubscribe from EventBus:', err);
    });
  }

  getSubscriberCount(matchId: string): number {
    return this.rooms.get(matchId)?.clients.size ?? 0;
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);

    const unsubscribeTasks: Promise<void>[] = [];
    for (const [matchId, room] of this.rooms.entries()) {
      for (const client of room.clients) {
        client.ws.close(1001, 'Server shutting down');
      }
      room.clients.clear();
      unsubscribeTasks.push(this.eventBus.unsubscribe(matchId, room.handler));
    }
    this.rooms.clear();

    await Promise.allSettled(unsubscribeTasks);
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
