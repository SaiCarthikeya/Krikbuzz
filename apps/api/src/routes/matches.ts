import { Router } from 'express';
import type {
  AskResponse,
  BallsResponse,
  CreatePredictionResponse,
  ExtraType,
  InningsSummariesResponse,
  LeaderboardResponse,
  MatchesResponse,
  MatchSummary,
  SimulateBallRequest,
  SimulateBallResponse,
} from '@krikbuzz/shared';
import { askTheMatch } from '../ai/ask.js';
import type { AiProvider } from '../ai/provider.js';
import { getInningsSummaries } from '../ai/summary.js';
import type { DbPool } from '../db/pool.js';
import { buildScorecard } from '../engine/cricket.js';
import { createPrediction, getLeaderboard } from '../engine/predictions.js';
import {
  getInningsStateFromDb,
  mapBallRow,
  type BallRow,
  type MatchRow,
  type MatchSimulator,
} from '../engine/simulator.js';
import { createRequireAuth, requireRole } from '../middleware/auth.js';

const VALID_EXTRA_TYPES = new Set<ExtraType>(['wide', 'noball', 'bye', 'legbye']);

export function createMatchesRouter(
  pool: DbPool,
  simulator: MatchSimulator,
  jwtSecret: string,
  aiProvider?: AiProvider,
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(jwtSecret);

  router.get('/', async (_req, res, next) => {
    try {
      const result = await pool.query<MatchRow>(
        'SELECT * FROM matches ORDER BY id ASC',
      );

      const matches: MatchSummary[] = await Promise.all(
        result.rows.map(async (row) => {
          const currentInnings: 1 | 2 = row.current_innings === 2 ? 2 : 1;
          const state = await getInningsStateFromDb(
            pool,
            row.id,
            row.cycle_id,
            currentInnings,
          );
          const scorecard = buildScorecard({
            teamA: row.team_a,
            teamB: row.team_b,
            innings: currentInnings,
            state,
            target: currentInnings === 2 ? row.target : null,
          });

          return {
            id: row.id,
            title: row.title,
            teamA: row.team_a,
            teamB: row.team_b,
            status: row.status,
            oversPerInnings: Number(row.overs_per_innings),
            cycleId: Number(row.cycle_id),
            currentInnings,
            currentOver: Number(row.current_over),
            lastSeq: Number(row.last_seq),
            scorecard,
          };
        }),
      );

      const body: MatchesResponse = { matches };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/balls', async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const sinceRaw = req.query.since;
      let since = 0;

      if (sinceRaw !== undefined) {
        if (typeof sinceRaw !== 'string' || !/^\d+$/.test(sinceRaw)) {
          res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer' });
          return;
        }
        since = Number.parseInt(sinceRaw, 10);
      }

      const matchRes = await pool.query<{ id: string }>(
        'SELECT id FROM matches WHERE id = $1',
        [matchId],
      );
      if (matchRes.rowCount === 0) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const ballsRes = await pool.query<BallRow>(
        `
        SELECT *
        FROM balls
        WHERE match_id = $1 AND seq > $2
        ORDER BY seq ASC
        `,
        [matchId, since],
      );

      const body: BallsResponse = {
        balls: ballsRes.rows.map(mapBallRow),
      };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/predictions', requireAuth, async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const innings = req.body?.innings;
      const over = req.body?.over;
      const bucket = req.body?.bucket;

      const prediction = await createPrediction(pool, {
        matchId,
        userId,
        innings: typeof innings === 'number' ? innings : Number.NaN,
        over: typeof over === 'number' ? over : Number.NaN,
        bucket: typeof bucket === 'string' ? bucket : '',
      });

      const body: CreatePredictionResponse = { prediction };
      res.status(201).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/leaderboard', async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const matchRes = await pool.query<{ id: string }>(
        'SELECT id FROM matches WHERE id = $1',
        [matchId],
      );
      if (matchRes.rowCount === 0) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const leaderboard = await getLeaderboard(pool, matchId);
      const body: LeaderboardResponse = { leaderboard };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/summaries', async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const summaries = await getInningsSummaries(pool, matchId);
      const body: InningsSummariesResponse = { summaries };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/ask', async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const rawQuestion = req.body?.question;
      const question = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';

      if (!question || question.length > 300) {
        res.status(400).json({ error: 'Question must be between 1 and 300 characters' });
        return;
      }

      const provider: AiProvider = aiProvider ?? { generate: async () => null };
      const answer = await askTheMatch(pool, provider, matchId, question);
      const body: AskResponse = { answer };
      res.status(200).json(body);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    async (req, res, next) => {
      try {
        const matchId = req.params.id;
        let override: SimulateBallRequest | undefined;

        if (req.body && Object.keys(req.body).length > 0) {
          const { runs, extraType, isWicket } = req.body as Record<string, unknown>;

          if (runs !== undefined && (typeof runs !== 'number' || !Number.isInteger(runs) || runs < 0 || runs > 6)) {
            res.status(400).json({ error: 'runs must be an integer between 0 and 6' });
            return;
          }

          if (
            extraType !== undefined &&
            extraType !== null &&
            (typeof extraType !== 'string' || !VALID_EXTRA_TYPES.has(extraType as ExtraType))
          ) {
            res.status(400).json({ error: 'extraType must be wide, noball, bye, legbye, or null' });
            return;
          }

          if (isWicket !== undefined && typeof isWicket !== 'boolean') {
            res.status(400).json({ error: 'isWicket must be a boolean' });
            return;
          }

          override = {
            runs: runs as number | undefined,
            extraType: (extraType as ExtraType | null | undefined) ?? null,
            isWicket: isWicket as boolean | undefined,
          };
        }

        const recorded = await simulator.recordDelivery(matchId, override);
        if (!recorded) {
          res.status(404).json({ error: 'Match not found' });
          return;
        }

        const body: SimulateBallResponse = { ball: recorded.ball };
        res.status(201).json(body);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
