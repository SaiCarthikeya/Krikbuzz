import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { Ball } from '@krikbuzz/shared';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs / legalBalls) * 6).toFixed(2));
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'F';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export interface BallVisual {
  label: string;
  pillClass: string;
  tag?: string;
  tagClass?: string;
  cardClass: string;
  isHighlight: boolean;
}

export function getBallVisual(ball: Ball): BallVisual {
  if (ball.isWicket) {
    return {
      label: 'W',
      pillClass: 'bg-rose-600 text-white shadow-sm',
      tag: ball.wicketType ? `WICKET · ${ball.wicketType.toUpperCase()}` : 'WICKET',
      tagClass: 'bg-rose-500/15 text-rose-700 border-rose-500/30 dark:text-rose-300',
      cardClass:
        'bg-rose-50/80 border-rose-200/80 dark:bg-rose-950/25 dark:border-rose-500/30',
      isHighlight: true,
    };
  }
  if (ball.extraType === 'wide') {
    return {
      label: `${ball.runs + ball.extraRuns}Wd`,
      pillClass: 'bg-amber-500 text-amber-950',
      tag: 'WIDE',
      tagClass: 'bg-amber-500/15 text-amber-800 border-amber-500/30 dark:text-amber-300',
      cardClass: 'bg-card border-border hover:border-amber-400/50',
      isHighlight: false,
    };
  }
  if (ball.extraType === 'noball') {
    return {
      label: `${ball.runs + ball.extraRuns}Nb`,
      pillClass: 'bg-amber-500 text-amber-950',
      tag: 'NO BALL',
      tagClass: 'bg-amber-500/15 text-amber-800 border-amber-500/30 dark:text-amber-300',
      cardClass:
        'bg-amber-50/60 border-amber-200/80 dark:bg-amber-950/20 dark:border-amber-500/25',
      isHighlight: false,
    };
  }
  if (ball.extraType === 'bye') {
    return {
      label: `${ball.runs + ball.extraRuns}B`,
      pillClass: 'bg-sky-600 text-white',
      tag: 'BYE',
      tagClass: 'bg-sky-500/15 text-sky-800 border-sky-500/30 dark:text-sky-300',
      cardClass: 'bg-card border-border hover:border-sky-400/40',
      isHighlight: false,
    };
  }
  if (ball.extraType === 'legbye') {
    return {
      label: `${ball.runs + ball.extraRuns}Lb`,
      pillClass: 'bg-sky-600 text-white',
      tag: 'LEG BYE',
      tagClass: 'bg-sky-500/15 text-sky-800 border-sky-500/30 dark:text-sky-300',
      cardClass: 'bg-card border-border hover:border-sky-400/40',
      isHighlight: false,
    };
  }
  if (ball.runs === 6) {
    return {
      label: '6',
      pillClass: 'bg-violet-600 text-white shadow-sm',
      tag: 'SIX',
      tagClass: 'bg-violet-500/15 text-violet-700 border-violet-500/30 dark:text-violet-300',
      cardClass:
        'bg-violet-50/75 border-violet-200/80 dark:bg-violet-950/25 dark:border-violet-500/30',
      isHighlight: true,
    };
  }
  if (ball.runs === 4) {
    return {
      label: '4',
      pillClass: 'bg-sky-600 text-white shadow-sm',
      tag: 'FOUR',
      tagClass: 'bg-sky-500/15 text-sky-700 border-sky-500/30 dark:text-sky-300',
      cardClass:
        'bg-sky-50/75 border-sky-200/80 dark:bg-sky-950/25 dark:border-sky-500/30',
      isHighlight: true,
    };
  }
  if (ball.runs === 0) {
    return {
      label: '•',
      pillClass: 'bg-muted text-muted-foreground',
      cardClass: 'bg-card border-border hover:bg-muted/35',
      isHighlight: false,
    };
  }
  return {
    label: String(ball.runs),
    pillClass: 'bg-secondary text-secondary-foreground border border-border',
    cardClass: 'bg-card border-border hover:bg-muted/35',
    isHighlight: false,
  };
}

export interface BatterRowStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerRowStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export interface InningsClientStats {
  innings: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  extras: number;
  overTotals: Map<number, number>;
  batters: BatterRowStats[];
  bowlers: BowlerRowStats[];
}

export function computeCycleStats(balls: Ball[], activeCycleId: number | null): {
  innings1: InningsClientStats | null;
  innings2: InningsClientStats | null;
} {
  if (balls.length === 0) {
    return { innings1: null, innings2: null };
  }

  const cycleBalls =
    activeCycleId === null ? balls : balls.filter((b) => b.cycleId === activeCycleId);

  const buildFor = (inn: 1 | 2): InningsClientStats | null => {
    const list = cycleBalls.filter((b) => b.innings === inn);
    if (list.length === 0) return null;

    let runs = 0;
    let wickets = 0;
    let legalBalls = 0;
    let extras = 0;
    const overTotals = new Map<number, number>();
    const battersMap = new Map<string, BatterRowStats>();
    const bowlersMap = new Map<string, BowlerRowStats>();

    for (const b of list) {
      const total = b.runs + b.extraRuns;
      runs += total;
      if (b.isWicket) wickets += 1;
      if (b.isLegal) legalBalls += 1;
      extras += b.extraRuns;
      overTotals.set(b.over, (overTotals.get(b.over) ?? 0) + total);

      let batter = battersMap.get(b.batter);
      if (!batter) {
        batter = {
          name: b.batter,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          strikeRate: 0,
          isOut: false,
          dismissal: null,
        };
        battersMap.set(b.batter, batter);
      }
      const isBatScoring =
        b.extraType !== 'wide' && b.extraType !== 'bye' && b.extraType !== 'legbye';
      if (isBatScoring) {
        batter.runs += b.runs;
        if (b.runs === 4) batter.fours += 1;
        if (b.runs === 6) batter.sixes += 1;
      }
      if (b.extraType !== 'wide') batter.balls += 1;
      if (b.isWicket) {
        batter.isOut = true;
        batter.dismissal = b.wicketType ?? 'out';
      }

      let bowler = bowlersMap.get(b.bowler);
      if (!bowler) {
        bowler = {
          name: b.bowler,
          legalBalls: 0,
          overs: '0.0',
          runs: 0,
          wickets: 0,
          economy: 0,
        };
        bowlersMap.set(b.bowler, bowler);
      }
      if (b.isLegal) bowler.legalBalls += 1;
      const chargedExtras = b.extraType === 'wide' || b.extraType === 'noball' ? b.extraRuns : 0;
      bowler.runs += (isBatScoring ? b.runs : 0) + chargedExtras;
      if (b.isWicket && b.wicketType !== 'run out') bowler.wickets += 1;
    }

    const batters = [...battersMap.values()]
      .map((bt) => ({
        ...bt,
        strikeRate: bt.balls > 0 ? Number(((bt.runs / bt.balls) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls);

    const bowlers = [...bowlersMap.values()]
      .map((bw) => ({
        ...bw,
        overs: formatOvers(bw.legalBalls),
        economy: calculateRunRate(bw.runs, bw.legalBalls),
      }))
      .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy);

    return {
      innings: inn,
      runs,
      wickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      extras,
      overTotals,
      batters,
      bowlers,
    };
  };

  return {
    innings1: buildFor(1),
    innings2: buildFor(2),
  };
}
