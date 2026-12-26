import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WifiOff, X } from 'lucide-react';
import type {
  AuthResponse,
  AuthUser,
  Ball,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchSummary,
  Scorecard,
  SimulateBallRequest,
} from '@krikbuzz/shared';
import {
  ApiError,
  fetchBalls,
  fetchChatMessages,
  fetchInningsSummaries,
  fetchLeaderboard,
  fetchMatches,
  fetchMe,
  getStoredToken,
  setStoredToken,
  simulateBall,
} from './lib/api';
import {
  getNotificationPermission,
  readWicketAlertsEnabled,
  requestNotificationPermission,
  showWicketNotification,
  writeWicketAlertsEnabled,
  type NotificationPermissionState,
} from './lib/notifications';
import { readOfflineCache, type OfflineScorecardCache, writeOfflineCache } from './lib/offlineCache';
import { useAppRoute } from './lib/router';
import { useTheme } from './lib/theme';
import { computeCycleStats, formatTime } from './lib/utils';
import { useMatchSocket } from './hooks/useMatchSocket';
import { Header } from './components/Header';
import { ScoreboardCard } from './components/ScoreboardCard';
import { BallFeed } from './components/BallFeed';
import { PredictTab } from './components/PredictTab';
import { ChatTab } from './components/ChatTab';
import { AskTab } from './components/AskTab';
import { AuthPage } from './components/AuthPage';
import { ProfilePage } from './components/ProfilePage';
import { SignedOutPage } from './components/SignedOutPage';
import { Alert } from './components/ui/alert';
import { Card } from './components/ui/card';
import { Skeleton } from './components/ui/skeleton';
import { TabsList, TabsTrigger } from './components/ui/tabs';

type MobileTab = 'feed' | 'predict' | 'chat' | 'ask';
type SideTab = 'predict' | 'chat' | 'ask';

function ScorecardSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading match scorecard">
      <Card className="p-5 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-3.5 w-48" />
          <Skeleton className="h-5 w-24 rounded-full" />
        </div>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <Skeleton className="h-12 w-12 rounded-full" />
            <div className="space-y-2">
              <Skeleton className="h-10 w-36" />
              <Skeleton className="h-3.5 w-44" />
            </div>
          </div>
          <div className="flex gap-5">
            <Skeleton className="h-10 w-14" />
            <Skeleton className="h-10 w-14" />
          </div>
        </div>
        <Skeleton className="mt-5 h-1.5 w-full rounded-full" />
        <div className="mt-4 flex gap-2">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Skeleton key={idx} className="h-7 w-7 rounded-full" />
          ))}
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-2.5 lg:col-span-7">
          {Array.from({ length: 4 }).map((_, idx) => (
            <Card key={idx} className="flex gap-3 p-3.5">
              <div className="flex w-10 flex-col items-center gap-1.5">
                <Skeleton className="h-3 w-7" />
                <Skeleton className="h-7 w-7 rounded-full" />
              </div>
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3 w-40" />
                <Skeleton className="h-4 w-full" />
              </div>
            </Card>
          ))}
        </div>
        <div className="hidden lg:col-span-5 lg:block">
          <Card className="space-y-4 p-4">
            <Skeleton className="h-9 w-full rounded-xl" />
            <div className="grid grid-cols-3 gap-2.5">
              {Array.from({ length: 3 }).map((_, idx) => (
                <Skeleton key={idx} className="h-20 rounded-xl" />
              ))}
            </div>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </Card>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const { theme, setTheme, toggleTheme } = useTheme();
  const { route, navigate } = useAppRoute();

  // Read cached snapshot once lazily on mount
  const initialCacheRef = useRef<OfflineScorecardCache | null | undefined>(undefined);
  if (initialCacheRef.current === undefined) {
    initialCacheRef.current = readOfflineCache();
  }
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
  const [initialInningsSummaries, setInitialInningsSummaries] = useState<InningsSummary[]>(
    () => cached?.inningsSummaries ?? [],
  );
  const [loading, setLoading] = useState<boolean>(() => !cached?.scorecard);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => cached?.savedAt ?? null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [user, setUser] = useState<AuthUser | null>(null);

  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');
  const [sideTab, setSideTab] = useState<SideTab>('predict');
  const [simulating, setSimulating] = useState(false);
  const [toast, setToast] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [showCompactBar, setShowCompactBar] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermissionState>(
    () => getNotificationPermission(),
  );
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState<boolean>(() => {
    const permission = getNotificationPermission();
    return permission === 'granted' && readWicketAlertsEnabled();
  });

  const heroSentinelRef = useRef<HTMLDivElement | null>(null);
  const lastNotifiedWicketSeqRef = useRef<number>(
    (cached?.balls ?? []).reduce((max, b) => Math.max(max, b.seq), 0),
  );
  const wicketAlertsEnabledRef = useRef<boolean>(wicketAlertsEnabled);
  const notificationPermissionRef = useRef<NotificationPermissionState>(notificationPermission);

  useEffect(() => {
    wicketAlertsEnabledRef.current = wicketAlertsEnabled;
  }, [wicketAlertsEnabled]);

  useEffect(() => {
    notificationPermissionRef.current = notificationPermission;
  }, [notificationPermission]);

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
          throw new Error('No live match available right now.');
        }
        const [ballsData, leaderboardData, chatData, summariesData] = await Promise.all([
          fetchBalls(activeMatch.id, 0),
          fetchLeaderboard(activeMatch.id).catch(() => ({ leaderboard: [] })),
          fetchChatMessages(activeMatch.id).catch(() => ({ messages: [] })),
          fetchInningsSummaries(activeMatch.id).catch(() => ({ summaries: [] })),
        ]);
        if (!active) return;
        setMatch(activeMatch);
        setInitialScorecard(activeMatch.scorecard);
        setInitialBalls(ballsData.balls);
        lastNotifiedWicketSeqRef.current = Math.max(
          lastNotifiedWicketSeqRef.current,
          ballsData.balls.reduce((max, b) => Math.max(max, b.seq), 0),
        );
        setInitialLeaderboard(leaderboardData.leaderboard);
        setInitialChatMessages(chatData.messages);
        setInitialInningsSummaries(summariesData.summaries);
        setLastSyncedAt(new Date().toISOString());
        setError(null);
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : "Couldn't load the live match.";
        if (initialCacheRef.current?.scorecard) {
          setToast({
            kind: 'error',
            text: `Couldn't refresh live scores (${message}). Showing your last saved view.`,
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
      setError("You're offline and there's no saved scorecard on this device yet.");
    }

    return () => {
      active = false;
    };
  }, [isOnline]);

  const handleLiveBall = useCallback((ball: Ball) => {
    if (!ball.isWicket) return;
    if (ball.seq <= lastNotifiedWicketSeqRef.current) return;

    // Guard against replayed historical wickets on reconnect
    const createdMs = Date.parse(ball.createdAt);
    const isFresh = !Number.isFinite(createdMs) || Math.abs(Date.now() - createdMs) <= 20_000;
    lastNotifiedWicketSeqRef.current = ball.seq;
    if (!isFresh) return;

    if (!wicketAlertsEnabledRef.current || notificationPermissionRef.current !== 'granted') {
      return;
    }

    void showWicketNotification(ball);
  }, []);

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
    initialInningsSummaries,
    onLiveBall: handleLiveBall,
    enabled: Boolean(match) && isOnline,
  });

  const activeScorecard = scorecard ?? match?.scorecard ?? null;

  useEffect(() => {
    if (!activeScorecard && balls.length === 0 && leaderboard.length === 0) return;
    writeOfflineCache({
      match,
      scorecard: activeScorecard,
      balls,
      leaderboard,
      inningsSummaries: inningsSummaries
        .filter((item) => item.highlights.length >= 3)
        .map((item) => ({
          matchId: match?.id ?? 'demo',
          cycleId: item.cycleId ?? match?.cycleId ?? 1,
          innings: item.innings,
          summary: item.summary,
          highlights: [item.highlights[0], item.highlights[1], item.highlights[2]],
          createdAt: item.createdAt ?? new Date().toISOString(),
        })),
    });
    if (isOnline) {
      setLastSyncedAt(new Date().toISOString());
    }
  }, [match, activeScorecard, balls, leaderboard, inningsSummaries, isOnline]);

  useEffect(() => {
    if (route !== 'match') {
      setShowCompactBar(false);
      return;
    }
    const target = heroSentinelRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        setShowCompactBar(!entries[0].isIntersecting);
      },
      { threshold: 0, rootMargin: '-56px 0px 0px 0px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [route, loading, activeScorecard]);

  const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const activeCycleId = latestBall?.cycleId ?? null;

  const activeCycleBalls = useMemo(() => {
    if (!latestBall) return balls;
    return balls.filter(
      (b) => b.cycleId === latestBall.cycleId && b.innings === latestBall.innings,
    );
  }, [balls, latestBall]);

  const cycleStats = useMemo(
    () => computeCycleStats(balls, activeCycleId),
    [balls, activeCycleId],
  );

  const recentStrip = useMemo(() => activeCycleBalls.slice(-10), [activeCycleBalls]);
  const displayConnectionState = isOnline ? connectionState : 'disconnected';

  const handleAuthSuccess = (auth: AuthResponse) => {
    setStoredToken(auth.token);
    setToken(auth.token);
    setUser(auth.user);
    setToast({
      kind: 'info',
      text:
        auth.user.role === 'admin'
          ? `Hey ${auth.user.name}, you're signed in as admin.`
          : `Hey ${auth.user.name}, you're in!`,
    });
    navigate('match', { replace: true });
  };

  const handleLogout = () => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
    setToast(null);
    navigate('signed-out');
  };

  const handleToggleWicketAlerts = async () => {
    const currentPermission = getNotificationPermission();
    setNotificationPermission(currentPermission);

    if (currentPermission === 'unsupported') {
      setToast({
        kind: 'error',
        text: 'Browser notifications are not supported on this device.',
      });
      return;
    }

    if (currentPermission === 'denied') {
      setWicketAlertsEnabled(false);
      writeWicketAlertsEnabled(false);
      setToast({
        kind: 'error',
        text: 'Notifications are blocked. Allow them in your browser site settings to get wicket alerts.',
      });
      return;
    }

    if (wicketAlertsEnabled && currentPermission === 'granted') {
      setWicketAlertsEnabled(false);
      writeWicketAlertsEnabled(false);
      setToast({ kind: 'info', text: 'Wicket alerts turned off.' });
      return;
    }

    const permission =
      currentPermission === 'granted'
        ? 'granted'
        : await requestNotificationPermission();
    setNotificationPermission(permission);

    if (permission === 'granted') {
      // Do not fire retroactively for already-seen deliveries
      lastNotifiedWicketSeqRef.current = Math.max(
        lastNotifiedWicketSeqRef.current,
        balls.reduce((max, b) => Math.max(max, b.seq), 0),
      );
      setWicketAlertsEnabled(true);
      writeWicketAlertsEnabled(true);
      setToast({ kind: 'info', text: 'Wicket alerts turned on for live wickets.' });
    } else if (permission === 'denied') {
      setWicketAlertsEnabled(false);
      writeWicketAlertsEnabled(false);
      setToast({
        kind: 'error',
        text: 'Notifications were blocked. You can re-enable them in browser settings anytime.',
      });
    }
  };

  const handleSimulateBall = async (override?: SimulateBallRequest) => {
    if (!match || !token || simulating) return;
    setSimulating(true);
    setToast(null);
    try {
      await simulateBall(match.id, token, override);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Couldn't bowl the next ball.";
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
          title: 'India vs Australia',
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
    <div className="min-h-screen bg-background text-foreground">
      <Header
        connectionState={displayConnectionState}
        user={user}
        theme={theme}
        onToggleTheme={toggleTheme}
        wicketAlertsEnabled={wicketAlertsEnabled}
        notificationPermission={notificationPermission}
        onToggleWicketAlerts={() => void handleToggleWicketAlerts()}
        simulating={simulating}
        isOnline={isOnline}
        canSimulate={Boolean(fallbackMatch)}
        onSimulateBall={(override) => void handleSimulateBall(override)}
        onNavigate={navigate}
      />

      {route === 'login' || route === 'signup' ? (
        <AuthPage
          initialMode={route === 'signup' ? 'signup' : 'login'}
          match={fallbackMatch}
          scorecard={activeScorecard}
          onModeChange={(next) => navigate(next, { replace: true })}
          onSuccess={handleAuthSuccess}
          onBack={() => navigate('match')}
        />
      ) : route === 'profile' && user ? (
        <ProfilePage
          user={user}
          leaderboard={leaderboard}
          theme={theme}
          onSetTheme={setTheme}
          onLogout={handleLogout}
          onBack={() => navigate('match')}
        />
      ) : route === 'signed-out' ? (
        <SignedOutPage
          scorecard={activeScorecard}
          onGoToMatch={() => navigate('match')}
          onSignIn={() => navigate('login')}
        />
      ) : (
        <main className="mx-auto max-w-5xl space-y-5 px-4 py-5 pb-12">
          {!isOnline && (
            <Alert role="status" aria-live="polite" variant="warning" className="items-center">
              <div className="flex items-center gap-2 font-semibold">
                <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>You're offline — showing last saved scorecard</span>
              </div>
              {lastSyncedAt && (
                <span className="shrink-0 tabular-nums opacity-85">
                  Saved {formatTime(lastSyncedAt)}
                </span>
              )}
            </Alert>
          )}

          {toast && (
            <Alert
              role={toast.kind === 'error' ? 'alert' : 'status'}
              variant={toast.kind === 'error' ? 'destructive' : 'success'}
              className="items-center"
            >
              <span className="font-medium">{toast.text}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss message"
                className="rounded p-0.5 opacity-75 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </Alert>
          )}

          {loading && <ScorecardSkeleton />}

          {error && !loading && !activeScorecard && (
            <Alert role="alert" variant="destructive" className="flex-col items-start gap-1 p-5">
              <p className="text-sm font-semibold">Couldn't load the live match</p>
              <p className="text-xs opacity-90">{error}</p>
            </Alert>
          )}

          {fallbackMatch && activeScorecard && !loading && (
            <>
              <div ref={heroSentinelRef}>
                <ScoreboardCard
                  match={fallbackMatch}
                  scorecard={activeScorecard}
                  latestBall={latestBall}
                  recentStrip={recentStrip}
                  innings1Stats={cycleStats.innings1}
                  innings2Stats={cycleStats.innings2}
                  showCompactBar={showCompactBar}
                />
              </div>

              {/* Mobile Segmented Tabs */}
              <div className="lg:hidden">
                <TabsList className="grid-cols-4">
                  {(
                    [
                      { id: 'feed', label: 'Live' },
                      { id: 'predict', label: 'Predict' },
                      { id: 'chat', label: 'Chat' },
                      { id: 'ask', label: 'Ask' },
                    ] as const
                  ).map((tab) => (
                    <TabsTrigger
                      key={tab.id}
                      active={mobileTab === tab.id}
                      onClick={() => handleSelectMobileTab(tab.id)}
                    >
                      {tab.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>

              {/* Broadcast Split Grid */}
              <div className="grid gap-5 lg:grid-cols-12">
                <div className={mobileTab === 'feed' ? 'lg:col-span-7' : 'hidden lg:col-span-7 lg:block'}>
                  <BallFeed
                    match={fallbackMatch}
                    balls={balls}
                    activeCycleId={activeCycleId ?? fallbackMatch.cycleId}
                    inningsSummaries={inningsSummaries}
                    updatedCommentarySeq={updatedCommentarySeq}
                    innings1Stats={cycleStats.innings1}
                    innings2Stats={cycleStats.innings2}
                  />
                </div>

                <aside
                  className={
                    mobileTab !== 'feed'
                      ? 'space-y-3 lg:col-span-5'
                      : 'hidden space-y-3 lg:col-span-5 lg:block'
                  }
                >
                  <div className="hidden lg:block">
                    <TabsList className="grid-cols-3">
                      {(
                        [
                          { id: 'predict', label: 'Predict' },
                          { id: 'chat', label: 'Crowd Chat' },
                          { id: 'ask', label: 'Match Q&A' },
                        ] as const
                      ).map((tab) => (
                        <TabsTrigger
                          key={tab.id}
                          active={sideTab === tab.id}
                          onClick={() => setSideTab(tab.id)}
                        >
                          {tab.label}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </div>

                  {sideTab === 'predict' && (
                    <PredictTab
                      match={fallbackMatch}
                      latestBall={latestBall}
                      scorecard={activeScorecard}
                      leaderboard={leaderboard}
                      user={user}
                      token={token}
                      onRequireAuth={() => navigate('login')}
                    />
                  )}

                  {sideTab === 'chat' && (
                    <ChatTab
                      matchId={fallbackMatch.id}
                      messages={chatMessages}
                      user={user}
                      token={token}
                      onRequireAuth={() => navigate('login')}
                    />
                  )}

                  {sideTab === 'ask' && <AskTab matchId={fallbackMatch.id} token={token} />}
                </aside>
              </div>
            </>
          )}
        </main>
      )}
    </div>
  );
}
