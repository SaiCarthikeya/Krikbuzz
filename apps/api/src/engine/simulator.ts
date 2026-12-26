import type {
  Ball,
  ExtraType,
  LeaderboardEntry,
  MatchStatus,
  Scorecard,
  SimulateBallRequest,
} from '@krikbuzz/shared';
import { generateAndPublishCommentary } from '../ai/commentary.js';
import type { AiProvider } from '../ai/provider.js';
import { generateAndPublishInningsSummary } from '../ai/summary.js';
import type { EventBus } from '../bus/index.js';
import type { DbClient, DbPool } from '../db/pool.js';
import { DEMO_MATCH_ID } from '../db/seed.js';
import { HttpError } from '../middleware/errorHandler.js';
import {
  applyDelivery,
  buildCommentaryTemplate,
  buildScorecard,
  type DeliveryInput,
  type InningsState,
} from './cricket.js';
import { getLeaderboard, scoreOverPredictions } from './predictions.js';

export const TEAM_SQUADS: Record<string, readonly string[]> = {
  IND: [
    'R. Sharma',
    'Y. Jaiswal',
    'V. Kohli',
    'S. Yadav',
    'R. Pant',
    'H. Pandya',
    'R. Jadeja',
    'A. Patel',
    'J. Bumrah',
    'M. Siraj',
    'A. Singh',
  ],
  AUS: [
    'T. Head',
    'M. Marsh',
    'S. Smith',
    'G. Maxwell',
    'M. Stoinis',
    'T. David',
    'M. Wade',
    'P. Cummins',
    'M. Starc',
    'A. Zampa',
    'J. Hazlewood',
  ],
};

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'run out', 'stumped'] as const;

export interface MatchRow {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  status: MatchStatus;
  overs_per_innings: number;
  cycle_id: number;
  current_innings: 1 | 2;
  current_over: number;
  last_seq: number;
  target: number | null;
}

export interface BallRow {
  seq: number;
  match_id: string;
  cycle_id: number;
  innings: 1 | 2;
  over_num: number;
  ball_in_over: number;
  is_legal: boolean;
  batter: string;
  bowler: string;
  runs: number;
  extra_runs: number;
  extra_type: ExtraType | null;
  is_wicket: boolean;
  wicket_type: string | null;
  commentary: string;
  score_runs: number;
  score_wickets: number;
  score_overs: string;
  score_run_rate: string | number;
  created_at: Date | string;
}

export function mapBallRow(row: BallRow): Ball {
  return {
    seq: Number(row.seq),
    matchId: row.match_id,
    cycleId: Number(row.cycle_id),
    innings: row.innings === 2 ? 2 : 1,
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    isLegal: Boolean(row.is_legal),
    batter: row.batter,
    bowler: row.bowler,
    runs: Number(row.runs),
    extraRuns: Number(row.extra_runs),
    extraType: row.extra_type ?? null,
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type ?? null,
    commentary: row.commentary,
    scoreAfter: {
      runs: Number(row.score_runs),
      wickets: Number(row.score_wickets),
      overs: row.score_overs,
      runRate: Number(row.score_run_rate),
    },
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
  };
}

function getSquad(teamCode: string): readonly string[] {
  return TEAM_SQUADS[teamCode] ?? TEAM_SQUADS.IND;
}

function getBowlingOrder(teamCode: string): readonly string[] {
  const squad = getSquad(teamCode);
  return squad.slice(6);
}

interface CreaseState {
  strikerIdx: number;
  nonStrikerIdx: number;
  nextBatterIdx: number;
}

function deriveCreaseState(history: Pick<BallRow, 'is_wicket' | 'runs' | 'is_legal' | 'extra_type'>[]): CreaseState {
  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextBatterIdx = 2;

  for (let i = 0; i < history.length; i += 1) {
    const ball = history[i];
    if (ball.is_wicket) {
      strikerIdx = Math.min(nextBatterIdx, 10);
      nextBatterIdx += 1;
    } else if (ball.runs % 2 === 1 && ball.extra_type !== 'wide') {
      const tmp = strikerIdx;
      strikerIdx = nonStrikerIdx;
      nonStrikerIdx = tmp;
    }

    if (ball.is_legal) {
      // Rotate strike after every 6th legal ball
      const legalCount = history.slice(0, i + 1).filter((b) => b.is_legal).length;
      if (legalCount % 6 === 0) {
        const tmp = strikerIdx;
        strikerIdx = nonStrikerIdx;
        nonStrikerIdx = tmp;
      }
    }
  }

  return { strikerIdx, nonStrikerIdx, nextBatterIdx };
}

/**
 * Weighted realistic T20-style delivery outcomes per spec:
 * Dot (30%), 1 (32%), 2 (12%), 3 (2%), 4 (11%), 6 (5%), Wicket (4%), Wide/No-ball (4%)
 */
export function generateWeightedDelivery(rand = Math.random): DeliveryInput {
  const roll = rand();
  if (roll < 0.30) return { runs: 0, extraType: null, isWicket: false };
  if (roll < 0.62) return { runs: 1, extraType: null, isWicket: false };
  if (roll < 0.74) return { runs: 2, extraType: null, isWicket: false };
  if (roll < 0.76) return { runs: 3, extraType: null, isWicket: false };
  if (roll < 0.87) return { runs: 4, extraType: null, isWicket: false };
  if (roll < 0.92) return { runs: 6, extraType: null, isWicket: false };
  if (roll < 0.96) {
    const wicketType = WICKET_TYPES[Math.floor(rand() * WICKET_TYPES.length)] ?? 'caught';
    return { runs: 0, extraType: null, isWicket: true, wicketType };
  }
  const extraType: ExtraType = roll < 0.98 ? 'wide' : 'noball';
  return { runs: 0, extraRuns: 1, extraType, isWicket: false };
}

export async function getInningsStateFromDb(
  client: DbClient | DbPool,
  matchId: string,
  cycleId: number,
  innings: 1 | 2,
): Promise<InningsState> {
  const result = await client.query<{
    total_runs: string;
    total_wickets: string;
    legal_balls: string;
  }>(
    `
    SELECT
      COALESCE(SUM(runs + extra_runs), 0)::text AS total_runs,
      COALESCE(SUM(CASE WHEN is_wicket THEN 1 ELSE 0 END), 0)::text AS total_wickets,
      COALESCE(SUM(CASE WHEN is_legal THEN 1 ELSE 0 END), 0)::text AS legal_balls
    FROM balls
    WHERE match_id = $1 AND cycle_id = $2 AND innings = $3
    `,
    [matchId, cycleId, innings],
  );

  const row = result.rows[0];
  return {
    runs: Number(row?.total_runs ?? 0),
    wickets: Number(row?.total_wickets ?? 0),
    legalBalls: Number(row?.legal_balls ?? 0),
  };
}

export interface MatchSimulatorOptions {
  pool: DbPool;
  eventBus: EventBus;
  intervalMs: number;
  enabled: boolean;
  aiProvider?: AiProvider;
  getSubscriberCount?: (matchId: string) => number;
}

export class MatchSimulator {
  private readonly pool: DbPool;
  private readonly eventBus: EventBus;
  private readonly intervalMs: number;
  private readonly enabled: boolean;
  private readonly aiProvider?: AiProvider;
  private readonly getSubscriberCount: (matchId: string) => number;
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;
  private pauseTicks = 0;

  constructor(options: MatchSimulatorOptions) {
    this.pool = options.pool;
    this.eventBus = options.eventBus;
    this.intervalMs = options.intervalMs;
    this.enabled = options.enabled;
    this.aiProvider = options.aiProvider;
    this.getSubscriberCount = options.getSubscriberCount ?? (() => 0);
  }

  start(): void {
    if (!this.enabled || this.timer) return;
    console.log(`[simulator] Starting looping demo match every ${this.intervalMs}ms`);
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    console.log('[simulator] Stopped');
  }

  private async tick(): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      await this.recordDelivery(DEMO_MATCH_ID, undefined, { fromScheduler: true });
    } catch (err) {
      console.error('[simulator] Tick error:', err);
    } finally {
      this.inFlight = false;
    }
  }

  async recordDelivery(
    matchId: string,
    override?: SimulateBallRequest,
    options?: { fromScheduler?: boolean },
  ): Promise<{ ball: Ball; scorecard: Scorecard } | null> {
    const fromScheduler = options?.fromScheduler ?? false;
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      const matchRes = await client.query<MatchRow>(
        'SELECT * FROM matches WHERE id = $1 FOR UPDATE',
        [matchId],
      );

      if (matchRes.rowCount === 0) {
        await client.query('ROLLBACK');
        if (!fromScheduler) {
          throw new HttpError(404, 'Match not found');
        }
        return null;
      }

      let match = matchRes.rows[0];

      if (match.status === 'innings_break') {
        if (fromScheduler && this.pauseTicks < 1) {
          this.pauseTicks += 1;
          await client.query('COMMIT');
          return null;
        }
        this.pauseTicks = 0;
        const transition = await client.query<MatchRow>(
          `
          UPDATE matches
          SET status = 'live', current_innings = 2, current_over = 1, updated_at = NOW()
          WHERE id = $1
          RETURNING *
          `,
          [matchId],
        );
        match = transition.rows[0];
      } else if (match.status === 'completed') {
        if (fromScheduler && this.pauseTicks < 3) {
          this.pauseTicks += 1;
          await client.query('COMMIT');
          return null;
        }
        this.pauseTicks = 0;
        const newCycleId = match.cycle_id + 1;
        const transition = await client.query<MatchRow>(
          `
          UPDATE matches
          SET
            status = 'live',
            cycle_id = $2,
            current_innings = 1,
            current_over = 1,
            target = NULL,
            updated_at = NOW()
          WHERE id = $1
          RETURNING *
          `,
          [matchId, newCycleId],
        );
        match = transition.rows[0];

        // Storage hygiene: retain only the current and immediately preceding cycle for demo
        if (matchId === DEMO_MATCH_ID) {
          await client.query(
            'DELETE FROM balls WHERE match_id = $1 AND cycle_id < $2',
            [matchId, newCycleId - 1],
          );
          await client.query(
            'DELETE FROM innings_summaries WHERE match_id = $1 AND cycle_id < $2',
            [matchId, newCycleId - 1],
          );
        }
      }

      const currentInnings: 1 | 2 = match.current_innings === 2 ? 2 : 1;
      const historyRes = await client.query<
        Pick<BallRow, 'is_wicket' | 'runs' | 'is_legal' | 'extra_type'>
      >(
        `
        SELECT is_wicket, runs, is_legal, extra_type
        FROM balls
        WHERE match_id = $1 AND cycle_id = $2 AND innings = $3
        ORDER BY seq ASC
        `,
        [matchId, match.cycle_id, currentInnings],
      );

      const inningsState = await getInningsStateFromDb(
        client,
        matchId,
        match.cycle_id,
        currentInnings,
      );

      const delivery: DeliveryInput = override
        ? {
            runs: override.runs ?? 0,
            extraType: override.extraType ?? null,
            extraRuns:
              override.extraType === 'wide' || override.extraType === 'noball'
                ? 1
                : 0,
            isWicket: override.isWicket ?? false,
          }
        : generateWeightedDelivery();

      const result = applyDelivery(
        inningsState,
        delivery,
        match.overs_per_innings,
        currentInnings,
        match.target,
      );

      const battingTeam = currentInnings === 1 ? match.team_a : match.team_b;
      const bowlingTeam = currentInnings === 1 ? match.team_b : match.team_a;
      const batters = getSquad(battingTeam);
      const bowlers = getBowlingOrder(bowlingTeam);
      const crease = deriveCreaseState(historyRes.rows);

      const batter = batters[Math.min(crease.strikerIdx, batters.length - 1)] ?? 'Batter';
      const bowler = bowlers[(result.over - 1) % bowlers.length] ?? 'Bowler';
      const commentary = buildCommentaryTemplate({
        batter,
        bowler,
        runs: result.runs,
        extraRuns: result.extraRuns,
        extraType: result.extraType,
        isWicket: result.isWicket,
        wicketType: result.wicketType,
      });

      let nextStatus: MatchStatus = 'live';
      let nextTarget: number | null = match.target;
      let nextCurrentOver = Math.floor(result.nextState.legalBalls / 6) + 1;

      if (result.isInningsOver) {
        nextCurrentOver = Math.min(
          match.overs_per_innings,
          Math.max(1, Math.ceil(result.nextState.legalBalls / 6)),
        );
        if (currentInnings === 1) {
          nextStatus = 'innings_break';
          nextTarget = result.nextState.runs + 1;
          this.pauseTicks = 0;
        } else {
          nextStatus = 'completed';
          this.pauseTicks = 0;
        }
      }

      const seqRes = await client.query<{ last_seq: number }>(
        `
        UPDATE matches
        SET
          last_seq = last_seq + 1,
          status = $2,
          current_over = $3,
          target = $4,
          updated_at = NOW()
        WHERE id = $1
        RETURNING last_seq
        `,
        [matchId, nextStatus, nextCurrentOver, nextTarget],
      );

      const seq = Number(seqRes.rows[0].last_seq);

      const insertRes = await client.query<BallRow>(
        `
        INSERT INTO balls (
          match_id, cycle_id, seq, innings, over_num, ball_in_over, is_legal,
          batter, bowler, runs, extra_runs, extra_type, is_wicket, wicket_type,
          commentary, score_runs, score_wickets, score_overs, score_run_rate
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12, $13, $14,
          $15, $16, $17, $18, $19
        )
        RETURNING *
        `,
        [
          matchId,
          match.cycle_id,
          seq,
          currentInnings,
          result.over,
          result.ballInOver,
          result.isLegal,
          batter,
          bowler,
          result.runs,
          result.extraRuns,
          result.extraType,
          result.isWicket,
          result.wicketType,
          commentary,
          result.scoreAfter.runs,
          result.scoreAfter.wickets,
          result.scoreAfter.overs,
          result.scoreAfter.runRate,
        ],
      );

      let updatedLeaderboard: LeaderboardEntry[] | null = null;
      if (result.isOverComplete) {
        await scoreOverPredictions(
          client,
          matchId,
          match.cycle_id,
          currentInnings,
          result.over,
        );
        updatedLeaderboard = await getLeaderboard(client, matchId);
      }

      await client.query('COMMIT');

      const ball = mapBallRow(insertRes.rows[0]);
      const scorecard = buildScorecard({
        teamA: match.team_a,
        teamB: match.team_b,
        innings: currentInnings,
        state: result.nextState,
        target: currentInnings === 2 ? match.target : null,
      });

      await this.eventBus.publish(matchId, {
        type: 'ball',
        seq,
        ball,
        scorecard,
      });

      if (updatedLeaderboard !== null) {
        await this.eventBus.publish(matchId, {
          type: 'leaderboard',
          leaderboard: updatedLeaderboard,
        });
      }

      // Off the hot path: never await LLM commentary or G2 innings summaries
      if (this.aiProvider) {
        void generateAndPublishCommentary({
          pool: this.pool,
          eventBus: this.eventBus,
          aiProvider: this.aiProvider,
          getSubscriberCount: this.getSubscriberCount,
          ball,
          forceLlm: !fromScheduler,
        }).catch((err) => {
          console.error('[ai:commentary] Async worker error:', err);
        });

        if (result.isInningsOver) {
          void generateAndPublishInningsSummary({
            pool: this.pool,
            eventBus: this.eventBus,
            aiProvider: this.aiProvider,
            matchId,
            innings: currentInnings,
            cycleId: match.cycle_id,
            target: currentInnings === 2 ? match.target : null,
            getSubscriberCount: this.getSubscriberCount,
            forceLlm: !fromScheduler,
          }).catch((err) => {
            console.error('[ai:summary] Async worker error:', err);
          });
        }
      }

      return { ball, scorecard };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}
