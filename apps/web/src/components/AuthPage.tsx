import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Eye, EyeOff, MessageSquare, Target, Trophy } from 'lucide-react';
import type { AuthResponse, MatchSummary, Scorecard } from '@krikbuzz/shared';
import { ApiError, login, signup } from '../lib/api';
import { AuthStadiumArt, BrandMark, TeamCrest } from './CricketAssets';
import { Alert } from './ui/alert';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';
import { Input } from './ui/input';
import { TabsList, TabsTrigger } from './ui/tabs';

interface AuthPageProps {
  initialMode: 'login' | 'signup';
  match: MatchSummary | null;
  scorecard: Scorecard | null;
  onModeChange: (mode: 'login' | 'signup') => void;
  onSuccess: (auth: AuthResponse) => void;
  onBack: () => void;
}

export function AuthPage({
  initialMode,
  match,
  scorecard,
  onModeChange,
  onSuccess,
  onBack,
}: AuthPageProps) {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
  }, [initialMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);

  const switchMode = (next: 'login' | 'signup') => {
    setMode(next);
    setError(null);
    onModeChange(next);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const auth =
        mode === 'login'
          ? await login({ email: email.trim(), password })
          : await signup({ email: email.trim(), password, name: name.trim() });
      onSuccess(auth);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Couldn't reach the server right now. Try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
      <div className="mb-5">
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 text-muted-foreground">
          <ArrowLeft className="h-4 w-4" />
          Back to live match
        </Button>
      </div>

      <Card className="grid overflow-hidden lg:grid-cols-12">
        {/* Visual Editorial Left Panel */}
        <div className="relative hidden flex-col justify-between overflow-hidden border-r border-border p-8 lg:col-span-6 lg:flex">
          <AuthStadiumArt className="absolute inset-0 h-full w-full object-cover" />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-card/85 via-card/60 to-card/90"
          />

          <div className="relative space-y-4">
            <div className="flex items-center gap-2.5">
              <BrandMark className="h-9 w-9" />
              <span className="text-base font-bold tracking-tight text-foreground">
                Krikbuzz Live
              </span>
            </div>

            <div className="space-y-2 pt-2">
              <h1 className="text-3xl font-extrabold leading-tight tracking-tight text-foreground">
                Every ball hits harder with the crowd.
              </h1>
              <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
                Call the next over, jump into live banter, and track your streak across the match.
              </p>
            </div>
          </div>

          <div className="relative space-y-4">
            <ul className="space-y-2.5 text-xs font-medium text-foreground">
              <li className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
                  <Target className="h-3.5 w-3.5" />
                </span>
                Predict runs in the upcoming over
              </li>
              <li className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
                  <Trophy className="h-3.5 w-3.5" />
                </span>
                Climb live standings after every over
              </li>
              <li className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
                  <MessageSquare className="h-3.5 w-3.5" />
                </span>
                React with fans in live crowd chat
              </li>
            </ul>

            {scorecard && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card/85 p-3.5 backdrop-blur">
                <div className="flex items-center gap-2.5">
                  <TeamCrest team={scorecard.battingTeam} size="sm" />
                  <div>
                    <div className="text-xs font-bold text-foreground">
                      {scorecard.battingTeam}{' '}
                      <span className="tabular-nums">
                        {scorecard.runs}/{scorecard.wickets}
                      </span>{' '}
                      <span className="font-medium tabular-nums text-muted-foreground">
                        ({scorecard.overs})
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {match ? match.title.replace(/\s*\(Live Demo\)\s*/i, '') : `vs ${scorecard.bowlingTeam}`}
                    </div>
                  </div>
                </div>
                <Badge variant="default" className="gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-live-pulse" />
                  Live
                </Badge>
              </div>
            )}
          </div>
        </div>

        {/* Form Right Panel */}
        <CardContent className="flex flex-col justify-center p-6 sm:p-10 lg:col-span-6">
          <div className="mx-auto w-full max-w-sm space-y-6">
            <div className="space-y-1.5">
              <h2 className="text-2xl font-bold tracking-tight text-foreground">
                {mode === 'login' ? 'Welcome back' : 'Join the crowd'}
              </h2>
              <p className="text-sm text-muted-foreground">
                {mode === 'login'
                  ? 'Pick up your streak and jump back into the chat.'
                  : 'Create a free fan account to call overs and chat live.'}
              </p>
            </div>

            <TabsList className="grid-cols-2">
              <TabsTrigger active={mode === 'login'} onClick={() => switchMode('login')}>
                Sign in
              </TabsTrigger>
              <TabsTrigger active={mode === 'signup'} onClick={() => switchMode('signup')}>
                Create account
              </TabsTrigger>
            </TabsList>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {mode === 'signup' && (
                <div className="space-y-1.5">
                  <label htmlFor="auth-name" className="text-xs font-semibold text-foreground">
                    Your name
                  </label>
                  <Input
                    id="auth-name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ravi"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="auth-email" className="text-xs font-semibold text-foreground">
                  Email
                </label>
                <Input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="auth-password" className="text-xs font-semibold text-foreground">
                  Password
                </label>
                <div className="relative">
                  <Input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={mode === 'signup' ? 6 : 1}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'At least 6 characters' : 'Your password'}
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <Alert role="alert" variant="destructive">
                  <span>{error}</span>
                </Alert>
              )}

              <Button type="submit" size="lg" disabled={submitting} className="w-full">
                {submitting
                  ? mode === 'login'
                    ? 'Signing in...'
                    : 'Creating account...'
                  : mode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
              </Button>
            </form>

            <p className="text-center text-xs text-muted-foreground">
              {mode === 'login' ? 'New here? ' : 'Already have an account? '}
              <button
                type="button"
                onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}
                className="font-semibold text-primary underline underline-offset-2 hover:text-primary/80"
              >
                {mode === 'login' ? 'Create an account' : 'Sign in instead'}
              </button>
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
