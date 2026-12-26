# Krikbuzz Live — Architecture

This document describes the real system architecture, data model, realtime protocols, AI grounding/quota design, and engineering trade-offs implemented in this repository.

---

## 1. System Diagram

```mermaid
flowchart LR
    Web["React + Vite PWA\n(apps/web)\nuseMatchSocket + Offline Cache\nVoice Ask + Wicket Alerts"]
    Nginx["Nginx (Docker G1)\nHTTP + WS Upgrade Proxy\n(:8080)"]
    API1["API + WS Hub\n(apps/api)\nExpress + native ws\nSIMULATOR_ENABLED=true"]
    API2["API Replica (Docker G1)\nExpress + native ws\nSIMULATOR_ENABLED=false"]
    Redis[("Redis / Valkey Pub/Sub\nRedisBus\nChannel: krikbuzz:match:<id>")]
    PG[("PostgreSQL 16\nRaw pg + SQL migrations\n(6 tables)")]
    AI["AI Provider Wrapper\n(Gemini active, Groq drop-in\n429 cooldown + fallbacks)"]

    Web -- "REST /api/* + WS /ws?matchId=<id>&since=<seq>" --> Nginx
    Nginx --> API1
    Nginx --> API2
    API1 <-- "PUBLISH / SUBSCRIBE" --> Redis
    API2 <-- "PUBLISH / SUBSCRIBE" --> Redis
    API1 --> PG
    API2 --> PG
    API1 -. "fire-and-forget\n(commentary & summaries)" .-> AI
    API1 -- "moderation (sync)\n& Ask Q&A (sync)" --> AI
    API2 -- "moderation (sync)\n& Ask Q&A (sync)" --> AI
```

### Runtime Modes
- **Live Render Deployment:** Static Site (`apps/web`) + single Web Service (`apps/api`, `SIMULATOR_ENABLED=true`) + managed PostgreSQL + Render Key Value (`REDIS_URL` → `RedisBus`, ready for multi-instance fan-out).
- **Local Development:** Without `REDIS_URL`, `apps/api/src/bus/index.ts` selects `InMemoryBus` automatically so no local Redis is required.
- **Docker Compose G1 Setup (`docker-compose.yml`):** `postgres:16-alpine`, `redis:7-alpine`, `api-1` (simulator on), `api-2` (simulator off), and `nginx:1.27-alpine` on `:8080`.

---

## 2. Monorepo Structure

```text
packages/shared/   Shared TypeScript interfaces for HTTP payloads & WS events
apps/api/          Express REST API, native `ws` hub, raw `pg` migrations, simulator, AI pipeline
apps/web/          Mobile-first React + Tailwind + vite-plugin-pwa frontend
specs/             Spec-driven development docs (architecture, API, data, AI, UI, tests)
```

---

## 3. Data Model (PostgreSQL)

Managed via plain SQL migrations (`apps/api/src/db/migrations/001_init.sql` and `002_innings_summaries.sql`) and parameterized `pg` queries (`$1, $2...`). No ORM is used.

```mermaid
erDiagram
    users ||--o{ predictions : places
    users ||--o{ chat_messages : sends
    matches ||--o{ balls : records
    matches ||--o{ predictions : accepts
    matches ||--o{ chat_messages : hosts
    matches ||--o{ innings_summaries : summarizes

    users {
        uuid id PK
        text email UK
        text name
        text password_hash
        text role "fan | admin"
        timestamptz created_at
    }
    matches {
        text id PK
        text title
        text team_a
        text team_b
        text status "live | innings_break | completed"
        int overs_per_innings
        int cycle_id
        int current_innings
        int current_over
        int last_seq
        int target "nullable"
        timestamptz updated_at
    }
    balls {
        bigserial id PK
        text match_id FK
        int cycle_id
        int seq "UNIQUE(match_id, seq)"
        int innings "1 | 2"
        int over_num
        int ball_in_over
        boolean is_legal
        text batter
        text bowler
        int runs
        int extra_runs
        text extra_type "wide | noball | bye | legbye | null"
        boolean is_wicket
        text wicket_type "nullable"
        text commentary
        int score_runs
        int score_wickets
        text score_overs
        numeric score_run_rate
        timestamptz created_at
    }
    predictions {
        uuid id PK
        text match_id FK
        int cycle_id
        uuid user_id FK
        int innings "1 | 2"
        int over_num
        text bucket "0-5 | 6-10 | 11+"
        int points "nullable"
        text status "pending | scored"
        timestamptz created_at
    }
    chat_messages {
        uuid id PK
        text match_id FK
        uuid user_id FK
        text user_name
        text text
        timestamptz created_at
    }
    innings_summaries {
        uuid id PK
        text match_id FK
        int cycle_id
        int innings "1 | 2"
        text summary
        jsonb highlights
        timestamptz created_at
    }
```

### Key Constraints & Indexes
- `balls`: `UNIQUE (match_id, seq)`; indexed on `(match_id, seq ASC)` for reconnect replay (`WHERE seq > $since`) and `(match_id, cycle_id, innings)` for innings aggregation.
- `predictions`: `UNIQUE (match_id, cycle_id, user_id, innings, over_num)` prevents duplicate bets per over; indexed on `(match_id, user_id)` for leaderboard queries.
- `chat_messages`: indexed on `(match_id, created_at DESC)` for latest-50 history fetches.
- `innings_summaries`: `UNIQUE (match_id, cycle_id, innings)` with matching index for idempotent upsert & cycle-pinned lookups.
- **Storage hygiene:** When the looping `demo` match starts a new cycle, `MatchSimulator` deletes `balls` and `innings_summaries` with `cycle_id < newCycleId - 1`, retaining only the active and immediately preceding cycle.

---

## 4. Realtime Protocol & Reconnect Replay

- **Endpoint:** `ws(s)://<host>/ws?matchId=<id>&since=<seq>` (native `ws` library; closes with code `4004` if `matchId` is missing or unknown).
- **Pub/Sub bus:** `RedisBus` publishes JSON-serialized `WsServerEvent` messages to per-match channel `krikbuzz:match:${matchId}`; `InMemoryBus` mirrors the same interface locally.
- **Heartbeat:** Ping/pong every `30s`; dead sockets are terminated and removed. Empty rooms automatically unsubscribe from the `EventBus`.
- **Single serialization:** `MatchWsHub.deliverToRoom()` calls `JSON.stringify(event)` at most once per broadcast across all `LIVE` sockets in a room.

### Buffer-During-Replay Algorithm (`apps/api/src/ws/hub.ts`)
Guarantees zero gaps, zero duplicates, and strictly increasing `seq` ordering on reconnect:

```mermaid
stateDiagram-v2
    [*] --> REPLAYING: Match validated & room joined
    REPLAYING --> REPLAYING: Live WS events appended to pendingBuffer
    REPLAYING --> DRAINING: DB query (seq > since) streamed; lastSentSeq updated
    DRAINING --> LIVE: Synchronous FIFO drain (skip ball.seq <= lastSentSeq)
    LIVE --> LIVE: Forward live events; update lastSentSeq
    LIVE --> [*]: Close / failed heartbeat / shutdown
```

1. Register client in `room.clients` with `state: 'REPLAYING'`, `pendingBuffer: []`, and `lastSentSeq: since` **before** awaiting the Postgres replay query.
2. Any event published during the DB query is pushed into `client.pendingBuffer`.
3. Stream DB replay rows (`WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`), updating `client.lastSentSeq` per ball.
4. In a single synchronous turn (no `await` inside), drain `pendingBuffer` in FIFO order, skipping any `ball` with `event.seq <= client.lastSentSeq`, clear the buffer, and flip `state` to `'LIVE'`.

Frontend `useMatchSocket` tracks `lastSeqRef` and reconnects with jittered exponential backoff (`min(15000, 1000 * 2^attempt + random(0..500))` ms), passing `?since=${lastSeqRef.current}`.

### WS Event Envelope
- `{ type: "ball", seq, ball, scorecard }`
- `{ type: "commentary", seq, commentary }`
- `{ type: "chat", message }`
- `{ type: "leaderboard", leaderboard }`
- `{ type: "innings_summary", innings, cycleId, summary, highlights, createdAt }`

---

## 5. Key Request Flows & Safety Guards

### Ball Commit Hot Path (`apps/api/src/engine/simulator.ts`)
1. `BEGIN` transaction → lock match row (`SELECT ... FOR UPDATE`).
2. Compute next delivery outcome (`applyDelivery()` in `cricket.ts`), increment `matches.last_seq`, insert into `balls`, and score over predictions if the over completed.
3. `COMMIT` → publish `ball` (and `leaderboard` if scored) to `EventBus`.
4. **Fire-and-forget off the hot path:** trigger async AI commentary (`commentary.ts`) and, when an innings ends, AI innings summary (`summary.ts`). External LLM calls are **never** awaited before commit or broadcast.

### Auth & Security
- Passwords hashed with `bcryptjs`; JWT signed with HS256 (`jsonwebtoken`).
- `POST /api/auth/signup` always hardcodes `role = 'fan'` and ignores client-supplied roles.
- `POST /api/matches/:id/simulate` requires `admin` role (`401` unauthenticated, `403` non-admin).
- Chat (`POST /api/matches/:id/chat`) checks an **in-memory** sliding-window rate limit (`5` messages / `10s` per `userId:matchId` → `429` + `Retry-After`) **before** local profanity regex + LLM moderation (`422`), preventing abusive spam from burning AI quota.

### AI Pipeline, Grounding & Quota Protection (`apps/api/src/ai/`)
- **Provider wrapper (`provider.ts`):** Native `fetch`, primary/fallback failover (`gemini` ↔ `groq`), `thought: true` part filtering for Gemini responses, diagnostic HTTP/empty-response logging, and per-provider **HTTP `429` cooldown** (`Retry-After` clamped `15s–120s`, default `60s`) so rate-limited providers are skipped immediately with 0 HTTP calls.
- **Commentary (`commentary.ts`):** Viewer-aware + highlight-gated (`isWicket || runs >= 4`) with a `15s` per-match cooldown on simulator ticks (max ~4 calls/min instead of 20/min at 3s intervals); admin `/simulate` bypasses the gate without suppressing natural highlights.
- **Ask the Match (`ask.ts`):** Builds a deterministic `MatchStatsSnapshot` from Postgres (`match`, `squads`, `currentState`, `innings`, `batters`, `bowlers`, `leaders`, `dismissals`, last 6 `recentBalls`, `result`), caches LLM answers for `30s` per match state + normalized question (max 50 entries), enforces strict grounding & refusal (`"I cannot answer that from the current match data."`), and falls back to a dynamic intent-scoring responder (zero hardcoded team/player names).
- **Innings Summaries (`summary.ts`):** Pinned to the exact `cycleId` and `target`, validated post-LLM by `isSummaryGrounded()` (rejecting ungrounded numbers or mismatched scores), persisted to `innings_summaries`, and served via `GET /api/matches/:id/summaries`.

---

## 6. Key Trade-Offs

| Decision | Why We Chose It | Trade-Off / Limitation |
| --- | --- | --- |
| **Native `ws` instead of Socket.IO** | Exact control over `REPLAYING`/`pendingBuffer`/`LIVE` state machine, compact payloads, minimal overhead, and spec compliance. | Manual heartbeat, room management, and client backoff logic instead of library abstractions. |
| **Raw `pg` + plain SQL migrations** | Explicit transactions (`FOR UPDATE`), predictable SQL indexes, zero ORM bloat/overhead, and full control over parameterized queries. | More manual row-mapping boilerplate and hand-maintained fake pool logic in contract tests. |
| **In-memory chat rate limit (`Map`)** | Zero extra Redis round-trip for single-instance deployment; simple bounded cleanup. | Per-replica state: under multiple API instances (Docker G1), a user could send up to `5 × N` msgs/10s across replicas. |
| **Single-instance simulator flag** | Prevents duplicate ball generation across replicas (`SIMULATOR_ENABLED=true` only on `api-1`). | Simulator stops if the designated primary instance restarts until it comes back up (no leader election). |
| **Highlight-gated commentary + `429` cooldown** | Protects Free Tier Gemini RPM/RPD quota so interactive Q&A and moderation aren't starved by background ticks. | Routine dots/1s/2s/3s use varied deterministic templates rather than unique LLM prose. |
| **Zero-SDK native `fetch` AI wrapper** | Tiny footprint, strict `AbortController` timeouts, instant failover between Gemini and Groq, and easy test stubbing. | Must manually handle provider response shape differences (e.g., Gemini `thought` parts, JSON mode flags). |
| **`localStorage` offline scorecard cache** | Zero setup, instant first paint, works seamlessly alongside `vite-plugin-pwa` asset precaching. | Limited capacity (~5 MB) and single-tab snapshots (stores latest 30 balls rather than full history). |

---

## 7. What Breaks First at 100,000 Concurrent Fans

1. **Single-node WebSocket memory, file descriptors & event-loop fan-out:** 100k open sockets exceed a single container's RAM, default `ulimit -n`, and proxy limits.
   - *Fix:* Horizontally scale stateless WS gateway nodes (e.g. 10–20 nodes × 5k–10k sockets) behind L4/L7 load balancers, tune `ulimit -n`/`somaxconn`, and keep per-room single JSON serialization (already in `hub.ts`).
2. **Postgres replay query storms on mass reconnect:** Simultaneous `?since=N` reconnects after a blip would saturate the DB connection pool with `SELECT * FROM balls WHERE seq > $2`.
   - *Fix:* Serve reconnect replays from Redis Streams / sorted sets (`ZRANGEBYSCORE`) holding the active cycle's balls, and place PgBouncer in front of Postgres.
3. **Distributed coordination & Pub/Sub scale:** Per-instance in-memory rate limits won't enforce global `5/10s` limits across many replicas, and high chat/prediction bursts contend on a single primary DB.
   - *Fix:* Move chat rate limiting to a Redis Lua token bucket / sliding window, batch over-end leaderboard recalculations, and migrate high-volume match streams to Kafka/NATS JetStream if Redis Pub/Sub saturates.
