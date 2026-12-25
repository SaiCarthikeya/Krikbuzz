import type { EventBus } from '../bus/index.js';
import type { DbPool } from '../db/pool.js';
import {
  buildMatchStatsSnapshot,
  computeLeaders,
  type MatchStatsSnapshot,
} from './ask.js';
import type { AiProvider } from './provider.js';

const SUMMARY_SYSTEM_PROMPT =
  'You are Krikbuzz AI, a strict cricket statistician. Given ONLY the completed innings JSON below, respond with valid JSON matching {"summary":"1 sentence overview","highlights":["highlight 1","highlight 2","highlight 3"]}. Use ONLY numbers and facts present in the JSON. Never invent stats.';

export interface InningsSummaryResult {
  summary: string;
  highlights: [string, string, string];
}

function buildDeterministicSummary(
  snapshot: MatchStatsSnapshot,
  inningsNum: 1 | 2,
): InningsSummaryResult {
  const inn = snapshot.innings.find((i) => i.innings === inningsNum);
  const innBatters = snapshot.batters.filter((b) => b.innings === inningsNum);
  const innBowlers = snapshot.bowlers.filter((b) => b.innings === inningsNum);
  const leaders = computeLeaders(innBatters, innBowlers);

  if (!inn) {
    return {
      summary: `Innings ${inningsNum} has concluded.`,
      highlights: [
        `Innings ${inningsNum} completed.`,
        'No deliveries recorded for this innings.',
        'Ready for the next stage of the match.',
      ],
    };
  }

  const targetNote =
    inningsNum === 1
      ? ` Target set for ${inn.bowlingTeam}: ${inn.runs + 1}.`
      : snapshot.match.target !== null && inn.runs >= snapshot.match.target
        ? ` ${inn.battingTeam} chased down the target of ${snapshot.match.target}!`
        : snapshot.match.target !== null
          ? ` ${inn.bowlingTeam} defended ${snapshot.match.target - 1}.`
          : '';

  const summary = `${inn.battingTeam} finished Innings ${inningsNum} at ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate.toFixed(2)}).${targetNote}`;

  const h1 = `Team total: ${inn.runs}/${inn.wickets} in ${inn.overs} overs at a run rate of ${inn.runRate.toFixed(2)} (${inn.extras.total} extras).`;
  const h2 = leaders.topScorer
    ? `Top batter: ${leaders.topScorer.name} scored ${leaders.topScorer.runs} off ${leaders.topScorer.ballsFaced} balls (${leaders.topScorer.fours} fours, ${leaders.topScorer.sixes} sixes).`
    : 'Top batter: No batting stats recorded.';
  const h3 = leaders.topWicketTaker
    ? `Top bowler: ${leaders.topWicketTaker.name} returned ${leaders.topWicketTaker.wickets}/${leaders.topWicketTaker.runsConceded} in ${leaders.topWicketTaker.overs} overs (Econ ${leaders.topWicketTaker.economy.toFixed(2)}).`
    : 'Top bowler: No bowling stats recorded.';

  return { summary, highlights: [h1, h2, h3] };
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
    if (!Array.isArray(parsed.highlights) || parsed.highlights.length < 3) {
      return null;
    }
    const items = parsed.highlights
      .slice(0, 3)
      .map((item) => (typeof item === 'string' ? item.trim() : ''));
    if (items.some((item) => item.length === 0)) {
      return null;
    }
    return {
      summary: parsed.summary.trim(),
      highlights: [items[0], items[1], items[2]],
    };
  } catch {
    return null;
  }
}

export async function generateAndPublishInningsSummary(params: {
  pool: DbPool;
  eventBus: EventBus;
  aiProvider: AiProvider;
  matchId: string;
  innings: 1 | 2;
}): Promise<InningsSummaryResult> {
  const { pool, eventBus, aiProvider, matchId, innings } = params;
  const snapshot = await buildMatchStatsSnapshot(pool, matchId);
  const inn = snapshot.innings.find((i) => i.innings === innings);
  const innBatters = snapshot.batters.filter((b) => b.innings === innings);
  const innBowlers = snapshot.bowlers.filter((b) => b.innings === innings);
  const focusedPayload = {
    match: snapshot.match,
    innings: inn ?? null,
    batters: innBatters,
    bowlers: innBowlers,
    leaders: computeLeaders(innBatters, innBowlers),
  };

  let result = buildDeterministicSummary(snapshot, innings);

  try {
    const raw = await aiProvider.generate({
      systemPrompt: SUMMARY_SYSTEM_PROMPT,
      userPrompt: JSON.stringify(focusedPayload),
      timeoutMs: 4000,
      temperature: 0.2,
      maxTokens: 256,
      jsonMode: true,
    });
    if (raw) {
      const parsed = parseSummaryJson(raw);
      if (parsed) {
        result = parsed;
      }
    }
  } catch (err) {
    console.warn('[ai:summary] Falling back to deterministic summary:', err);
  }

  await eventBus.publish(matchId, {
    type: 'innings_summary',
    innings,
    summary: result.summary,
    highlights: [...result.highlights],
  });

  return result;
}
