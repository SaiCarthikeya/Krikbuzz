import { ArrowLeft, LogOut, Moon, Sun, Target, Trophy } from 'lucide-react';
import type { AuthUser, LeaderboardEntry } from '@krikbuzz/shared';
import type { ThemeMode } from '../lib/theme';
import { cn } from '../lib/utils';
import { UserAvatar } from './CricketAssets';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';

interface ProfilePageProps {
  user: AuthUser;
  leaderboard: LeaderboardEntry[];
  theme: ThemeMode;
  onSetTheme: (mode: ThemeMode) => void;
  onLogout: () => void;
  onBack: () => void;
}

export function ProfilePage({
  user,
  leaderboard,
  theme,
  onSetTheme,
  onLogout,
  onBack,
}: ProfilePageProps) {
  const myStats = leaderboard.find((e) => e.userId === user.id) ?? null;
  const accuracy =
    myStats && myStats.totalPredictions > 0
      ? Math.round((myStats.correctPredictions / myStats.totalPredictions) * 100)
      : 0;

  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:py-10">
      <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 text-muted-foreground">
        <ArrowLeft className="h-4 w-4" />
        Back to live match
      </Button>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div className="flex items-center gap-4">
            <UserAvatar name={user.name} role={user.role} size="lg" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-foreground">{user.name}</h1>
                <Badge variant={user.role === 'admin' ? 'warning' : 'default'}>
                  {user.role === 'admin' ? 'Admin' : 'Fan'}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">{user.email}</p>
            </div>
          </div>

          <Button variant="outline" onClick={onLogout} className="text-destructive hover:bg-destructive/10 hover:text-destructive">
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </CardContent>
      </Card>

      <div className="grid grid-cols-3 gap-3">
        <Card className="p-4 text-center">
          <Trophy className="mx-auto h-4 w-4 text-amber-500" />
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-foreground">
            {myStats ? `#${myStats.rank}` : '—'}
          </p>
          <p className="text-xs text-muted-foreground">Rank</p>
        </Card>
        <Card className="p-4 text-center">
          <p className="mt-6 text-2xl font-extrabold tabular-nums text-primary">
            {myStats ? myStats.points : 0}
          </p>
          <p className="text-xs text-muted-foreground">Points</p>
        </Card>
        <Card className="p-4 text-center">
          <Target className="mx-auto h-4 w-4 text-primary" />
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-foreground">
            {myStats ? `${accuracy}%` : '—'}
          </p>
          <p className="text-xs text-muted-foreground">
            {myStats ? `${myStats.correctPredictions}/${myStats.totalPredictions} calls` : 'Accuracy'}
          </p>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Appearance</CardTitle>
            <CardDescription>Choose how Krikbuzz looks on this device</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => onSetTheme('light')}
            className={cn(
              'flex items-center gap-3 rounded-xl border p-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              theme === 'light'
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-background text-foreground hover:bg-muted/50',
            )}
          >
            <Sun className="h-5 w-5 shrink-0" />
            <div>
              <div className="text-sm font-semibold">Daylight</div>
              <div className="text-xs text-muted-foreground">Crisp daytime view</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onSetTheme('dark')}
            className={cn(
              'flex items-center gap-3 rounded-xl border p-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              theme === 'dark'
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-background text-foreground hover:bg-muted/50',
            )}
          >
            <Moon className="h-5 w-5 shrink-0" />
            <div>
              <div className="text-sm font-semibold">Dark</div>
              <div className="text-xs text-muted-foreground">Match-night lights</div>
            </div>
          </button>
        </CardContent>
      </Card>
    </div>
  );
}
