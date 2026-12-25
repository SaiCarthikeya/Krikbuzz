import {
  PREDICTION_BUCKETS,
  type LeaderboardEntry,
  type Prediction,
  type PredictionBucket,
} from '@krikbuzz/shared';
import type { DbClient, DbPool } from '../db/pool.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { MatchRow } from './simulator.js';

interface PredictionRow {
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

export function isPredictionBucket(value: unknown): value is PredictionBucket {
  return (
    typeof value === 'string' &&
    (PREDICTION_BUCKETS as readonly string[]).includes(value)
  );
}

export function classifyRunBucket(totalRuns: number): PredictionBucket {
  if (totalRuns <= 5) return '0-5';
  if (totalRuns <= 10) return '6-10';
  return '11+';
}

export function calculatePredictionPoints(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): number {
  const diff = Math.abs(
    PREDICTION_BUCKETS.indexOf(predicted) - PREDICTION_BUCKETS.indexOf(actual),
  );
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

function mapPredictionRow(row: PredictionRow): Prediction {
  return {
    id: row.id,
    matchId: row.match_id,
    innings: row.innings === 2 ? 2 : 1,
    over: Number(row.over_num),
    bucket: row.bucket,
    points: row.points === null || row.points === undefined ? null : Number(row.points),
    status: row.status,
  };
}

export async function createPrediction(
  pool: DbPool,
  params: {
    matchId: string;
    userId: string;
    innings: number;
    over: number;
    bucket: string;
  },
): Promise<Prediction> {
  if (!isPredictionBucket(params.bucket)) {
    throw new HttpError(400, 'bucket must be one of "0-5", "6-10", or "11+"');
  }

  if (params.innings !== 1 && params.innings !== 2) {
    throw new HttpError(400, 'innings must be 1 or 2');
  }

  if (!Number.isInteger(params.over)) {
    throw new HttpError(400, 'over must be a positive integer');
  }

  const matchRes = await pool.query<MatchRow>(
    'SELECT * FROM matches WHERE id = $1',
    [params.matchId],
  );
  if (matchRes.rowCount === 0) {
    throw new HttpError(404, 'Match not found');
  }

  const match = matchRes.rows[0];
  const oversPerInnings = Number(match.overs_per_innings);
  if (params.over < 1 || params.over > oversPerInnings) {
    throw new HttpError(400, `over must be between 1 and ${oversPerInnings}`);
  }

  const currentInnings = Number(match.current_innings);
  const currentOver = Number(match.current_over);

  if (params.innings < currentInnings) {
    throw new HttpError(409, 'Predictions for this over are locked');
  }

  if (params.innings === currentInnings && params.over < currentOver) {
    throw new HttpError(409, 'Predictions for this over are locked');
  }

  if (params.innings === currentInnings && params.over === currentOver) {
    const ballExists = await pool.query(
      `
      SELECT 1
      FROM balls
      WHERE match_id = $1 AND cycle_id = $2 AND innings = $3 AND over_num = $4
      LIMIT 1
      `,
      [params.matchId, match.cycle_id, params.innings, params.over],
    );
    if ((ballExists.rowCount ?? 0) > 0) {
      throw new HttpError(409, 'Predictions for this over are locked');
    }
  }

  try {
    const insertRes = await pool.query<PredictionRow>(
      `
      INSERT INTO predictions (match_id, cycle_id, user_id, innings, over_num, bucket, status)
      VALUES ($1, $2, $3, $4, $5, $6, 'pending')
      RETURNING *
      `,
      [
        params.matchId,
        match.cycle_id,
        params.userId,
        params.innings,
        params.over,
        params.bucket,
      ],
    );

    return mapPredictionRow(insertRes.rows[0]);
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23505') {
      throw new HttpError(409, 'Already predicted for this over');
    }
    throw err;
  }
}

export async function scoreOverPredictions(
  client: DbClient,
  matchId: string,
  cycleId: number,
  innings: 1 | 2,
  overNum: number,
): Promise<{ actualBucket: PredictionBucket; totalRuns: number; scoredCount: number }> {
  const runsRes = await client.query<{ total_runs: string }>(
    `
    SELECT COALESCE(SUM(runs + extra_runs), 0)::text AS total_runs
    FROM balls
    WHERE match_id = $1 AND cycle_id = $2 AND innings = $3 AND over_num = $4
    `,
    [matchId, cycleId, innings, overNum],
  );
  const totalRuns = Number(runsRes.rows[0]?.total_runs ?? 0);
  const actualBucket = classifyRunBucket(totalRuns);

  const pendingRes = await client.query<{ id: string; bucket: PredictionBucket }>(
    `
    SELECT id, bucket
    FROM predictions
    WHERE match_id = $1 AND cycle_id = $2 AND innings = $3 AND over_num = $4 AND status = 'pending'
    `,
    [matchId, cycleId, innings, overNum],
  );

  for (const row of pendingRes.rows) {
    const points = calculatePredictionPoints(row.bucket, actualBucket);
    await client.query(
      `
      UPDATE predictions
      SET points = $2, status = 'scored'
      WHERE id = $1
      `,
      [row.id, points],
    );
  }

  return {
    actualBucket,
    totalRuns,
    scoredCount: pendingRes.rows.length,
  };
}

export async function getLeaderboard(
  db: DbPool | DbClient,
  matchId: string,
): Promise<LeaderboardEntry[]> {
  const res = await db.query<{
    user_id: string;
    name: string;
    points: string;
    correct_predictions: string;
    total_predictions: string;
  }>(
    `
    SELECT
      p.user_id,
      u.name,
      COALESCE(SUM(p.points), 0)::text AS points,
      COUNT(*) FILTER (WHERE p.points = 10)::text AS correct_predictions,
      COUNT(*)::text AS total_predictions
    FROM predictions p
    JOIN users u ON u.id = p.user_id
    WHERE p.match_id = $1
    GROUP BY p.user_id, u.name
    ORDER BY
      COALESCE(SUM(p.points), 0) DESC,
      COUNT(*) FILTER (WHERE p.points = 10) DESC,
      COUNT(*) ASC,
      u.name ASC
    `,
    [matchId],
  );

  return res.rows.map((row, idx) => ({
    rank: idx + 1,
    userId: row.user_id,
    name: row.name,
    points: Number(row.points),
    correctPredictions: Number(row.correct_predictions),
    totalPredictions: Number(row.total_predictions),
  }));
}
