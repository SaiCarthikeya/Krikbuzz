import http from 'node:http';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AskResponse,
  AuthResponse,
  BallsResponse,
  ChatMessagesResponse,
  CreateChatMessageResponse,
  CreatePredictionResponse,
  InningsSummariesResponse,
  LeaderboardResponse,
  MatchesResponse,
  PredictionBucket,
  SimulateBallResponse,
  WsServerEvent,
} from '@krikbuzz/shared';
import type { DbClient, DbPool } from '../src/db/pool.js';
import { InMemoryBus } from '../src/bus/inMemoryBus.js';
import { createHealthRouter } from '../src/routes/health.js';
import { createAuthRouter } from '../src/routes/auth.js';
import { createMatchesRouter } from '../src/routes/matches.js';
import { createChatRouter } from '../src/routes/chat.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { MatchSimulator, type BallRow, type MatchRow } from '../src/engine/simulator.js';
import { generateAndPublishCommentary } from '../src/ai/commentary.js';
import { generateAndPublishInningsSummary } from '../src/ai/summary.js';
import type { AiProvider } from '../src/ai/provider.js';
import { ASK_REFUSAL } from '../src/ai/ask.js';

const TEST_JWT_SECRET = 'test-jwt-secret-key-at-least-32-chars-long';
const ADMIN_EMAIL = 'admin@krikbuzz.live';
const ADMIN_PASSWORD = 'AdminPassword123!';

interface UserRecord {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: 'fan' | 'admin';
  created_at: Date;
}

interface PredictionRecord {
  id: string;
  match_id: string;
  cycle_id: number;
  user_id: string;
  innings: 1 | 2;
  over_num: number;
  bucket: PredictionBucket;
  points: number | null;
  status: 'pending' | 'scored';
}

interface ChatRecord {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: Date;
}

interface SummaryRecord {
  match_id: string;
  cycle_id: number;
  innings: 1 | 2;
  summary: string;
  highlights: string[];
  created_at: Date;
}

function createFakeDbPool(adminPasswordHash: string): {
  pool: DbPool;
  chatRows: ChatRecord[];
  ballRows: BallRow[];
  predictionRows: PredictionRecord[];
} {
  const adminUser: UserRecord = {
    id: crypto.randomUUID(),
    email: ADMIN_EMAIL,
    name: 'Demo Admin',
    password_hash: adminPasswordHash,
    role: 'admin',
    created_at: new Date(),
  };

  const users = new Map<string, UserRecord>([[adminUser.id, adminUser]]);
  const chatRows: ChatRecord[] = [];
  const predictionRows: PredictionRecord[] = [];
  const summaryRows: SummaryRecord[] = [];

  const matches = new Map<string, MatchRow>([
    [
      'demo',
      {
        id: 'demo',
        title: 'India vs Australia (Live Demo)',
        team_a: 'IND',
        team_b: 'AUS',
        status: 'live',
        overs_per_innings: 5,
        cycle_id: 1,
        current_innings: 1,
        current_over: 1,
        last_seq: 3,
        target: null,
      },
    ],
  ]);

  const now = new Date();
  const ballRows: BallRow[] = [
    {
      seq: 1,
      match_id: 'demo',
      cycle_id: 1,
      innings: 1,
      over_num: 1,
      ball_in_over: 1,
      is_legal: true,
      batter: 'V. Kohli',
      bowler: 'M. Starc',
      runs: 4,
      extra_runs: 0,
      extra_type: null,
      is_wicket: false,
      wicket_type: null,
      commentary: 'FOUR! Crisp shot from V. Kohli off M. Starc.',
      score_runs: 4,
      score_wickets: 0,
      score_overs: '0.1',
      score_run_rate: 24,
      created_at: now,
    },
    {
      seq: 2,
      match_id: 'demo',
      cycle_id: 1,
      innings: 1,
      over_num: 1,
      ball_in_over: 2,
      is_legal: true,
      batter: 'V. Kohli',
      bowler: 'M. Starc',
      runs: 6,
      extra_runs: 0,
      extra_type: null,
      is_wicket: false,
      wicket_type: null,
      commentary: 'SIX! V. Kohli launches M. Starc!',
      score_runs: 10,
      score_wickets: 0,
      score_overs: '0.2',
      score_run_rate: 30,
      created_at: now,
    },
    {
      seq: 3,
      match_id: 'demo',
      cycle_id: 1,
      innings: 1,
      over_num: 1,
      ball_in_over: 3,
      is_legal: true,
      batter: 'R. Sharma',
      bowler: 'M. Starc',
      runs: 0,
      extra_runs: 0,
      extra_type: null,
      is_wicket: true,
      wicket_type: 'bowled',
      commentary: 'WICKET! R. Sharma is bowled off M. Starc!',
      score_runs: 10,
      score_wickets: 1,
      score_overs: '0.3',
      score_run_rate: 20,
      created_at: now,
    },
  ];

  const query = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    if (
      normalized === 'BEGIN' ||
      normalized === 'COMMIT' ||
      normalized === 'ROLLBACK'
    ) {
      return { rows: [], rowCount: 0 };
    }

    if (normalized.startsWith('SELECT id FROM matches WHERE id = $1')) {
      const m = matches.get(String(params[0]));
      return { rows: m ? [{ id: m.id }] : [], rowCount: m ? 1 : 0 };
    }

    if (normalized.startsWith('SELECT cycle_id FROM matches WHERE id = $1')) {
      const m = matches.get(String(params[0]));
      return { rows: m ? [{ cycle_id: m.cycle_id }] : [], rowCount: m ? 1 : 0 };
    }

    if (normalized.startsWith('SELECT * FROM matches WHERE id = $1')) {
      const m = matches.get(String(params[0]));
      return { rows: m ? [{ ...m }] : [], rowCount: m ? 1 : 0 };
    }

    if (normalized.startsWith('SELECT * FROM matches ORDER BY id ASC')) {
      const rows = [...matches.values()]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((m) => ({ ...m }));
      return { rows, rowCount: rows.length };
    }

    if (
      normalized.startsWith(
        'UPDATE matches SET last_seq = last_seq + 1, status = $2, current_over = $3, target = $4, updated_at = NOW() WHERE id = $1 RETURNING last_seq',
      )
    ) {
      const m = matches.get(String(params[0]));
      if (!m) return { rows: [], rowCount: 0 };
      m.last_seq += 1;
      m.status = params[1] as MatchRow['status'];
      m.current_over = Number(params[2]);
      m.target = params[3] === null ? null : Number(params[3]);
      return { rows: [{ last_seq: m.last_seq }], rowCount: 1 };
    }

    if (normalized.startsWith('SELECT id FROM users WHERE email = $1')) {
      const email = String(params[0]);
      const found = [...users.values()].find((u) => u.email === email);
      return { rows: found ? [{ id: found.id }] : [], rowCount: found ? 1 : 0 };
    }

    if (normalized.startsWith('INSERT INTO users')) {
      const [email, name, passwordHash] = params.map(String);
      const duplicate = [...users.values()].find((u) => u.email === email);
      if (duplicate) {
        const err = new Error('duplicate key value violates unique constraint') as Error & {
          code: string;
        };
        err.code = '23505';
        throw err;
      }
      const user: UserRecord = {
        id: crypto.randomUUID(),
        email,
        name,
        password_hash: passwordHash,
        role: 'fan',
        created_at: new Date(),
      };
      users.set(user.id, user);
      return {
        rows: [{ id: user.id, email: user.email, name: user.name, role: user.role }],
        rowCount: 1,
      };
    }

    if (
      normalized.startsWith(
        'SELECT id, email, name, password_hash, role FROM users WHERE email = $1',
      )
    ) {
      const email = String(params[0]);
      const found = [...users.values()].find((u) => u.email === email);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (normalized.startsWith('SELECT id, email, name, role FROM users WHERE id = $1')) {
      const found = users.get(String(params[0]));
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (
      normalized.includes('COALESCE(SUM(runs + extra_runs), 0)::text AS total_runs') &&
      normalized.includes('legal_balls')
    ) {
      const matchId = String(params[0]);
      const cycleId = Number(params[1]);
      const innings = Number(params[2]);
      const filtered = ballRows.filter(
        (b) => b.match_id === matchId && b.cycle_id === cycleId && b.innings === innings,
      );
      const totalRuns = filtered.reduce((sum, b) => sum + b.runs + b.extra_runs, 0);
      const totalWickets = filtered.filter((b) => b.is_wicket).length;
      const legalBalls = filtered.filter((b) => b.is_legal).length;
      return {
        rows: [
          {
            total_runs: String(totalRuns),
            total_wickets: String(totalWickets),
            legal_balls: String(legalBalls),
          },
        ],
        rowCount: 1,
      };
    }

    if (
      normalized.startsWith(
        'SELECT is_wicket, runs, is_legal, extra_type FROM balls WHERE match_id = $1 AND cycle_id = $2 AND innings = $3 ORDER BY seq ASC',
      )
    ) {
      const matchId = String(params[0]);
      const cycleId = Number(params[1]);
      const innings = Number(params[2]);
      const rows = ballRows
        .filter(
          (b) => b.match_id === matchId && b.cycle_id === cycleId && b.innings === innings,
        )
        .sort((a, b) => a.seq - b.seq);
      return { rows, rowCount: rows.length };
    }

    if (normalized.startsWith('SELECT * FROM balls WHERE match_id = $1 AND seq > $2')) {
      const matchId = String(params[0]);
      const since = Number(params[1]);
      const rows = ballRows
        .filter((b) => b.match_id === matchId && b.seq > since)
        .sort((a, b) => a.seq - b.seq);
      return { rows, rowCount: rows.length };
    }

    if (normalized.startsWith('INSERT INTO balls')) {
      const row: BallRow = {
        match_id: String(params[0]),
        cycle_id: Number(params[1]),
        seq: Number(params[2]),
        innings: Number(params[3]) === 2 ? 2 : 1,
        over_num: Number(params[4]),
        ball_in_over: Number(params[5]),
        is_legal: Boolean(params[6]),
        batter: String(params[7]),
        bowler: String(params[8]),
        runs: Number(params[9]),
        extra_runs: Number(params[10]),
        extra_type: (params[11] as BallRow['extra_type']) ?? null,
        is_wicket: Boolean(params[12]),
        wicket_type: params[13] === null ? null : String(params[13]),
        commentary: String(params[14]),
        score_runs: Number(params[15]),
        score_wickets: Number(params[16]),
        score_overs: String(params[17]),
        score_run_rate: Number(params[18]),
        created_at: new Date(),
      };
      ballRows.push(row);
      return { rows: [row], rowCount: 1 };
    }

    if (normalized.includes('FROM balls WHERE match_id = $1 AND cycle_id = $2 ORDER BY seq ASC')) {
      const matchId = String(params[0]);
      const cycleId = Number(params[1]);
      const rows = ballRows
        .filter((b) => b.match_id === matchId && b.cycle_id === cycleId)
        .sort((a, b) => a.seq - b.seq);
      return { rows, rowCount: rows.length };
    }

    if (normalized.startsWith('SELECT 1 FROM balls WHERE match_id = $1')) {
      const matchId = String(params[0]);
      const cycleId = Number(params[1]);
      const innings = Number(params[2]);
      const overNum = Number(params[3]);
      const exists = ballRows.some(
        (b) =>
          b.match_id === matchId &&
          b.cycle_id === cycleId &&
          b.innings === innings &&
          b.over_num === overNum,
      );
      return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 };
    }

    if (normalized.startsWith('UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3')) {
      const commentary = String(params[0]);
      const matchId = String(params[1]);
      const seq = Number(params[2]);
      const row = ballRows.find((b) => b.match_id === matchId && b.seq === seq);
      if (row) {
        row.commentary = commentary;
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    if (normalized.startsWith('INSERT INTO predictions')) {
      const [matchId, cycleId, userId, innings, overNum, bucket] = params;
      const dup = predictionRows.find(
        (p) =>
          p.match_id === String(matchId) &&
          p.cycle_id === Number(cycleId) &&
          p.user_id === String(userId) &&
          p.innings === (Number(innings) === 2 ? 2 : 1) &&
          p.over_num === Number(overNum),
      );
      if (dup) {
        const err = new Error('duplicate prediction') as Error & { code: string };
        err.code = '23505';
        throw err;
      }
      const record: PredictionRecord = {
        id: crypto.randomUUID(),
        match_id: String(matchId),
        cycle_id: Number(cycleId),
        user_id: String(userId),
        innings: Number(innings) === 2 ? 2 : 1,
        over_num: Number(overNum),
        bucket: bucket as PredictionBucket,
        points: null,
        status: 'pending',
      };
      predictionRows.push(record);
      return { rows: [record], rowCount: 1 };
    }

    if (
      normalized.includes('FROM predictions p JOIN users u ON u.id = p.user_id WHERE p.match_id = $1')
    ) {
      const matchId = String(params[0]);
      const grouped = new Map<
        string,
        { user_id: string; name: string; points: number; correct: number; total: number }
      >();
      for (const p of predictionRows) {
        if (p.match_id !== matchId) continue;
        const u = users.get(p.user_id);
        if (!u) continue;
        const agg = grouped.get(p.user_id) ?? {
          user_id: p.user_id,
          name: u.name,
          points: 0,
          correct: 0,
          total: 0,
        };
        agg.points += p.points ?? 0;
        agg.correct += p.points === 10 ? 1 : 0;
        agg.total += 1;
        grouped.set(p.user_id, agg);
      }
      const rows = [...grouped.values()]
        .sort(
          (a, b) =>
            b.points - a.points ||
            b.correct - a.correct ||
            a.total - b.total ||
            a.name.localeCompare(b.name),
        )
        .map((r) => ({
          user_id: r.user_id,
          name: r.name,
          points: String(r.points),
          correct_predictions: String(r.correct),
          total_predictions: String(r.total),
        }));
      return { rows, rowCount: rows.length };
    }

    if (normalized.startsWith('INSERT INTO chat_messages')) {
      const [matchId, userId, userName, text] = params.map(String);
      const record: ChatRecord = {
        id: crypto.randomUUID(),
        match_id: matchId,
        user_id: userId,
        user_name: userName,
        text,
        created_at: new Date(Date.now() + chatRows.length),
      };
      chatRows.push(record);
      return { rows: [record], rowCount: 1 };
    }

    if (normalized.includes('FROM chat_messages WHERE match_id = $1')) {
      const matchId = String(params[0]);
      const limit = Number(params[1] ?? 50);
      const filtered = chatRows
        .filter((c) => c.match_id === matchId)
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(0, limit)
        .reverse();
      return { rows: filtered, rowCount: filtered.length };
    }

    if (normalized.startsWith('INSERT INTO innings_summaries')) {
      const matchId = String(params[0]);
      const cycleId = Number(params[1]);
      const innings = Number(params[2]) === 2 ? 2 : 1;
      const summary = String(params[3]);
      const highlights = JSON.parse(String(params[4])) as string[];
      const existing = summaryRows.find(
        (s) => s.match_id === matchId && s.cycle_id === cycleId && s.innings === innings,
      );
      if (existing) {
        existing.summary = summary;
        existing.highlights = highlights;
        existing.created_at = new Date();
        return { rows: [existing], rowCount: 1 };
      }
      const record: SummaryRecord = {
        match_id: matchId,
        cycle_id: cycleId,
        innings,
        summary,
        highlights,
        created_at: new Date(),
      };
      summaryRows.push(record);
      return { rows: [record], rowCount: 1 };
    }

    if (normalized.includes('FROM innings_summaries WHERE match_id = $1 AND cycle_id = $2')) {
      const matchId = String(params[0]);
      const cycleId = Number(params[1]);
      const rows = summaryRows
        .filter((s) => s.match_id === matchId && s.cycle_id === cycleId)
        .sort((a, b) => a.innings - b.innings);
      return { rows, rowCount: rows.length };
    }

    throw new Error(`Unexpected SQL in fake DbPool: ${normalized}`);
  };

  const client = {
    query,
    release: () => undefined,
  } as unknown as DbClient;

  return {
    pool: {
      query,
      connect: async () => client,
    } as unknown as DbPool,
    chatRows,
    ballRows,
    predictionRows,
  };
}

describe('Full API Contract Tests (all 10 required endpoints)', () => {
  let server: http.Server;
  let baseUrl: string;
  let bus: InMemoryBus;
  let chatRows: ChatRecord[];
  let pool: DbPool;
  let fanToken: string;
  let adminToken: string;
  let llmMode: 'null' | 'unsafe' = 'null';
  const publishedEvents: WsServerEvent[] = [];

  beforeAll(async () => {
    const adminPasswordHash = await bcrypt.hash(ADMIN_PASSWORD, 4);
    const fake = createFakeDbPool(adminPasswordHash);
    pool = fake.pool;
    chatRows = fake.chatRows;
    bus = new InMemoryBus();
    await bus.subscribe('demo', (ev) => {
      publishedEvents.push(ev);
    });

    const stubAiProvider: AiProvider = {
      async generate() {
        if (llmMode === 'unsafe') return 'UNSAFE';
        return null;
      },
    };

    const simulator = new MatchSimulator({
      pool,
      eventBus: bus,
      intervalMs: 60_000,
      enabled: false,
      aiProvider: stubAiProvider,
    });

    const app = express();
    app.use(express.json());
    app.use('/api/health', createHealthRouter());
    app.use('/api/auth', createAuthRouter(pool, TEST_JWT_SECRET));
    app.use('/api/matches', createMatchesRouter(pool, simulator, TEST_JWT_SECRET, stubAiProvider));
    app.use('/api/matches', createChatRouter(pool, bus, stubAiProvider, TEST_JWT_SECRET));
    app.use(errorHandler);

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind test server');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await bus.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('1. GET /api/health -> 200 { status: "ok" }', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('2. POST /api/auth/signup blocks role escalation to admin', async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan@example.com',
        password: 'password123',
        name: 'Ravi',
        role: 'admin',
      }),
    });
    expect(res.status).toBe(201);
    const auth = (await res.json()) as AuthResponse;
    expect(auth.user.role).toBe('fan');
    expect(auth.token.split('.')).toHaveLength(3);
    fanToken = auth.token;
  });

  it('3. POST /api/auth/login returns JWT for valid admin and 401 for bad password', async () => {
    const badRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: 'wrong-password' }),
    });
    expect(badRes.status).toBe(401);

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    expect(res.status).toBe(200);
    const auth = (await res.json()) as AuthResponse;
    expect(auth.user.role).toBe('admin');
    expect(auth.token.split('.')).toHaveLength(3);
    adminToken = auth.token;
  });

  it('4. GET /api/matches includes demo match', async () => {
    const res = await fetch(`${baseUrl}/api/matches`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as MatchesResponse;
    const demo = data.matches.find((m) => m.id === 'demo');
    expect(demo).toBeDefined();
    expect(demo?.lastSeq).toBe(3);
    expect(demo?.scorecard.runs).toBe(10);
    expect(demo?.scorecard.wickets).toBe(1);
  });

  it('5 & 6. POST /api/matches/demo/simulate (fan 403, admin 201) and GET /balls?since=', async () => {
    const matchesBefore = (await (await fetch(`${baseUrl}/api/matches`)).json()) as MatchesResponse;
    const prevSeq = matchesBefore.matches.find((m) => m.id === 'demo')!.lastSeq;

    const fanRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ runs: 2 }),
    });
    expect(fanRes.status).toBe(403);

    const adminRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ runs: 4, extraType: null, isWicket: false }),
    });
    expect(adminRes.status).toBe(201);
    const simData = (await adminRes.json()) as SimulateBallResponse;
    expect(simData.ball.seq).toBe(prevSeq + 1);
    expect(simData.ball.runs).toBe(4);

    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=${prevSeq}`);
    expect(ballsRes.status).toBe(200);
    const ballsData = (await ballsRes.json()) as BallsResponse;
    expect(ballsData.balls).toHaveLength(1);
    expect(ballsData.balls[0]?.seq).toBe(simData.ball.seq);
  });

  it('7. POST /api/matches/demo/predictions enforces future-only, duplicates (409), locked over (409), and invalid bucket (400)', async () => {
    // Future over -> 201
    const okRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 2, bucket: '6-10' }),
    });
    expect(okRes.status).toBe(201);
    const okData = (await okRes.json()) as CreatePredictionResponse;
    expect(okData.prediction.over).toBe(2);
    expect(okData.prediction.bucket).toBe('6-10');
    expect(okData.prediction.status).toBe('pending');

    // Duplicate prediction for same over -> 409
    const dupRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 2, bucket: '11+' }),
    });
    expect(dupRes.status).toBe(409);

    // Already started over (Over 1 has balls bowled) -> 409
    const lockedRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    expect(lockedRes.status).toBe(409);

    // Invalid bucket -> 400
    const badBucketRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 3, bucket: '99+' }),
    });
    expect(badBucketRes.status).toBe(400);
  });

  it('8. GET /api/matches/demo/leaderboard -> 200 { leaderboard: [...] }', async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as LeaderboardResponse;
    expect(Array.isArray(data.leaderboard)).toBe(true);
    expect(data.leaderboard.length).toBeGreaterThanOrEqual(1);
    expect(data.leaderboard[0]).toMatchObject({
      rank: 1,
      name: 'Ravi',
      totalPredictions: 1,
    });
  });

  it('9. POST /api/matches/demo/chat rejects unauthenticated (401), abusive (422), and LLM-unsafe (422)', async () => {
    const unauth = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello!' }),
    });
    expect(unauth.status).toBe(401);

    const beforeCount = chatRows.length;
    const beforeEvents = publishedEvents.filter((e) => e.type === 'chat').length;

    const abusive = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'You are an asshole!' }),
    });
    expect(abusive.status).toBe(422);
    expect(await abusive.json()).toEqual({ error: 'Message blocked by moderation' });
    expect(chatRows.length).toBe(beforeCount);
    expect(publishedEvents.filter((e) => e.type === 'chat').length).toBe(beforeEvents);

    llmMode = 'unsafe';
    try {
      const llmBlocked = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanToken}`,
        },
        body: JSON.stringify({ text: 'Subtle toxic harassment' }),
      });
      expect(llmBlocked.status).toBe(422);
      expect(chatRows.length).toBe(beforeCount);
    } finally {
      llmMode = 'null';
    }
  });

  it('9b. POST /api/matches/demo/chat enforces 5-per-10s 429 rate limit BEFORE moderation', async () => {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ratelimit@example.com',
        password: 'password123',
        name: 'Asha',
      }),
    });
    const auth = (await signupRes.json()) as AuthResponse;

    for (let i = 1; i <= 5; i += 1) {
      const res = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ text: `Clean message #${i}` }),
      });
      expect(res.status).toBe(201);
      const data = (await res.json()) as CreateChatMessageResponse;
      expect(data.message.text).toBe(`Clean message #${i}`);
      expect(data.message.userName).toBe('Asha');
    }

    const sixth = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ text: 'Clean message #6' }),
    });
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get('retry-after')).toBeTruthy();

    const seventhAbusive = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ text: 'fuck off' }),
    });
    expect(seventhAbusive.status).toBe(429);

    const historyRes = await fetch(`${baseUrl}/api/matches/demo/chat`);
    expect(historyRes.status).toBe(200);
    const history = (await historyRes.json()) as ChatMessagesResponse;
    expect(history.messages.map((m) => m.text)).toEqual([
      'Clean message #1',
      'Clean message #2',
      'Clean message #3',
      'Clean message #4',
      'Clean message #5',
    ]);
  });

  it('10. POST /api/matches/demo/ask returns grounded top scorer answer, refuses weather question, and rejects empty input', async () => {
    const topRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    expect(topRes.status).toBe(200);
    const topData = (await topRes.json()) as AskResponse;
    expect(topData.answer).toContain('V. Kohli');
    expect(topData.answer).toContain('14');
    expect(topData.answer).toContain('3');

    const weatherRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the weather in Mumbai right now?' }),
    });
    expect(weatherRes.status).toBe(200);
    const weatherData = (await weatherRes.json()) as AskResponse;
    expect(weatherData.answer).toBe(ASK_REFUSAL);
    expect(weatherData.answer.toLowerCase()).toContain('cannot answer');

    const teamsRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Which teams are playing?' }),
    });
    expect(teamsRes.status).toBe(200);
    const teamsData = (await teamsRes.json()) as AskResponse;
    expect(teamsData.answer).toContain('India (IND)');
    expect(teamsData.answer).toContain('Australia (AUS)');

    const playersRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who are the players?' }),
    });
    expect(playersRes.status).toBe(200);
    const playersData = (await playersRes.json()) as AskResponse;
    expect(playersData.answer).toContain('V. Kohli');
    expect(playersData.answer).toContain('M. Starc');

    const emptyRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '   ' }),
    });
    expect(emptyRes.status).toBe(400);
  });

  it('commentary worker skips LLM when 0 viewers and calls LLM when viewer connected', async () => {
    let llmCalls = 0;
    const spyAi: AiProvider = {
      async generate() {
        llmCalls += 1;
        return 'Boom! Kohli hammers Starc over the ropes for a huge six.';
      },
    };
    const localBus = new InMemoryBus();
    const events: WsServerEvent[] = [];
    await localBus.subscribe('demo', (ev) => events.push(ev));

    const sampleBall = {
      seq: 2,
      matchId: 'demo',
      cycleId: 1,
      innings: 1 as const,
      over: 1,
      ballInOver: 2,
      isLegal: true,
      batter: 'V. Kohli',
      bowler: 'M. Starc',
      runs: 6,
      extraRuns: 0,
      extraType: null,
      isWicket: false,
      wicketType: null,
      commentary: '',
      scoreAfter: { runs: 10, wickets: 0, overs: '0.2', runRate: 30 },
      createdAt: new Date().toISOString(),
    };

    await generateAndPublishCommentary({
      pool,
      eventBus: localBus,
      aiProvider: spyAi,
      getSubscriberCount: () => 0,
      ball: sampleBall,
      forceLlm: false,
    });
    expect(llmCalls).toBe(0);
    expect(events[0]?.type).toBe('commentary');

    const aiText = await generateAndPublishCommentary({
      pool,
      eventBus: localBus,
      aiProvider: spyAi,
      getSubscriberCount: () => 1,
      ball: sampleBall,
      forceLlm: false,
    });
    expect(llmCalls).toBe(1);
    expect(aiText).toContain('Kohli');
    await localBus.close();
  });

  it('G2 innings summary rejects hallucinated LLM stats, persists to DB, and serves GET /summaries', async () => {
    const localBus = new InMemoryBus();
    const events: WsServerEvent[] = [];
    await localBus.subscribe('demo', (ev) => events.push(ev));

    const hallucinatingAi: AiProvider = {
      async generate() {
        return JSON.stringify({
          summary: 'IND finished at 99/2 in 5.0 overs.',
          highlights: [
            'IND scored 99 runs.',
            'Kohli smashed 75.',
            'Starc took 5 wickets.',
          ],
        });
      },
    };
    const result = await generateAndPublishInningsSummary({
      pool,
      eventBus: localBus,
      aiProvider: hallucinatingAi,
      matchId: 'demo',
      innings: 1,
      cycleId: 1,
    });

    expect(result.summary).toContain('IND');
    expect(result.summary).toContain('14/1');
    expect(result.summary).toContain('Target set for AUS: 15.');
    expect(result.highlights).toHaveLength(3);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'innings_summary',
      innings: 1,
      cycleId: 1,
      summary: result.summary,
      highlights: result.highlights,
    });

    const summariesRes = await fetch(`${baseUrl}/api/matches/demo/summaries`);
    expect(summariesRes.status).toBe(200);
    const summariesData = (await summariesRes.json()) as InningsSummariesResponse;
    expect(summariesData.summaries).toHaveLength(1);
    expect(summariesData.summaries[0]).toMatchObject({
      matchId: 'demo',
      cycleId: 1,
      innings: 1,
      summary: result.summary,
      highlights: result.highlights,
    });

    const missingRes = await fetch(`${baseUrl}/api/matches/nonexistent/summaries`);
    expect(missingRes.status).toBe(404);

    await localBus.close();
  });
});
