import type { Ball, InningsSummary, LeaderboardEntry, MatchSummary, Scorecard } from '@krikbuzz/shared';

const OFFLINE_CACHE_KEY = 'krikbuzz_offline_cache_demo';
const MAX_CACHED_BALLS = 30;

export interface OfflineScorecardCache {
  match: MatchSummary | null;
  scorecard: Scorecard | null;
  balls: Ball[];
  leaderboard: LeaderboardEntry[];
  inningsSummaries: InningsSummary[];
  savedAt: string;
}

export function readOfflineCache(): OfflineScorecardCache | null {
  try {
    const raw = window.localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineScorecardCache>;
    if (!parsed || typeof parsed !== 'object') return null;
    const balls = Array.isArray(parsed.balls) ? parsed.balls.slice(-MAX_CACHED_BALLS) : [];
    const leaderboard = Array.isArray(parsed.leaderboard) ? parsed.leaderboard : [];
    const inningsSummaries = Array.isArray(parsed.inningsSummaries) ? parsed.inningsSummaries : [];
    const scorecard = parsed.scorecard ?? parsed.match?.scorecard ?? null;
    if (!scorecard && balls.length === 0 && leaderboard.length === 0) {
      return null;
    }
    return {
      match: parsed.match ?? null,
      scorecard,
      balls,
      leaderboard,
      inningsSummaries,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function writeOfflineCache(snapshot: {
  match: MatchSummary | null;
  scorecard: Scorecard | null;
  balls: Ball[];
  leaderboard: LeaderboardEntry[];
  inningsSummaries?: InningsSummary[];
}): void {
  try {
    const payload: OfflineScorecardCache = {
      match: snapshot.match,
      scorecard: snapshot.scorecard,
      balls: snapshot.balls.slice(-MAX_CACHED_BALLS),
      leaderboard: snapshot.leaderboard,
      inningsSummaries: snapshot.inningsSummaries ?? [],
      savedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
