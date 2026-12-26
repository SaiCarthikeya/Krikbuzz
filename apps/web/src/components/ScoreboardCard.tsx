import type { Ball, MatchSummary, Scorecard } from '@krikbuzz/shared';
import { calculateRunRate, cn, getBallVisual, type InningsClientStats } from '../lib/utils';
import { StadiumHeroArt, TeamCrest } from './CricketAssets';
import { Badge } from './ui/badge';

interface ScoreboardCardProps {
  match: MatchSummary;
  scorecard: Scorecard;
  latestBall: Ball | null;
  recentStrip: Ball[];
  innings1Stats: InningsClientStats | null;
  innings2Stats: InningsClientStats | null;
  showCompactBar: boolean;
}

export function ScoreboardCard({
  match,
  scorecard,
  latestBall,
  recentStrip,
  innings1Stats,
  innings2Stats,
  showCompactBar,
}: ScoreboardCardProps) {
  const inningsNumber = latestBall?.innings ?? match.currentInnings;
  const totalLegalBalls = match.oversPerInnings * 6;
  const ballsLeft = Math.max(0, totalLegalBalls - scorecard.legalBalls);
  const progressPct = Math.min(100, (scorecard.legalBalls / totalLegalBalls) * 100);
  const runsNeeded =
    scorecard.target !== null ? Math.max(0, scorecard.target - scorecard.runs) : null;
  const reqRate =
    runsNeeded !== null && ballsLeft > 0 ? calculateRunRate(runsNeeded, ballsLeft) : null;

  const activeInningsStats = inningsNumber === 2 ? innings2Stats : innings1Stats;
  const topBatters = activeInningsStats?.batters.filter((b) => !b.isOut).slice(0, 2) ?? [];

  const compactLabel =
    runsNeeded !== null
      ? `Need ${runsNeeded} off ${ballsLeft}`
      : `RR ${scorecard.runRate.toFixed(2)}`;

  return (
    <>
      {/* Compact Sticky Ticker — slides in once hero scrolls past header */}
      <div
        aria-hidden={!showCompactBar}
        className={cn(
          'fixed left-0 right-0 top-[53px] z-20 border-b border-border bg-card/92 backdrop-blur-md transition-all duration-200',
          showCompactBar
            ? 'translate-y-0 opacity-100 pointer-events-auto'
            : '-translate-y-3 opacity-0 pointer-events-none',
        )}
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <TeamCrest team={scorecard.battingTeam} size="sm" />
            <div className="flex items-baseline gap-2 truncate">
              <span className="text-xs font-bold text-foreground">{scorecard.battingTeam}</span>
              <span className="text-sm font-extrabold tabular-nums text-foreground">
                {scorecard.runs}/{scorecard.wickets}
              </span>
              <span className="text-xs tabular-nums text-muted-foreground">
                ({scorecard.overs} ov)
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden text-xs text-muted-foreground sm:inline">
              vs {scorecard.bowlingTeam}
            </span>
            <Badge variant={runsNeeded !== null ? 'warning' : 'default'} className="tabular-nums">
              {compactLabel}
            </Badge>
          </div>
        </div>
      </div>

      {/* Hero Broadcast Scoreboard */}
      <section
        aria-live="polite"
        aria-atomic="false"
        className="relative overflow-hidden rounded-2xl border border-border bg-card shadow-card"
      >
        <StadiumHeroArt className="absolute inset-0 h-full w-full object-cover" />
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{ background: 'var(--hero-overlay)' }}
        />

        <div className="relative space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-medium text-muted-foreground">
              <span className="text-foreground">{match.title.replace(/\s*\(Live Demo\)\s*/i, '')}</span>
              <span aria-hidden="true">·</span>
              <span>{inningsNumber === 2 ? '2nd Innings' : '1st Innings'}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{match.oversPerInnings} overs</span>
            </div>

            {runsNeeded !== null ? (
              <Badge variant="default" className="tabular-nums">
                Need {runsNeeded} off {ballsLeft} {ballsLeft === 1 ? 'ball' : 'balls'}
              </Badge>
            ) : (
              <Badge variant="secondary">Batting first</Badge>
            )}
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-center gap-3.5 sm:gap-4">
              <TeamCrest team={scorecard.battingTeam} size="lg" />
              <div>
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <span className="text-3xl font-extrabold tracking-tight tabular-nums text-foreground sm:text-5xl">
                    {scorecard.runs}/{scorecard.wickets}
                  </span>
                  <span className="text-sm font-medium tabular-nums text-muted-foreground sm:text-base">
                    ({scorecard.overs} ov)
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>
                    {scorecard.battingTeam} vs{' '}
                    <strong className="font-semibold text-foreground">
                      {scorecard.bowlingTeam}
                    </strong>
                  </span>
                  {inningsNumber === 2 && scorecard.target !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        Target <strong className="text-foreground">{scorecard.target}</strong>
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-5 text-right">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  CRR
                </p>
                <p className="text-xl font-bold tabular-nums text-foreground sm:text-2xl">
                  {scorecard.runRate.toFixed(2)}
                </p>
              </div>
              {reqRate !== null && (
                <div className="border-l border-border pl-5">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    RRR
                  </p>
                  <p className="text-xl font-bold tabular-nums text-primary sm:text-2xl">
                    {reqRate.toFixed(2)}
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-3 pt-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/80">
              <div
                className="h-full rounded-full bg-primary transition-all duration-500"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs font-medium text-muted-foreground">Recent</span>
                {recentStrip.length === 0 ? (
                  <span className="text-xs text-muted-foreground">Opening over shortly</span>
                ) : (
                  recentStrip.map((ball) => {
                    const visual = getBallVisual(ball);
                    return (
                      <span
                        key={ball.seq}
                        title={`${ball.scoreAfter.overs} — ${ball.commentary}`}
                        className={cn(
                          'inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums transition-transform hover:scale-105',
                          visual.pillClass,
                        )}
                      >
                        {visual.label}
                      </span>
                    );
                  })
                )}
              </div>

              {topBatters.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {topBatters.map((b, i) => (
                    <span key={b.name} className="tabular-nums">
                      {i > 0 && <span className="mr-2 opacity-50">·</span>}
                      <strong className="font-medium text-foreground">{b.name}</strong> {b.runs}*
                      <span className="opacity-75"> ({b.balls})</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
