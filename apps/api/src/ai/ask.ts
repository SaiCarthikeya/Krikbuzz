import type { MatchStatus } from '@krikbuzz/shared';
import type { DbPool } from '../db/pool.js';
import { calculateRunRate, formatOvers } from '../engine/cricket.js';
import type { BallRow, MatchRow } from '../engine/simulator.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { AiProvider } from './provider.js';

export const ASK_REFUSAL = 'I cannot answer that from the current match data.';

export const ASK_OUT_OF_SCOPE =
  'I can only answer questions about the current live match — try asking about the score, run rate, top scorer, wickets, sixes, economy, extras, or a specific over/player.';

export const ASK_MIC_CHECK_REPLY =
  'Loud and clear! I can only answer questions about the current live match — try asking "Who is the top scorer?", "Who has the most wickets?", or "What is the current run rate?"';

export const ASK_GREETING_REPLY =
  'Hey! I can only answer questions about the current live match — try asking about the score, run rate, top scorer, wickets, sixes, extras, or a specific player/over.';

const MIC_TEST_RE =
  /^(?:(?:mike?|mic(?:rophone)?)\s*(?:check|test(?:ing)?)(?:\s+(?:\d+|one|two|three))*\s*|test(?:ing)?(?:\s+(?:mic|mike|\d+|one|two|three))*|sound\s*check|check(?:ing)?\s+(?:one|1)\s+(?:two|2)|can\s+you\s+hear\s+me|is\s+(?:this|the\s+mic|the\s+mike)\s+working)[.!?]*$/i;

const GREETING_OR_HELP_RE =
  /^(?:hi|hello|hey|yo|sup|namaste|good\s+(?:morning|afternoon|evening)|how\s+are\s+you|what'?s\s+up|who\s+are\s+you|what\s+can\s+you\s+do|help(?:\s+me)?)[.!?]*$/i;

const CRICKET_OR_MATCH_FACT_RE =
  /\b(cricket|match|game|score|scoreboard|run|runs|wicket|wickets|over|overs|ball|balls|delivery|deliveries|batter|batters|batsman|batsmen|batting|bowler|bowlers|bowling|innings|inning|target|chase|chasing|required|extra|extras|wide|wides|noball|no-ball|bye|byes|legbye|leg-bye|six|sixes|four|fours|boundary|boundaries|strike\s*rate|economy|run\s*rate|rr|caught|bowled|lbw|stumped|run\s*out|partnership|powerplay|captain|umpire|toss|pitch|venue|stadium|ground|crowd|series|tournament|ipl|odi|t20|world\s*cup|team|teams|player|players|squad|ind|aus|india|australia|weather|rain|temperature|forecast|age|birthday|height|salary|kohli|sharma|jaiswal|yadav|pant|pandya|jadeja|patel|bumrah|siraj|singh|head|marsh|smith|maxwell|stoinis|david|wade|cummins|starc|zampa|hazlewood)\b/i;

const ASK_SYSTEM_PROMPT =
  "You are Krikbuzz AI, a strict yet helpful live cricket statistician. Follow these 3 rules strictly:\n" +
  "1. If the user's question can be answered from the verified MATCH_DATA JSON below, answer concisely (1-3 sentences) using ONLY numbers and facts present in MATCH_DATA. Never invent, estimate, or extrapolate any number or fact.\n" +
  "2. If the question is about cricket/this match or asks for unavailable factual details (for example: player age, weather, venue, toss, umpire, past series, future predictions, or an unbowled over) that are NOT in MATCH_DATA, reply exactly: 'I cannot answer that from the current match data.'\n" +
  "3. If the user sends general small talk, a greeting, a mic test, or an unrelated non-cricket question (e.g., jokes, coding, general trivia), reply politely in 1-2 sentences explaining that you can only answer questions about the current live match and suggest examples like top scorer, wickets, run rate, extras, or a specific player/over.";

function getConversationalReply(question: string): string | null {
  const trimmed = question.trim();
  if (MIC_TEST_RE.test(trimmed)) {
    return ASK_MIC_CHECK_REPLY;
  }
  if (GREETING_OR_HELP_RE.test(trimmed)) {
    return ASK_GREETING_REPLY;
  }
  return null;
}

export interface ExtrasBreakdown {
  wide: number;
  noball: number;
  bye: number;
  legbye: number;
  total: number;
}

export interface InningsStatsSnapshot {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: ExtrasBreakdown;
  overTotals: Array<{ over: number; runs: number }>;
}

export interface BatterStatsSnapshot {
  name: string;
  innings: 1 | 2;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
}

export interface BowlerStatsSnapshot {
  name: string;
  innings: 1 | 2;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
}

export interface MatchLeadersSnapshot {
  topScorer: BatterStatsSnapshot | null;
  topWicketTaker: BowlerStatsSnapshot | null;
  mostSixes: BatterStatsSnapshot | null;
  bestEconomy: BowlerStatsSnapshot | null;
}

export interface MatchStatsSnapshot {
  match: {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    status: MatchStatus;
    oversPerInnings: number;
    cycleId: number;
    currentInnings: 1 | 2;
    target: number | null;
  };
  innings: InningsStatsSnapshot[];
  batters: BatterStatsSnapshot[];
  bowlers: BowlerStatsSnapshot[];
  leaders: MatchLeadersSnapshot;
}

export function computeLeaders(
  batters: BatterStatsSnapshot[],
  bowlers: BowlerStatsSnapshot[],
): MatchLeadersSnapshot {
  const topScorer =
    batters.length > 0
      ? [...batters].sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced)[0]
      : null;

  const wicketTakers = bowlers.filter((b) => b.wickets > 0);
  const topWicketTaker =
    wicketTakers.length > 0
      ? [...wicketTakers].sort(
          (a, b) =>
            b.wickets - a.wickets ||
            a.runsConceded - b.runsConceded ||
            a.economy - b.economy,
        )[0]
      : bowlers.length > 0
        ? [...bowlers].sort((a, b) => a.economy - b.economy || a.runsConceded - b.runsConceded)[0]
        : null;

  const sixHitters = batters.filter((b) => b.sixes > 0);
  const mostSixes =
    sixHitters.length > 0
      ? [...sixHitters].sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)[0]
      : null;

  const economyCandidates = bowlers.filter((b) => b.legalBalls >= 1);
  const bestEconomy =
    economyCandidates.length > 0
      ? [...economyCandidates].sort(
          (a, b) => a.economy - b.economy || b.legalBalls - a.legalBalls,
        )[0]
      : null;

  return {
    topScorer,
    topWicketTaker,
    mostSixes,
    bestEconomy,
  };
}

export function buildSnapshotFromRows(
  match: MatchRow,
  balls: BallRow[],
): MatchStatsSnapshot {
  const currentInnings: 1 | 2 = match.current_innings === 2 ? 2 : 1;
  const inningsNumbers: Array<1 | 2> = [1];
  if (currentInnings === 2 || balls.some((b) => Number(b.innings) === 2)) {
    inningsNumbers.push(2);
  }

  const inningsMap = new Map<1 | 2, InningsStatsSnapshot>();
  const overTotalsMap = new Map<1 | 2, Map<number, number>>();

  for (const inn of inningsNumbers) {
    inningsMap.set(inn, {
      innings: inn,
      battingTeam: inn === 1 ? match.team_a : match.team_b,
      bowlingTeam: inn === 1 ? match.team_b : match.team_a,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      extras: { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 },
      overTotals: [],
    });
    overTotalsMap.set(inn, new Map<number, number>());
  }

  const batterMap = new Map<string, BatterStatsSnapshot>();
  const bowlerMap = new Map<string, BowlerStatsSnapshot>();

  for (const row of balls) {
    const inn: 1 | 2 = Number(row.innings) === 2 ? 2 : 1;
    const overNum = Number(row.over_num);
    const runs = Number(row.runs);
    const extraRuns = Number(row.extra_runs);
    const totalRuns = runs + extraRuns;
    const isLegal = Boolean(row.is_legal);
    const isWicket = Boolean(row.is_wicket);
    const extraType = row.extra_type ?? null;

    let innStats = inningsMap.get(inn);
    if (!innStats) {
      innStats = {
        innings: inn,
        battingTeam: inn === 1 ? match.team_a : match.team_b,
        bowlingTeam: inn === 1 ? match.team_b : match.team_a,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: 0,
        extras: { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 },
        overTotals: [],
      };
      inningsMap.set(inn, innStats);
      overTotalsMap.set(inn, new Map<number, number>());
    }

    innStats.runs += totalRuns;
    if (isWicket) innStats.wickets += 1;
    if (isLegal) innStats.legalBalls += 1;

    if (extraType && extraRuns > 0) {
      innStats.extras[extraType] += extraRuns;
      innStats.extras.total += extraRuns;
    }

    const innOvers = overTotalsMap.get(inn)!;
    innOvers.set(overNum, (innOvers.get(overNum) ?? 0) + totalRuns);

    // Batter stats
    const batterKey = `${inn}:${row.batter}`;
    let batter = batterMap.get(batterKey);
    if (!batter) {
      batter = {
        name: row.batter,
        innings: inn,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
      };
      batterMap.set(batterKey, batter);
    }
    const isBatScoringBall =
      extraType !== 'wide' && extraType !== 'bye' && extraType !== 'legbye';
    if (isBatScoringBall) {
      batter.runs += runs;
      if (runs === 4) batter.fours += 1;
      if (runs === 6) batter.sixes += 1;
    }
    if (extraType !== 'wide') {
      batter.ballsFaced += 1;
    }
    if (isWicket) {
      batter.isOut = true;
    }

    // Bowler stats
    const bowlerKey = `${inn}:${row.bowler}`;
    let bowler = bowlerMap.get(bowlerKey);
    if (!bowler) {
      bowler = {
        name: row.bowler,
        innings: inn,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        economy: 0,
      };
      bowlerMap.set(bowlerKey, bowler);
    }
    if (isLegal) bowler.legalBalls += 1;
    const chargedExtras = extraType === 'wide' || extraType === 'noball' ? extraRuns : 0;
    bowler.runsConceded += (isBatScoringBall ? runs : 0) + chargedExtras;
    if (isWicket && row.wicket_type !== 'run out') {
      bowler.wickets += 1;
    }
  }

  const innings: InningsStatsSnapshot[] = [];
  for (const innStats of inningsMap.values()) {
    innStats.overs = formatOvers(innStats.legalBalls);
    innStats.runRate = calculateRunRate(innStats.runs, innStats.legalBalls);
    const innOvers = overTotalsMap.get(innStats.innings)!;
    innStats.overTotals = [...innOvers.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([over, runs]) => ({ over, runs }));
    innings.push(innStats);
  }
  innings.sort((a, b) => a.innings - b.innings);

  const batters: BatterStatsSnapshot[] = [...batterMap.values()].map((b) => ({
    ...b,
    strikeRate: b.ballsFaced > 0 ? Number(((b.runs / b.ballsFaced) * 100).toFixed(2)) : 0,
  }));

  const bowlers: BowlerStatsSnapshot[] = [...bowlerMap.values()].map((b) => ({
    ...b,
    overs: formatOvers(b.legalBalls),
    economy: calculateRunRate(b.runsConceded, b.legalBalls),
  }));

  return {
    match: {
      id: match.id,
      title: match.title,
      teamA: match.team_a,
      teamB: match.team_b,
      status: match.status,
      oversPerInnings: Number(match.overs_per_innings),
      cycleId: Number(match.cycle_id),
      currentInnings,
      target: match.target === null ? null : Number(match.target),
    },
    innings,
    batters,
    bowlers,
    leaders: computeLeaders(batters, bowlers),
  };
}

export async function buildMatchStatsSnapshot(
  pool: DbPool,
  matchId: string,
): Promise<MatchStatsSnapshot> {
  const matchRes = await pool.query<MatchRow>(
    'SELECT * FROM matches WHERE id = $1',
    [matchId],
  );
  if (matchRes.rowCount === 0) {
    throw new HttpError(404, 'Match not found');
  }
  const match = matchRes.rows[0];

  const ballsRes = await pool.query<BallRow>(
    `
    SELECT *
    FROM balls
    WHERE match_id = $1 AND cycle_id = $2
    ORDER BY seq ASC
    `,
    [matchId, match.cycle_id],
  );

  return buildSnapshotFromRows(match, ballsRes.rows);
}

export function answerFromSnapshotFallback(
  snapshot: MatchStatsSnapshot,
  question: string,
): string {
  const q = question.toLowerCase();
  const currentInnings =
    snapshot.innings.find((i) => i.innings === snapshot.match.currentInnings) ??
    snapshot.innings[snapshot.innings.length - 1];

  if (!currentInnings) {
    return ASK_REFUSAL;
  }

  // Top scorer / most runs
  if (/\b(top\s*scorer|most\s+runs|highest\s+score|leading\s+run|best\s+batter)\b/.test(q)) {
    const top = snapshot.leaders.topScorer;
    if (!top) return 'No batter has faced a delivery in the current cycle yet.';
    return `${top.name} is the top scorer with ${top.runs} run${top.runs === 1 ? '' : 's'} off ${top.ballsFaced} ball${top.ballsFaced === 1 ? '' : 's'} (SR ${top.strikeRate.toFixed(2)}).`;
  }

  // Most wickets / top wicket taker / best bowler
  if (/\b(most\s+wickets|top\s+wicket|leading\s+wicket|wicket\s*taker|best\s+bowler)\b/.test(q)) {
    const top = snapshot.leaders.topWicketTaker;
    if (!top) return 'No bowler has bowled a delivery in the current cycle yet.';
    if (top.wickets === 0) {
      return `No wickets have fallen to bowlers yet. ${top.name} has the best economy at ${top.economy.toFixed(2)} (${top.runsConceded} runs in ${top.overs} overs).`;
    }
    return `${top.name} leads the wickets chart with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runsConceded} run${top.runsConceded === 1 ? '' : 's'} in ${top.overs} overs (Econ ${top.economy.toFixed(2)}).`;
  }

  // Most sixes
  if (/\b(most\s+sixes|sixes)\b/.test(q)) {
    const top = snapshot.leaders.mostSixes;
    if (!top) return 'No sixes have been hit in the current cycle yet.';
    return `${top.name} has hit the most sixes with ${top.sixes} six${top.sixes === 1 ? '' : 'es'} (${top.runs} runs off ${top.ballsFaced} balls).`;
  }

  // Best economy
  if (/\b(best\s+economy|economy|economical)\b/.test(q)) {
    const top = snapshot.leaders.bestEconomy;
    if (!top) return 'No bowler has completed a legal delivery in the current cycle yet.';
    return `${top.name} has the best economy rate at ${top.economy.toFixed(2)}, conceding ${top.runsConceded} runs in ${top.overs} overs.`;
  }

  // Current run rate
  if (/\b(run\s*rate|rr|scoring\s+rate)\b/.test(q)) {
    return `${currentInnings.battingTeam}'s current run rate in Innings ${currentInnings.innings} is ${currentInnings.runRate.toFixed(2)} (${currentInnings.runs}/${currentInnings.wickets} in ${currentInnings.overs} overs).`;
  }

  // Extras
  if (/\b(extra|extras|wide|wides|no\s*-?\s*ball|bye|legbye)\b/.test(q)) {
    const ex = currentInnings.extras;
    return `Innings ${currentInnings.innings} has ${ex.total} extras: ${ex.wide} wides, ${ex.noball} no-balls, ${ex.bye} byes, and ${ex.legbye} leg-byes.`;
  }

  // Specific over total
  const overMatch = q.match(/\bover\s*(\d+)\b/);
  if (overMatch) {
    const targetOver = Number.parseInt(overMatch[1], 10);
    const overEntry = currentInnings.overTotals.find((o) => o.over === targetOver);
    if (!overEntry) return ASK_REFUSAL;
    return `${currentInnings.battingTeam} scored ${overEntry.runs} run${overEntry.runs === 1 ? '' : 's'} in over ${overEntry.over} of Innings ${currentInnings.innings}.`;
  }

  // Target / required runs
  if (/\b(target|need|required|chase)\b/.test(q)) {
    if (snapshot.match.target === null) {
      return `No target has been set yet; ${currentInnings.battingTeam} is batting first in Innings 1.`;
    }
    const needed = Math.max(0, snapshot.match.target - currentInnings.runs);
    return `The target is ${snapshot.match.target}. ${currentInnings.battingTeam} needs ${needed} more run${needed === 1 ? '' : 's'} from ${Math.max(0, snapshot.match.oversPerInnings * 6 - currentInnings.legalBalls)} remaining legal balls.`;
  }

  // Current score
  if (/\b(current\s+score|total\s+score|what\s+is\s+the\s+score|score)\b/.test(q)) {
    return `${currentInnings.battingTeam} is on ${currentInnings.runs}/${currentInnings.wickets} after ${currentInnings.overs} overs (RR ${currentInnings.runRate.toFixed(2)}).`;
  }

  // Specific player lookup by last name or full name
  for (const batter of snapshot.batters) {
    const surname = batter.name.split('.').pop()?.trim().toLowerCase() ?? '';
    if (q.includes(batter.name.toLowerCase()) || (surname.length >= 4 && q.includes(surname))) {
      return `${batter.name} has scored ${batter.runs} runs off ${batter.ballsFaced} balls (${batter.fours} fours, ${batter.sixes} sixes, SR ${batter.strikeRate.toFixed(2)}) in Innings ${batter.innings}.`;
    }
  }
  for (const bowler of snapshot.bowlers) {
    const surname = bowler.name.split('.').pop()?.trim().toLowerCase() ?? '';
    if (q.includes(bowler.name.toLowerCase()) || (surname.length >= 4 && q.includes(surname))) {
      return `${bowler.name} has figures of ${bowler.wickets}/${bowler.runsConceded} in ${bowler.overs} overs (Econ ${bowler.economy.toFixed(2)}) in Innings ${bowler.innings}.`;
    }
  }

  const conversational = getConversationalReply(question);
  if (conversational) {
    return conversational;
  }

  return CRICKET_OR_MATCH_FACT_RE.test(q) ? ASK_REFUSAL : ASK_OUT_OF_SCOPE;
}

export async function askTheMatch(
  pool: DbPool,
  aiProvider: AiProvider,
  matchId: string,
  question: string,
): Promise<string> {
  const snapshot = await buildMatchStatsSnapshot(pool, matchId);

  // Instant, quota-free reply for mic checks, greetings, and help pings
  const conversational = getConversationalReply(question);
  if (conversational) {
    return conversational;
  }

  try {
    const llmAnswer = await aiProvider.generate({
      systemPrompt: ASK_SYSTEM_PROMPT,
      userPrompt: `MATCH_DATA: ${JSON.stringify(snapshot)}\n\nQUESTION: ${question}`,
      timeoutMs: 4000,
      temperature: 0.1,
      maxTokens: 180,
    });
    if (llmAnswer && llmAnswer.trim().length > 0) {
      return llmAnswer.trim();
    }
  } catch (err) {
    console.warn('[ai:ask] Falling back to deterministic answer:', err);
  }

  return answerFromSnapshotFallback(snapshot, question);
}
