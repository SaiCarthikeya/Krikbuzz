import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AskResponse,
  AuthResponse,
  ChatMessagesResponse,
  CreateChatMessageResponse,
  WsServerEvent,
} from '@krikbuzz/shared';
import type { DbPool } from '../src/db/pool.js';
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

interface UserRecord {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: 'fan' | 'admin';
  created_at: Date;
}

interface ChatRecord {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: Date;
}

function createFakeDbPool(): {
  pool: DbPool;
  chatRows: ChatRecord[];
  ballRows: BallRow[];
} {
  const users = new Map<string, UserRecord>();
  const chatRows: ChatRecord[] = [];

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

    if (normalized.startsWith('SELECT id FROM matches WHERE id = $1')) {
      const m = matches.get(String(params[0]));
      return { rows: m ? [{ id: m.id }] : [], rowCount: m ? 1 : 0 };
    }

    if (normalized.startsWith('SELECT * FROM matches WHERE id = $1')) {
      const m = matches.get(String(params[0]));
      return { rows: m ? [m] : [], rowCount: m ? 1 : 0 };
    }

    if (normalized.startsWith('SELECT * FROM matches ORDER BY id ASC')) {
      const rows = [...matches.values()].sort((a, b) => a.id.localeCompare(b.id));
      return { rows, rowCount: rows.length };
    }

    if (normalized.startsWith('SELECT id FROM users WHERE email = $1')) {
      const email = String(params[0]);
      const found = [...users.values()].find((u) => u.email === email);
      return { rows: found ? [{ id: found.id }] : [], rowCount: found ? 1 : 0 };
    }

    if (normalized.startsWith('INSERT INTO users')) {
      const [email, name, passwordHash] = params.map(String);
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

    if (normalized.startsWith('SELECT id, email, name, password_hash, role FROM users WHERE email = $1')) {
      const email = String(params[0]);
      const found = [...users.values()].find((u) => u.email === email);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (normalized.startsWith('SELECT id, email, name, role FROM users WHERE id = $1')) {
      const found = users.get(String(params[0]));
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (normalized.includes('FROM balls WHERE match_id = $1 AND cycle_id = $2 ORDER BY seq ASC')) {
      const matchId = String(params[0]);
      const cycleId = Number(params[1]);
      const rows = ballRows
        .filter((b) => b.match_id === matchId && b.cycle_id === cycleId)
        .sort((a, b) => a.seq - b.seq);
      return { rows, rowCount: rows.length };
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

    throw new Error(`Unexpected SQL in fake DbPool: ${normalized}`);
  };

  return {
    pool: { query } as unknown as DbPool,
    chatRows,
    ballRows,
  };
}

describe('Slice 3 API Contract Tests', () => {
  let server: http.Server;
  let baseUrl: string;
  let bus: InMemoryBus;
  let chatRows: ChatRecord[];
  let pool: DbPool;
  let fanToken: string;
  let llmMode: 'null' | 'unsafe' = 'null';
  const publishedEvents: WsServerEvent[] = [];

  beforeAll(async () => {
    const fake = createFakeDbPool();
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

    // Sign up a fan user (attempting privilege escalation)
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan@example.com',
        password: 'password123',
        name: 'Ravi',
        role: 'admin',
      }),
    });
    expect(signupRes.status).toBe(201);
    const auth = (await signupRes.json()) as AuthResponse;
    expect(auth.user.role).toBe('fan');
    fanToken = auth.token;
  });

  afterAll(async () => {
    await bus.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /api/health returns 200 ok', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('POST /api/matches/demo/chat rejects unauthenticated requests with 401', async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello!' }),
    });
    expect(res.status).toBe(401);
  });

  it('POST /api/matches/demo/chat blocks abusive text with 422 without saving or broadcasting', async () => {
    const beforeCount = chatRows.length;
    const beforeEvents = publishedEvents.filter((e) => e.type === 'chat').length;

    const res = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'You are an asshole!' }),
    });

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'Message blocked by moderation' });
    expect(chatRows.length).toBe(beforeCount);
    expect(publishedEvents.filter((e) => e.type === 'chat').length).toBe(beforeEvents);
  });

  it('POST /api/matches/demo/chat blocks LLM-flagged UNSAFE text with 422', async () => {
    llmMode = 'unsafe';
    try {
      const beforeCount = chatRows.length;
      const res = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${fanToken}`,
        },
        body: JSON.stringify({ text: 'Subtle toxic harassment' }),
      });

      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ error: 'Message blocked by moderation' });
      expect(chatRows.length).toBe(beforeCount);
    } finally {
      llmMode = 'null';
    }
  });

  it('POST /api/matches/demo/chat enforces 5-per-10s 429 rate limit BEFORE moderation', async () => {
    // Sign up a fresh user so earlier moderation tests do not pollute the window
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

    // 6th clean message MUST return 429 with Retry-After header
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

    // 7th message with abusive text MUST return 429 (rate limit checked BEFORE moderation)
    const seventhAbusive = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ text: 'fuck off' }),
    });
    expect(seventhAbusive.status).toBe(429);

    // GET /api/matches/demo/chat returns approved messages in chronological order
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

  it('POST /api/matches/demo/ask returns grounded top scorer answer and refuses weather question', async () => {
    const topRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    expect(topRes.status).toBe(200);
    const topData = (await topRes.json()) as AskResponse;
    expect(topData.answer).toContain('V. Kohli');
    expect(topData.answer).toContain('10');
    expect(topData.answer).toContain('2');

    const weatherRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the weather in Mumbai right now?' }),
    });
    expect(weatherRes.status).toBe(200);
    const weatherData = (await weatherRes.json()) as AskResponse;
    expect(weatherData.answer).toBe(ASK_REFUSAL);
    expect(weatherData.answer.toLowerCase()).toContain('cannot answer');
  });

  it('POST /api/matches/demo/ask rejects empty question with 400', async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '   ' }),
    });
    expect(res.status).toBe(400);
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

    // 0 subscribers, forceLlm=false -> template fallback, LLM NOT called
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

    // 1 subscriber -> LLM IS called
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

  it('G2 innings summary publishes 1-sentence summary and 3 highlights', async () => {
    const localBus = new InMemoryBus();
    const events: WsServerEvent[] = [];
    await localBus.subscribe('demo', (ev) => events.push(ev));

    const nullAi: AiProvider = { async generate() { return null; } };
    const result = await generateAndPublishInningsSummary({
      pool,
      eventBus: localBus,
      aiProvider: nullAi,
      matchId: 'demo',
      innings: 1,
    });

    expect(result.summary).toContain('IND');
    expect(result.summary).toContain('10/1');
    expect(result.highlights).toHaveLength(3);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'innings_summary',
      innings: 1,
      summary: result.summary,
      highlights: result.highlights,
    });

    await localBus.close();
  });
});
