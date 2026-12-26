import type {
  AskResponse,
  AuthResponse,
  BallsResponse,
  ChatMessagesResponse,
  CreateChatMessageResponse,
  CreatePredictionRequest,
  CreatePredictionResponse,
  InningsSummariesResponse,
  LeaderboardResponse,
  MatchesResponse,
  MeResponse,
  SimulateBallRequest,
  SimulateBallResponse,
} from '@krikbuzz/shared';

const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');
const TOKEN_KEY = 'krikbuzz_auth_token';

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterSec: number | null;

  constructor(status: number, message: string, retryAfterSec: number | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

export function getWsBaseUrl(): string {
  const configured = (import.meta.env.VITE_WS_URL ?? '').trim();
  if (configured) return configured.replace(/\/+$/, '');
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}`;
}

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

interface FetchOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  token?: string | null;
}

async function fetchJson<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    const retryAfterHeader = res.headers.get('Retry-After');
    const parsedRetry = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : Number.NaN;
    const retryAfterSec = Number.isFinite(parsedRetry) && parsedRetry > 0 ? parsedRetry : null;
    try {
      const data = (await res.json()) as { error?: string };
      if (typeof data?.error === 'string' && data.error.trim()) {
        message = data.error;
      }
    } catch {
      // Keep generic message
    }
    throw new ApiError(res.status, message, retryAfterSec);
  }

  return (await res.json()) as T;
}

export async function fetchMatches(): Promise<MatchesResponse> {
  return fetchJson<MatchesResponse>('/api/matches');
}

export async function fetchBalls(matchId: string, since = 0): Promise<BallsResponse> {
  return fetchJson<BallsResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
  );
}

export async function fetchLeaderboard(matchId: string): Promise<LeaderboardResponse> {
  return fetchJson<LeaderboardResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
  );
}

export async function signup(payload: {
  email: string;
  password: string;
  name: string;
}): Promise<AuthResponse> {
  return fetchJson<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: payload,
  });
}

export async function login(payload: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  return fetchJson<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: payload,
  });
}

export async function fetchMe(token: string): Promise<MeResponse> {
  return fetchJson<MeResponse>('/api/auth/me', { token });
}

export async function simulateBall(
  matchId: string,
  token: string,
  override?: SimulateBallRequest,
): Promise<SimulateBallResponse> {
  return fetchJson<SimulateBallResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/simulate`,
    {
      method: 'POST',
      token,
      body: override,
    },
  );
}

export async function submitPrediction(
  matchId: string,
  token: string,
  payload: CreatePredictionRequest,
): Promise<CreatePredictionResponse> {
  return fetchJson<CreatePredictionResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    { method: 'POST', body: payload, token },
  );
}

export async function fetchChatMessages(matchId: string): Promise<ChatMessagesResponse> {
  return fetchJson<ChatMessagesResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
  );
}

export async function sendChatMessage(
  matchId: string,
  token: string,
  text: string,
): Promise<CreateChatMessageResponse> {
  return fetchJson<CreateChatMessageResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    { method: 'POST', body: { text }, token },
  );
}

export async function fetchInningsSummaries(
  matchId: string,
): Promise<InningsSummariesResponse> {
  return fetchJson<InningsSummariesResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/summaries`,
  );
}

export async function askMatch(
  matchId: string,
  question: string,
  token?: string | null,
): Promise<AskResponse> {
  return fetchJson<AskResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    { method: 'POST', body: { question }, token: token ?? undefined },
  );
}
