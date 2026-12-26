# Krikbuzz Live

Real-time cricket match centre with live ball-by-ball WebSocket streaming, reconnect-safe replay, over-run predictions & leaderboard, AI-moderated fan chat, grounded "Ask the Match" Q&A (with Voice Ask), async AI commentary, and a PWA offline scorecard.

## Live Demo

- **Live URL:** https://krikbuzz-web-osce.onrender.com
- **API Health:** https://krikbuzz-opod.onrender.com/api/health
- **Hosting:** Deployed on Render — React + Vite PWA as a Static Site (`krikbuzz-web-osce`), Node/Express + native `ws` API as a Web Service (`krikbuzz-opod`), backed by managed PostgreSQL, **Render Key Value (Valkey / Redis Pub/Sub `RedisBus`)**, and **Gemini** AI.
- **Demo Admin Credentials:**
  - **Email:** `admin@krikbuzz.live` *(configured via `ADMIN_EMAIL`)*
  - **Password:** `AdminPassword123!` *(configured via `ADMIN_PASSWORD`)*
  - Signing up through the UI or `POST /api/auth/signup` always creates a `fan` account (role escalation is blocked server-side).
  - *Note:* Render free Web Services sleep after ~15 minutes of inactivity, so the very first request after idle may take a few seconds to wake up.

---

## Screenshots

| Light Mode — Live Feed, G2 Innings Recap & Match Q&A | Dark Mode — Predictions, Standings, Chart & Mini Scorecard |
| :---: | :---: |
| ![Krikbuzz Live light mode showing live scoreboard, G2 innings recap, ball-by-ball feed, and grounded Match Q&A](docs/screenshots/live-match-light.png) | ![Krikbuzz Live dark mode showing scoreboard, runs-per-over chart, mini scorecard, over prediction buckets, and leaderboard](docs/screenshots/live-match-dark.png) |

---

## Architecture

### Live Deployment (Render — Managed Redis Pub/Sub)

```mermaid
flowchart LR
    Web["React + Vite PWA\n(Render Static Site\nuseMatchSocket + Offline Cache\n+ Voice Ask + Wicket Alerts\n+ Admin Scenario Popover)"]
    API["API + WS Hub\n(Render Web Service\nExpress + native ws\n+ Simulator enabled)"]
    Redis[("Render Key Value\n(Valkey / Redis Pub/Sub\nRedisBus)")]
    PG[("PostgreSQL\n(matches, balls, users,\npredictions, chat_messages,\ninnings_summaries)")]
    AI["Async AI Worker\n(Gemini active; Groq drop-in\n+ deterministic fallback)"]

    Web -- "REST /api + WS /ws?matchId=demo&since=N" --> API
    API <-- "PUBLISH / SUBSCRIBE" --> Redis
    API --> PG
    API -. "fire-and-forget\n(viewer-aware)" .-> AI
    AI -. "persist commentary &\ninnings_summaries" .-> PG
```

*(The live Render deployment runs on **`RedisBus`** over Render's private internal Key Value URL, ready for multi-instance fan-out. Locally without `REDIS_URL`, it falls back transparently to `InMemoryBus`; see the [Docker Compose G1 Multi-Instance Setup](#docker-compose-g1-multi-instance-setup-2x-api--redis--nginx) below to run 2 API replicas behind Nginx.)*

### Stack Summary
- **Monorepo:** npm workspaces (`packages/shared`, `apps/api`, `apps/web`).
- **Realtime:** Native `ws` library at `/ws?matchId=<id>&since=<seq>` backed by `EventBus` (`RedisBus` in live Render deployment via `REDIS_URL` / Render Key Value; `InMemoryBus` locally when `REDIS_URL` is unset).
- **Database:** Raw `pg` (node-postgres) with parameterized SQL and plain SQL migrations (`001_init.sql`, `002_innings_summaries.sql`). No ORM.
- **Auth:** `bcryptjs` + HS256 JWT (`jsonwebtoken`).
- **AI Pipeline:** The live deployment runs on **Gemini** (`GEMINI_API_KEY`). The provider wrapper (`apps/api/src/ai/provider.ts`) supports **Groq** (`GROQ_API_KEY`) as a drop-in primary or fallback on `429`, `5xx`, network error, or timeout, enforces a per-provider HTTP `429` cooldown (`Retry-After` clamped `15s–120s`, default `60s`), filters out Gemini `thought` parts, and degrades cleanly to deterministic fallbacks when no LLM key is configured or quota is exhausted.
  - **Commentary (M6a):** Runs **off the hot path** (fire-and-forget) and only calls the LLM for `demo` simulator ticks when at least 1 WS client is connected, on highlight deliveries (`isWicket || runs >= 4`), and at most once every `15s` per match (admin `/simulate` bypasses the highlight/cooldown gate without suppressing natural highlights).
  - **Chat Moderation (M5):** Enforces the 5-messages-per-10s rate limit (`429`) before running local profanity filtering + LLM `SAFE`/`UNSAFE` moderation (`422`).
  - **Ask the Match (M6b):** Builds a deterministic `MatchStatsSnapshot` (teams, squads, live crease/bowler state, innings breakdowns, batters, bowlers, leaders, dismissals, last 6 balls, and match result) from Postgres first, caches recent LLM answers for `30s` per match state + normalized question, and falls back to a dynamic intent-scoring responder if the LLM is unavailable.
  - **Innings Summaries (G2):** Pinned to the exact `cycleId` and `target`, validated with a post-LLM numeric grounding check (`isSummaryGrounded`), persisted in Postgres (`innings_summaries`), served via `GET /api/matches/:id/summaries`, and pushed live over WS.
- **Bonus & Demo Features:**
  - **Voice Ask:** Mic input via browser `SpeechRecognition` / `webkitSpeechRecognition` (hidden gracefully if unsupported) + speaker toggle (`window.speechSynthesis`).
  - **PWA Offline Scorecard:** `vite-plugin-pwa` (`registerType: 'autoUpdate'`, standalone manifest, asset precaching) + `localStorage` snapshot under `krikbuzz_offline_cache_demo` (scorecard, latest 30 balls, leaderboard, and innings recaps) with instant paint and an offline banner when disconnected.
  - **Browser Wicket Alerts:** Header bell opt-in powered by the Web `Notification` API (via SW `showNotification()` when active), deduplicated by `seq` and guarded against reconnect replay spam.
  - **Admin Scenario Popover:** Split `Simulate Ball` control for admins to trigger `Dot`, `1`, `2`, `4`, `6`, `Wicket`, `Wide`, `No Ball`, or random deliveries on demand.

---

## Local Setup

### Prerequisites
- Node.js 20+ and npm
- PostgreSQL 16+ running locally (or via Docker)

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy the example file and fill in your Postgres URL, JWT secret, and optional AI keys:
```bash
cp apps/api/.env.example apps/api/.env
```

Key variables in `apps/api/.env`:
- `DATABASE_URL` — Postgres connection string (e.g. `postgres://postgres:postgres@localhost:5432/krikbuzz`)
- `REDIS_URL` — Optional; leave blank to use `InMemoryBus`, or set `redis://localhost:6379` for multi-instance `RedisBus`
- `JWT_SECRET` — Secret key (at least 32 characters)
- `ADMIN_EMAIL` / `ADMIN_PASSWORD` — Seeded demo admin account
- `AI_PRIMARY_PROVIDER` — `gemini` (default, used in the live deployment) or `groq`
- `GEMINI_API_KEY` — Gemini API key used in the live deployment (optional locally; falls back deterministically if omitted)
- `GROQ_API_KEY` — Optional Groq API key; supported out of the box as a primary provider or automatic failover when Gemini hits `429`/`5xx`/timeout
- `SIMULATOR_ENABLED` — `true` on one instance to auto-bowl the looping `demo` match

### 3. Build & run in development
```bash
npm run build
npm run dev:api   # http://localhost:4000 (API + /ws)
npm run dev:web   # http://localhost:5173 (proxies /api and /ws to :4000)
```

---

## Docker Compose G1 Multi-Instance Setup (2x API + Redis + Nginx)

Runs PostgreSQL 16, Redis 7 Pub/Sub, two API instances (`api-1` with simulator enabled, `api-2` with simulator disabled), and Nginx on port `8080` load-balancing both HTTP and WebSocket upgrades:

```bash
docker compose up --build
```

- Load-balanced API: `http://localhost:8080/api/health`
- Load-balanced WebSocket: `ws://localhost:8080/ws?matchId=demo&since=0`

---

## Verification & Test Commands

```bash
# Build shared types, API (with migrations), and PWA frontend
npm run build

# Run unit + full 10-endpoint API contract suite (Vitest)
npm test

# Run targeted suites individually
npm run test:unit
npm run test:contract

# Run 50-client WebSocket fan-out (<1s) & reconnect replay test
# Requires a running API server (local or Docker Nginx on :8080)
npm run test:load

# Run the load test against the live Render deployment
TARGET_API_URL=https://krikbuzz-opod.onrender.com TARGET_WS_URL=wss://krikbuzz-opod.onrender.com npm run test:load

# Or against local Docker Nginx on :8080
TARGET_API_URL=http://localhost:8080 TARGET_WS_URL=ws://localhost:8080 npm run test:load
```

---

## Documentation
- **[ARCHITECTURE.md](ARCHITECTURE.md)** — Full system diagram, PostgreSQL ER/data model, reconnect replay state machine, AI grounding & quota design, key trade-offs, and 100k-fan scaling plan.

## Feature Status

| Area | Status | Notes |
| --- | --- | --- |
| Auth (M1) — signup, login, `/me`, RBAC | Done | `bcryptjs` + HS256 JWT; signup hardcodes `role = 'fan'`; admin-only `/simulate` |
| Matches & Balls (M2) | Done | Raw `pg`, looping 5-over `demo` match, `GET /api/matches/:id/balls?since=` |
| Realtime WebSocket Hub (M3) | Done | Native `ws` at `/ws`, Buffer-During-Replay dedupe, jittered exponential backoff |
| Predictions & Leaderboard (M4) | Done | Future-over locking (`409`), unique per over (`409`), auto-scoring + live WS push |
| Fan Chat & Moderation (M5) | Done | `5/10s` rate limit (`429`) before local profanity + LLM moderation (`422`) |
| AI Commentary (M6a) | Done | Async fire-and-forget, viewer + highlight gated, `15s` throttle, template fallback |
| Ask the Match (M6b) + Voice Ask | Done | Grounded snapshot, `30s` cache, dynamic intent-scoring fallback, SpeechRecognition + TTS |
| Multi-instance Pub/Sub (G1) | Done | `RedisBus` live on Render Key Value (`krikbuzz:match:<id>`) + Docker Compose 2×API + Nginx |
| AI Innings Summaries (G2) | Done | Cycle-pinned, `isSummaryGrounded()` check, persisted in `innings_summaries` |
| PWA Offline Scorecard & Wicket Alerts | Done | `vite-plugin-pwa`, `localStorage` snapshot (latest 30 balls), deduplicated notifications |
| Admin Scenario Popover | Done | Trigger `Dot`, `1`, `2`, `4`, `6`, `Wicket`, `Wide`, `No Ball`, or random delivery |

## AI Usage Log

| Tool / Model | Where Used | Notes |
| --- | --- | --- |
| **Runtime — Gemini (`gemini-3.5-flash-lite`)** | Commentary, chat moderation, Ask the Match, innings summaries | Free tier on Render; protected by `429` cooldown (`Retry-After`/60s), highlight gating, `15s` commentary throttle, `30s` Ask cache, and deterministic fallbacks |
| **Runtime — Groq (optional failover)** | Same AI pipeline via `apps/api/src/ai/provider.ts` | Drop-in secondary/primary via `GROQ_API_KEY` & `AI_PRIMARY_PROVIDER=groq` |
| **Development — Coding Assistant (Antigravity / Gemini)** | Spec-driven implementation, UI polish, AI grounding/dynamic Q&A refactor, quota protection, unit/contract tests, and docs (`README.md`, `ARCHITECTURE.md`) | All changes verified via `npm run build` and Vitest suites |

---

## Walkthrough Architecture Notes

### 1. Reconnect Replay (`REPLAYING` -> `pendingBuffer` -> Dedupe Drain -> `LIVE`)
When a client reconnects to `/ws?matchId=<id>&since=<N>`, live balls may be committed and broadcast **while** the server is querying Postgres for missed rows. To guarantee zero gaps, zero duplicates, and strictly increasing `seq` ordering, `MatchWsHub` (`apps/api/src/ws/hub.ts`) uses a per-socket state machine:

1. **Register in `REPLAYING` mode immediately:** As soon as the match is validated and the room subscription is ensured, the client is added to `room.clients` with `state: 'REPLAYING'`, `pendingBuffer: []`, and `lastSentSeq: since`.
2. **Buffer live broadcasts during DB read:** While the Postgres query `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC` is in flight, any live event arriving from `EventBus` is appended to `client.pendingBuffer` instead of being sent directly.
3. **Replay historical rows:** Missed balls from Postgres are sent in ascending `seq` order, updating `client.lastSentSeq` for each frame.
4. **Synchronous dedupe drain & transition:** In a single synchronous Node.js event-loop turn (no `await` inside the loop), `pendingBuffer` is drained in FIFO order. Any ball event with `event.seq <= client.lastSentSeq` is skipped; newer events update `lastSentSeq` and are sent. Finally, `client.pendingBuffer` is cleared and `client.state` flips to `'LIVE'`.

On the frontend, `useMatchSocket` tracks `lastSeqRef` and reconnects with jittered exponential backoff (`min(15000, 1000 * 2^attempt + random(0..500))` ms), always passing `?since=${lastSeqRef.current}`.

### 2. Preventing AI Hallucinations (Deterministic Grounding)
`POST /api/matches/:id/ask` (`apps/api/src/ai/ask.ts`) **never** lets the LLM compute statistics from raw ball text or answer from general world knowledge:

1. **SQL-backed `MatchStatsSnapshot`:** All deliveries for the active cycle are loaded from Postgres and aggregated deterministically in TypeScript into exact totals: match metadata & team names, known/observed team `squads`, live crease/bowler state (`currentState`), per-innings runs, wickets, overs, run rate, extras breakdown, fours/sixes/dot balls, over totals, batter stats (`runs`, `ballsFaced`, `fours`, `sixes`, `strikeRate`, `isOut`, `team`), bowler stats (`overs`, `runsConceded`, `wickets`, `economy`, `team`), `dismissals`, last 6 `recentBalls`, and completed match `result`.
2. **Pre-computed leaders:** `computeLeaders()` pre-calculates `topScorer`, `topWicketTaker`, `mostSixes`, and `bestEconomy` so the LLM does not have to rank or sum rows.
3. **Strict refusal system prompt & dynamic fallback:** The model is given only the serialized `MATCH_DATA` JSON (with `30s` per-state response caching) and instructed never to invent or extrapolate facts—if a question cannot be answered from `MATCH_DATA` (e.g., weather in Mumbai, player age, captain, venue, toss, or future predictions), it must return the exact refusal: `"I cannot answer that from the current match data."` When no external LLM key is configured or an upstream call fails/cools down on `429`, a dynamic intent-scoring responder (matching normalized tokens and entities directly from the snapshot, with zero hardcoded team/player names) responds with the same grounding and refusal guarantees.

### 3. Persistent & Grounded Innings Summaries (G2)
When Innings 1 or Innings 2 ends, `generateAndPublishInningsSummary()` (`apps/api/src/ai/summary.ts`) snapshots the exact completed `cycleId` and `target` (preventing race conditions during demo match rollover), computes outcome facts (target set, chase win margin in wickets & balls left, defend win margin in runs, or tie), and validates any LLM JSON response with `isSummaryGrounded()` before persisting to `innings_summaries` and publishing over WS. If any number in the LLM output isn't grounded in the snapshot (or the exact `runs/wickets` score is missing), it falls back cleanly to the deterministic 3-highlight summary. Clients hydrate recaps via `GET /api/matches/:id/summaries` and cache them in `localStorage` so summaries survive refreshes and offline loads.

### 4. What Breaks First at 100,000 Concurrent Fans (and How to Scale It)
1. **First to break — Single-node WebSocket memory, file descriptors, and event-loop fan-out:**
   - 100k open TLS/TCP sockets exceed a single container's RAM (~tens of KB per socket + buffers), default `ulimit -n` file descriptors, and ephemeral port/proxy limits. On a single Node event loop, looping `ws.send()` across 100k sockets per ball risks exceeding the `<1s` fan-out target (especially with backpressure on slow mobile clients).
   - **Fix:** Horizontally scale stateless WS gateway nodes behind L4/L7 load balancers (e.g. 10–20 nodes × 5k–10k sockets each), serialize each event payload once per room (already implemented in `hub.ts`), tune kernel `ulimit -n` / `somaxconn`, and terminate TLS at the edge/CDN (or offload fan-out to a dedicated edge WS service / Go or Rust gateway).
2. **Second to break — Postgres connection pool & replay query storms on reconnect:**
   - If a match event or brief network blip causes tens of thousands of fans to reconnect simultaneously with `?since=N`, every socket hitting `SELECT * FROM balls WHERE seq > $2` will exhaust the Postgres connection pool and saturate CPU/I/O.
   - **Fix:** Serve reconnect replays from an in-memory/Redis ring buffer (or Redis Streams / `ZRANGEBYSCORE`) holding the latest cycle's balls (only a few hundred small JSON objects per match), add PgBouncer in transaction-pooling mode for DB traffic, and apply jittered exponential backoff (already implemented on the client).
3. **Third to break — Write/fan-out bottlenecks on chat, predictions, and distributed limits:**
   - Per-match Redis Pub/Sub channels (`krikbuzz:match:${matchId}`) already scope broadcasts to interested subscribers, but high-frequency fan chat/prediction writes can still contend on a single primary DB and in-memory rate limits don't share state across replicas.
   - **Fix:** Move to Kafka/NATS JetStream for durable replayable streams if Pub/Sub saturates, batch leaderboard recomputation after each over, and enforce distributed rate limiting (Redis token bucket/sliding window) so `429` limits hold across all API replicas.
