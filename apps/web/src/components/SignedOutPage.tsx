import { ArrowRight, LogIn } from 'lucide-react';
import type { Scorecard } from '@krikbuzz/shared';
import { CricketStumpsArt, TeamCrest } from './CricketAssets';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';

interface SignedOutPageProps {
  scorecard: Scorecard | null;
  onGoToMatch: () => void;
  onSignIn: () => void;
}

export function SignedOutPage({ scorecard, onGoToMatch, onSignIn }: SignedOutPageProps) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-14 sm:py-20">
      <Card className="w-full text-center">
        <CardContent className="space-y-5 p-8">
          <CricketStumpsArt className="mx-auto h-16 w-16" />

          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              You're signed out
            </h1>
            <p className="text-sm text-muted-foreground">
              You can still follow every ball live. Sign back in anytime to call overs and chat.
            </p>
          </div>

          {scorecard && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/45 px-3.5 py-2.5 text-left">
              <div className="flex items-center gap-2.5">
                <TeamCrest team={scorecard.battingTeam} size="sm" />
                <div className="text-xs">
                  <div className="font-bold text-foreground tabular-nums">
                    {scorecard.battingTeam} {scorecard.runs}/{scorecard.wickets}{' '}
                    <span className="font-normal text-muted-foreground">({scorecard.overs})</span>
                  </div>
                  <div className="text-muted-foreground">vs {scorecard.bowlingTeam}</div>
                </div>
              </div>
              <Badge variant="default">Live</Badge>
            </div>
          )}

          <div className="flex flex-col gap-2.5 pt-1 sm:flex-row">
            <Button onClick={onGoToMatch} className="flex-1">
              Back to match
              <ArrowRight className="h-4 w-4" />
            </Button>
            <Button variant="outline" onClick={onSignIn} className="flex-1">
              <LogIn className="h-4 w-4" />
              Sign back in
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
