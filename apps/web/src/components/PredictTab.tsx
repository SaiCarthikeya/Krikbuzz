import { useEffect, useMemo, useState } from 'react';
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
  if (bucket === '0-5') return { label: '0-5', sub: 'Low over' };
  if (bucket === '6-10') return { label: '6-10', sub: 'Par over' };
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
        lockReason: 'Match finished. Predictions reopen when the next cycle starts.',
      };
    }

    const nextOver = latestBall.over + 1;
    if (nextOver > match.oversPerInnings) {
      return {
        cycleId: latestBall.cycleId,
        innings: latestBall.innings,
        over: match.oversPerInnings,
        locked: true,
        lockReason: `Final over (Over ${match.oversPerInnings}) is already underway and locked.`,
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
        text: `Locked in "${bucket}" for Innings ${targetOver.innings}, Over ${targetOver.over}. Scored when the over ends!`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setFeedback({ kind: 'error', text: err.message });
      } else {
        setFeedback({ kind: 'error', text: 'Failed to submit prediction. Please try again.' });
      }
    } finally {
      setSubmittingBucket(null);
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
              Predict Next Over Runs
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Exact match <span className="font-semibold text-emerald-300">+10 pts</span> · Adjacent{' '}
              <span className="font-semibold text-amber-300">+3 pts</span> · Opposite{' '}
              <span className="font-semibold text-slate-400">0 pts</span>
            </p>
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
              targetOver.locked
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                : submitted
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-sky-500/40 bg-sky-500/15 text-sky-300'
            }`}
          >
            {targetOver.locked
              ? 'LOCKED'
              : submitted
                ? 'SUBMITTED'
                : `INN ${targetOver.innings} · OVER ${targetOver.over}`}
          </span>
        </div>

        {targetOver.locked ? (
          <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs text-slate-300">
            {targetOver.lockReason}
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-3 gap-2.5">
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
                  className={`flex flex-col items-center justify-center rounded-xl border px-2 py-4 transition focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                    isSelected
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : isDisabled
                        ? 'cursor-not-allowed border-slate-800 bg-slate-950/50 text-slate-500'
                        : 'border-slate-700 bg-slate-950 text-slate-100 hover:border-emerald-500 hover:bg-emerald-500/10'
                  }`}
                >
                  <span className="text-xl font-extrabold tabular-nums">{meta.label}</span>
                  <span className="mt-0.5 text-[11px] font-medium opacity-80">
                    {submittingBucket === bucket ? 'Saving...' : isSelected ? 'Your pick' : meta.sub}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {!user && !targetOver.locked && (
          <p className="mt-3 text-center text-xs text-slate-400">
            <button
              type="button"
              onClick={onRequireAuth}
              className="font-semibold text-emerald-400 underline underline-offset-2 hover:text-emerald-300 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              Log in or sign up
            </button>{' '}
            to lock in your prediction.
          </p>
        )}

        {feedback && (
          <div
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              feedback.kind === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 shadow-lg">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
            Live Leaderboard
          </h2>
          <span className="text-xs text-slate-500">
            Updates after every over
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
            No predictions yet. Be the first on the board!
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-2 font-semibold">Rank</th>
                  <th className="py-2 px-2 font-semibold">Fan</th>
                  <th className="py-2 px-2 text-right font-semibold">Points</th>
                  <th className="py-2 pl-2 text-right font-semibold">Accuracy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {leaderboard.map((entry) => {
                  const isMe = user?.id === entry.userId;
                  const pct =
                    entry.totalPredictions > 0
                      ? Math.round((entry.correctPredictions / entry.totalPredictions) * 100)
                      : 0;
                  return (
                    <tr
                      key={entry.userId}
                      className={isMe ? 'bg-emerald-500/10 text-emerald-100' : 'text-slate-200'}
                    >
                      <td className="py-2.5 pr-2 font-bold tabular-nums text-slate-300">
                        #{entry.rank}
                      </td>
                      <td className="py-2.5 px-2 font-medium">
                        {entry.name}
                        {isMe && (
                          <span className="ml-1.5 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                            You
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right font-extrabold tabular-nums text-emerald-400">
                        {entry.points}
                      </td>
                      <td className="py-2.5 pl-2 text-right text-xs tabular-nums text-slate-400">
                        {entry.correctPredictions}/{entry.totalPredictions} ({pct}%)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
