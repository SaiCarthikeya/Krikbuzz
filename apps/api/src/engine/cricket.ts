import type { BallScoreAfter, ExtraType, Scorecard } from '@krikbuzz/shared';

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

export const TEAM_NAMES: Record<string, string> = {
  IND: 'India',
  AUS: 'Australia',
};

export function getTeamName(teamCode: string): string {
  return TEAM_NAMES[teamCode.toUpperCase()] ?? teamCode;
}

export function getSquad(teamCode: string): readonly string[] {
  return TEAM_SQUADS[teamCode] ?? TEAM_SQUADS.IND;
}

export function getBowlingOrder(teamCode: string): readonly string[] {
  const squad = getSquad(teamCode);
  return squad.slice(6);
}

export interface CreaseState {
  strikerIdx: number;
  nonStrikerIdx: number;
  nextBatterIdx: number;
}

export function deriveCreaseState(
  history: Array<{
    is_wicket: boolean;
    runs: number;
    is_legal: boolean;
    extra_type: ExtraType | null;
  }>,
): CreaseState {
  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextBatterIdx = 2;
  let legalCount = 0;

  for (const ball of history) {
    if (ball.is_wicket) {
      strikerIdx = Math.min(nextBatterIdx, 10);
      nextBatterIdx += 1;
    } else if (ball.runs % 2 === 1 && ball.extra_type !== 'wide') {
      const tmp = strikerIdx;
      strikerIdx = nonStrikerIdx;
      nonStrikerIdx = tmp;
    }

    if (ball.is_legal) {
      legalCount += 1;
      // Rotate strike after every 6th legal ball
      if (legalCount % 6 === 0) {
        const tmp = strikerIdx;
        strikerIdx = nonStrikerIdx;
        nonStrikerIdx = tmp;
      }
    }
  }

  return { strikerIdx, nonStrikerIdx, nextBatterIdx };
}

export interface InningsState {
  runs: number;
  wickets: number;
  legalBalls: number;
}

export interface DeliveryInput {
  runs: number;
  extraRuns?: number;
  extraType?: ExtraType | null;
  isWicket?: boolean;
  wicketType?: string | null;
}

export interface DeliveryResult {
  isLegal: boolean;
  runs: number;
  extraRuns: number;
  extraType: ExtraType | null;
  totalRunsAdded: number;
  isWicket: boolean;
  wicketType: string | null;
  over: number;
  ballInOver: number;
  nextState: InningsState;
  scoreAfter: BallScoreAfter;
  isOverComplete: boolean;
  isInningsOver: boolean;
}

export function isLegalDelivery(extraType: ExtraType | null | undefined): boolean {
  return extraType !== 'wide' && extraType !== 'noball';
}

export function resolveExtraRuns(
  extraType: ExtraType | null | undefined,
  extraRuns?: number,
): number {
  const provided = typeof extraRuns === 'number' && Number.isFinite(extraRuns)
    ? Math.max(0, Math.floor(extraRuns))
    : 0;

  if (extraType === 'wide' || extraType === 'noball') {
    return Math.max(1, provided);
  }
  return provided;
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const remainder = safeBalls % 6;
  return `${completedOvers}.${remainder}`;
}

export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((totalRuns / legalBalls) * 6).toFixed(2));
}

export function isInningsComplete(
  state: InningsState,
  oversPerInnings: number,
  innings: 1 | 2,
  target: number | null,
): boolean {
  if (state.wickets >= 10) return true;
  if (state.legalBalls >= oversPerInnings * 6) return true;
  if (innings === 2 && target !== null && state.runs >= target) return true;
  return false;
}

export function applyDelivery(
  current: InningsState,
  delivery: DeliveryInput,
  oversPerInnings: number,
  innings: 1 | 2,
  target: number | null,
): DeliveryResult {
  const extraType: ExtraType | null = delivery.extraType ?? null;
  const isLegal = isLegalDelivery(extraType);
  const runs = Math.max(0, Math.floor(delivery.runs));
  const extraRuns = resolveExtraRuns(extraType, delivery.extraRuns);
  const totalRunsAdded = runs + extraRuns;
  const isWicket = Boolean(delivery.isWicket);
  const wicketType = isWicket ? (delivery.wicketType ?? 'caught') : null;

  const over = Math.floor(current.legalBalls / 6) + 1;
  const ballInOver = isLegal ? (current.legalBalls % 6) + 1 : current.legalBalls % 6;

  const nextState: InningsState = {
    runs: current.runs + totalRunsAdded,
    wickets: isWicket ? Math.min(10, current.wickets + 1) : current.wickets,
    legalBalls: isLegal ? current.legalBalls + 1 : current.legalBalls,
  };

  const overs = formatOvers(nextState.legalBalls);
  const runRate = calculateRunRate(nextState.runs, nextState.legalBalls);
  const isInningsOver = isInningsComplete(nextState, oversPerInnings, innings, target);
  const isOverComplete = (isLegal && nextState.legalBalls % 6 === 0) || isInningsOver;

  return {
    isLegal,
    runs,
    extraRuns,
    extraType,
    totalRunsAdded,
    isWicket,
    wicketType,
    over,
    ballInOver,
    nextState,
    scoreAfter: {
      runs: nextState.runs,
      wickets: nextState.wickets,
      overs,
      runRate,
    },
    isOverComplete,
    isInningsOver,
  };
}

export function buildScorecard(params: {
  teamA: string;
  teamB: string;
  innings: 1 | 2;
  state: InningsState;
  target: number | null;
}): Scorecard {
  const battingTeam = params.innings === 1 ? params.teamA : params.teamB;
  const bowlingTeam = params.innings === 1 ? params.teamB : params.teamA;

  return {
    battingTeam,
    bowlingTeam,
    runs: params.state.runs,
    wickets: params.state.wickets,
    legalBalls: params.state.legalBalls,
    overs: formatOvers(params.state.legalBalls),
    runRate: calculateRunRate(params.state.runs, params.state.legalBalls),
    target: params.innings === 2 ? params.target : null,
  };
}

export function buildCommentaryTemplate(params: {
  batter: string;
  bowler: string;
  runs: number;
  extraRuns: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: string | null;
}): string {
  const { batter, bowler, runs, extraRuns, extraType, isWicket, wicketType } = params;

  if (isWicket) {
    const how = wicketType ?? 'out';
    return `WICKET! ${batter} is ${how} off ${bowler}! Big breakthrough.`;
  }

  if (extraType === 'wide') {
    const total = runs + extraRuns;
    return `Wide ball from ${bowler}, drifting down leg. ${total} extra${total === 1 ? '' : 's'} to the total.`;
  }

  if (extraType === 'noball') {
    return runs > 0
      ? `No ball from ${bowler}! ${batter} cashes in for ${runs} run${runs === 1 ? '' : 's'} plus the extra.`
      : `No ball from ${bowler}! Overstepped the line, free run conceded.`;
  }

  if (extraType === 'bye' || extraType === 'legbye') {
    const total = runs + extraRuns;
    return `${bowler} to ${batter}, ${total} ${extraType}${total === 1 ? '' : 's'} taken cleanly.`;
  }

  if (runs === 6) {
    return `SIX! ${batter} launches ${bowler} high and handsome into the stands!`;
  }
  if (runs === 4) {
    return `FOUR! Crisp shot from ${batter} off ${bowler}, racing away to the boundary.`;
  }
  if (runs === 3) {
    return `${bowler} to ${batter}, timed into the deep — they run hard for three.`;
  }
  if (runs === 2) {
    return `${batter} works ${bowler} into the gap and comes back quickly for two.`;
  }
  if (runs === 1) {
    return `${bowler} to ${batter}, pushed gently for a single. Strike rotated.`;
  }
  return `Dot ball. ${bowler} keeps it tight to ${batter}, no run.`;
}
