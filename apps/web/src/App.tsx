import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AuthResponse,
  AuthUser,
  Ball,
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  Scorecard,
} from '@krikbuzz/shared';
import {
  ApiError,
  fetchBalls,
  fetchChatMessages,
  fetchLeaderboard,
  fetchMatches,
  fetchMe,
  getStoredToken,
  setStoredToken,
  simulateBall,
} from './lib/api';
import { readOfflineCache, writeOfflineCache } from './lib/offlineCache';
import { useMatchSocket } from './hooks/useMatchSocket';
import { AuthModal } from './components/AuthModal';
import { PredictTab } from './components/PredictTab';
import { ChatTab } from './components/ChatTab';
import { AskTab } from './components/AskTab';

function getBallBadge(ball: Ball): { label: string; className: string } {
  if (ball.isWicket) {
    return { label: 'W', className: 'bg-rose-600 text-white' };
  }
  if (ball.extraType === 'wide') {
    return { label: `${ball.runs + ball.extraRuns}Wd`, className: 'bg-amber-500 text-slate-950' };
  }
  if (ball.extraType === 'noball') {
    return { label: `${ball.runs + ball.extraRuns}Nb`, className: 'bg-amber-500 text-slate-950' };
  }
  if (ball.extraType === 'bye') {
    return { label: `${ball.runs + ball.extraRuns}B`, className: 'bg-sky-600 text-white' };
  }
  if (ball.extraType === 'legbye') {
    return { label: `${ball.runs + ball.extraRuns}Lb`, className: 'bg-sky-600 text-white' };
  }
  if (ball.runs === 6) {
    return { label: '6', className: 'bg-purple-500 text-white' };
  }
  if (ball.runs === 4) {
    return { label: '4', className: 'bg-blue-500 text-white' };
  }
  if (ball.runs === 0) {
    return { label: '•', className: 'bg-slate-800 text-slate-300' };
  }
  return { label: String(ball.runs), className: 'bg-slate-700 text-slate-100' };
}

function ConnectionBadge({ state }: { state: string }) {
  const styles: Record<string, string> = {
    connected: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    connecting: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    reconnecting: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    disconnected: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  };
  const labels: Record<string, string> = {
    connected: 'LIVE',
    connecting: 'CONNECTING',
    reconnecting: 'RECONNECTING',
    disconnected: 'OFFLINE',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-wide ${styles[state] ?? styles.disconnected}`}
    >
      <span
        className={`h-2 w-2 rounded-full ${state === 'connected' ? 'bg-emerald-400 animate-pulse' : state === 'disconnected' ? 'bg-rose-400' : 'bg-amber-400'}`}
      />
      {labels[state] ?? 'OFFLINE'}
    </span>
  );
}

function ScorecardSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading match scorecard">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <div className="h-3.5 w-48 animate-pulse rounded bg-slate-800" />
          <div className="h-3.5 w-28 animate-pulse rounded bg-slate-800" />
        </div>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-baseline gap-3">
              <div className="h-6 w-12 animate-pulse rounded bg-slate-800" />
              <div className="h-10 w-36 animate-pulse rounded bg-slate-800" />
              <div className="h-5 w-16 animate-pulse rounded bg-slate-800" />
            </div>
            <div className="h-3.5 w-40 animate-pulse rounded bg-slate-800" />
          </div>
          <div className="space-y-1.5 text-right">
            <div className="ml-auto h-3 w-14 animate-pulse rounded bg-slate-800" />
            <div className="ml-auto h-7 w-16 animate-pulse rounded bg-slate-800" />
          </div>
        </div>
        <div className="mt-5 flex gap-2 border-t border-slate-800/80 pt-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-8 w-8 animate-pulse rounded-full bg-slate-800" />
          ))}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-2.5 lg:col-span-7">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="flex gap-3 rounded-xl border border-slate-800/80 bg-slate-900/60 p-3.5"
            >
              <div className="flex flex-col items-center gap-1.5">
                <div className="h-3 w-8 animate-pulse rounded bg-slate-800" />
                <div className="h-7 w-7 animate-pulse rounded-full bg-slate-800" />
              </div>
              <div className="flex-1 space-y-2">
                <div className="h-3 w-44 animate-pulse rounded bg-slate-800" />
                <div className="h-4 w-full animate-pulse rounded bg-slate-800" />
              </div>
            </div>
          ))}
        </div>
        <div className="hidden rounded-2xl border border-slate-800 bg-slate-900/60 p-4 lg:col-span-5 lg:block">
          <div className="h-9 w-full animate-pulse rounded-xl bg-slate-800" />
          <div className="mt-4 grid grid-cols-3 gap-2.5">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="h-20 animate-pulse rounded-xl bg-slate-800" />
            ))}
          </div>
          <div className="mt-5 space-y-2">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="h-8 w-full animate-pulse rounded bg-slate-800" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

type MobileTab = 'feed' | 'predict' | 'chat' | 'ask';
type SideTab = 'predict' | 'chat' | 'ask';

function formatSyncTime(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function App() {
  const initialCacheRef = useRef(readOfflineCache());
  const cached = initialCacheRef.current;

  const [match, setMatch] = useState<MatchSummary | null>(() => cached?.match ?? null);
  const [initialBalls, setInitialBalls] = useState<Ball[]>(() => cached?.balls ?? []);
  const [initialScorecard, setInitialScorecard] = useState<Scorecard | null>(
    () => cached?.scorecard ?? null,
  );
  const [initialLeaderboard, setInitialLeaderboard] = useState<LeaderboardEntry[]>(
    () => cached?.leaderboard ?? [],
  );
  const [initialChatMessages, setInitialChatMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState<boolean>(() => !cached?.scorecard);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => cached?.savedAt ?? null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');
  const [sideTab, setSideTab] = useState<SideTab>('predict');
  const [simulating, setSimulating] = useState(false);
  const [toast, setToast] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    let active = true;
    fetchMe(token)
      .then((res) => {
        if (active) setUser(res.user);
      })
      .catch(() => {
        if (!active) return;
        setStoredToken(null);
        setToken(null);
        setUser(null);
      });
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        if (!initialCacheRef.current?.scorecard) {
          setLoading(true);
        }
        const matchesData = await fetchMatches();
        const activeMatch =
          matchesData.matches.find((m) => m.id === 'demo') ?? matchesData.matches[0];
        if (!activeMatch) {
          throw new Error('No matches found');
        }
        const [ballsData, leaderboardData, chatData] = await Promise.all([
          fetchBalls(activeMatch.id, 0),
          fetchLeaderboard(activeMatch.id).catch(() => ({ leaderboard: [] })),
          fetchChatMessages(activeMatch.id).catch(() => ({ messages: [] })),
        ]);
        if (!active) return;
        setMatch(activeMatch);
        setInitialScorecard(activeMatch.scorecard);
        setInitialBalls(ballsData.balls);
        setInitialLeaderboard(leaderboardData.leaderboard);
        setInitialChatMessages(chatData.messages);
        setLastSyncedAt(new Date().toISOString());
        setError(null);
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : 'Failed to load live match';
        if (initialCacheRef.current?.scorecard) {
          setToast({
            kind: 'error',
            text: `Could not refresh live scorecard (${message}). Showing cached data.`,
          });
        } else {
          setError(message);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    if (isOnline) {
      void load();
    } else if (!initialCacheRef.current?.scorecard) {
      setLoading(false);
      setError('You are offline and no cached scorecard is available yet.');
    }

    return () => {
      active = false;
    };
  }, [isOnline]);

  const {
    balls,
    scorecard,
    leaderboard,
    chatMessages,
    inningsSummaries,
    updatedCommentarySeq,
    connectionState,
  } = useMatchSocket({
    matchId: match?.id ?? 'demo',
    initialBalls,
    initialScorecard,
    initialLeaderboard,
    initialChatMessages,
    enabled: Boolean(match) && isOnline,
  });

  const activeScorecard = scorecard ?? match?.scorecard ?? null;

  // Persist offline snapshot whenever scorecard, balls (latest 30), or leaderboard updates
  useEffect(() => {
    if (!activeScorecard && balls.length === 0 && leaderboard.length === 0) return;
    writeOfflineCache({
      match,
      scorecard: activeScorecard,
      balls,
      leaderboard,
    });
    if (isOnline) {
      setLastSyncedAt(new Date().toISOString());
    }
  }, [match, activeScorecard, balls, leaderboard, isOnline]);

  const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const activeCycleBalls = useMemo(() => {
    if (!latestBall) return balls;
    return balls.filter(
      (b) => b.cycleId === latestBall.cycleId && b.innings === latestBall.innings,
    );
  }, [balls, latestBall]);

  const recentFeed = useMemo(() => [...balls].reverse().slice(0, 40), [balls]);
  const recentStrip = useMemo(() => activeCycleBalls.slice(-12), [activeCycleBalls]);
  const displayConnectionState = isOnline ? connectionState : 'disconnected';

  const handleAuthSuccess = (auth: AuthResponse) => {
    setStoredToken(auth.token);
    setToken(auth.token);
    setUser(auth.user);
    setToast({ kind: 'info', text: `Signed in as ${auth.user.name} (${auth.user.role}).` });
  };

  const handleLogout = () => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
    setToast({ kind: 'info', text: 'Logged out.' });
  };

  const handleSimulateBall = async () => {
    if (!match || !token || simulating) return;
    setSimulating(true);
    setToast(null);
    try {
      await simulateBall(match.id, token);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to simulate delivery';
      setToast({ kind: 'error', text: msg });
    } finally {
      setSimulating(false);
    }
  };

  const handleSelectMobileTab = (tab: MobileTab) => {
    setMobileTab(tab);
    if (tab !== 'feed') {
      setSideTab(tab);
    }
  };

  const fallbackMatch: MatchSummary | null =
    match ??
    (activeScorecard
      ? {
          id: 'demo',
          title: 'Krikbuzz Live Demo Match',
          teamA: activeScorecard.battingTeam,
          teamB: activeScorecard.bowlingTeam,
          status: 'live',
          oversPerInnings: 5,
          cycleId: latestBall?.cycleId ?? 1,
          currentInnings: latestBall?.innings ?? 1,
          currentOver: latestBall?.over ?? 1,
          lastSeq: latestBall?.seq ?? 0,
          scorecard: activeScorecard,
        }
      : null);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-900/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 font-black text-slate-950">
              K
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight">Krikbuzz Live</h1>
              <p className="text-[11px] text-slate-400">Real-time Match Centre</p>
            </div>
            <div className="ml-1">
              <ConnectionBadge state={displayConnectionState} />
            </div>
          </div>

          <div className="flex items-center gap-2">
            {user?.role === 'admin' && fallbackMatch && (
              <button
                type="button"
                disabled={simulating || !isOnline}
                onClick={() => void handleSimulateBall()}
                className="rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-200 transition hover:bg-amber-500/25 focus:outline-none focus:ring-2 focus:ring-amber-400 disabled:opacity-60"
              >
                {simulating ? 'Simulating...' : 'Simulate Ball'}
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 px-3 py-1 text-xs">
                  <span className="max-w-[110px] truncate font-semibold text-slate-100">
                    {user.name}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      user.role === 'admin'
                        ? 'bg-amber-500/25 text-amber-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {user.role}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  Logout
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400"
              >
                Log in / Sign up
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-5">
        {!isOnline && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/50 bg-amber-500/15 px-4 py-2.5 text-xs text-amber-100"
          >
            <div className="flex items-center gap-2 font-semibold">
              <span className="h-2 w-2 rounded-full bg-amber-400" aria-hidden="true" />
              <span>Offline - showing last synced scorecard</span>
            </div>
            {lastSyncedAt && (
              <span className="tabular-nums text-amber-200/80">
                Last synced at {formatSyncTime(lastSyncedAt)}
              </span>
            )}
          </div>
        )}

        {toast && (
          <div
            role={toast.kind === 'error' ? 'alert' : 'status'}
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
              toast.kind === 'error'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss message"
              className="rounded px-1.5 py-0.5 font-semibold opacity-80 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-slate-400"
            >
              ×
            </button>
          </div>
        )}

        {loading && <ScorecardSkeleton />}

        {error && !loading && !activeScorecard && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-200"
          >
            <p className="font-semibold">Unable to connect to Krikbuzz API</p>
            <p className="mt-1 text-rose-300/90">{error}</p>
          </div>
        )}

        {fallbackMatch && activeScorecard && !loading && (
          <>
            <section
              aria-live="polite"
              aria-atomic="false"
              className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/40 p-5 shadow-xl"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <span className="font-medium text-slate-300">{fallbackMatch.title}</span>
                <span className="tabular-nums">
                  {fallbackMatch.oversPerInnings} overs / innings
                  {latestBall
                    ? ` · Cycle #${latestBall.cycleId} · Inn ${latestBall.innings}`
                    : ''}
                </span>
              </div>

              <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-lg font-bold text-emerald-400">
                      {activeScorecard.battingTeam}
                    </span>
                    <span className="text-4xl font-extrabold tabular-nums tracking-tight sm:text-5xl">
                      {activeScorecard.runs}/{activeScorecard.wickets}
                    </span>
                    <span className="text-base font-medium tabular-nums text-slate-300">
                      ({activeScorecard.overs} ov)
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    vs{' '}
                    <span className="font-semibold text-slate-200">
                      {activeScorecard.bowlingTeam}
                    </span>
                    {activeScorecard.target !== null && (
                      <span className="ml-2 tabular-nums text-amber-300">
                        · Target {activeScorecard.target} (need{' '}
                        {Math.max(0, activeScorecard.target - activeScorecard.runs)} runs)
                      </span>
                    )}
                  </p>
                </div>

                <div className="text-right">
                  <p className="text-[11px] uppercase tracking-wider text-slate-400">Run Rate</p>
                  <p className="text-2xl font-bold tabular-nums text-slate-100">
                    {activeScorecard.runRate.toFixed(2)}
                  </p>
                </div>
              </div>

              {recentStrip.length > 0 && (
                <div className="mt-5 border-t border-slate-800/80 pt-3">
                  <p className="mb-2 text-[11px] uppercase tracking-wider text-slate-400">
                    Recent Deliveries
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {recentStrip.map((ball) => {
                      const badge = getBallBadge(ball);
                      return (
                        <span
                          key={ball.seq}
                          title={`${ball.over}.${ball.ballInOver} ${ball.commentary}`}
                          className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-xs font-bold tabular-nums ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Mobile Tabs */}
            <div className="grid grid-cols-4 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 lg:hidden">
              {(
                [
                  { id: 'feed', label: 'Feed' },
                  { id: 'predict', label: 'Predict' },
                  { id: 'chat', label: 'Chat' },
                  { id: 'ask', label: 'Ask AI' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectMobileTab(tab.id)}
                  className={`rounded-lg py-2 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                    mobileTab === tab.id
                      ? 'bg-emerald-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="grid gap-5 lg:grid-cols-12">
              <section
                className={`space-y-3 lg:col-span-7 ${mobileTab === 'feed' ? 'block' : 'hidden lg:block'}`}
              >
                {inningsSummaries.length > 0 && (
                  <div className="space-y-3">
                    {inningsSummaries.map((item) => (
                      <div
                        key={item.innings}
                        className="rounded-2xl border border-amber-500/40 bg-gradient-to-br from-amber-950/35 via-slate-900 to-slate-900 p-4 shadow-lg"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                            Innings {item.innings} Summary
                          </span>
                          <span className="text-[11px] font-semibold text-slate-400">
                            AI Highlights
                          </span>
                        </div>
                        <p className="mt-2.5 text-sm font-semibold leading-snug text-slate-100">
                          {item.summary}
                        </p>
                        <ul className="mt-3 space-y-1.5 text-xs text-slate-300">
                          {item.highlights.map((highlight, idx) => (
                            <li key={idx} className="flex gap-2">
                              <span className="mt-0.5 font-bold text-amber-400">•</span>
                              <span>{highlight}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                    Ball-by-Ball Feed
                  </h2>
                  <span className="text-xs tabular-nums text-slate-500">
                    {balls.length} {balls.length === 1 ? 'delivery' : 'deliveries'}
                  </span>
                </div>

                {recentFeed.length === 0 ? (
                  <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center text-sm text-slate-400">
                    Waiting for the first delivery...
                  </div>
                ) : (
                  <ul className="space-y-2.5">
                    {recentFeed.map((ball) => {
                      const badge = getBallBadge(ball);
                      const isUpdated = updatedCommentarySeq === ball.seq;
                      return (
                        <li
                          key={ball.seq}
                          className={`flex gap-3 rounded-xl border p-3.5 transition-colors duration-500 ${
                            isUpdated
                              ? 'border-emerald-500/60 bg-emerald-950/25'
                              : 'border-slate-800/90 bg-slate-900/70 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex flex-col items-center gap-1 pt-0.5">
                            <span className="text-xs font-semibold tabular-nums text-slate-400">
                              {ball.scoreAfter.overs}
                            </span>
                            <span
                              className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                              <span>
                                <strong className="text-slate-200">{ball.bowler}</strong> to{' '}
                                <strong className="text-slate-200">{ball.batter}</strong>
                              </span>
                              <span className="tabular-nums text-slate-500">
                                {ball.scoreAfter.runs}/{ball.scoreAfter.wickets} · seq #{ball.seq}
                              </span>
                            </div>
                            <p className="mt-1 text-sm leading-relaxed text-slate-200 transition-opacity duration-300">
                              {ball.commentary}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <aside
                className={`space-y-3 lg:col-span-5 ${mobileTab !== 'feed' ? 'block' : 'hidden lg:block'}`}
              >
                {/* Desktop Side Tabs */}
                <div className="hidden grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 lg:grid">
                  {(
                    [
                      { id: 'predict', label: 'Predict' },
                      { id: 'chat', label: 'Fan Chat' },
                      { id: 'ask', label: 'Ask Match' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSideTab(tab.id)}
                      className={`rounded-lg py-1.5 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                        sideTab === tab.id
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {sideTab === 'predict' && (
                  <PredictTab
                    match={fallbackMatch}
                    latestBall={latestBall}
                    scorecard={activeScorecard}
                    leaderboard={leaderboard}
                    user={user}
                    token={token}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}

                {sideTab === 'chat' && (
                  <ChatTab
                    matchId={fallbackMatch.id}
                    messages={chatMessages}
                    user={user}
                    token={token}
                    onRequireAuth={() => setAuthModalOpen(true)}
                  />
                )}

                {sideTab === 'ask' && <AskTab matchId={fallbackMatch.id} token={token} />}
              </aside>
            </div>
          </>
        )}
      </main>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}
