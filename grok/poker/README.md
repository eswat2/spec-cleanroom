# Planning Poker

A free, no-signup planning poker tool for agile teams. Create or join a room
via a shareable link, vote with a Fibonacci-ish deck, reveal together, start
a new round. Real-time sync over Server-Sent Events.

Built strictly from `SPEC.md`.

## Requirements

- Node.js 18+
- Redis 6+ (local)

## Quick start

```bash
# Start Redis if needed
redis-server --daemonize yes   # or: brew services start redis

# Install & run
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000).

Optional environment:

| Variable     | Default                   | Purpose              |
|-------------|---------------------------|----------------------|
| `PORT`      | `3000`                    | HTTP port            |
| `REDIS_URL` | `redis://127.0.0.1:6379`  | Backing store        |

## Tests

Acceptance tests hit a **real Redis** instance (not mocked):

```bash
npm test
```

Individual suites:

```bash
npm run test:lifecycle
npm run test:concurrency
npm run test:streaming
npm run test:rate-limit
```

## Architecture (spec constraints)

- **Independent handlers** under `api/rooms/*` — each route is its own module.
- **Redis** for both key/value state and pub/sub fan-out (no third-party realtime SaaS).
- **Atomic conditional writes** via Lua scripts (optimistic concurrency, §7).
- **SSE** (`GET /api/rooms/:id/stream`) for server→client push — no WebSockets.
- **Zero frontend build** — plain HTML/CSS/ES modules in `public/`.
- **Full-page navigation** only (landing ↔ room).

## API sketch

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/api/rooms` | Create room |
| GET | `/api/rooms/:id` | Fetch state |
| POST | `/api/rooms/:id/join` | Join |
| POST | `/api/rooms/:id/vote` | Cast vote |
| POST | `/api/rooms/:id/reveal` | Reveal |
| POST | `/api/rooms/:id/new-round` | New round |
| POST | `/api/rooms/:id/topic` | Set topic |
| GET | `/api/rooms/:id/stream` | SSE live feed |
