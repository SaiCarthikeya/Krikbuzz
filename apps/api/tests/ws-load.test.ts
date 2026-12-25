import assert from 'node:assert/strict';
import WebSocket from 'ws';
import type {
  AuthResponse,
  MatchesResponse,
  SimulateBallResponse,
  WsServerEvent,
} from '@krikbuzz/shared';

const TARGET_API_URL = (process.env.TARGET_API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
const TARGET_WS_URL = (
  process.env.TARGET_WS_URL ?? TARGET_API_URL.replace(/^http/, 'ws')
).replace(/\/+$/, '');
const MATCH_ID = process.env.TARGET_MATCH_ID ?? 'demo';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'AdminPassword123!';
const CLIENT_COUNT = 50;
const RECONNECT_COUNT = 5;
const FANOUT_LIMIT_MS = 1000;

interface TrackedClient {
  id: number;
  ws: WebSocket;
  receivedSeqs: number[];
  listeners: Array<(seq: number, receivedAt: number) => void>;
}

function openClient(id: number, since: number): Promise<TrackedClient> {
  return new Promise((resolve, reject) => {
    const url = `${TARGET_WS_URL}/ws?matchId=${encodeURIComponent(MATCH_ID)}&since=${since}`;
    const ws = new WebSocket(url);
    const client: TrackedClient = {
      id,
      ws,
      receivedSeqs: [],
      listeners: [],
    };

    const timeout = setTimeout(() => {
      ws.terminate();
      reject(new Error(`Client ${id} timed out opening WS connection`));
    }, 10_000);

    ws.on('open', () => {
      clearTimeout(timeout);
      resolve(client);
    });

    ws.on('message', (data) => {
      const receivedAt = Date.now();
      let event: WsServerEvent;
      try {
        event = JSON.parse(data.toString()) as WsServerEvent;
      } catch {
        return;
      }
      if (event.type !== 'ball') return;

      client.receivedSeqs.push(event.seq);
      for (const listener of [...client.listeners]) {
        listener(event.seq, receivedAt);
      }
    });

    ws.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

function waitForSeq(
  client: TrackedClient,
  targetSeq: number,
  timeoutMs: number,
): Promise<number> {
  if (client.receivedSeqs.includes(targetSeq)) {
    return Promise.resolve(Date.now());
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const idx = client.listeners.indexOf(onSeq);
      if (idx >= 0) client.listeners.splice(idx, 1);
      reject(
        new Error(
          `Client ${client.id} did not receive seq ${targetSeq} within ${timeoutMs}ms (received: [${client.receivedSeqs.join(', ')}])`,
        ),
      );
    }, timeoutMs);

    const onSeq = (seq: number, receivedAt: number) => {
      if (seq < targetSeq) return;
      clearTimeout(timer);
      const idx = client.listeners.indexOf(onSeq);
      if (idx >= 0) client.listeners.splice(idx, 1);
      resolve(receivedAt);
    };

    client.listeners.push(onSeq);
  });
}

function closeClient(client: TrackedClient): Promise<void> {
  return new Promise((resolve) => {
    if (client.ws.readyState === WebSocket.CLOSED) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      client.ws.terminate();
      resolve();
    }, 3_000);
    client.ws.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
    client.ws.close();
  });
}

async function loginAdmin(): Promise<string> {
  const res = await fetch(`${TARGET_API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  if (!res.ok) {
    throw new Error(`Admin login failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as AuthResponse;
  return data.token;
}

async function getCurrentLastSeq(): Promise<number> {
  const res = await fetch(`${TARGET_API_URL}/api/matches`);
  if (!res.ok) {
    throw new Error(`GET /api/matches failed (${res.status})`);
  }
  const data = (await res.json()) as MatchesResponse;
  const match = data.matches.find((m) => m.id === MATCH_ID);
  if (!match) {
    throw new Error(`Match "${MATCH_ID}" not found`);
  }
  return match.lastSeq;
}

async function simulateBall(token: string): Promise<number> {
  const res = await fetch(
    `${TARGET_API_URL}/api/matches/${encodeURIComponent(MATCH_ID)}/simulate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ runs: 1, extraType: null, isWicket: false }),
    },
  );
  if (!res.ok) {
    throw new Error(`Simulate failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as SimulateBallResponse;
  return data.ball.seq;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function main(): Promise<void> {
  console.log(`[load-test] API: ${TARGET_API_URL} | WS: ${TARGET_WS_URL} | matchId: ${MATCH_ID}`);
  const adminToken = await loginAdmin();
  const initialSeq = await getCurrentLastSeq();
  console.log(`[load-test] Opening ${CLIENT_COUNT} concurrent WS clients at since=${initialSeq}...`);

  const clients = await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, i) => openClient(i + 1, initialSeq)),
  );

  try {
    // Allow brief moment for server-side replay drain and LIVE transition
    await new Promise((resolve) => setTimeout(resolve, 250));

    // Phase 1: 50-client <1000ms fan-out
    const t0 = Date.now();
    const targetSeq = await simulateBall(adminToken);
    const receiveTimes = await Promise.all(
      clients.map((c) => waitForSeq(c, targetSeq, FANOUT_LIMIT_MS + 2000)),
    );
    const latencies = receiveTimes.map((t) => t - t0).sort((a, b) => a - b);
    const minMs = latencies[0] ?? 0;
    const p95Ms = percentile(latencies, 95);
    const maxMs = latencies[latencies.length - 1] ?? 0;

    console.log(
      `[load-test] Phase 1 OK: ${CLIENT_COUNT} clients received seq=${targetSeq} | min=${minMs}ms p95=${p95Ms}ms max=${maxMs}ms`,
    );
    assert.ok(
      maxMs < FANOUT_LIMIT_MS,
      `Expected max fan-out latency < ${FANOUT_LIMIT_MS}ms, got ${maxMs}ms`,
    );

    // Phase 2: Disconnect 5 clients, simulate 3 missed balls, reconnect while triggering a 4th live ball
    const disconnectTargets = clients.slice(0, RECONNECT_COUNT);
    const disconnectSeq = Math.max(
      targetSeq,
      ...disconnectTargets.map((c) => c.receivedSeqs[c.receivedSeqs.length - 1] ?? targetSeq),
    );
    await Promise.all(disconnectTargets.map((c) => closeClient(c)));
    console.log(`[load-test] Phase 2: Disconnected ${RECONNECT_COUNT} clients at lastSeq=${disconnectSeq}`);

    const missed1 = await simulateBall(adminToken);
    const missed2 = await simulateBall(adminToken);
    const missed3 = await simulateBall(adminToken);
    console.log(`[load-test] Triggered 3 missed balls: [${missed1}, ${missed2}, ${missed3}]`);

    // Reconnect all 5 clients simultaneously while triggering a 4th live ball
    const liveBallPromise = simulateBall(adminToken);
    const reconnectedPromises = disconnectTargets.map((old) =>
      openClient(old.id, disconnectSeq),
    );

    const [liveSeq, reconnected] = await Promise.all([
      liveBallPromise,
      Promise.all(reconnectedPromises),
    ]);
    // Replace old refs for cleanup
    for (let i = 0; i < RECONNECT_COUNT; i += 1) {
      clients[i] = reconnected[i];
    }

    await Promise.all(reconnected.map((c) => waitForSeq(c, liveSeq, 5_000)));
    // Wait briefly so any duplicate frames would arrive before assertion
    await new Promise((resolve) => setTimeout(resolve, 250));

    for (const client of reconnected) {
      const seqs = client.receivedSeqs;
      assert.ok(
        seqs.length >= 4,
        `Client ${client.id} expected at least 4 balls after reconnect, got [${seqs.join(', ')}]`,
      );
      assert.equal(
        seqs[0],
        disconnectSeq + 1,
        `Client ${client.id} first replayed ball should be ${disconnectSeq + 1}, got ${seqs[0]} (full: [${seqs.join(', ')}])`,
      );
      for (let i = 1; i < seqs.length; i += 1) {
        assert.equal(
          seqs[i],
          seqs[i - 1] + 1,
          `Client ${client.id} sequence gap/duplicate detected between ${seqs[i - 1]} and ${seqs[i]} (full: [${seqs.join(', ')}])`,
        );
      }
      for (const required of [missed1, missed2, missed3, liveSeq]) {
        assert.ok(
          seqs.includes(required),
          `Client ${client.id} missing required seq ${required} (full: [${seqs.join(', ')}])`,
        );
      }
    }

    console.log(
      `[load-test] Phase 2 OK: All ${RECONNECT_COUNT} reconnected clients received [${disconnectSeq + 1}..${liveSeq}] in strictly increasing order with zero duplicates and zero gaps`,
    );
  } finally {
    await Promise.all(clients.map((c) => closeClient(c)));
  }
}

main().catch((err) => {
  console.error('[load-test] FAILED:', err);
  process.exit(1);
});
