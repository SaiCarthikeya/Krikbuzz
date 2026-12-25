import 'dotenv/config';

export type AiProviderName = 'gemini' | 'groq';

export interface AppConfig {
  port: number;
  nodeEnv: string;
  databaseUrl: string;
  redisUrl: string;
  jwtSecret: string;
  adminEmail: string;
  adminPassword: string;
  corsOrigin: string;
  aiPrimaryProvider: AiProviderName;
  geminiApiKey: string;
  geminiModel: string;
  groqApiKey: string;
  groqModel: string;
  simulatorEnabled: boolean;
  simulatorIntervalMs: number;
  demoOversPerInnings: number;
}

function parseIntEnv(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid positive integer for env var ${key}: ${raw}`);
  }
  return parsed;
}

function parseBoolEnv(key: string, fallback: boolean): boolean {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  return raw.toLowerCase() === 'true' || raw === '1';
}

export function loadConfig(): AppConfig {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const jwtSecret = process.env.JWT_SECRET ?? (nodeEnv === 'production' ? '' : 'dev-jwt-secret-change-me-in-production-32chars');

  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required');
  }
  if (!jwtSecret || jwtSecret.length < 16) {
    throw new Error('JWT_SECRET environment variable must be at least 16 characters');
  }

  const rawPrimary = (process.env.AI_PRIMARY_PROVIDER ?? 'gemini').trim().toLowerCase();
  const aiPrimaryProvider: AiProviderName = rawPrimary === 'groq' ? 'groq' : 'gemini';

  return {
    port: parseIntEnv('PORT', 4000),
    nodeEnv,
    databaseUrl,
    redisUrl: process.env.REDIS_URL ?? '',
    jwtSecret,
    adminEmail: (process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live').trim().toLowerCase(),
    adminPassword: process.env.ADMIN_PASSWORD ?? 'AdminPassword123!',
    corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    aiPrimaryProvider,
    geminiApiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
    geminiModel: (process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite').trim(),
    groqApiKey: (process.env.GROQ_API_KEY ?? '').trim(),
    groqModel: (process.env.GROQ_MODEL ?? 'openai/gpt-oss-20b').trim(),
    simulatorEnabled: parseBoolEnv('SIMULATOR_ENABLED', true),
    simulatorIntervalMs: parseIntEnv('SIMULATOR_INTERVAL_MS', 3000),
    demoOversPerInnings: parseIntEnv('DEMO_OVERS_PER_INNINGS', 5),
  };
}
