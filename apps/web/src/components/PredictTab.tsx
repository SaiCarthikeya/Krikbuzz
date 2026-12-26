import { useEffect, useMemo, useState } from 'react';
import { Lock, Medal, Target, Trophy } from 'lucide-react';
import {
  PREDICTION_BUCKETS,
  type AuthUser,
  type Ball,
  type LeaderboardEntry,
  type MatchSummary,
  type PredictionBucket,
  type Scorecard,
} from '@krikbuzz/shared';
import { ApiError, submitPrediction } from '../lib/api';
import { cn } from '../lib/utils';
import { CricketStumpsArt, UserAvatar } from './CricketAssets';
import { Alert } from './ui/alert';
import { Badge } from './ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';

interface PredictTabProps {
  match: MatchSummary;
  latestBall: Ball | null;
  scorecard: Scorecard;
  leaderboard: LeaderboardEntry[];
  user: AuthUser | null;
  token: string | null;
  onRequireAuth: () => void;
}

interface StoredPrediction {
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
}

function getBucketMeta(bucket: PredictionBucket): { label: string; sub: string } {
  if (bucket === '0-5') return { label: '0-5', sub: 'Tight over' };
  if (bucket === '6-10') return { label: '6-10', sub: 'Steady over' };
  return { label: '11+', sub: 'Big over' };
}

function storageKey(matchId: string, userId: string): string {
  return `krikbuzz_predictions_${matchId}_${userId}`;
}

function loadSavedPredictions(matchId: string, userId: string): Record<string, StoredPrediction> {
  try {
    const raw = window.localStorage.getItem(storageKey(matchId, userId));
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, StoredPrediction>;
  } catch {
    return {};
  }
}

function persistPredictions(
  matchId: string,
  userId: string,
  map: Record<string, StoredPrediction>,
): void {
  try {
    window.localStorage.setItem(storageKey(matchId, userId), JSON.stringify(map));
  } catch {
    // Ignore storage quota issues
  }
}

export function PredictTab({
  match,
  latestBall,
  scorecard,
  leaderboard,
  user,
  token,
  onRequireAuth,
}: PredictTabProps) {
  const [savedPredictions, setSavedPredictions] = useState<Record<string, StoredPrediction>>({});
  const [submittingBucket, setSubmittingBucket] = useState<PredictionBucket | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!user) {
      setSavedPredictions({});
      return;
    }
    setSavedPredictions(loadSavedPredictions(match.id, user.id));
  }, [match.id, user]);

  const targetOver = useMemo(() => {
    if (!latestBall) {
      return {
        cycleId: match.cycleId,
        innings: match.currentInnings,
        over: match.currentOver,
        locked: false,
        lockReason: null as string | null,
      };
    }

    const oversComplete = latestBall.scoreAfter.overs === `${match.oversPerInnings}.0`;
    const allOut = latestBall.scoreAfter.wickets >= 10;
    const targetChased =
      latestBall.innings === 2 &&
      scorecard.target !== null &&
      latestBall.scoreAfter.runs >= scorecard.target;
    const inningsEnded = oversComplete || allOut || targetChased;

    if (inningsEnded) {
      if (latestBall.innings === 1) {
        return {
          cycleId: latestBall.cycleId,
          innings: 2 as const,
          over: 1,
          locked: false,
          lockReason: null,
        };
      }
      return {
        cycleId: latestBall.cycleId,
        innings: 2 as const,
        over: match.oversPerInnings,
        locked: true,
        lockReason: 'Match wrapped — picks reopen when the next game starts.',
      };
    }

    const nextOver = latestBall.over + 1;
    if (nextOver > match.oversPerInnings) {
      return {
        cycleId: latestBall.cycleId,
        innings: latestBall.innings,
        over: match.oversPerInnings,
        locked: true,
        lockReason: `Last over (Over ${match.oversPerInnings}) is already underway — picks are closed.`,
      };
    }

    return {
      cycleId: latestBall.cycleId,
      innings: latestBall.innings,
      over: nextOver,
      locked: false,
      lockReason: null,
    };
  }, [latestBall, match, scorecard.target]);

  const predictionKey = `${targetOver.cycleId}-${targetOver.innings}-${targetOver.over}`;
  const submitted = savedPredictions[predictionKey] ?? null;

  useEffect(() => {
    setFeedback(null);
  }, [predictionKey]);

  const handlePredict = async (bucket: PredictionBucket) => {
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    if (targetOver.locked || submitted || submittingBucket) return;

    setSubmittingBucket(bucket);
    setFeedback(null);

    try {
      await submitPrediction(match.id, token, {
        innings: targetOver.innings,
        over: targetOver.over,
        bucket,
      });

      const updated: Record<string, StoredPrediction> = {
        ...savedPredictions,
        [predictionKey]: {
          innings: targetOver.innings,
          over: targetOver.over,
          bucket,
        },
      };
      setSavedPredictions(updated);
      persistPredictions(match.id, user.id, updated);
      setFeedback({
        kind: 'success',
        text: `You picked ${bucket} for Over ${targetOver.over} (Inn ${targetOver.innings}). Points drop right after the over.`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setFeedback({ kind: 'error', text: err.message });
      } else {
        setFeedback({ kind: 'error', text: "Couldn't save your pick right now. Try again." });
      }
    } finally {
      setSubmittingBucket(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-1.5">
              <Target className="h-4 w-4 text-primary" />
              Call Over {targetOver.over}
            </CardTitle>
            <CardDescription>
              Exact <strong className="text-primary">+10 pts</strong> · Adjacent{' '}
              <strong className="text-amber-700 dark:text-amber-300">+3 pts</strong>
            </CardDescription>
          </div>
          <Badge
            variant={
              targetOver.locked ? 'destructive' : submitted ? 'default' : 'info'
            }
          >
            {targetOver.locked ? (
              <>
                <Lock className="h-3 w-3" /> Closed
              </>
            ) : submitted ? (
              `Picked ${submitted.bucket}`
            ) : (
              `Inn ${targetOver.innings} · Open`
            )}
          </Badge>
        </CardHeader>

        <CardContent className="space-y-3">
          {targetOver.locked ? (
            <div className="rounded-xl border border-border bg-muted/50 px-3.5 py-4 text-center text-xs text-muted-foreground">
              {targetOver.lockReason}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2.5">
              {PREDICTION_BUCKETS.map((bucket) => {
                const meta = getBucketMeta(bucket);
                const isSelected = submitted?.bucket === bucket;
                const isDisabled = Boolean(submitted) || submittingBucket !== null;

                return (
                  <button
                    key={bucket}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => void handlePredict(bucket)}
                    className={cn(
                      'flex flex-col items-center justify-center rounded-xl border px-2 py-4 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isSelected
                        ? 'border-primary bg-primary/10 text-primary shadow-sm'
                        : isDisabled
                          ? 'cursor-not-allowed border-border bg-muted/40 text-muted-foreground/70'
                          : 'border-border bg-background text-foreground hover:border-primary/60 hover:bg-primary/5',
                    )}
                  >
                    <span className="text-xl font-extrabold tabular-nums">{meta.label}</span>
                    <span className="mt-0.5 text-[11px] font-medium opacity-85">
                      {submittingBucket === bucket
                        ? 'Saving...'
                        : isSelected
                          ? 'Locked in'
                          : meta.sub}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {!user && !targetOver.locked && (
            <p className="text-center text-xs text-muted-foreground">
              <button
                type="button"
                onClick={onRequireAuth}
                className="font-semibold text-primary underline underline-offset-2 hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Sign in
              </button>{' '}
              to lock in your call.
            </p>
          )}

          {feedback && (
            <Alert variant={feedback.kind === 'success' ? 'success' : 'destructive'}>
              <span>{feedback.text}</span>
            </Alert>
          )}
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-1.5">
              <Trophy className="h-4 w-4 text-amber-500" />
              Standings
            </CardTitle>
            <CardDescription>Updates after every over</CardDescription>
          </div>
          {leaderboard.length > 0 && (
            <Badge variant="secondary" className="tabular-nums">
              {leaderboard.length} {leaderboard.length === 1 ? 'fan' : 'fans'}
            </Badge>
          )}
        </CardHeader>

        {leaderboard.length === 0 ? (
          <CardContent className="py-7 text-center">
            <CricketStumpsArt className="mx-auto h-12 w-12" />
            <p className="mt-2.5 text-xs font-semibold text-foreground">No picks yet</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Make a call above to claim the top spot.
            </p>
          </CardContent>
        ) : (
          <div className="divide-y divide-border/70">
            {leaderboard.map((entry) => {
              const isMe = user?.id === entry.userId;
              const pct =
                entry.totalPredictions > 0
                  ? Math.round((entry.correctPredictions / entry.totalPredictions) * 100)
                  : 0;
              const rankBadge =
                entry.rank === 1
                  ? 'text-amber-600 dark:text-amber-400'
                  : entry.rank === 2
                    ? 'text-slate-500 dark:text-slate-300'
                    : entry.rank === 3
                      ? 'text-orange-700 dark:text-orange-400'
                      : 'text-muted-foreground';

              return (
                <div
                  key={entry.userId}
                  className={cn(
                    'flex items-center justify-between gap-2 px-4 py-2.5 text-xs transition-colors',
                    isMe ? 'bg-primary/[0.08]' : 'hover:bg-muted/30',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className={cn('inline-flex w-5 shrink-0 items-center justify-center font-bold tabular-nums', rankBadge)}>
                      {entry.rank <= 3 ? <Medal className="h-3.5 w-3.5" /> : entry.rank}
                    </span>
                    <UserAvatar name={entry.name} size="xs" />
                    <span className="truncate font-medium text-foreground">
                      {entry.name}
                      {isMe && (
                        <span className="ml-1.5 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary">
                          You
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span className="hidden tabular-nums text-muted-foreground sm:inline">
                      {entry.correctPredictions}/{entry.totalPredictions} ({pct}%)
                    </span>
                    <span className="w-9 text-right text-sm font-extrabold tabular-nums text-primary">
                      {entry.points}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
