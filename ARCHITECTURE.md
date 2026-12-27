# Architecture — Krikbuzz Live

## System Overview

```text
+-------------------------------------------------------------------+
|  Browser (React + Vite)                                           |
|  - REST: /api/auth/*, /api/matches/*                              |
|  - WebSocket: /ws?matchId=demo&since=<lastSeq>                    |
+-------------------------------+-----------------------------------+
                                | Same Origin (Express + ws)
                                v
+-------------------------------------------------------------------+
|  Node.js Backend (Express + ws)                                   |
|  +------------------+  +-------------------+  +-----------------+ |
|  | Auth & RBAC      |  | Match & Simulator |  | WS Hub          | |
|  | scrypt + HS256   |  | 2.5s tick loop    |  | Replay + Live   | |
|  +--------+---------+  +---------+---------+  +--------+--------+ |
|           |                      |                     ^          |
|           v                      v                     |          |
|  +-----------------------------------------------------+--------+ |
|  | PostgreSQL (pg Pool)                                         | |
|  | users | matches | balls (UNIQUE match_id, seq) | predictions | |
|  | chat_messages                                                | |
|  +--------------------------------------------------------------+ |
|                                  |                                |
|                                  v (async, off critical path)     |
|  +--------------------------------------------------------------+ |
|  | Grounded AI Service (OpenAI-compatible + deterministic)      | |
|  | - Ball commentary   - Chat moderation   - Ask the Match      | |
|  +--------------------------------------------------------------+ |
+-------------------------------------------------------------------+
```

## PostgreSQL Schema

- **`users`**: `id` (UUID PK), `email` (UNIQUE), `password_hash` (`scrypt` `salt:hash`), `name`, `role` (`'fan' | 'admin'`), `created_at`.
- **`matches`**: `id` (TEXT PK, `'demo'` seeded), `title`, `format`, `team_a`, `team_b`, `status`, `innings`, `batting_team`, `bowling_team`, `total_runs`, `wickets`, `legal_balls`, `target_runs`, `last_seq`, `updated_at`.
- **`balls`**: `id` (BIGSERIAL PK), `match_id`, `seq`, `innings`, `over_num`, `ball_in_over`, `striker`, `non_striker`, `bowler`, `runs_off_bat`, `extras`, `extra_type`, `is_legal`, `is_wicket`, `wicket_type`, `dismissed_player`, `commentary`, `created_at`. Enforces `UNIQUE (match_id, seq)` and indexes `(match_id, seq)` for fast replay.
- **`predictions`**: `id` (BIGSERIAL PK), `match_id`, `user_id`, `innings`, `over_num`, `bucket` (`'0-5' | '6-10' | '11+'`), `points`, `scored_at`. Enforces `UNIQUE (match_id, user_id, innings, over_num)`.
- **`chat_messages`**: `id` (BIGSERIAL PK), `match_id`, `user_id`, `user_name`, `text`, `created_at`. Indexed on `(match_id, created_at DESC)`.

## WebSocket Replay & Locking Trade-offs

1. **Ordered Replay Without Gaps or Duplicates**:
   - When a client connects to `/ws?matchId=<id>&since=<seq>`, `MatchWsHub` registers the socket in `replaying = true` mode immediately before awaiting the PostgreSQL query `SELECT ... WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`.
   - Any live frames broadcast while the DB query is in flight are buffered in `client.pendingFrames`.
   - Once the DB rows are sent in ascending `seq` order, `pendingFrames` are flushed with `seq <= client.lastSentSeq` filtered out, then `replaying` becomes `false`.
   - **Trade-off**: Buffers a few frames per connecting client in memory during the short DB read, avoiding a global lock on broadcasts while guaranteeing strict ascending delivery.

2. **Simulator & Sequence Concurrency**:
   - `simulateNextBall(matchId)` acquires `SELECT * FROM matches WHERE id = $1 FOR UPDATE` inside a transaction before reading `last_seq`, computing the next delivery, inserting into `balls`, updating `matches`, and scoring any completed over.
   - **Trade-off**: Row-level locking serializes concurrent admin `/simulate` calls and background ticks cleanly with zero `seq` collisions, at the cost of single-row write serialization per match (trivial at 1 ball/sec).

3. **Prediction Locking**:
   - Predictions are rejected once `targetInnings < currentInnings` or `targetOver <= floor(legalBalls / 6) + 1`, preventing bets on an over that has already started.

## AI Grounding Rules

- **Commentary**: Runs asynchronously after the ball is committed and broadcast so LLM latency never delays the live scoreboard. Only structured ball fields are passed; failures or timeouts (>3s) fall back to deterministic commentary.
- **Ask the Match**: Always queries PostgreSQL first for current match totals, innings batting/bowling aggregates, and the 6 most recent deliveries. The LLM is instructed to answer strictly from that JSON payload and explicitly abstain (`"I cannot answer that from the stored match data."`) when facts are absent.

## What Breaks First at 100k Concurrent Fans

1. **Single-Process WebSocket Fan-out & Event Loop**: Broadcasting JSON frames to 100,000 sockets in one Node.js event loop will saturate CPU on `JSON.stringify` + `ws.send` backpressure and exceed per-process file descriptor limits. *Mitigation*: Shard WS connections across multiple stateless edge/WS nodes behind a load balancer using Redis Pub/Sub or NATS, serialize the broadcast payload once per ball, and apply slow-consumer drop/disconnect policies.
2. **In-Memory Chat Rate Limiter**: `SlidingWindowRateLimiter` is process-local; behind multiple instances a user could multiply their quota by the instance count. *Mitigation*: Move rate-limit counters to Redis (`INCR` + `EXPIRE` or Lua sliding window).
3. **PostgreSQL Connection & Read Load on Reconnect Storms**: If 100k clients reconnect simultaneously after a network blip, 100k `getBallsSince` queries will exhaust the `pg` pool (`max: 20`). *Mitigation*: Cache recent balls (e.g., last 200 deliveries per match) in Redis or in-memory ring buffers on WS nodes so reconnect replays rarely touch Postgres.
4. **External LLM Rate Limits**: 100k fans calling `/ask` or `/chat` moderation concurrently would hit OpenAI TPM/RPM limits. *Mitigation*: Cache common `/ask` responses per `(match_id, last_seq)` and run local/fast toxicity models before calling external APIs.
