import { cn, getInitials } from '../lib/utils';

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={cn('h-8 w-8 shrink-0', className)}
    >
      <rect width="36" height="36" rx="10" className="fill-primary" />
      <circle
        cx="18"
        cy="18"
        r="10.5"
        className="stroke-primary-foreground"
        strokeOpacity="0.22"
        strokeWidth="1.5"
      />
      <path
        d="M12.5 9.5C15.5 13 17.5 17 18.5 26.5"
        className="stroke-primary-foreground"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M15.2 10.6L16.8 11.4M16.5 14.5L18.2 15.1M17.5 18.6L19.2 19M18.2 22.7L19.9 23"
        className="stroke-primary-foreground"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeDasharray="1 2"
      />
      <path
        d="M23.5 10.5C20.5 13.8 18.8 17.5 17.8 26.2"
        className="stroke-primary-foreground"
        strokeOpacity="0.35"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TeamCrest({ team, size = 'md' }: { team: string; size?: 'sm' | 'md' | 'lg' }) {
  const code = team.trim().toUpperCase().slice(0, 3);
  const dims =
    size === 'sm' ? 'h-7 w-7' : size === 'lg' ? 'h-12 w-12 sm:h-14 sm:w-14' : 'h-10 w-10 sm:h-11 sm:w-11';

  if (code === 'IND') {
    return (
      <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className={cn('shrink-0', dims)}>
        <circle cx="20" cy="20" r="19" fill="#0f3d91" stroke="#3b82f6" strokeOpacity="0.5" strokeWidth="1.5" />
        <path d="M5.5 15h29" stroke="#f97316" strokeWidth="2.5" strokeOpacity="0.92" />
        <path d="M5.5 25h29" stroke="#22c55e" strokeWidth="2.5" strokeOpacity="0.92" />
        <circle cx="20" cy="20" r="4.9" fill="#0f3d91" stroke="#ffffff" strokeWidth="1.6" />
        <circle cx="20" cy="20" r="1.4" fill="#ffffff" />
      </svg>
    );
  }

  if (code === 'AUS') {
    return (
      <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className={cn('shrink-0', dims)}>
        <circle cx="20" cy="20" r="19" fill="#14532d" stroke="#eab308" strokeOpacity="0.55" strokeWidth="1.5" />
        <path d="M7 22.5c4-5 9-7 13-7s9 2 13 7" stroke="#facc15" strokeWidth="2.2" strokeLinecap="round" />
        <polygon
          points="20,10 21.8,14.5 26.6,14.7 22.8,17.7 24.1,22.3 20,19.7 15.9,22.3 17.2,17.7 13.4,14.7 18.2,14.5"
          fill="#facc15"
          transform="translate(5 7) scale(0.75)"
        />
      </svg>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full border border-border bg-secondary text-xs font-bold tracking-tight text-secondary-foreground',
        dims,
      )}
    >
      {code}
    </div>
  );
}

export function StadiumHeroArt({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 900 280"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={cn('pointer-events-none select-none', className)}
    >
      <defs>
        <linearGradient id="kb-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--stadium-sky-a)" />
          <stop offset="100%" stopColor="var(--stadium-sky-b)" />
        </linearGradient>
        <radialGradient id="kb-glow" cx="76%" cy="22%" r="48%">
          <stop offset="0%" stopColor="var(--stadium-glow)" />
          <stop offset="100%" stopColor="transparent" />
        </radialGradient>
        <linearGradient id="kb-turf" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--stadium-turf-a)" />
          <stop offset="50%" stopColor="var(--stadium-turf-b)" />
          <stop offset="100%" stopColor="var(--stadium-turf-a)" />
        </linearGradient>
      </defs>
      <rect width="900" height="280" fill="url(#kb-sky)" />
      <rect width="900" height="280" fill="url(#kb-glow)" />
      <path d="M36 168 Q450 56 864 168 L864 226 L36 226 Z" fill="var(--stadium-stand)" opacity="0.55" />
      <path d="M80 148 Q450 74 820 148" fill="none" stroke="var(--stadium-stand-line)" strokeWidth="2" />
      <path d="M68 166 Q450 96 832 166" fill="none" stroke="var(--stadium-stand-line)" strokeWidth="2" />
      <path d="M56 184 Q450 118 844 184" fill="none" stroke="var(--stadium-stand-line)" strokeWidth="2" />
      <g opacity="0.5" className="stroke-muted-foreground" strokeWidth="3">
        <line x1="168" y1="138" x2="168" y2="54" />
        <line x1="732" y1="138" x2="732" y2="54" />
      </g>
      <g className="fill-primary" opacity="0.28">
        <rect x="148" y="38" width="40" height="16" rx="4" />
        <rect x="712" y="38" width="40" height="16" rx="4" />
      </g>
      <ellipse cx="450" cy="268" rx="560" ry="120" fill="url(#kb-turf)" />
      <g stroke="var(--stadium-turf-line)" strokeWidth="1.5">
        <ellipse cx="450" cy="268" rx="340" ry="64" fill="none" strokeDasharray="6 6" />
        <line x1="260" y1="186" x2="218" y2="280" />
        <line x1="355" y1="172" x2="340" y2="280" />
        <line x1="450" y1="168" x2="450" y2="280" />
        <line x1="545" y1="172" x2="560" y2="280" />
        <line x1="640" y1="186" x2="682" y2="280" />
      </g>
      <rect x="434" y="182" width="32" height="62" rx="4" className="fill-card" opacity="0.42" />
    </svg>
  );
}

export function AuthStadiumArt({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 600 720"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={cn('pointer-events-none select-none', className)}
    >
      <defs>
        <linearGradient id="kb-auth-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--stadium-sky-a)" />
          <stop offset="55%" stopColor="var(--stadium-turf-a)" />
          <stop offset="100%" stopColor="var(--stadium-turf-b)" />
        </linearGradient>
        <radialGradient id="kb-auth-spot" cx="50%" cy="18%" r="55%">
          <stop offset="0%" stopColor="var(--stadium-glow)" />
          <stop offset="100%" stopColor="transparent" />
        </radialGradient>
      </defs>
      <rect width="600" height="720" fill="url(#kb-auth-sky)" />
      <rect width="600" height="720" fill="url(#kb-auth-spot)" />
      {/* Stadium bowl rings */}
      <ellipse cx="300" cy="480" rx="440" ry="210" fill="none" stroke="var(--stadium-turf-line)" strokeWidth="2" />
      <ellipse cx="300" cy="495" rx="300" ry="136" fill="none" stroke="var(--stadium-turf-line)" strokeWidth="1.75" strokeDasharray="8 8" />
      <ellipse cx="300" cy="510" rx="180" ry="74" fill="none" stroke="var(--stadium-turf-line)" strokeWidth="1.5" />
      {/* Pitch strip */}
      <rect x="276" y="425" width="48" height="145" rx="6" className="fill-card" opacity="0.35" />
      <line x1="286" y1="448" x2="314" y2="448" stroke="var(--stadium-turf-line)" strokeWidth="2" />
      <line x1="286" y1="546" x2="314" y2="546" stroke="var(--stadium-turf-line)" strokeWidth="2" />
      {/* Stumps silhouette */}
      <g className="stroke-primary" strokeOpacity="0.45" strokeWidth="3" strokeLinecap="round">
        <line x1="292" y1="546" x2="292" y2="520" />
        <line x1="300" y1="546" x2="300" y2="520" />
        <line x1="308" y1="546" x2="308" y2="520" />
        <line x1="290" y1="520" x2="310" y2="520" strokeWidth="2.5" />
      </g>
      {/* Floodlight arcs */}
      <g className="stroke-primary" strokeOpacity="0.22" strokeWidth="1.5" fill="none">
        <path d="M90 120 Q300 40 510 120" />
        <path d="M120 155 Q300 88 480 155" />
      </g>
    </svg>
  );
}

export function CricketStumpsArt({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      aria-hidden="true"
      className={cn('h-14 w-14', className)}
    >
      <circle cx="40" cy="40" r="34" className="fill-primary/10 stroke-primary/20" strokeWidth="1.5" />
      <g className="stroke-primary" strokeWidth="3" strokeLinecap="round">
        <line x1="29" y1="58" x2="29" y2="27" />
        <line x1="40" y1="58" x2="40" y2="27" />
        <line x1="51" y1="58" x2="51" y2="27" />
        <line x1="27" y1="26" x2="38" y2="24" />
        <line x1="42" y1="24" x2="53" y2="26" />
      </g>
      <circle cx="54" cy="52" r="7" className="fill-rose-500/85 stroke-card" strokeWidth="2" />
    </svg>
  );
}

export function UserAvatar({
  name,
  role = 'fan',
  size = 'sm',
}: {
  name: string;
  role?: 'fan' | 'admin';
  size?: 'xs' | 'sm' | 'lg';
}) {
  const dims =
    size === 'xs'
      ? 'h-6 w-6 text-[10px]'
      : size === 'lg'
        ? 'h-16 w-16 text-xl'
        : 'h-7 w-7 text-[11px]';

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-bold tracking-tight',
        role === 'admin'
          ? 'bg-amber-500/20 text-amber-800 border border-amber-500/35 dark:text-amber-300'
          : 'bg-primary/15 text-primary border border-primary/25',
        dims,
      )}
    >
      {getInitials(name)}
    </span>
  );
}
