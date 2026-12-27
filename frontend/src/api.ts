import type {
  BallRecord,
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  OverBucket,
  PredictionRecord,
  User,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${url}`, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function login(email: string, password: string) {
  return requestJson<{ token: string; user: User }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function signup(email: string, password: string, name: string) {
  return requestJson<{ token: string; user: User }>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password, name }),
  });
}

export function fetchMatches() {
  return requestJson<{ matches: MatchSummary[] }>('/api/matches');
}

export function fetchBallsSince(matchId: string, since: number) {
  return requestJson<{ balls: BallRecord[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
  );
}

export function fetchLeaderboard(matchId: string) {
  return requestJson<{ leaderboard: LeaderboardEntry[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
  );
}

export function fetchMyPredictions(matchId: string, token: string) {
  return requestJson<{ predictions: PredictionRecord[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {},
    token,
  );
}

export function submitPrediction(
  matchId: string,
  token: string,
  payload: { innings: number; over: number; bucket: OverBucket },
) {
  return requestJson<{ prediction: PredictionRecord }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

export function fetchChatHistory(matchId: string) {
  return requestJson<{ messages: ChatMessage[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
  );
}

export function sendChatMessage(matchId: string, token: string, text: string) {
  return requestJson<{ message: ChatMessage }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: 'POST',
      body: JSON.stringify({ text }),
    },
    token,
  );
}

export function askMatch(matchId: string, question: string) {
  return requestJson<{ answer: string }>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: 'POST',
      body: JSON.stringify({ question }),
    },
  );
}

export function triggerSimulate(matchId: string, token: string) {
  return requestJson<{ ball: BallRecord; match: MatchSummary }>(
    `/api/matches/${encodeURIComponent(matchId)}/simulate`,
    { method: 'POST' },
    token,
  );
}
