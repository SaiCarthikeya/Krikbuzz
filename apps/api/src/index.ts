import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import { createAiProvider } from './ai/provider.js';
import { createEventBus } from './bus/index.js';
import { MatchSimulator } from './engine/simulator.js';
import { MatchWsHub } from './ws/hub.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createHealthRouter } from './routes/health.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { createMatchesRouter } from './routes/matches.js';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);

  await runMigrations(pool);
  await seedDatabase(pool, config);

  const app = express();
  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigin.split(',').map((o) => o.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '256kb' }));

  const aiProvider = createAiProvider({
    aiPrimaryProvider: config.aiPrimaryProvider,
    geminiApiKey: config.geminiApiKey,
    geminiModel: config.geminiModel,
    groqApiKey: config.groqApiKey,
    groqModel: config.groqModel,
  });

  const eventBus = createEventBus(config.redisUrl);
  const server = http.createServer(app);
  const wsHub = new MatchWsHub(server, pool, eventBus);
  const simulator = new MatchSimulator({
    pool,
    eventBus,
    intervalMs: config.simulatorIntervalMs,
    enabled: config.simulatorEnabled,
    aiProvider,
    getSubscriberCount: (matchId) => wsHub.getSubscriberCount(matchId),
  });

  app.use('/api/health', createHealthRouter());
  app.use('/api/auth', createAuthRouter(pool, config.jwtSecret));
  app.use('/api/matches', createMatchesRouter(pool, simulator, config.jwtSecret, aiProvider));
  app.use('/api/matches', createChatRouter(pool, eventBus, aiProvider, config.jwtSecret));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  app.use(errorHandler);

  await new Promise<void>((resolve) => {
    server.listen(config.port, () => {
      console.log(`[api] Krikbuzz Live API listening on http://localhost:${config.port}`);
      resolve();
    });
  });

  simulator.start();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[api] Received ${signal}, shutting down gracefully...`);
    simulator.stop();
    await wsHub.close();
    await eventBus.close();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

bootstrap().catch((err) => {
  console.error('[api] Fatal startup error:', err);
  process.exit(1);
});
