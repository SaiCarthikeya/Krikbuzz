import type { InningsSummary } from '@krikbuzz/shared';
import type { EventBus } from '../bus/index.js';
import type { DbPool } from '../db/pool.js';
import type { BallRow, MatchRow } from '../engine/simulator.js';
import { HttpError } from '../middleware/errorHandler.js';
import {
  buildSnapshotFromRows,
  computeLeaders,
  type BatterStatsSnapshot,
  type BowlerStatsSnapshot,
  type InningsStatsSnapshot,
  type MatchStatsSnapshot,
} from './ask.js';
import type { AiProvider } from './provider.js';

const SUMMARY_SYSTEM_PROMPT =
  'You are Krikbuzz AI, a strict cricket statistician. Given ONLY the completed innings JSON (including pre-computed outcomeFacts), respond with valid JSON matching {"summary":"1 concise factual sentence","highlights":["highlight 1","highlight 2","highlight 3"]}. Rules: (1) Include exact team score, wickets, overs, and run rate/outcome in the summary. (2) Each highlight must be a distinct, crisp fact (total/key over, top batter, top bowler or economy). (3) Use ONLY numbers and player/team names present in the JSON. Never invent, round differently, or extrapolate stats.';

export interface InningsSummaryResult {
  summary: string;
  highlights: [string, string, string];
}

export interface InningsOutcomeFacts {
  targetSet: number | null;
  targetChased: number | null;
  resultType: 'innings_complete' | 'chase_win' | 'defend_win' | 'tie';
  winner: string | null;
  marginRuns: number | null;
  wicketsRemaining: number | null;
  ballsRemaining: number | null;
  peakOver: { over: number; runs: number } | null;
}

export interface FocusedInningsPayload {
  match: MatchStatsSnapshot['match'];
  innings: InningsStatsSnapshot | null;
  batters: BatterStatsSnapshot[];
  bowlers: BowlerStatsSnapshot[];
  leaders: ReturnType<typeof computeLeaders>;
  outcomeFacts: InningsOutcomeFacts;
}

interface InningsSummaryRow {
  match_id: string;
  cycle_id: number;
  innings: 1 | 2;
  summary: string;
  highlights: unknown;
  created_at: Date | string;
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

function formatOverUnit(overs: string): string {
  return overs === '1.0' ? 'over' : 'overs';
}

function normalizeNumberToken(raw: string): number | null {
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return num;
}

export function computeOutcomeFacts(
  snapshot: MatchStatsSnapshot,
  inningsNum: 1 | 2,
  inn: InningsStatsSnapshot | undefined,
): InningsOutcomeFacts {
  if (!inn) {
    return {
      targetSet: null,
      targetChased: null,
      resultType: 'innings_complete',
      winner: null,
      marginRuns: null,
      wicketsRemaining: null,
      ballsRemaining: null,
      peakOver: null,
    };
  }

  const peakOver =
    inn.overTotals.length > 0
      ? [...inn.overTotals].sort((a, b) => b.runs - a.runs || a.over - b.over)[0]
      : null;

  if (inningsNum === 1) {
    return {
      targetSet: inn.runs + 1,
      targetChased: null,
      resultType: 'innings_complete',
      winner: null,
      marginRuns: null,
      wicketsRemaining: null,
      ballsRemaining: null,
      peakOver,
    };
  }

  const target = snapshot.match.target;
  if (target === null) {
    return {
      targetSet: null,
      targetChased: null,
      resultType: 'innings_complete',
      winner: null,
      marginRuns: null,
      wicketsRemaining: null,
      ballsRemaining: null,
      peakOver,
    };
  }

  const totalBalls = snapshot.match.oversPerInnings * 6;
  const ballsRemaining = Math.max(0, totalBalls - inn.legalBalls);
  const wicketsRemaining = Math.max(0, 10 - inn.wickets);
  const firstInningsScore = target - 1;

  if (inn.runs >= target) {
    return {
      targetSet: null,
      targetChased: target,
      resultType: 'chase_win',
      winner: inn.battingTeam,
      marginRuns: null,
      wicketsRemaining,
      ballsRemaining,
      peakOver,
    };
  }

  if (inn.runs === firstInningsScore) {
    return {
      targetSet: null,
      targetChased: target,
      resultType: 'tie',
      winner: null,
      marginRuns: 0,
      wicketsRemaining: null,
      ballsRemaining,
      peakOver,
    };
  }

  return {
    targetSet: null,
    targetChased: target,
    resultType: 'defend_win',
    winner: inn.bowlingTeam,
    marginRuns: firstInningsScore - inn.runs,
    wicketsRemaining: null,
    ballsRemaining,
    peakOver,
  };
}

export function buildFocusedInningsPayload(
  snapshot: MatchStatsSnapshot,
  inningsNum: 1 | 2,
): FocusedInningsPayload {
  const inn = snapshot.innings.find((i) => i.innings === inningsNum) ?? null;
  const innBatters = snapshot.batters.filter((b) => b.innings === inningsNum);
  const innBowlers = snapshot.bowlers.filter((b) => b.innings === inningsNum);
  const leaders = computeLeaders(innBatters, innBowlers);
  const outcomeFacts = computeOutcomeFacts(snapshot, inningsNum, inn ?? undefined);

  return {
    match: snapshot.match,
    innings: inn,
    batters: innBatters,
    bowlers: innBowlers,
    leaders,
    outcomeFacts,
  };
}

export function buildDeterministicSummary(
  snapshot: MatchStatsSnapshot,
  inningsNum: 1 | 2,
): InningsSummaryResult {
  const payload = buildFocusedInningsPayload(snapshot, inningsNum);
  const { innings: inn, leaders, outcomeFacts } = payload;

  if (!inn) {
    return {
      summary: `Innings ${inningsNum} has concluded with no recorded deliveries.`,
      highlights: [
        `Innings ${inningsNum} completed.`,
        'No batting stats recorded for this innings.',
        'No bowling stats recorded for this innings.',
      ],
    };
  }

  let outcomeSentence = '';
  if (outcomeFacts.resultType === 'innings_complete' && outcomeFacts.targetSet !== null) {
    outcomeSentence = ` Target set for ${inn.bowlingTeam}: ${outcomeFacts.targetSet}.`;
  } else if (outcomeFacts.resultType === 'chase_win') {
    const wkts = outcomeFacts.wicketsRemaining ?? 0;
    const ballsLeft = outcomeFacts.ballsRemaining ?? 0;
    const ballsClause =
      ballsLeft > 0 ? ` with ${ballsLeft} ${pluralize(ballsLeft, 'ball')} left` : '';
    outcomeSentence = ` ${inn.battingTeam} won by ${wkts} ${pluralize(wkts, 'wicket')}${ballsClause}, chasing ${outcomeFacts.targetChased}.`;
  } else if (outcomeFacts.resultType === 'tie') {
    outcomeSentence = ` Match tied at ${inn.runs} runs apiece!`;
  } else if (outcomeFacts.resultType === 'defend_win') {
    const margin = outcomeFacts.marginRuns ?? 0;
    outcomeSentence = ` ${inn.bowlingTeam} won by ${margin} ${pluralize(margin, 'run')}, defending ${(outcomeFacts.targetChased ?? inn.runs + 1) - 1}.`;
  }

  const summary = `${inn.battingTeam} finished Innings ${inningsNum} at ${inn.runs}/${inn.wickets} in ${inn.overs} ${formatOverUnit(inn.overs)} (RR ${inn.runRate.toFixed(2)}).${outcomeSentence}`;

  const peakClause = outcomeFacts.peakOver
    ? `, peaking in Over ${outcomeFacts.peakOver.over} with ${outcomeFacts.peakOver.runs} ${pluralize(outcomeFacts.peakOver.runs, 'run')}`
    : '';
  const extrasLabel = `${inn.extras.total} ${pluralize(inn.extras.total, 'extra')}`;
  const h1 = `Team total: ${inn.battingTeam} scored ${inn.runs}/${inn.wickets} in ${inn.overs} ${formatOverUnit(inn.overs)} (RR ${inn.runRate.toFixed(2)}, ${extrasLabel})${peakClause}.`;

  let h2 = 'Top batter: No batting stats recorded.';
  if (leaders.topScorer) {
    const b = leaders.topScorer;
    const notOutMark = b.isOut ? '' : '*';
    const boundaryParts: string[] = [];
    if (b.fours > 0) boundaryParts.push(`${b.fours} ${pluralize(b.fours, 'four')}`);
    if (b.sixes > 0) boundaryParts.push(`${b.sixes} ${pluralize(b.sixes, 'six', 'sixes')}`);
    const details = [...boundaryParts, `SR ${b.strikeRate.toFixed(2)}`].join(', ');
    h2 = `Top batter: ${b.name} scored ${b.runs}${notOutMark} off ${b.ballsFaced} ${pluralize(b.ballsFaced, 'ball')} (${details}).`;
  }

  let h3 = 'Top bowler: No bowling stats recorded.';
  if (leaders.topWicketTaker) {
    const bw = leaders.topWicketTaker;
    if (bw.wickets > 0) {
      h3 = `Top bowler: ${bw.name} took ${bw.wickets}/${bw.runsConceded} in ${bw.overs} ${formatOverUnit(bw.overs)} (Econ ${bw.economy.toFixed(2)}).`;
    } else {
      h3 = `Best economy: ${bw.name} conceded ${bw.runsConceded} ${pluralize(bw.runsConceded, 'run')} in ${bw.overs} ${formatOverUnit(bw.overs)} (Econ ${bw.economy.toFixed(2)}) with no wickets.`;
    }
  }

  return { summary, highlights: [h1, h2, h3] };
}

function collectAllowedNumbers(value: unknown, target: Set<number>): void {
  if (typeof value === 'number' && Number.isFinite(value)) {
    target.add(value);
    target.add(Number(value.toFixed(2)));
    target.add(Number(value.toFixed(1)));
    target.add(Math.round(value));
    return;
  }
  if (typeof value === 'string') {
    const matches = value.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) {
        const parsed = normalizeNumberToken(m);
        if (parsed !== null) {
          target.add(parsed);
        }
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectAllowedNumbers(item, target);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) {
      collectAllowedNumbers(entry, target);
    }
  }
}

export function isSummaryGrounded(
  result: InningsSummaryResult,
  payload: FocusedInningsPayload,
): boolean {
  const inn = payload.innings;
  if (!inn) return false;

  // Reject identical duplicate highlights or overly long prose blobs
  const uniqueHighlights = new Set(result.highlights.map((h) => h.trim().toLowerCase()));
  if (uniqueHighlights.size < 3) return false;
  if (result.summary.length > 260) return false;
  if (result.highlights.some((h) => h.length > 200)) return false;

  const allowed = new Set<number>([0, 1, 2, 3]);
  collectAllowedNumbers(payload, allowed);
  if (payload.outcomeFacts.targetChased !== null) {
    allowed.add(payload.outcomeFacts.targetChased - 1);
  }
  if (inn.overs.includes('.')) {
    const [whole, rem] = inn.overs.split('.');
    const w = normalizeNumberToken(whole ?? '');
    const r = normalizeNumberToken(rem ?? '');
    if (w !== null) allowed.add(w);
    if (r !== null) allowed.add(r);
  }

  // Every numeric token in summary & highlights must match a grounded number
  const allText = [result.summary, ...result.highlights].join(' ');
  const tokens = allText.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const token of tokens) {
    const parsed = normalizeNumberToken(token);
    if (parsed === null) continue;
    if (!allowed.has(parsed)) {
      return false;
    }
  }

  // Ensure the summary accurately mentions the batting team's score
  const scoreToken = `${inn.runs}/${inn.wickets}`;
  if (!result.summary.includes(scoreToken)) {
    return false;
  }

  return true;
}

function parseSummaryJson(raw: string): InningsSummaryResult | null {
  try {
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as { summary?: unknown; highlights?: unknown };
    if (typeof parsed.summary !== 'string' || parsed.summary.trim().length === 0) {
      return null;
    }
    if (!Array.isArray(parsed.highlights) || parsed.highlights.length !== 3) {
      return null;
    }
    const items = parsed.highlights.map((item) => (typeof item === 'string' ? item.trim() : ''));
    if (items.some((item) => item.length === 0)) {
      return null;
    }
    return {
      summary: parsed.summary.replace(/\s+/g, ' ').trim(),
      highlights: [
        items[0].replace(/\s+/g, ' '),
        items[1].replace(/\s+/g, ' '),
        items[2].replace(/\s+/g, ' '),
      ],
    };
  } catch {
    return null;
  }
}

function mapSummaryRow(row: InningsSummaryRow): InningsSummary {
  const rawHighlights = Array.isArray(row.highlights)
    ? row.highlights.map((h) => String(h))
    : [];
  const highlights: [string, string, string] = [
    rawHighlights[0] ?? '',
    rawHighlights[1] ?? '',
    rawHighlights[2] ?? '',
  ];
  return {
    matchId: row.match_id,
    cycleId: Number(row.cycle_id),
    innings: row.innings === 2 ? 2 : 1,
    summary: row.summary,
    highlights,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
  };
}

async function buildSnapshotForCycle(
  pool: DbPool,
  matchId: string,
  pinnedCycleId?: number,
  pinnedTarget?: number | null,
): Promise<MatchStatsSnapshot> {
  const matchRes = await pool.query<MatchRow>(
    'SELECT * FROM matches WHERE id = $1',
    [matchId],
  );
  if (matchRes.rowCount === 0) {
    throw new HttpError(404, 'Match not found');
  }
  const match = matchRes.rows[0];
  const cycleId = pinnedCycleId ?? Number(match.cycle_id);

  const ballsRes = await pool.query<BallRow>(
    `
    SELECT *
    FROM balls
    WHERE match_id = $1 AND cycle_id = $2
    ORDER BY seq ASC
    `,
    [matchId, cycleId],
  );

  // Align snapshot metadata when pinned to a completed/rolling cycle
  const effectiveMatch: MatchRow = {
    ...match,
    cycle_id: cycleId,
    target: pinnedTarget !== undefined ? pinnedTarget : match.target,
  };

  return buildSnapshotFromRows(effectiveMatch, ballsRes.rows);
}

async function upsertInningsSummary(
  pool: DbPool,
  params: {
    matchId: string;
    cycleId: number;
    innings: 1 | 2;
    summary: string;
    highlights: [string, string, string];
  },
): Promise<InningsSummary> {
  const res = await pool.query<InningsSummaryRow>(
    `
    INSERT INTO innings_summaries (match_id, cycle_id, innings, summary, highlights)
    VALUES ($1, $2, $3, $4, $5::jsonb)
    ON CONFLICT (match_id, cycle_id, innings)
    DO UPDATE SET
      summary = EXCLUDED.summary,
      highlights = EXCLUDED.highlights,
      created_at = NOW()
    RETURNING match_id, cycle_id, innings, summary, highlights, created_at
    `,
    [
      params.matchId,
      params.cycleId,
      params.innings,
      params.summary,
      JSON.stringify(params.highlights),
    ],
  );
  return mapSummaryRow(res.rows[0]);
}

export async function getInningsSummaries(
  pool: DbPool,
  matchId: string,
): Promise<InningsSummary[]> {
  const matchRes = await pool.query<{ cycle_id: number }>(
    'SELECT cycle_id FROM matches WHERE id = $1',
    [matchId],
  );
  if (matchRes.rowCount === 0) {
    throw new HttpError(404, 'Match not found');
  }
  const cycleId = Number(matchRes.rows[0].cycle_id);

  const res = await pool.query<InningsSummaryRow>(
    `
    SELECT match_id, cycle_id, innings, summary, highlights, created_at
    FROM innings_summaries
    WHERE match_id = $1 AND cycle_id = $2
    ORDER BY innings ASC
    `,
    [matchId, cycleId],
  );

  return res.rows.map(mapSummaryRow);
}

export async function generateAndPublishInningsSummary(params: {
  pool: DbPool;
  eventBus: EventBus;
  aiProvider: AiProvider;
  matchId: string;
  innings: 1 | 2;
  cycleId?: number;
  target?: number | null;
  getSubscriberCount?: (matchId: string) => number;
  forceLlm?: boolean;
}): Promise<InningsSummaryResult> {
  const {
    pool,
    eventBus,
    aiProvider,
    matchId,
    innings,
    cycleId: pinnedCycleId,
    target: pinnedTarget,
    getSubscriberCount,
    forceLlm = true,
  } = params;

  const snapshot = await buildSnapshotForCycle(pool, matchId, pinnedCycleId, pinnedTarget);
  const effectiveCycleId = snapshot.match.cycleId;
  const focusedPayload = buildFocusedInningsPayload(snapshot, innings);

  let result = buildDeterministicSummary(snapshot, innings);

  const shouldCallLlm =
    forceLlm || (getSubscriberCount ? getSubscriberCount(matchId) > 0 : true);

  if (shouldCallLlm && focusedPayload.innings) {
    try {
      const raw = await aiProvider.generate({
        systemPrompt: SUMMARY_SYSTEM_PROMPT,
        userPrompt: JSON.stringify(focusedPayload),
        timeoutMs: 4000,
        temperature: 0.1,
        maxTokens: 256,
        jsonMode: true,
      });
      if (raw) {
        const parsed = parseSummaryJson(raw);
        if (parsed && isSummaryGrounded(parsed, focusedPayload)) {
          result = parsed;
        } else if (parsed) {
          console.warn(
            `[ai:summary] Rejected ungrounded LLM summary for ${matchId} cycle=${effectiveCycleId} inn=${innings}; using deterministic summary`,
          );
        }
      }
    } catch (err) {
      console.warn('[ai:summary] Falling back to deterministic summary:', err);
    }
  }

  let savedCreatedAt = new Date().toISOString();
  try {
    const saved = await upsertInningsSummary(pool, {
      matchId,
      cycleId: effectiveCycleId,
      innings,
      summary: result.summary,
      highlights: result.highlights,
    });
    savedCreatedAt = saved.createdAt;
  } catch (err) {
    console.warn('[ai:summary] Failed to persist innings summary:', err);
  }

  await eventBus.publish(matchId, {
    type: 'innings_summary',
    innings,
    cycleId: effectiveCycleId,
    summary: result.summary,
    highlights: [...result.highlights],
    createdAt: savedCreatedAt,
  });

  return result;
}
