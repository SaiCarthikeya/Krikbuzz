import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff, ChevronDown, Moon, Radio, Sun } from 'lucide-react';
import type { AuthUser, SimulateBallRequest } from '@krikbuzz/shared';
import type { NotificationPermissionState } from '../lib/notifications';
import type { AppRoute } from '../lib/router';
import type { ThemeMode } from '../lib/theme';
import { cn } from '../lib/utils';
import { BrandMark, UserAvatar } from './CricketAssets';
import { Badge } from './ui/badge';
import { Button } from './ui/button';

interface HeaderProps {
  connectionState: string;
  user: AuthUser | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  wicketAlertsEnabled: boolean;
  notificationPermission: NotificationPermissionState;
  onToggleWicketAlerts: () => void;
  simulating: boolean;
  isOnline: boolean;
  canSimulate: boolean;
  onSimulateBall: (override?: SimulateBallRequest) => void;
  onNavigate: (route: AppRoute) => void;
}

interface ScenarioOption {
  id: string;
  label: string;
  hint: string;
  override?: SimulateBallRequest;
  toneClass: string;
}

const ADMIN_SCENARIOS: readonly ScenarioOption[] = [
  {
    id: 'dot',
    label: 'Dot',
    hint: '0',
    override: { runs: 0, extraType: null, isWicket: false },
    toneClass: 'hover:bg-muted',
  },
  {
    id: 'one',
    label: 'Single',
    hint: '1',
    override: { runs: 1, extraType: null, isWicket: false },
    toneClass: 'hover:bg-muted',
  },
  {
    id: 'two',
    label: 'Two',
    hint: '2',
    override: { runs: 2, extraType: null, isWicket: false },
    toneClass: 'hover:bg-muted',
  },
  {
    id: 'four',
    label: 'Four',
    hint: '4',
    override: { runs: 4, extraType: null, isWicket: false },
    toneClass: 'border-sky-500/30 bg-sky-500/10 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300',
  },
  {
    id: 'six',
    label: 'Six',
    hint: '6',
    override: { runs: 6, extraType: null, isWicket: false },
    toneClass:
      'border-violet-500/30 bg-violet-500/10 text-violet-700 hover:bg-violet-500/20 dark:text-violet-300',
  },
  {
    id: 'wicket',
    label: 'Wicket',
    hint: 'W',
    override: { runs: 0, extraType: null, isWicket: true },
    toneClass:
      'border-rose-500/35 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300',
  },
  {
    id: 'wide',
    label: 'Wide',
    hint: 'Wd',
    override: { runs: 0, extraType: 'wide', isWicket: false },
    toneClass:
      'border-amber-500/35 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300',
  },
  {
    id: 'noball',
    label: 'No Ball',
    hint: 'Nb',
    override: { runs: 0, extraType: 'noball', isWicket: false },
    toneClass:
      'border-amber-500/35 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300',
  },
];

function ConnectionPill({ state }: { state: string }) {
  const config: Record<string, { label: string; dot: string; variant: 'default' | 'warning' | 'destructive' }> = {
    connected: { label: 'Live', dot: 'bg-emerald-500 animate-live-pulse', variant: 'default' },
    connecting: { label: 'Connecting', dot: 'bg-amber-500', variant: 'warning' },
    reconnecting: { label: 'Reconnecting', dot: 'bg-amber-500 animate-pulse', variant: 'warning' },
    disconnected: { label: 'Offline', dot: 'bg-rose-500', variant: 'destructive' },
  };
  const info = config[state] ?? config.disconnected;

  return (
    <Badge variant={info.variant} className="gap-1.5 py-0.5">
      <span className={cn('h-1.5 w-1.5 rounded-full', info.dot)} aria-hidden="true" />
      <span>{info.label}</span>
    </Badge>
  );
}

function AdminScenarioControl({
  simulating,
  isOnline,
  onSimulateBall,
  mobile = false,
}: {
  simulating: boolean;
  isOnline: boolean;
  onSimulateBall: (override?: SimulateBallRequest) => void;
  mobile?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const disabled = simulating || !isOnline;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  const handleSelect = (override?: SimulateBallRequest) => {
    setOpen(false);
    onSimulateBall(override);
  };

  return (
    <div ref={containerRef} className={cn('relative', mobile ? 'w-full' : 'inline-flex')}>
      <div className={cn('inline-flex items-stretch overflow-hidden rounded-lg', mobile && 'w-full')}>
        <Button
          variant="warning"
          size="sm"
          disabled={disabled}
          onClick={() => handleSelect(undefined)}
          className={cn(
            'rounded-r-none border-r-0',
            mobile ? 'flex-1' : '',
          )}
        >
          <Radio className={cn('h-3.5 w-3.5', simulating && 'animate-pulse')} />
          {simulating ? 'Bowling...' : 'Simulate Ball'}
        </Button>
        <Button
          variant="warning"
          size="sm"
          disabled={disabled}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Choose simulated ball scenario"
          title="Choose scenario"
          onClick={() => setOpen((prev) => !prev)}
          className="rounded-l-none border-l border-amber-500/35 px-2"
        >
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} />
        </Button>
      </div>

      {open && (
        <div
          role="menu"
          aria-label="Simulate ball scenarios"
          className={cn(
            'animate-fade-in absolute top-full z-40 mt-2 rounded-xl border border-border bg-card p-3 shadow-lg',
            mobile ? 'left-0 right-0' : 'right-0 w-64',
          )}
        >
          <div className="mb-2 flex items-center justify-between px-0.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Bowl scenario
            </span>
            <span className="text-[10px] font-medium text-muted-foreground">Admin</span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {ADMIN_SCENARIOS.map((scenario) => (
              <button
                key={scenario.id}
                type="button"
                role="menuitem"
                disabled={disabled}
                onClick={() => handleSelect(scenario.override)}
                className={cn(
                  'flex items-center justify-between rounded-lg border border-border bg-background px-2.5 py-2 text-xs font-semibold text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                  scenario.toneClass,
                )}
              >
                <span>{scenario.label}</span>
                <span className="tabular-nums opacity-75">{scenario.hint}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            role="menuitem"
            disabled={disabled}
            onClick={() => handleSelect(undefined)}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary/70 px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <Radio className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            Random delivery
          </button>
        </div>
      )}
    </div>
  );
}

export function Header({
  connectionState,
  user,
  theme,
  onToggleTheme,
  wicketAlertsEnabled,
  notificationPermission,
  onToggleWicketAlerts,
  simulating,
  isOnline,
  canSimulate,
  onSimulateBall,
  onNavigate,
}: HeaderProps) {
  const alertsUnsupported = notificationPermission === 'unsupported';
  const alertsBlocked = notificationPermission === 'denied';
  const alertsActive = wicketAlertsEnabled && notificationPermission === 'granted';

  const alertsLabel = alertsUnsupported
    ? 'Wicket alerts are not supported in this browser'
    : alertsBlocked
      ? 'Wicket alerts blocked in browser settings'
      : alertsActive
        ? 'Disable wicket alerts'
        : 'Enable wicket alerts';

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-card/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('match')}
            className="flex items-center gap-2.5 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <BrandMark className="h-8 w-8" />
            <div className="leading-tight">
              <div className="text-sm font-bold tracking-tight text-foreground">Krikbuzz</div>
              <div className="hidden text-[11px] text-muted-foreground sm:block">
                Ball-by-ball live
              </div>
            </div>
          </button>
          <ConnectionPill state={connectionState} />
        </div>

        <div className="flex items-center gap-2">
          {user?.role === 'admin' && canSimulate && (
            <div className="hidden sm:block">
              <AdminScenarioControl
                simulating={simulating}
                isOnline={isOnline}
                onSimulateBall={onSimulateBall}
              />
            </div>
          )}

          {!alertsUnsupported && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onToggleWicketAlerts}
              aria-pressed={alertsActive}
              aria-label={alertsLabel}
              title={
                alertsBlocked
                  ? 'Notifications blocked — allow in browser settings'
                  : alertsActive
                    ? 'Wicket alerts: on'
                    : 'Wicket alerts: off'
              }
              className={cn(
                'border',
                alertsActive
                  ? 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15'
                  : alertsBlocked
                    ? 'border-rose-500/35 bg-rose-500/10 text-rose-600 hover:bg-rose-500/15 dark:text-rose-400'
                    : 'border-border bg-secondary/60 text-foreground hover:bg-accent',
              )}
            >
              {alertsBlocked ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
            </Button>
          )}

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to daylight mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Daylight mode' : 'Dark mode'}
            className="border border-border bg-secondary/60 text-foreground hover:bg-accent"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>

          {user ? (
            <button
              type="button"
              onClick={() => onNavigate('profile')}
              aria-label="Open profile"
              className="flex items-center gap-2 rounded-full border border-border bg-secondary/70 py-1 pl-1 pr-2.5 text-xs font-semibold text-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <UserAvatar name={user.name} role={user.role} size="xs" />
              <span className="max-w-[96px] truncate">{user.name}</span>
              {user.role === 'admin' && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                  Admin
                </span>
              )}
            </button>
          ) : (
            <Button size="sm" onClick={() => onNavigate('login')}>
              Sign in
            </Button>
          )}
        </div>
      </div>

      {user?.role === 'admin' && canSimulate && (
        <div className="border-t border-border/70 px-4 py-1.5 sm:hidden">
          <AdminScenarioControl
            simulating={simulating}
            isOnline={isOnline}
            onSimulateBall={onSimulateBall}
            mobile
          />
        </div>
      )}
    </header>
  );
}
