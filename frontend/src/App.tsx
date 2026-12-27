import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ApiError,
  askMatch,
  fetchBallsSince,
  fetchChatHistory,
  fetchLeaderboard,
  fetchMatches,
  fetchMyPredictions,
  sendChatMessage,
  submitPrediction,
  triggerSimulate,
} from './api';
import { AuthModal } from './components/AuthModal';
import type {
  BallRecord,
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  OverBucket,
  PredictionRecord,
  User,
} from './types';

type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'error';
type MobileTab = 'feed' | 'predict' | 'chat' | 'ask';

const STORAGE_TOKEN_KEY = 'krikbuzz_token';
const STORAGE_USER_KEY = 'krikbuzz_user';

function loadStoredAuth(): { token: string | null; user: User | null } {
  try {
    const token = localStorage.getItem(STORAGE_TOKEN_KEY);
    const rawUser = localStorage.getItem(STORAGE_USER_KEY);
    if (!token || !rawUser) return { token: null, user: null };
    return { token, user: JSON.parse(rawUser) as User };
  } catch {
    return { token: null, user: null };
  }
}

function ballBadgeInfo(ball: BallRecord): { label: string; kind: string } {
  if (ball.isWicket) return { label: 'W', kind: 'W' };
  if (ball.extraType === 'wide') return { label: `${ball.extras}wd`, kind: 'extra' };
  if (ball.extraType === 'noball') return { label: `${ball.runsOffBat + ball.extras}nb`, kind: 'extra' };
  if (ball.runsOffBat === 4) return { label: '4', kind: '4' };
  if (ball.runsOffBat === 6) return { label: '6', kind: '6' };
  return { label: String(ball.runsOffBat + ball.extras), kind: 'run' };
}

export function App() {
  const initialAuth = loadStoredAuth();
  const [token, setToken] = useState<string | null>(initialAuth.token);
  const [user, setUser] = useState<User | null>(initialAuth.user);
  const [authModal, setAuthModal] = useState<'login' | 'signup' | null>(null);

  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>('demo');
  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connState, setConnState] = useState<ConnectionState>('connecting');

  const [activeTab, setActiveTab] = useState<MobileTab>('feed');

  const [selectedBucket, setSelectedBucket] = useState<OverBucket>('6-10');
  const [predStatus, setPredStatus] = useState<string | null>(null);
  const [predError, setPredError] = useState<string | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatSending, setChatSending] = useState(false);

  const [askInput, setAskInput] = useState('');
  const [askAnswer, setAskAnswer] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [askLoading, setAskLoading] = useState(false);

  const [simLoading, setSimLoading] = useState(false);
  const [simFeedback, setSimFeedback] = useState<string | null>(null);

  const lastSeqRef = useRef(0);

  const refreshLeaderboardAndPredictions = useCallback(
    async (matchId: string, activeToken: string | null) => {
      try {
        const lbRes = await fetchLeaderboard(matchId);
        setLeaderboard(lbRes.leaderboard);
      } catch {
        // Keep previous leaderboard if transient error occurs.
      }
      if (activeToken) {
        try {
          const predRes = await fetchMyPredictions(matchId, activeToken);
          setMyPredictions(predRes.predictions);
        } catch {
          // Ignore expired token here; user can re-authenticate on action.
        }
      } else {
        setMyPredictions([]);
      }
    },
    [],
  );

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const mRes = await fetchMatches();
      setMatches(mRes.matches);
      const target =
        mRes.matches.find((m) => m.id === selectedMatchId) ?? mRes.matches[0] ?? null;

      if (!target) {
        setMatch(null);
        setBalls([]);
        setLoading(false);
        return;
      }

      if (target.id !== selectedMatchId) {
        setSelectedMatchId(target.id);
      }
      setMatch(target);

      const [ballsRes, chatRes] = await Promise.all([
        fetchBallsSince(target.id, 0),
        fetchChatHistory(target.id),
      ]);

      setBalls(ballsRes.balls);
      lastSeqRef.current = ballsRes.balls.reduce((max, b) => Math.max(max, b.seq), 0);
      setChatMessages(chatRes.messages);
      await refreshLeaderboardAndPredictions(target.id, token);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load match data');
    } finally {
      setLoading(false);
    }
  }, [selectedMatchId, token, refreshLeaderboardAndPredictions]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    if (!selectedMatchId) return;

    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;
      setConnState(attempt === 0 ? 'connecting' : 'reconnecting');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsBase = (import.meta.env.VITE_WS_BASE_URL || `${proto}//${window.location.host}`).replace(/\/+$/, '');
      const wsUrl = `${wsBase}/ws?matchId=${encodeURIComponent(selectedMatchId)}&since=${lastSeqRef.current}`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        if (cancelled) return;
        attempt = 0;
        setConnState('connected');
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(String(event.data)) as
            | { type: 'ball'; seq: number; ball: BallRecord; match?: MatchSummary }
            | { type: 'commentary'; seq: number; commentary: string }
            | { type: 'chat'; message: ChatMessage };

          if (msg.type === 'ball') {
            lastSeqRef.current = Math.max(lastSeqRef.current, msg.seq);
            setBalls((prev) => {
              if (prev.some((b) => b.seq === msg.seq)) return prev;
              return [...prev, msg.ball].sort((a, b) => a.seq - b.seq);
            });
            if (msg.match) {
              setMatch(msg.match);
            }
            if (msg.ball.isLegal && msg.ball.ballInOver === 6) {
              void refreshLeaderboardAndPredictions(selectedMatchId, token);
            }
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b,
              ),
            );
          } else if (msg.type === 'chat') {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) return prev;
              return [...prev.slice(-49), msg.message];
            });
          }
        } catch {
          // Ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        setConnState('reconnecting');
        const delayMs = Math.min(5000, 1000 * Math.pow(1.5, attempt));
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        if (!cancelled) {
          setConnState('error');
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [selectedMatchId, token, refreshLeaderboardAndPredictions]);

  function handleAuthSuccess(newToken: string, newUser: User) {
    localStorage.setItem(STORAGE_TOKEN_KEY, newToken);
    localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
    void refreshLeaderboardAndPredictions(selectedMatchId, newToken);
  }

  function handleLogout() {
    localStorage.removeItem(STORAGE_TOKEN_KEY);
    localStorage.removeItem(STORAGE_USER_KEY);
    setToken(null);
    setUser(null);
    setMyPredictions([]);
  }

  const nextPredictableOver = match ? Math.floor(match.legalBalls / 6) + 2 : 2;
  const currentInnings = match?.innings ?? 1;

  async function handleSubmitPrediction(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      setAuthModal('login');
      return;
    }
    setPredError(null);
    setPredStatus(null);
    try {
      const res = await submitPrediction(selectedMatchId, token, {
        innings: currentInnings,
        over: nextPredictableOver,
        bucket: selectedBucket,
      });
      setPredStatus(
        `Locked in ${res.prediction.bucket} runs for Innings ${res.prediction.innings}, Over ${res.prediction.over}.`,
      );
      await refreshLeaderboardAndPredictions(selectedMatchId, token);
    } catch (err) {
      setPredError(err instanceof ApiError ? err.message : 'Could not submit prediction');
    }
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      setAuthModal('login');
      return;
    }
    const text = chatInput.trim();
    if (!text) return;

    setChatError(null);
    setChatSending(true);
    try {
      await sendChatMessage(selectedMatchId, token, text);
      setChatInput('');
    } catch (err) {
      setChatError(err instanceof ApiError ? err.message : 'Failed to send message');
    } finally {
      setChatSending(false);
    }
  }

  async function handleAskMatch(e: FormEvent) {
    e.preventDefault();
    const q = askInput.trim();
    if (!q) return;

    setAskError(null);
    setAskLoading(true);
    try {
      const res = await askMatch(selectedMatchId, q);
      setAskAnswer(res.answer);
    } catch (err) {
      setAskError(err instanceof ApiError ? err.message : 'Failed to query match stats');
    } finally {
      setAskLoading(false);
    }
  }

  async function handleAdminSimulate() {
    if (!token) return;
    setSimLoading(true);
    setSimFeedback(null);
    try {
      const res = await triggerSimulate(selectedMatchId, token);
      setSimFeedback(`Simulated seq #${res.ball.seq}`);
    } catch (err) {
      setSimFeedback(err instanceof ApiError ? err.message : 'Simulate failed');
    } finally {
      setSimLoading(false);
    }
  }

  const orderedBalls = [...balls].reverse();

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group">
          <span className="brand-mark" aria-hidden="true">
            KB
          </span>
          <div>
            <h1 className="brand-title">Krikbuzz Live</h1>
          </div>
          <span className="conn-pill" data-state={connState} role="status" aria-live="polite">
            <span className="conn-dot" aria-hidden="true" />
            {connState === 'connected'
              ? 'Live Stream'
              : connState === 'reconnecting'
                ? 'Reconnecting...'
                : connState === 'connecting'
                  ? 'Connecting...'
                  : 'Stream Error'}
          </span>
        </div>

        <div className="auth-controls">
          {matches.length > 1 && (
            <label>
              <span className="sr-only">Select match</span>
              <select
                className="input"
                value={selectedMatchId}
                onChange={(e) => setSelectedMatchId(e.target.value)}
                style={{ width: 'auto' }}
              >
                {matches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </label>
          )}

          {user ? (
            <>
              <span className="user-badge">
                {user.name} ({user.role})
              </span>
              {user.role === 'admin' && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleAdminSimulate}
                  disabled={simLoading}
                >
                  {simLoading ? 'Simulating...' : 'Simulate Ball'}
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={handleLogout}>
                Sign out
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-sm" onClick={() => setAuthModal('login')}>
                Sign in
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setAuthModal('signup')}
              >
                Sign up
              </button>
            </>
          )}
        </div>
      </header>

      {simFeedback && (
        <div className="banner" role="status">
          <span>{simFeedback}</span>
          <button type="button" className="btn btn-sm" onClick={() => setSimFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      {loadError && (
        <div className="banner banner-error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="btn btn-sm" onClick={() => void loadInitialData()}>
            Retry
          </button>
        </div>
      )}

      {connState === 'reconnecting' && !loadError && (
        <div className="banner banner-warn" role="status">
          <span>Connection interrupted. Replaying missed balls from sequence #{lastSeqRef.current}...</span>
        </div>
      )}

      {loading ? (
        <section className="card" aria-busy="true">
          <p className="empty-state">Loading live match scoreboard and deliveries...</p>
        </section>
      ) : !match ? (
        <section className="card">
          <p className="empty-state">No matches available right now.</p>
        </section>
      ) : (
        <main>
          <section className="scoreboard" aria-label="Live Scoreboard">
            <div className="scoreboard-top">
              <h2 className="match-title">
                {match.title} &middot; Innings {match.innings}
              </h2>
              <span className="live-tag">{match.status}</span>
            </div>

            <div className="score-main">
              <div>
                <span className="score-team">{match.battingTeam}</span>
                <span className="score-figure tabular">
                  {match.totalRuns}/{match.wickets}
                </span>
                <span className="score-overs tabular">({match.overs} ov)</span>
              </div>

              <div className="score-meta tabular">
                <span>CRR: {match.currentRunRate}</span>
                <span>Bowling: {match.bowlingTeam}</span>
                {match.targetRuns !== null && <span>Target: {match.targetRuns}</span>}
              </div>
            </div>
          </section>

          <nav className="mobile-tabs" role="tablist" aria-label="Match sections">
            {(
              [
                ['feed', 'Ball-by-Ball'],
                ['predict', 'Predict & Ranks'],
                ['chat', 'Fan Chat'],
                ['ask', 'Ask Match'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={activeTab === key}
                onClick={() => setActiveTab(key)}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="grid-layout">
            <div className="stack">
              <section
                className="card tab-panel"
                hidden={activeTab !== 'feed'}
                aria-label="Ball-by-ball commentary"
              >
                <div className="card-header">
                  <h3 className="card-title">Ball-by-Ball Feed</h3>
                  <span className="card-subtitle tabular">{orderedBalls.length} deliveries</span>
                </div>

                {orderedBalls.length === 0 ? (
                  <p className="empty-state">Waiting for the first delivery...</p>
                ) : (
                  <ol className="ball-list">
                    {orderedBalls.map((ball) => {
                      const badge = ballBadgeInfo(ball);
                      return (
                        <li key={`${ball.matchId}-${ball.seq}`} className="ball-item">
                          <span className="ball-over tabular">
                            {ball.overNum}.{ball.ballInOver}
                          </span>
                          <span className="ball-badge tabular" data-kind={badge.kind}>
                            {badge.label}
                          </span>
                          <div>
                            <div className="ball-text">
                              {ball.commentary ||
                                `${ball.bowler} to ${ball.striker}, ${ball.runsOffBat + ball.extras} runs`}
                            </div>
                            <div className="ball-players">
                              Innings {ball.innings} &middot; {ball.bowler} to {ball.striker}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>

              <section
                className="card tab-panel"
                hidden={activeTab !== 'ask'}
                aria-label="Ask the match AI assistant"
              >
                <div className="card-header">
                  <h3 className="card-title">Ask the Match</h3>
                  <span className="card-subtitle">Grounded in stored match stats</span>
                </div>

                <form className="inline-form" onSubmit={handleAskMatch}>
                  <label htmlFor="ask-input" className="sr-only">
                    Ask a question about the match
                  </label>
                  <input
                    id="ask-input"
                    className="input"
                    type="text"
                    placeholder="e.g. Who is the top scorer? What is the current score?"
                    value={askInput}
                    onChange={(e) => setAskInput(e.target.value)}
                    maxLength={300}
                  />
                  <button type="submit" className="btn btn-primary" disabled={askLoading}>
                    {askLoading ? 'Asking...' : 'Ask'}
                  </button>
                </form>

                {askError && (
                  <div className="banner banner-error" role="alert" style={{ marginTop: 10 }}>
                    {askError}
                  </div>
                )}

                {askAnswer && (
                  <div className="ask-answer" aria-live="polite">
                    {askAnswer}
                  </div>
                )}
              </section>
            </div>

            <div className="stack">
              <section
                className="card tab-panel"
                hidden={activeTab !== 'predict'}
                aria-label="Over predictions and leaderboard"
              >
                <div className="card-header">
                  <h3 className="card-title">Predict Over {nextPredictableOver}</h3>
                  <span className="card-subtitle">10 pts exact &middot; 3 pts adjacent</span>
                </div>

                <form onSubmit={handleSubmitPrediction}>
                  <p className="card-subtitle" style={{ margin: '0 0 6px' }}>
                    Innings {currentInnings} &middot; How many runs in Over {nextPredictableOver}?
                  </p>

                  <div className="bucket-grid" role="group" aria-label="Run bucket options">
                    {(['0-5', '6-10', '11+'] as const).map((bucket) => (
                      <button
                        key={bucket}
                        type="button"
                        className="bucket-btn tabular"
                        aria-pressed={selectedBucket === bucket}
                        onClick={() => setSelectedBucket(bucket)}
                      >
                        {bucket} runs
                      </button>
                    ))}
                  </div>

                  <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                    {user ? `Lock Prediction (${selectedBucket})` : 'Sign in to Predict'}
                  </button>
                </form>

                {predError && (
                  <div className="banner banner-error" role="alert" style={{ marginTop: 10 }}>
                    {predError}
                  </div>
                )}
                {predStatus && (
                  <div className="ask-answer" role="status" style={{ marginTop: 10 }}>
                    {predStatus}
                  </div>
                )}

                {myPredictions.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <h4 className="card-subtitle" style={{ margin: '0 0 6px', fontWeight: 700 }}>
                      Your Predictions
                    </h4>
                    <ul className="pred-list">
                      {myPredictions.slice(0, 6).map((p) => (
                        <li key={p.id} className="pred-row tabular">
                          <span>
                            Inn {p.innings} &middot; Over {p.over}: <strong>{p.bucket}</strong>
                          </span>
                          <span>{p.points === null ? 'Pending' : `${p.points} pts`}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div style={{ marginTop: 14 }}>
                  <h4 className="card-subtitle" style={{ margin: '0 0 6px', fontWeight: 700 }}>
                    Match Leaderboard
                  </h4>
                  {leaderboard.length === 0 ? (
                    <p className="empty-state">No scored predictions yet.</p>
                  ) : (
                    <ol className="leader-list">
                      {leaderboard.slice(0, 10).map((entry) => (
                        <li key={entry.userId} className="leader-row tabular">
                          <span>
                            #{entry.rank} {entry.name}
                          </span>
                          <strong>{entry.score} pts</strong>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </section>

              <section
                className="card tab-panel"
                hidden={activeTab !== 'chat'}
                aria-label="Live fan chat"
              >
                <div className="card-header">
                  <h3 className="card-title">Fan Chat</h3>
                  <span className="card-subtitle">Max 5 msgs / 10s</span>
                </div>

                {chatMessages.length === 0 ? (
                  <p className="empty-state">No chat messages yet. Start the conversation.</p>
                ) : (
                  <ul className="chat-list" aria-live="polite">
                    {chatMessages.map((msg) => (
                      <li key={msg.id} className="chat-msg">
                        <span className="chat-author">{msg.userName}:</span>
                        <span>{msg.text}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {chatError && (
                  <div className="banner banner-error" role="alert">
                    {chatError}
                  </div>
                )}

                <form className="inline-form" onSubmit={handleSendChat}>
                  <label htmlFor="chat-input" className="sr-only">
                    Chat message
                  </label>
                  <input
                    id="chat-input"
                    className="input"
                    type="text"
                    placeholder={user ? 'Say something about the match...' : 'Sign in to chat'}
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    maxLength={280}
                  />
                  <button type="submit" className="btn btn-primary" disabled={chatSending}>
                    {chatSending ? 'Sending...' : 'Send'}
                  </button>
                </form>
              </section>
            </div>
          </div>
        </main>
      )}

      {authModal && (
        <AuthModal
          initialMode={authModal}
          onClose={() => setAuthModal(null)}
          onSuccess={handleAuthSuccess}
        />
      )}
    </div>
  );
}
