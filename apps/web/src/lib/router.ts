import { useCallback, useEffect, useState } from 'react';

export type AppRoute = 'match' | 'login' | 'signup' | 'profile' | 'signed-out';

const ROUTE_PATHS: Record<AppRoute, string> = {
  match: '/',
  login: '/login',
  signup: '/signup',
  profile: '/profile',
  'signed-out': '/signed-out',
};

function parseRoute(pathname: string): AppRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/login') return 'login';
  if (normalized === '/signup') return 'signup';
  if (normalized === '/profile') return 'profile';
  if (normalized === '/signed-out') return 'signed-out';
  return 'match';
}

export function useAppRoute() {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? parseRoute(window.location.pathname) : 'match',
  );

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((next: AppRoute, options?: { replace?: boolean }) => {
    const targetPath = ROUTE_PATHS[next];
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      if (options?.replace) {
        window.history.replaceState(null, '', targetPath);
      } else {
        window.history.pushState(null, '', targetPath);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setRoute(next);
  }, []);

  return { route, navigate };
}
