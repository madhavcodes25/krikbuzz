# Krikbuzz Live

Real-time ball-by-ball cricket scoreboard, over-bucket prediction game, moderated fan chat, and grounded AI match Q&A in a Node.js (Express + `ws`) and React (Vite + TypeScript) monorepo backed by PostgreSQL (`pg`).

## Prerequisites

- Node.js 20+
- PostgreSQL 15+

## Local Setup

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment**

   ```bash
   cp .env.example .env
   ```

   Update `DATABASE_URL` and `JWT_SECRET` in `.env` as needed.

3. **Create database, run migrations, and seed**

   ```bash
   createdb krikbuzz
   npm run migrate
   npm run seed
   ```

4. **Run in development** (Vite dev server on `:5173` proxying `/api` and `/ws` to `:3000`):

   ```bash
   npm run dev
   ```

5. **Build and run in production** (single origin serving built frontend + `/api` + `/ws` on `:3000`):

   ```bash
   npm run build
   npm start
   ```

6. **Run tests & typechecks**:

   ```bash
   npm run typecheck
   npm test
   ```

## Deploying on Render + Neon + Vercel

1. **Neon (PostgreSQL)**:
   - Copy your Neon connection string (`postgres://...sslmode=require`) and run `npm run migrate && npm run seed` once against it.
2. **Render (Backend + WebSocket)**:
   - Connect this repository on Render using [render.yaml](render.yaml).
   - Set `DATABASE_URL` (Neon URL), `FRONTEND_URL` (your Vercel URL, e.g. `https://krikbuzz-live.vercel.app`), and optionally `GEMINI_API_KEY`.
   - Render builds the workspace and starts the server with health check `/api/health`.
3. **Vercel (Frontend)**:
   - Import the repository on Vercel with **Root Directory** set to `frontend` (uses [frontend/vercel.json](frontend/vercel.json)).
   - Set environment variables:
     - `VITE_API_BASE_URL=https://<your-render-service>.onrender.com`
     - `VITE_WS_BASE_URL=wss://<your-render-service>.onrender.com`
   - Deploy.

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP + WebSocket server port |
| `NODE_ENV` | `development` | Environment mode |
| `DATABASE_URL` | `postgres://postgres:postgres@localhost:5432/krikbuzz` | PostgreSQL connection string |
| `JWT_SECRET` | dev fallback | Secret for HS256 JWT signing/verification |
| `GEMINI_API_KEY` | empty | Optional Google AI Studio API key (free tier) for commentary, moderation, and Ask the Match |
| `GEMINI_MODEL` | `gemini-3.5-flash` | Gemini model name |
| `GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | Gemini OpenAI-compatible API base URL |

## Seeded Test Logins

- **Fan account**: `fan@krikbuzz.live` / `fan12345` (role: `fan`)
- **Admin account**: `admin@krikbuzz.live` / `admin12345` (role: `admin` — can trigger `POST /api/matches/:id/simulate`)

## Implemented vs Skipped Features

**Implemented:**
- `GET /api/health` returning `{ "status": "ok" }`
- Auth (`POST /api/auth/signup`, `POST /api/auth/login`) with `scrypt` password hashing, HS256 JWTs, server-enforced `fan` role on signup, and `requireAuth` / `requireAdmin` middleware
- Live match `demo` with background simulator inserting sequenced deliveries every ~2.5s inside row-locked transactions, looping across overs and innings
- Accurate legal-ball over math (wides/no-balls add runs/extras without incrementing legal ball count)
- WebSocket hub (`/ws?matchId=<id>&since=<seq>`) with ordered replay of missed deliveries before live frames and deduplication
- Over-bucket predictions (`0-5`, `6-10`, `11+`) with one-per-user-per-over DB uniqueness, start-of-over locking, and automatic scoring (10 exact / 3 adjacent) + leaderboard
- Fan chat with sliding-window rate limit (5 msgs / 10s -> 429) and AI/rule-based toxicity moderation (-> 422)
- Grounded AI commentary (async off the broadcast path, deterministic fallback) and `POST /api/matches/:id/ask` grounded strictly in stored DB aggregates
- Mobile-first React frontend with live scoreboard, ball-by-ball feed, predictions, leaderboard, chat, Ask the Match, and explicit loading/empty/error/reconnect states

**Skipped / Intentionally Out of Scope:**
- Multi-node Redis pub/sub fan-out (single-process in-memory WS hub)
- Admin UI for creating custom matches or editing lineups

## AI Usage Summary

- **Live Ball Commentary**: Runs asynchronously after a ball is committed and broadcast. Sends only the structured delivery fields (`over`, `bowler`, `striker`, `runsOffBat`, `extras`, `extraType`, `isWicket`, `wicketType`) to the LLM with a 3-second timeout and falls back to a deterministic formatter if no API key is configured or the call fails.
- **Chat Moderation**: Screens messages against a profanity/hate-speech pattern list first and optionally calls the LLM classifier, returning HTTP `422` on flagged content.
- **Ask the Match (`POST /api/matches/:id/ask`)**: Queries PostgreSQL for current match state, batting/bowling aggregates, and the latest 6 deliveries, passes only those facts to the LLM, and instructs it to abstain when the stored data cannot answer. Falls back to deterministic fact lookup when `OPENAI_API_KEY` is unset.
