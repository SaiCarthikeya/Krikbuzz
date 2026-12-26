import { useMemo, useState } from 'react';
import { BarChart3, Sparkles, Table2 } from 'lucide-react';
import type { Ball, MatchSummary, WsInningsSummaryEvent } from '@krikbuzz/shared';
import { cn, getBallVisual, type InningsClientStats } from '../lib/utils';
import { CricketStumpsArt } from './CricketAssets';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';

interface BallFeedProps {
  match: MatchSummary;
  balls: Ball[];
  activeCycleId: number;
  inningsSummaries: WsInningsSummaryEvent[];
  updatedCommentarySeq: number | null;
  innings1Stats: InningsClientStats | null;
  innings2Stats: InningsClientStats | null;
}

function OverComparisonChart({
  match,
  innings1Stats,
  innings2Stats,
}: {
  match: MatchSummary;
  innings1Stats: InningsClientStats | null;
  innings2Stats: InningsClientStats | null;
}) {
  const overCount = Math.max(match.oversPerInnings, 1);
  const overs = Array.from({ length: overCount }, (_, idx) => idx + 1);
  const maxRuns = Math.max(
    18,
    ...overs.map((o) => innings1Stats?.overTotals.get(o) ?? 0),
    ...overs.map((o) => innings2Stats?.overTotals.get(o) ?? 0),
  );

  return (
    <Card>
      <CardHeader className="py-2.5">
        <CardTitle className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted-foreground">
          <BarChart3 className="h-3.5 w-3.5 text-primary" />
          Runs per over
        </CardTitle>
        <div className="flex items-center gap-3 text-[11px] font-medium text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-primary" />
            {match.teamA}
          </span>
          {innings2Stats && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" />
              {match.teamB}
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="pt-4">
        <div className="grid h-24 items-end gap-2" style={{ gridTemplateColumns: `repeat(${overCount}, minmax(0, 1fr))` }}>
          {overs.map((ov) => {
            const aRuns = innings1Stats?.overTotals.get(ov) ?? 0;
            const bRuns = innings2Stats?.overTotals.get(ov) ?? 0;
            return (
              <div key={ov} className="flex h-full flex-col items-center justify-end gap-1.5">
                <div className="flex h-full w-full items-end justify-center gap-1">
                  <div
                    title={`${match.teamA} Over ${ov}: ${aRuns} runs`}
                    className="w-3.5 rounded-t-md bg-primary transition-all duration-300 sm:w-4"
                    style={{ height: `${Math.max(aRuns > 0 ? 10 : 4, (aRuns / maxRuns) * 100)}%`, opacity: aRuns > 0 ? 1 : 0.2 }}
                  />
                  {innings2Stats && (
                    <div
                      title={`${match.teamB} Over ${ov}: ${bRuns} runs`}
                      className="w-3.5 rounded-t-md bg-sky-500 transition-all duration-300 sm:w-4"
                      style={{ height: `${Math.max(bRuns > 0 ? 10 : 4, (bRuns / maxRuns) * 100)}%`, opacity: bRuns > 0 ? 1 : 0.2 }}
                    />
                  )}
                </div>
                <span className="text-[11px] tabular-nums text-muted-foreground">Ov {ov}</span>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function MiniScorecard({
  match,
  stats,
}: {
  match: MatchSummary;
  stats: InningsClientStats;
}) {
  const battingTeam = stats.innings === 1 ? match.teamA : match.teamB;
  const bowlingTeam = stats.innings === 1 ? match.teamB : match.teamA;

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border bg-muted/40 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Batting · {battingTeam} ({stats.runs}/{stats.wickets} in {stats.overs})
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th className="px-4 py-2 font-medium">Batter</th>
              <th className="px-2 py-2 text-right font-medium">R</th>
              <th className="px-2 py-2 text-right font-medium">B</th>
              <th className="px-2 py-2 text-right font-medium">4s</th>
              <th className="px-2 py-2 text-right font-medium">6s</th>
              <th className="px-4 py-2 text-right font-medium">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {stats.batters.map((b) => (
              <tr key={b.name} className="hover:bg-muted/25">
                <td className="px-4 py-2 font-medium text-foreground">
                  {b.name}
                  {!b.isOut && <span className="ml-0.5 text-primary">*</span>}
                  {b.isOut && b.dismissal && (
                    <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                      {b.dismissal}
                    </span>
                  )}
                </td>
                <td className="px-2 py-2 text-right font-bold tabular-nums">{b.runs}</td>
                <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">{b.balls}</td>
                <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">{b.fours}</td>
                <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">{b.sixes}</td>
                <td className="px-4 py-2 text-right tabular-nums">{b.strikeRate.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="border-y border-border bg-muted/40 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Bowling · {bowlingTeam}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th className="px-4 py-2 font-medium">Bowler</th>
              <th className="px-2 py-2 text-right font-medium">O</th>
              <th className="px-2 py-2 text-right font-medium">R</th>
              <th className="px-2 py-2 text-right font-medium">W</th>
              <th className="px-4 py-2 text-right font-medium">Econ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {stats.bowlers.map((bw) => (
              <tr key={bw.name} className="hover:bg-muted/25">
                <td className="px-4 py-2 font-medium text-foreground">{bw.name}</td>
                <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">{bw.overs}</td>
                <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">{bw.runs}</td>
                <td className="px-2 py-2 text-right font-bold tabular-nums">{bw.wickets}</td>
                <td className="px-4 py-2 text-right tabular-nums">{bw.economy.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

interface OverGroup {
  key: string;
  innings: 1 | 2;
  over: number;
  runs: number;
  wickets: number;
  balls: Ball[];
}

export function BallFeed({
  match,
  balls,
  activeCycleId,
  inningsSummaries,
  updatedCommentarySeq,
  innings1Stats,
  innings2Stats,
}: BallFeedProps) {
  const [showStats, setShowStats] = useState(false);

  const visibleSummaries = useMemo(
    () =>
      inningsSummaries
        .filter((item) => item.cycleId === undefined || item.cycleId === activeCycleId)
        .sort((a, b) => b.innings - a.innings),
    [inningsSummaries, activeCycleId],
  );

  const overGroups = useMemo<OverGroup[]>(() => {
    const recent = [...balls].reverse().slice(0, 48);
    const groups: OverGroup[] = [];
    const byKey = new Map<string, OverGroup>();

    for (const ball of recent) {
      const key = `${ball.cycleId}-${ball.innings}-${ball.over}`;
      let group = byKey.get(key);
      if (!group) {
        group = {
          key,
          innings: ball.innings,
          over: ball.over,
          runs: 0,
          wickets: 0,
          balls: [],
        };
        byKey.set(key, group);
        groups.push(group);
      }
      group.balls.push(ball);
      group.runs += ball.runs + ball.extraRuns;
      if (ball.isWicket) group.wickets += 1;
    }

    return groups;
  }, [balls]);

  const activeStats = innings2Stats ?? innings1Stats;

  return (
    <section className="space-y-4">
      {visibleSummaries.length > 0 && (
        <div className="space-y-3" aria-live="polite">
          {visibleSummaries.map((item) => {
            const battingTeam = item.innings === 1 ? match.teamA : match.teamB;
            return (
              <Card
                key={`${item.cycleId ?? activeCycleId}-${item.innings}`}
                className="border-primary/25 bg-gradient-to-br from-primary/[0.06] via-card to-card"
              >
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge variant="default" className="gap-1.5">
                      <Sparkles className="h-3 w-3" />
                      Innings {item.innings} recap · {battingTeam}
                    </Badge>
                    <span className="text-[11px] font-medium text-muted-foreground">
                      3 key highlights
                    </span>
                  </div>
                  <p className="text-sm font-semibold leading-snug text-foreground">
                    {item.summary}
                  </p>
                  <ol className="space-y-1.5">
                    {item.highlights.slice(0, 3).map((highlight, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 rounded-lg border border-border/80 bg-background/70 px-3 py-2 text-xs leading-relaxed text-foreground/90"
                      >
                        <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold tabular-nums text-primary">
                          {idx + 1}
                        </span>
                        <span className="min-w-0 flex-1">{highlight}</span>
                      </li>
                    ))}
                  </ol>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Ball-by-ball
          </h2>
          <span className="text-xs tabular-nums text-muted-foreground">
            {balls.length} {balls.length === 1 ? 'delivery' : 'deliveries'}
          </span>
        </div>

        {activeStats && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowStats((prev) => !prev)}
            className="h-7 gap-1.5 rounded-full px-3 text-xs"
          >
            <Table2 className="h-3.5 w-3.5 text-primary" />
            {showStats ? 'Hide scorecard & chart' : 'Show scorecard & chart'}
          </Button>
        )}
      </div>

      {showStats && activeStats && (
        <div className="animate-fade-in space-y-3">
          <OverComparisonChart
            match={match}
            innings1Stats={innings1Stats}
            innings2Stats={innings2Stats}
          />
          <MiniScorecard match={match} stats={activeStats} />
          {innings2Stats && innings1Stats && (
            <MiniScorecard match={match} stats={innings1Stats} />
          )}
        </div>
      )}

      {overGroups.length === 0 ? (
        <Card className="p-8 text-center">
          <CricketStumpsArt className="mx-auto" />
          <p className="mt-3 text-sm font-semibold text-foreground">
            First ball coming up
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Players are set — live commentary will land right here.
          </p>
        </Card>
      ) : (
        <div className="space-y-4">
          {overGroups.map((group) => (
            <div key={group.key} className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Inn {group.innings} · Over {group.over}
                  </span>
                </div>
                <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground">
                  {group.runs} {group.runs === 1 ? 'run' : 'runs'}
                  {group.wickets > 0 ? ` · ${group.wickets} wkt` : ''}
                </span>
              </div>

              <ul className="space-y-2">
                {group.balls.map((ball) => {
                  const visual = getBallVisual(ball);
                  const isUpdated = updatedCommentarySeq === ball.seq;
                  return (
                    <li
                      key={ball.seq}
                      className={cn(
                        'animate-ball-in rounded-xl border p-3.5 transition-all duration-300',
                        visual.cardClass,
                        isUpdated && 'ring-2 ring-primary/40 border-primary/50',
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex w-10 shrink-0 flex-col items-center gap-1 pt-0.5">
                          <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
                            {ball.scoreAfter.overs}
                          </span>
                          <span
                            className={cn(
                              'inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums',
                              visual.pillClass,
                            )}
                          >
                            {visual.label}
                          </span>
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <span>
                                <strong className="font-semibold text-foreground">
                                  {ball.bowler}
                                </strong>{' '}
                                to{' '}
                                <strong className="font-semibold text-foreground">
                                  {ball.batter}
                                </strong>
                              </span>
                              {visual.tag && (
                                <span
                                  className={cn(
                                    'rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide',
                                    visual.tagClass,
                                  )}
                                >
                                  {visual.tag}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                              {ball.scoreAfter.runs}/{ball.scoreAfter.wickets}
                            </span>
                          </div>

                          <p className="text-sm leading-relaxed text-foreground/90">
                            {ball.commentary}
                          </p>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
