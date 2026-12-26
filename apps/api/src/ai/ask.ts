import type { MatchStatus } from '@krikbuzz/shared';
import type { DbPool } from '../db/pool.js';
import {
  calculateRunRate,
  deriveCreaseState,
  formatOvers,
  getBowlingOrder,
  getTeamName,
  TEAM_SQUADS,
} from '../engine/cricket.js';
import type { BallRow, MatchRow } from '../engine/simulator.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { AiProvider } from './provider.js';

export const ASK_REFUSAL = 'I cannot answer that from the current match data.';

export const ASK_OUT_OF_SCOPE =
  'Only this live match is covered here — ask about the teams, players, score, run rate, top scorer, wickets, extras, or a specific player.';

export const ASK_MIC_CHECK_REPLY =
  'Loud and clear! Try asking "Which teams are playing?", "Who are the players?", "Who is the top scorer?", or "What is the current run rate?"';

export const ASK_GREETING_REPLY =
  'Hey! Ask anything about this live match — teams, players, score, run rate, top scorer, wickets, extras, or a specific player.';

const MIC_TEST_RE =
  /^(?:(?:mike?|mic(?:rophone)?)\s*(?:check|test(?:ing)?)(?:\s+(?:\d+|one|two|three))*\s*|test(?:ing)?(?:\s+(?:mic|mike|\d+|one|two|three))*|sound\s*check|check(?:ing)?\s+(?:one|1)\s+(?:two|2)|can\s+you\s+hear\s+me|is\s+(?:this|the\s+mic|the\s+mike)\s+working)[.!?]*$/i;

const GREETING_OR_HELP_RE =
  /^(?:hi|hello|hey|yo|sup|namaste|good\s+(?:morning|afternoon|evening)|how\s+are\s+you|what'?s\s+up|who\s+are\s+you|what\s+can\s+you\s+do|help(?:\s+me)?)[.!?]*$/i;

const UNAVAILABLE_FACT_RE =
  /\b(age|birthday|born|height|weight|wife|husband|married|family|salary|net\s+worth|weather|rain|temperature|forecast|humidity|wind|pitch|venue|stadium|ground|city|crowd|attendance|umpire|umpires|referee|toss|captain|vice\s+captain|coach|past\s+series|previous\s+match|last\s+match|head\s+to\s+head|h2h|predict|prediction|predictions|odds|who\s+will\s+win|who\s+is\s+going\s+to\s+win|career|ranking|rankings|injury|injured|commentator|broadcast|channel|stream|world\s+cup|ipl|odi|test\s+match)\b/i;

const WILL_WIN_RE = /\bwill\b.*\bwin\b/i;

const GENERIC_CRICKET_TOKENS = new Set([
  'cricket', 'match', 'game', 'score', 'scoreboard', 'run', 'wicket', 'over',
  'ball', 'batter', 'batting', 'bowler', 'bowling', 'inning', 'target', 'chase',
  'chasing', 'required', 'need', 'extra', 'wide', 'noball', 'bye', 'legbye',
  'six', 'four', 'boundary', 'strike', 'strike_rate', 'economy', 'economical',
  'runrate', 'rr', 'rrr', 'caught', 'bowled', 'lbw', 'stumped', 'out',
  'partnership', 'powerplay', 't20', 'team', 'member', 'player', 'play',
  'squad', 'lineup', 'roster', 'xi', 'status', 'format', 'result', 'winner',
  'won', 'dismissal', 'dot', 'figure', 'stat', 'card', 'total', 'left',
  'remaining', 'vs', 'versus',
]);

const TITLE_STOP_WORDS = new Set([
  'vs', 'v', 'live', 'demo', 'the', 'and', 'of', 'in', 'at', 'match', 'game',
]);

const TOKEN_ALIASES: Record<string, string> = {
  batsman: 'batter',
  batsmen: 'batter',
  batters: 'batter',
  bowlers: 'bowler',
  players: 'player',
  members: 'member',
  teams: 'team',
  sides: 'team',
  side: 'team',
  squads: 'squad',
  lineups: 'lineup',
  rosters: 'roster',
  playing: 'play',
  plays: 'play',
  played: 'play',
  runs: 'run',
  wickets: 'wicket',
  overs: 'over',
  balls: 'ball',
  deliveries: 'ball',
  delivery: 'ball',
  innings: 'inning',
  extras: 'extra',
  wides: 'wide',
  byes: 'bye',
  legbyes: 'legbye',
  sixes: 'six',
  fours: 'four',
  boundaries: 'boundary',
  dots: 'dot',
  dismissals: 'dismissal',
  stats: 'stat',
  figures: 'figure',
  batted: 'bat',
  bowled: 'bowl',
  needed: 'need',
  needs: 'need',
  remain: 'remaining',
  scores: 'score',
  scored: 'score',
  scoring: 'score',
  scorer: 'scorer',
  highest: 'top',
  leading: 'top',
  most: 'top',
  best: 'top',
  latest: 'last',
  previous: 'last',
  recent: 'last',
  whos: 'who',
  whats: 'what',
  first: '1st',
  second: '2nd',
  one: '1',
  two: '2',
};

const ASK_SYSTEM_PROMPT =
  "You are Krikbuzz AI, a friendly, strict live-match assistant. Answer naturally and concisely (1-4 sentences) using ONLY the verified MATCH_DATA JSON below. Follow these rules:\n" +
  "1. Every fact, team, player name, and number you state MUST come directly from MATCH_DATA — never invent, estimate, or extrapolate outside it.\n" +
  "2. You CAN answer anything supported by MATCH_DATA: which teams are playing, match title/status/format, full squads/team members/playing XI, who is currently batting/bowling or at the crease, scores and innings breakdowns, run rate, required run rate, target, overs/balls left, player stats (including whether a squad member has batted/bowled yet), leaders, dismissals/fall of wickets, recent/last balls, extras, dot balls, boundaries, and match result.\n" +
  "3. If a question asks for external or unavailable facts NOT in MATCH_DATA (for example: player age, weather, venue, toss, captain, umpire, past series, future predictions, or an unbowled over), reply exactly: 'I cannot answer that from the current match data.'\n" +
  "4. If the user sends small talk, a greeting, a mic test, or an unrelated non-cricket question, reply warmly in 1-2 short sentences saying you only cover this live match and suggest asking about the teams, players, score, top scorer, wickets, or run rate.";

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

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPlayerName(query: string, playerName: string): boolean {
  const lowerQuery = query.toLowerCase();
  const full = playerName.toLowerCase();
  if (lowerQuery.includes(full)) {
    return true;
  }
  const surname = playerName.split('.').pop()?.trim().toLowerCase() ?? '';
  if (surname.length < 4) {
    return false;
  }
  return new RegExp(`\\b${escapeRegExp(surname)}\\b`, 'i').test(lowerQuery);
}

function resolveTeamLabel(snapshot: MatchStatsSnapshot, code: string): string {
  const upper = code.toUpperCase();
  const full =
    upper === snapshot.match.teamA.toUpperCase()
      ? snapshot.match.teamAName ?? getTeamName(code)
      : upper === snapshot.match.teamB.toUpperCase()
        ? snapshot.match.teamBName ?? getTeamName(code)
        : getTeamName(code);
  return full && full.toUpperCase() !== upper ? `${full} (${code})` : code;
}

function mentionsTeam(query: string, code: string, fullName: string): boolean {
  const codeRe = new RegExp(`\\b${escapeRegExp(code)}\\b`, 'i');
  const nameRe = new RegExp(`\\b${escapeRegExp(fullName)}\\b`, 'i');
  return codeRe.test(query) || (fullName !== code && nameRe.test(query));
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
  fours?: number;
  sixes?: number;
  dotBalls?: number;
}

export interface BatterStatsSnapshot {
  name: string;
  team?: string;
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
  team?: string;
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

export interface MatchCurrentStateSnapshot {
  battingTeam: string;
  battingTeamName: string;
  bowlingTeam: string;
  bowlingTeamName: string;
  striker: string | null;
  nonStriker: string | null;
  currentBowler: string | null;
  ballsRemaining: number;
  oversRemaining: string;
  runsNeeded: number | null;
  requiredRunRate: number | null;
}

export interface DismissalSnapshot {
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  wicketType: string;
  score: string;
}

export interface RecentBallSnapshot {
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  extraRuns: number;
  extraType: BallRow['extra_type'];
  isWicket: boolean;
  wicketType: string | null;
  score: string;
}

export interface MatchResultSnapshot {
  winner: string | null;
  winnerName: string | null;
  outcome: 'chase_win' | 'defend_win' | 'tie';
  summary: string;
}

export interface MatchStatsSnapshot {
  match: {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    teamAName?: string;
    teamBName?: string;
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
  squads?: Record<string, string[]>;
  currentState?: MatchCurrentStateSnapshot;
  dismissals?: DismissalSnapshot[];
  recentBalls?: RecentBallSnapshot[];
  result?: MatchResultSnapshot | null;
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

function buildMatchResult(
  match: MatchRow,
  innings: InningsStatsSnapshot[],
  teamAName: string,
  teamBName: string,
): MatchResultSnapshot | null {
  if (match.status !== 'completed' || match.target === null) {
    return null;
  }
  const inn2 = innings.find((i) => i.innings === 2);
  if (!inn2) {
    return null;
  }

  const target = Number(match.target);
  const firstInningsScore = target - 1;
  const totalBalls = Number(match.overs_per_innings) * 6;
  const ballsRemaining = Math.max(0, totalBalls - inn2.legalBalls);
  const wicketsRemaining = Math.max(0, 10 - inn2.wickets);
  const nameFor = (code: string) =>
    code === match.team_a ? teamAName : code === match.team_b ? teamBName : getTeamName(code);

  if (inn2.runs >= target) {
    const winnerName = nameFor(inn2.battingTeam);
    const ballsClause =
      ballsRemaining > 0 ? ` with ${ballsRemaining} ${pluralize(ballsRemaining, 'ball')} left` : '';
    return {
      winner: inn2.battingTeam,
      winnerName,
      outcome: 'chase_win',
      summary: `${winnerName} (${inn2.battingTeam}) won by ${wicketsRemaining} ${pluralize(wicketsRemaining, 'wicket')}${ballsClause}, chasing ${target}.`,
    };
  }

  if (inn2.runs === firstInningsScore) {
    return {
      winner: null,
      winnerName: null,
      outcome: 'tie',
      summary: `Match tied at ${inn2.runs} runs apiece.`,
    };
  }

  const margin = firstInningsScore - inn2.runs;
  const winnerName = nameFor(inn2.bowlingTeam);
  return {
    winner: inn2.bowlingTeam,
    winnerName,
    outcome: 'defend_win',
    summary: `${winnerName} (${inn2.bowlingTeam}) won by ${margin} ${pluralize(margin, 'run')}, defending ${firstInningsScore}.`,
  };
}

export function buildSnapshotFromRows(
  match: MatchRow,
  balls: BallRow[],
): MatchStatsSnapshot {
  const currentInnings: 1 | 2 = match.current_innings === 2 ? 2 : 1;
  const teamAName = getTeamName(match.team_a);
  const teamBName = getTeamName(match.team_b);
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
      fours: 0,
      sixes: 0,
      dotBalls: 0,
    });
    overTotalsMap.set(inn, new Map<number, number>());
  }

  const batterMap = new Map<string, BatterStatsSnapshot>();
  const bowlerMap = new Map<string, BowlerStatsSnapshot>();
  const dismissals: DismissalSnapshot[] = [];

  for (const row of balls) {
    const inn: 1 | 2 = Number(row.innings) === 2 ? 2 : 1;
    const battingTeam = inn === 1 ? match.team_a : match.team_b;
    const bowlingTeam = inn === 1 ? match.team_b : match.team_a;
    const overNum = Number(row.over_num);
    const ballInOver = Number(row.ball_in_over);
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
        battingTeam,
        bowlingTeam,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: 0,
        extras: { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 },
        overTotals: [],
        fours: 0,
        sixes: 0,
        dotBalls: 0,
      };
      inningsMap.set(inn, innStats);
      overTotalsMap.set(inn, new Map<number, number>());
    }

    innStats.runs += totalRuns;
    if (isWicket) {
      innStats.wickets += 1;
      dismissals.push({
        innings: inn,
        over: overNum,
        ballInOver,
        batter: row.batter,
        bowler: row.bowler,
        wicketType: row.wicket_type ?? 'out',
        score: `${row.score_runs}/${row.score_wickets}`,
      });
    }
    if (isLegal) {
      innStats.legalBalls += 1;
      if (totalRuns === 0 && !isWicket) {
        innStats.dotBalls = (innStats.dotBalls ?? 0) + 1;
      }
    }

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
        team: battingTeam,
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
      if (runs === 4) {
        batter.fours += 1;
        innStats.fours = (innStats.fours ?? 0) + 1;
      }
      if (runs === 6) {
        batter.sixes += 1;
        innStats.sixes = (innStats.sixes ?? 0) + 1;
      }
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
        team: bowlingTeam,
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

  // Build team squads strictly from known TEAM_SQUADS or players observed in this match
  const buildObservedSquad = (teamCode: string): string[] => {
    const known = TEAM_SQUADS[teamCode];
    if (known) return [...known];
    const seen = new Set<string>();
    for (const b of batters) {
      if (b.team === teamCode) seen.add(b.name);
    }
    for (const bw of bowlers) {
      if (bw.team === teamCode) seen.add(bw.name);
    }
    return [...seen];
  };

  const squads: Record<string, string[]> = {
    [match.team_a]: buildObservedSquad(match.team_a),
    [match.team_b]: buildObservedSquad(match.team_b),
  };

  // Current live match state (crease, bowler, remaining balls, required run rate)
  const currentInnStats =
    innings.find((i) => i.innings === currentInnings) ?? innings[innings.length - 1];
  const currentBattingTeam = currentInnStats?.battingTeam ?? (currentInnings === 1 ? match.team_a : match.team_b);
  const currentBowlingTeam = currentInnStats?.bowlingTeam ?? (currentInnings === 1 ? match.team_b : match.team_a);
  const totalBallsPerInnings = Number(match.overs_per_innings) * 6;
  const ballsRemaining = Math.max(0, totalBallsPerInnings - (currentInnStats?.legalBalls ?? 0));
  const targetNum = match.target === null ? null : Number(match.target);
  const runsNeeded =
    currentInnings === 2 && targetNum !== null
      ? Math.max(0, targetNum - (currentInnStats?.runs ?? 0))
      : null;
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining > 0
      ? calculateRunRate(runsNeeded, ballsRemaining)
      : null;

  let striker: string | null = null;
  let nonStriker: string | null = null;
  let currentBowler: string | null = null;

  if (match.status === 'live') {
    const knownBatters = TEAM_SQUADS[currentBattingTeam];
    if (knownBatters && knownBatters.length > 0) {
      const currentInnBalls = balls.filter((b) => (Number(b.innings) === 2 ? 2 : 1) === currentInnings);
      const crease = deriveCreaseState(currentInnBalls);
      striker = knownBatters[Math.min(crease.strikerIdx, knownBatters.length - 1)] ?? null;
      nonStriker = knownBatters[Math.min(crease.nonStrikerIdx, knownBatters.length - 1)] ?? null;
    } else {
      const notOut = batters.filter((b) => b.innings === currentInnings && !b.isOut);
      striker = notOut[0]?.name ?? null;
      nonStriker = notOut[1]?.name ?? null;
    }

    if (TEAM_SQUADS[currentBowlingTeam]) {
      const bowlingOrder = getBowlingOrder(currentBowlingTeam);
      const nextOver = Math.floor((currentInnStats?.legalBalls ?? 0) / 6) + 1;
      currentBowler = bowlingOrder[(nextOver - 1) % bowlingOrder.length] ?? null;
    } else {
      const lastInnBall = [...balls].reverse().find((b) => (Number(b.innings) === 2 ? 2 : 1) === currentInnings);
      currentBowler = lastInnBall?.bowler ?? null;
    }
  }

  const currentState: MatchCurrentStateSnapshot = {
    battingTeam: currentBattingTeam,
    battingTeamName: currentBattingTeam === match.team_a ? teamAName : teamBName,
    bowlingTeam: currentBowlingTeam,
    bowlingTeamName: currentBowlingTeam === match.team_a ? teamAName : teamBName,
    striker,
    nonStriker,
    currentBowler,
    ballsRemaining,
    oversRemaining: formatOvers(ballsRemaining),
    runsNeeded,
    requiredRunRate,
  };

  const recentBalls: RecentBallSnapshot[] = balls.slice(-6).map((row) => ({
    innings: Number(row.innings) === 2 ? 2 : 1,
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    batter: row.batter,
    bowler: row.bowler,
    runs: Number(row.runs),
    extraRuns: Number(row.extra_runs),
    extraType: row.extra_type ?? null,
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type ?? null,
    score: `${row.score_runs}/${row.score_wickets}`,
  }));

  return {
    match: {
      id: match.id,
      title: match.title,
      teamA: match.team_a,
      teamB: match.team_b,
      teamAName,
      teamBName,
      status: match.status,
      oversPerInnings: Number(match.overs_per_innings),
      cycleId: Number(match.cycle_id),
      currentInnings,
      target: targetNum,
    },
    innings,
    batters,
    bowlers,
    leaders: computeLeaders(batters, bowlers),
    squads,
    currentState,
    dismissals,
    recentBalls,
    result: buildMatchResult(match, innings, teamAName, teamBName),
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

function describeBall(ball: RecentBallSnapshot): string {
  const overLabel = `${Math.max(0, ball.over - 1)}.${ball.ballInOver}`;
  if (ball.isWicket) {
    return `${overLabel}: WICKET! ${ball.batter} ${ball.wicketType ?? 'out'} b ${ball.bowler} (${ball.score})`;
  }
  if (ball.extraType) {
    const extraLabel =
      ball.runs > 0
        ? `${ball.extraType} + ${ball.runs} run${ball.runs === 1 ? '' : 's'}`
        : `${ball.extraType} (${ball.extraRuns} extra${ball.extraRuns === 1 ? '' : 's'})`;
    return `${overLabel}: ${ball.bowler} to ${ball.batter}, ${extraLabel} (${ball.score})`;
  }
  const outcome =
    ball.runs === 0
      ? 'dot ball'
      : ball.runs === 4
        ? 'FOUR'
        : ball.runs === 6
          ? 'SIX'
          : `${ball.runs} run${ball.runs === 1 ? '' : 's'}`;
  return `${overLabel}: ${ball.batter} hit ${outcome} off ${ball.bowler} (${ball.score})`;
}

function tokenizeQuestion(raw: string): { normalized: string; tokens: Set<string> } {
  const normalized = raw
    .toLowerCase()
    .replace(/\brun\s*-?\s*rate\b/g, 'runrate')
    .replace(/\bno\s*-?\s*ball\b/g, 'noball')
    .replace(/\bleg\s*-?\s*bye\b/g, 'legbye')
    .replace(/\bline\s*-?\s*up\b/g, 'lineup')
    .replace(/\bwicket\s*-?\s*taker\b/g, 'wickettaker')
    .replace(/\bstrike\s*-?\s*rate\b/g, 'strikerate')
    .replace(/'s\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = new Set<string>();
  for (const part of normalized.split(' ')) {
    if (!part) continue;
    tokens.add(TOKEN_ALIASES[part] ?? part);
  }
  return { normalized, tokens };
}

function hasAny(tokens: Set<string>, candidates: string[]): boolean {
  return candidates.some((c) => tokens.has(c));
}

function collectTeamNames(snapshot: MatchStatsSnapshot): Array<{ code: string; fullName: string }> {
  return [
    { code: snapshot.match.teamA, fullName: snapshot.match.teamAName ?? getTeamName(snapshot.match.teamA) },
    { code: snapshot.match.teamB, fullName: snapshot.match.teamBName ?? getTeamName(snapshot.match.teamB) },
  ];
}

function collectAllRosterNames(snapshot: MatchStatsSnapshot): Map<string, string> {
  // playerName -> teamCode
  const map = new Map<string, string>();
  for (const [teamCode, roster] of Object.entries(snapshot.squads ?? {})) {
    for (const name of roster) {
      map.set(name, teamCode);
    }
  }
  for (const b of snapshot.batters) {
    if (!map.has(b.name) && b.team) map.set(b.name, b.team);
  }
  for (const bw of snapshot.bowlers) {
    if (!map.has(bw.name) && bw.team) map.set(bw.name, bw.team);
  }
  return map;
}

interface FallbackContext {
  question: string;
  q: string;
  normalized: string;
  tokens: Set<string>;
  snapshot: MatchStatsSnapshot;
  currentInnings: InningsStatsSnapshot;
  teamALabel: string;
  teamBLabel: string;
  mentionedTeams: string[];
  mentionedPlayers: string[];
  rosterTeams: Map<string, string>;
  overNumber: number | null;
  inningsNumber: 1 | 2 | null;
}

interface FallbackIntent {
  id: string;
  score: (ctx: FallbackContext) => number;
  render: (ctx: FallbackContext) => string;
}

function isMatchRelated(ctx: FallbackContext): boolean {
  if (ctx.mentionedTeams.length > 0 || ctx.mentionedPlayers.length > 0) {
    return true;
  }
  if (ctx.overNumber !== null || ctx.inningsNumber !== null) {
    return true;
  }
  for (const token of ctx.tokens) {
    if (GENERIC_CRICKET_TOKENS.has(token)) {
      return true;
    }
  }
  const titleWords = ctx.snapshot.match.title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !TITLE_STOP_WORDS.has(w));
  return titleWords.some((w) => ctx.tokens.has(w));
}

function buildFallbackIntents(): FallbackIntent[] {
  return [
    {
      id: 'top_scorer',
      score: (c) => {
        if (c.tokens.has('scorer')) return 95;
        if (c.tokens.has('top') && hasAny(c.tokens, ['run', 'batter', 'score'])) return 90;
        return 0;
      },
      render: ({ snapshot }) => {
        const top = snapshot.leaders.topScorer;
        if (!top) return 'No batter has faced a delivery in the current cycle yet.';
        return `${top.name} is the top scorer with ${top.runs} ${pluralize(top.runs, 'run')} off ${top.ballsFaced} ${pluralize(top.ballsFaced, 'ball')} (SR ${top.strikeRate.toFixed(2)}).`;
      },
    },
    {
      id: 'top_wicket_taker',
      score: (c) => {
        if (c.tokens.has('wickettaker')) return 95;
        if (c.tokens.has('top') && hasAny(c.tokens, ['wicket', 'bowler'])) return 90;
        return 0;
      },
      render: ({ snapshot }) => {
        const top = snapshot.leaders.topWicketTaker;
        if (!top) return 'No bowler has bowled a delivery in the current cycle yet.';
        if (top.wickets === 0) {
          return `No wickets have fallen to bowlers yet. ${top.name} has the best economy at ${top.economy.toFixed(2)} (${top.runsConceded} runs in ${top.overs} overs).`;
        }
        return `${top.name} leads the wickets chart with ${top.wickets} ${pluralize(top.wickets, 'wicket')} for ${top.runsConceded} ${pluralize(top.runsConceded, 'run')} in ${top.overs} overs (Econ ${top.economy.toFixed(2)}).`;
      },
    },
    {
      id: 'most_sixes',
      score: (c) => (c.tokens.has('six') ? (c.tokens.has('top') ? 92 : 70) : 0),
      render: ({ snapshot }) => {
        const top = snapshot.leaders.mostSixes;
        if (!top) return 'No sixes have been hit in the current cycle yet.';
        return `${top.name} has hit the most sixes with ${top.sixes} ${pluralize(top.sixes, 'six', 'sixes')} (${top.runs} runs off ${top.ballsFaced} balls).`;
      },
    },
    {
      id: 'fours_boundaries',
      score: (c) => (hasAny(c.tokens, ['four', 'boundary']) ? (c.tokens.has('top') ? 88 : 68) : 0),
      render: ({ snapshot, currentInnings, tokens }) => {
        const topFour = [...snapshot.batters]
          .filter((b) => b.fours > 0)
          .sort((a, b) => b.fours - a.fours || b.runs - a.runs)[0];
        const totalFours =
          currentInnings.fours ??
          snapshot.batters
            .filter((b) => b.innings === currentInnings.innings)
            .reduce((s, b) => s + b.fours, 0);
        const totalSixes =
          currentInnings.sixes ??
          snapshot.batters
            .filter((b) => b.innings === currentInnings.innings)
            .reduce((s, b) => s + b.sixes, 0);
        if (tokens.has('top') && tokens.has('four')) {
          if (!topFour) return 'No fours have been hit in the current cycle yet.';
          return `${topFour.name} has hit the most fours with ${topFour.fours} ${pluralize(topFour.fours, 'four')} (${topFour.runs} runs off ${topFour.ballsFaced} balls).`;
        }
        if (tokens.has('boundary')) {
          return `Innings ${currentInnings.innings} has ${totalFours} ${pluralize(totalFours, 'four')} and ${totalSixes} ${pluralize(totalSixes, 'six', 'sixes')} so far.`;
        }
        return `Innings ${currentInnings.innings} has ${totalFours} ${pluralize(totalFours, 'four')} so far${topFour ? `, led by ${topFour.name} (${topFour.fours})` : ''}.`;
      },
    },
    {
      id: 'dot_balls',
      score: (c) => (c.tokens.has('dot') ? 75 : 0),
      render: ({ currentInnings }) => {
        const dots = currentInnings.dotBalls ?? 0;
        return `There have been ${dots} dot ${pluralize(dots, 'ball')} in Innings ${currentInnings.innings} (${currentInnings.overs} overs bowled).`;
      },
    },
    {
      id: 'best_economy',
      score: (c) => (hasAny(c.tokens, ['economy', 'economical']) ? 88 : 0),
      render: ({ snapshot }) => {
        const top = snapshot.leaders.bestEconomy;
        if (!top) return 'No bowler has completed a legal delivery in the current cycle yet.';
        return `${top.name} has the best economy rate at ${top.economy.toFixed(2)}, conceding ${top.runsConceded} runs in ${top.overs} overs.`;
      },
    },
    {
      id: 'required_run_rate',
      score: (c) =>
        c.tokens.has('rrr') || (c.tokens.has('required') && c.tokens.has('runrate')) ? 92 : 0,
      render: ({ snapshot, currentInnings }) => {
        if (snapshot.match.target === null) {
          return `No target has been set yet; ${currentInnings.battingTeam} is batting first in Innings 1 (current RR ${currentInnings.runRate.toFixed(2)}).`;
        }
        const state = snapshot.currentState;
        const needed = state?.runsNeeded ?? Math.max(0, snapshot.match.target - currentInnings.runs);
        const ballsLeft =
          state?.ballsRemaining ??
          Math.max(0, snapshot.match.oversPerInnings * 6 - currentInnings.legalBalls);
        if (needed === 0) {
          return `${currentInnings.battingTeam} has already reached the target of ${snapshot.match.target}.`;
        }
        const rrr = state?.requiredRunRate ?? (ballsLeft > 0 ? calculateRunRate(needed, ballsLeft) : 0);
        return `The required run rate for ${currentInnings.battingTeam} is ${rrr.toFixed(2)} (${needed} ${pluralize(needed, 'run')} needed from ${ballsLeft} ${pluralize(ballsLeft, 'ball')}).`;
      },
    },
    {
      id: 'run_rate',
      score: (c) => (hasAny(c.tokens, ['runrate', 'rr']) || c.normalized.includes('scoring rate') ? 85 : 0),
      render: ({ currentInnings }) =>
        `${currentInnings.battingTeam}'s current run rate in Innings ${currentInnings.innings} is ${currentInnings.runRate.toFixed(2)} (${currentInnings.runs}/${currentInnings.wickets} in ${currentInnings.overs} overs).`,
    },
    {
      id: 'extras',
      score: (c) => (hasAny(c.tokens, ['extra', 'wide', 'noball', 'bye', 'legbye']) ? 84 : 0),
      render: ({ currentInnings }) => {
        const ex = currentInnings.extras;
        return `Innings ${currentInnings.innings} has ${ex.total} extras: ${ex.wide} wides, ${ex.noball} no-balls, ${ex.bye} byes, and ${ex.legbye} leg-byes.`;
      },
    },
    {
      id: 'specific_over',
      score: (c) => (c.overNumber !== null ? 94 : 0),
      render: ({ currentInnings, overNumber }) => {
        const overEntry = currentInnings.overTotals.find((o) => o.over === overNumber);
        if (!overEntry) return ASK_REFUSAL;
        return `${currentInnings.battingTeam} scored ${overEntry.runs} ${pluralize(overEntry.runs, 'run')} in over ${overEntry.over} of Innings ${currentInnings.innings}.`;
      },
    },
    {
      id: 'target',
      score: (c) => (hasAny(c.tokens, ['target', 'need', 'required', 'chase', 'chasing']) ? 80 : 0),
      render: ({ snapshot, currentInnings }) => {
        if (snapshot.match.target === null) {
          return `No target has been set yet; ${currentInnings.battingTeam} is batting first in Innings 1.`;
        }
        const state = snapshot.currentState;
        const needed = state?.runsNeeded ?? Math.max(0, snapshot.match.target - currentInnings.runs);
        const ballsLeft =
          state?.ballsRemaining ??
          Math.max(0, snapshot.match.oversPerInnings * 6 - currentInnings.legalBalls);
        const rrrSuffix =
          needed > 0 && ballsLeft > 0
            ? ` (RRR ${calculateRunRate(needed, ballsLeft).toFixed(2)})`
            : '';
        return `The target is ${snapshot.match.target}. ${currentInnings.battingTeam} needs ${needed} more ${pluralize(needed, 'run')} from ${ballsLeft} remaining legal ${pluralize(ballsLeft, 'ball')}${rrrSuffix}.`;
      },
    },
    {
      id: 'result',
      score: (c) => {
        if (hasAny(c.tokens, ['winner', 'won', 'result'])) return 86;
        if (c.tokens.has('match') && c.tokens.has('over') && c.overNumber === null) return 75;
        return 0;
      },
      render: ({ snapshot, currentInnings }) => {
        if (snapshot.result) return snapshot.result.summary;
        if (snapshot.match.status === 'innings_break') {
          return `The match is currently at the innings break. ${snapshot.match.teamB} needs ${snapshot.match.target ?? 0} runs to win in ${snapshot.match.oversPerInnings} overs.`;
        }
        const targetNote = snapshot.match.target !== null ? `, chasing ${snapshot.match.target}` : '';
        return `The match is still live in Innings ${currentInnings.innings}: ${currentInnings.battingTeam} is ${currentInnings.runs}/${currentInnings.wickets} after ${currentInnings.overs} overs${targetNote}.`;
      },
    },
    {
      id: 'dismissals',
      score: (c) => {
        if (c.mentionedPlayers.length > 0) return 0;
        if (c.tokens.has('dismissal') || c.normalized.includes('fall of wicket')) return 86;
        if (c.tokens.has('out') && hasAny(c.tokens, ['who', 'got', 'list'])) return 84;
        if (c.tokens.has('wicket') && hasAny(c.tokens, ['last', 'fallen', 'many', 'how'])) return 82;
        return 0;
      },
      render: ({ snapshot, currentInnings, tokens }) => {
        const dismissals = snapshot.dismissals ?? [];
        if (tokens.has('how') && tokens.has('many') && tokens.has('wicket')) {
          return `${currentInnings.wickets} ${pluralize(currentInnings.wickets, 'wicket')} ${currentInnings.wickets === 1 ? 'has' : 'have'} fallen in Innings ${currentInnings.innings} (${currentInnings.battingTeam} ${currentInnings.runs}/${currentInnings.wickets} in ${currentInnings.overs} overs).`;
        }
        if (dismissals.length === 0) return 'No wickets have fallen yet in the current cycle.';
        if (tokens.has('last')) {
          const last = dismissals[dismissals.length - 1];
          return `Last wicket: ${last.batter} (${last.wicketType}, b ${last.bowler}) at ${last.score} in over ${Math.max(0, last.over - 1)}.${last.ballInOver} of Innings ${last.innings}.`;
        }
        const formatted = dismissals.map(
          (d) => `${d.batter} (${d.wicketType}, b ${d.bowler}, ${d.score})`,
        );
        return `Fall of wickets: ${formatted.join('; ')}.`;
      },
    },
    {
      id: 'last_ball',
      score: (c) => {
        if (c.normalized.includes('just happened')) return 88;
        if (c.tokens.has('last') && c.tokens.has('ball')) return 88;
        return 0;
      },
      render: ({ snapshot, q }) => {
        const recentBalls = snapshot.recentBalls ?? [];
        if (recentBalls.length === 0) return 'No deliveries have been bowled in the current cycle yet.';
        if (/\brecent\b/.test(q)) {
          const slice = recentBalls.slice(-3).map(describeBall);
          return `Last ${slice.length} ${pluralize(slice.length, 'ball')}: ${slice.join(' | ')}.`;
        }
        return `Last ball: ${describeBall(recentBalls[recentBalls.length - 1])}.`;
      },
    },
    {
      id: 'innings_score',
      score: (c) => (c.inningsNumber !== null ? 72 : 0),
      render: ({ snapshot, inningsNumber }) => {
        const targetInn = snapshot.innings.find((i) => i.innings === inningsNumber);
        if (!targetInn) {
          return inningsNumber === 2 ? 'Innings 2 has not started yet.' : ASK_REFUSAL;
        }
        const label = resolveTeamLabel(snapshot, targetInn.battingTeam);
        if (inningsNumber === 1) {
          return `Innings 1: ${label} scored ${targetInn.runs}/${targetInn.wickets} in ${targetInn.overs} overs (RR ${targetInn.runRate.toFixed(2)}, ${targetInn.extras.total} extras).`;
        }
        const targetNote = snapshot.match.target !== null ? ` chasing ${snapshot.match.target}` : '';
        return `Innings 2: ${label} is ${targetInn.runs}/${targetInn.wickets} in ${targetInn.overs} overs${targetNote} (RR ${targetInn.runRate.toFixed(2)}).`;
      },
    },
    {
      id: 'batting_now',
      score: (c) => {
        if (c.mentionedPlayers.length > 0) return 0;
        if (hasAny(c.tokens, ['strike', 'crease'])) return 82;
        if (c.tokens.has('batting') && hasAny(c.tokens, ['who', 'which', 'now', 'current', 'team'])) return 80;
        return 0;
      },
      render: ({ snapshot, currentInnings }) => {
        const batLabel = resolveTeamLabel(snapshot, currentInnings.battingTeam);
        const state = snapshot.currentState;
        if (snapshot.match.status === 'live' && state?.striker) {
          const pair = state.nonStriker
            ? `${state.striker} (striker) and ${state.nonStriker}`
            : state.striker;
          return `${batLabel} is batting in Innings ${currentInnings.innings} (${currentInnings.runs}/${currentInnings.wickets} in ${currentInnings.overs} overs), with ${pair} at the crease.`;
        }
        return `${batLabel} is batting in Innings ${currentInnings.innings} (${currentInnings.runs}/${currentInnings.wickets} in ${currentInnings.overs} overs).`;
      },
    },
    {
      id: 'bowling_now',
      score: (c) => {
        if (c.mentionedPlayers.length > 0) return 0;
        if (c.tokens.has('bowling') && hasAny(c.tokens, ['who', 'which', 'now', 'current', 'team'])) return 80;
        return 0;
      },
      render: ({ snapshot, currentInnings }) => {
        const bowlLabel = resolveTeamLabel(snapshot, currentInnings.bowlingTeam);
        const state = snapshot.currentState;
        if (snapshot.match.status === 'live' && state?.currentBowler) {
          return `${bowlLabel} is bowling in Innings ${currentInnings.innings}, with ${state.currentBowler} bowling the current over.`;
        }
        return `${bowlLabel} is bowling in Innings ${currentInnings.innings}.`;
      },
    },
    {
      id: 'batters_list',
      score: (c) => {
        if (c.mentionedPlayers.length > 0) return 0;
        if (c.normalized.includes('batting card') || c.normalized.includes('batting stat')) return 82;
        if (hasAny(c.tokens, ['batter', 'bat']) && hasAny(c.tokens, ['who', 'list', 'all', 'far', 'card', 'stat'])) return 78;
        return 0;
      },
      render: ({ snapshot }) => {
        if (snapshot.batters.length === 0) return 'No batter has faced a delivery in the current cycle yet.';
        const list = snapshot.batters.map((b) => `${b.name} ${b.runs}${b.isOut ? '' : '*'}(${b.ballsFaced})`);
        return `Batters so far: ${list.join(', ')}.`;
      },
    },
    {
      id: 'bowlers_list',
      score: (c) => {
        if (c.mentionedPlayers.length > 0) return 0;
        if (c.normalized.includes('bowling card') || c.normalized.includes('bowling figure') || c.normalized.includes('bowling stat')) return 82;
        if (hasAny(c.tokens, ['bowler', 'bowl']) && hasAny(c.tokens, ['who', 'list', 'all', 'far', 'card', 'stat', 'figure'])) return 78;
        return 0;
      },
      render: ({ snapshot }) => {
        if (snapshot.bowlers.length === 0) return 'No bowler has bowled a delivery in the current cycle yet.';
        const list = snapshot.bowlers.map((bw) => `${bw.name} ${bw.wickets}/${bw.runsConceded} (${bw.overs})`);
        return `Bowlers so far: ${list.join(', ')}.`;
      },
    },
    {
      id: 'squad',
      score: (c) => {
        if (c.mentionedPlayers.length > 0) return 0;
        if (hasAny(c.tokens, ['player', 'member', 'squad', 'lineup', 'roster', 'xi', '11'])) return 82;
        if (c.mentionedTeams.length > 0 && hasAny(c.tokens, ['who', 'list', 'show']) && hasAny(c.tokens, ['in', 'for', 'on'])) return 80;
        return 0;
      },
      render: ({ snapshot, mentionedTeams, teamALabel, teamBLabel }) => {
        const squads = snapshot.squads ?? {};
        const squadA = squads[snapshot.match.teamA] ?? [];
        const squadB = squads[snapshot.match.teamB] ?? [];
        if (mentionedTeams.length === 1) {
          const teamCode = mentionedTeams[0];
          const roster = squads[teamCode] ?? [];
          return roster.length > 0
            ? `${resolveTeamLabel(snapshot, teamCode)} squad: ${roster.join(', ')}.`
            : ASK_REFUSAL;
        }
        if (squadA.length === 0 && squadB.length === 0) return ASK_REFUSAL;
        return `${teamALabel}: ${squadA.join(', ')}. ${teamBLabel}: ${squadB.join(', ')}.`;
      },
    },
    {
      id: 'teams_overview',
      score: (c) => {
        if (c.mentionedPlayers.length > 0) return 0;
        if (hasAny(c.tokens, ['vs', 'versus', 'fixture', 'overview'])) return 78;
        if (c.tokens.has('play') && hasAny(c.tokens, ['who', 'which', 'what', 'team', 'all'])) return 78;
        if (c.tokens.has('team') && hasAny(c.tokens, ['who', 'which', 'what', 'list', 'show', 'name'])) return 76;
        if (c.tokens.has('match') && hasAny(c.tokens, ['info', 'summary', 'about', 'what', 'which'])) return 74;
        if (c.tokens.size === 1 && c.tokens.has('team')) return 70;
        return 0;
      },
      render: ({ snapshot, currentInnings, teamALabel, teamBLabel }) => {
        const statusText =
          snapshot.match.status === 'completed'
            ? snapshot.result
              ? snapshot.result.summary
              : 'The match is completed.'
            : snapshot.match.status === 'innings_break'
              ? `Currently at innings break after Innings 1; target is ${snapshot.match.target ?? 0}.`
              : `${resolveTeamLabel(snapshot, currentInnings.battingTeam)} is ${currentInnings.innings === 1 ? 'batting first' : 'batting'} in Innings ${currentInnings.innings} at ${currentInnings.runs}/${currentInnings.wickets} (${currentInnings.overs} overs).`;
        return `${teamALabel} vs ${teamBLabel} — ${snapshot.match.oversPerInnings}-over match (${snapshot.match.title}). ${statusText}`;
      },
    },
    {
      id: 'overs_remaining',
      score: (c) => {
        if (hasAny(c.tokens, ['over', 'ball']) && hasAny(c.tokens, ['left', 'remaining', 'many'])) return 74;
        if (hasAny(c.tokens, ['format', 'status'])) return 68;
        return 0;
      },
      render: ({ snapshot, currentInnings }) => {
        const state = snapshot.currentState;
        const ballsLeft =
          state?.ballsRemaining ??
          Math.max(0, snapshot.match.oversPerInnings * 6 - currentInnings.legalBalls);
        const oversLeft = state?.oversRemaining ?? formatOvers(ballsLeft);
        return `This is a ${snapshot.match.oversPerInnings}-over-per-innings match (status: ${snapshot.match.status}). Innings ${currentInnings.innings} is at ${currentInnings.overs} overs with ${oversLeft} overs (${ballsLeft} legal ${pluralize(ballsLeft, 'ball')}) remaining.`;
      },
    },
    {
      id: 'score',
      score: (c) => (hasAny(c.tokens, ['score', 'scoreboard']) ? 60 : 0),
      render: ({ currentInnings }) =>
        `${currentInnings.battingTeam} is on ${currentInnings.runs}/${currentInnings.wickets} after ${currentInnings.overs} overs (RR ${currentInnings.runRate.toFixed(2)}).`,
    },
    {
      id: 'player_profile',
      score: (c) => (c.mentionedPlayers.length > 0 ? 85 : 0),
      render: ({ snapshot, mentionedPlayers, rosterTeams }) => {
        const parts: string[] = [];
        const matchedSet = new Set(mentionedPlayers);

        for (const batter of snapshot.batters) {
          if (!matchedSet.has(batter.name)) continue;
          const teamTag = batter.team ? ` (${batter.team})` : '';
          parts.push(
            `${batter.name}${teamTag} has scored ${batter.runs}${batter.isOut ? '' : '*'} off ${batter.ballsFaced} ${pluralize(batter.ballsFaced, 'ball')} (${batter.fours} fours, ${batter.sixes} sixes, SR ${batter.strikeRate.toFixed(2)}) in Innings ${batter.innings}`,
          );
        }
        for (const bowler of snapshot.bowlers) {
          if (!matchedSet.has(bowler.name)) continue;
          const teamTag = bowler.team ? ` (${bowler.team})` : '';
          parts.push(
            `${bowler.name}${teamTag} has figures of ${bowler.wickets}/${bowler.runsConceded} in ${bowler.overs} overs (Econ ${bowler.economy.toFixed(2)}) in Innings ${bowler.innings}`,
          );
        }
        if (parts.length > 0) {
          return `${parts.join('. ')}.`;
        }

        const first = mentionedPlayers[0];
        const teamCode = rosterTeams.get(first);
        if (teamCode) {
          return `${first} is in the ${resolveTeamLabel(snapshot, teamCode)} squad and has not batted or bowled yet in the current cycle.`;
        }
        return ASK_REFUSAL;
      },
    },
  ];
}

const FALLBACK_INTENTS = buildFallbackIntents();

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

  // Handle greetings / mic tests before anything else
  const conversational = getConversationalReply(question);
  if (conversational) {
    return conversational;
  }

  // Explicitly refuse external or unavailable facts (e.g., age, weather, umpire, venue, toss)
  if (UNAVAILABLE_FACT_RE.test(q) || WILL_WIN_RE.test(q)) {
    return ASK_REFUSAL;
  }

  const { normalized, tokens } = tokenizeQuestion(question);
  const teamDefs = collectTeamNames(snapshot);
  const mentionedTeams = teamDefs
    .filter((t) => mentionsTeam(q, t.code, t.fullName))
    .map((t) => t.code);

  const rosterTeams = collectAllRosterNames(snapshot);
  const mentionedPlayers = [...rosterTeams.keys()].filter((name) =>
    matchesPlayerName(q, name),
  );

  const overMatch = normalized.match(/\bover (\d+)\b/);
  const overNumber = overMatch ? Number.parseInt(overMatch[1], 10) : null;
  const inningsNumber: 1 | 2 | null =
    /\binning 1\b|\b1st inning\b/.test(normalized)
      ? 1
      : /\binning 2\b|\b2nd inning\b/.test(normalized)
        ? 2
        : null;

  const ctx: FallbackContext = {
    question,
    q,
    normalized,
    tokens,
    snapshot,
    currentInnings,
    teamALabel: resolveTeamLabel(snapshot, snapshot.match.teamA),
    teamBLabel: resolveTeamLabel(snapshot, snapshot.match.teamB),
    mentionedTeams,
    mentionedPlayers,
    rosterTeams,
    overNumber,
    inningsNumber,
  };

  let bestIntent: FallbackIntent | null = null;
  let bestScore = 0;
  for (const intent of FALLBACK_INTENTS) {
    const score = intent.score(ctx);
    if (score > bestScore) {
      bestScore = score;
      bestIntent = intent;
    }
  }

  if (bestIntent && bestScore > 0) {
    return bestIntent.render(ctx);
  }

  return isMatchRelated(ctx) ? ASK_REFUSAL : ASK_OUT_OF_SCOPE;
}

const ASK_CACHE_TTL_MS = 30_000;
const ASK_CACHE_MAX_ENTRIES = 50;
const askResponseCache = new Map<string, { answer: string; expiresAt: number }>();

function buildAskCacheKey(snapshot: MatchStatsSnapshot, question: string): string {
  const inn =
    snapshot.innings.find((i) => i.innings === snapshot.match.currentInnings) ??
    snapshot.innings[snapshot.innings.length - 1];
  const { normalized } = tokenizeQuestion(question);
  return `${snapshot.match.id}:${snapshot.match.cycleId}:${snapshot.match.status}:${snapshot.match.currentInnings}:${inn?.runs ?? 0}/${inn?.wickets ?? 0}@${inn?.overs ?? '0.0'}:${normalized}`;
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

  const cacheKey = buildAskCacheKey(snapshot, question);
  const cached = askResponseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.answer;
  }

  try {
    const llmAnswer = await aiProvider.generate({
      systemPrompt: ASK_SYSTEM_PROMPT,
      userPrompt: `MATCH_DATA: ${JSON.stringify(snapshot)}\n\nQUESTION: ${question}`,
      timeoutMs: 8000,
      temperature: 0.2,
      maxTokens: 450,
    });
    if (llmAnswer && llmAnswer.trim().length > 0) {
      const trimmed = llmAnswer.trim();
      if (askResponseCache.size >= ASK_CACHE_MAX_ENTRIES) {
        const oldestKey = askResponseCache.keys().next().value;
        if (oldestKey !== undefined) askResponseCache.delete(oldestKey);
      }
      askResponseCache.set(cacheKey, {
        answer: trimmed,
        expiresAt: Date.now() + ASK_CACHE_TTL_MS,
      });
      return trimmed;
    }
    console.warn(`[ai:ask] LLM returned no text for "${matchId}"; using dynamic snapshot fallback`);
  } catch (err) {
    console.warn('[ai:ask] Falling back to dynamic snapshot responder:', err);
  }

  return answerFromSnapshotFallback(snapshot, question);
}
