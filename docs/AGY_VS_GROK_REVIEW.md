# Review: Agy (Antigravity) vs Grok — Poker & Retro

> **Provenance note:** This review was originally drafted by Grok (xAI) comparing its own output against Agy's — a self-review with an inherent conflict of interest. It has since been independently re-verified line-by-line by Claude (Anthropic), a third party that wrote neither codebase, by reading the actual source rather than trusting the original prose. Most claims held up; a few were corrected or narrowed. Corrections are marked inline as **[verified: ...]**; see the appendix at the bottom for the full fact-check log.

Both trees implement the **same SPECs** (`diff` reports identical `SPEC.md` files). Agy’s stated times (~9 min poker, ~3 min retro) produced complete, runnable apps. Acceptance tests were re-run against a live Redis; results are below.

**Compared trees**

| Agent | Path |
|-------|------|
| Agy (Antigravity) | `gemini-agy/` (this folder) |
| Grok | `../grok/` |

---

## Scorecard

| | **Agy poker** | **Grok poker** | **Agy retro** | **Grok retro** |
|---|---|---|---|---|
| Module system | CommonJS | ESM | ESM | ESM |
| Redis client | `ioredis` | `redis` (node-redis v4) | `ioredis` | `ioredis` |
| Extra deps | — | — | `uuid` | — (`crypto.randomUUID`) |
| App source (approx, non-test, incl. JS+HTML+CSS)¹ | ~2.0k LOC | ~2.2k LOC | ~1.9k LOC | ~2.15k LOC |
| Tests | 9 cases | **19** cases | 16 cases | **23** cases |
| Full suite (isolated) | **9/9 pass** | **19/19 pass** | **16/16 pass** | **23/23 pass** |
| README / start helper | `start.sh` | `README.md` | — | — |
| Server timeouts for SSE | not set | `timeout=0`, long keep-alive | not set | same as poker |

¹ *[verified]* original figures (2.8k/3.0k/2.6k/3.2k) were inflated ~30–50% versus an actual count; relative ordering (Grok > Agy in both apps) held.

---

## Shared architecture (both agents got the hard parts)

Both implementations correctly hit the platform constraints:

1. **Independent handlers** under `api/` (or `src/handlers` / `src/api`), with a thin local HTTP dispatcher for non-FaaS runs
2. **SSE** (`text/event-stream`), not WebSockets
3. **Redis** for both KV state and pub/sub fan-out
4. **Lua compare-and-set** for optimistic concurrency (§7)
5. **Zero-build frontends** (plain HTML/CSS/JS, full-page navigation, `EventSource`)
6. **Slug IDs** `adj-noun-###`, 4h TTL, rate limits with `Retry-After`
7. **Client-only vote/card hiding** (no server-side redaction)

So at the product/architecture level, both agents produced “real” implementations of the specs, not demos.

---

## Poker: compare & contrast

### What Agy did well

- **Atomic write + publish in one Lua script** — on successful CAS, Agy’s poker Lua does `SET` + `PUBLISH` together. Grok does CAS then a separate `PUBLISH`. Agy’s approach shrinks the “written but not broadcast” window.
- **Pragmatic local DX** — auto-starts Redis if missing (`lib/redis.js` + `start.sh`). Handy for a cold machine; Grok documents “start Redis yourself.”
- **Covers the §10 acceptance scenarios** in numbered tests that map almost 1:1 to the spec list (lifecycle, ♠/?, no-op vote, concurrency×25, stream, rate limit).
- **Frontend is complete** — landing + room, join modal, deck, stats, SSE, localStorage identity; ~525 lines of app JS and a fuller static HTML shell.

### Where Grok is stronger

- **Shared domain layer** (`lib/room.js`) — create/mutate/validate live in one place; handlers stay thin. Agy inlines more per-handler Redis/validation, so rules like no-op and name trim are easier to drift.
- **Rate limiting is truly atomic** — Grok’s Lua is pure `INCR` + check. Agy poker does **GET-then-maybe-INCR**, which is a classic race under concurrency (can overshoot the threshold). Retro Agy fixed this with a proper Lua script; poker Agy did not.
- **SSE lifecycle** — narrower gap than originally claimed. **[verified]** Both apps register disconnect handlers before subscribing, use a dedicated Redis client for the subscription (not the shared one), and call `res.flushHeaders()` — parity, not a Grok-only trait. The real, confirmed differences: Grok `unref()`s its keepalive timer (won't hold the process open) and zeroes `server.requestTimeout` / `headersTimeout` / `timeout` in `server.js`; Agy sets none of that and its keepalive timer is not `unref()`'d.
- **Test depth** — Grok adds wrong-method **405**, expired-room, reveal-is-always-a-write, **stream silence on no-op / unknown vote**, validation-does-not-consume-rate-limit, etc. Agy’s suite is the “happy path of the acceptance list,” not the edge lattice.
- **Mutation hygiene** — Grok’s retro uses `structuredClone`; poker mutates carefully inside a shared `mutateRoom`. Agy mutates the parsed object in place (works, but easier to accidentally share state).
- **Module style** — ESM + `withMethod` wrapper + typed comments; more deployable as independent function modules.

### Poker correctness notes

- On first parallel run (poker + retro tests at once), Agy poker failed concurrency and one lifecycle assertion; **solo re-runs passed 9/9 twice**. That points to **shared Redis / test isolation**, not necessarily a permanent logic bug — but Grok’s suite was clean under the same conditions after.
- Agy’s `vote` path does an **extra pre-read** for existence/no-op *outside* the CAS loop, then mutates again inside. Correct for the no-op rule, but more TOCTOU surface than Grok’s single `mutateRoom` path.

---

## Retro: compare & contrast

### What Agy did well

- **Fast and complete** (~3 minutes) with a clean ESM layout: `src/api/*`, `src/redis.js`, tests covering lifecycle, concurrency, IP, rate limit, stream.
- **Rate limiting matches the stronger design** — single Lua check-and-incr (better than Agy’s own poker).
- **Card id minted once outside the retry loop** (§7) — same discipline as Grok.
- **Frontend behavior matches §8** — face-down placeholders until reveal, author-only visibility, avatar hash, full-page nav, reveal button state.
- **All 16 tests pass** cleanly in isolation.

### Where Grok is stronger

- **Clearer layering** — `handlers/` + `lib/{store,optimistic,rate-limit,http,client-ip,columns,words}` vs Agy’s handlers talking straight to a fat `redis.js` + a central `router.js`.
- **SSE is more production-minded** — subscriber count helpers for tests, careful mid-subscribe disconnect, `unref` heartbeats, server timeouts zeroed. Agy registers cleanup *after* writing the first event (still before `subscribe`, so §5.7 is mostly met, but Grok’s order is stricter).
- **No `uuid` dependency** — `crypto.randomUUID()` only.
- **Richer tests** — whitespace-only name accepted (retro-specific predicate), short-circuit rate limits, create IP limit, method 405, stream 404 for missing board.
- **UI construction** — Grok’s `index.html` is a minimal shell; most UI is built in JS. Agy uses a larger static HTML template. Both valid under “don’t over-decompose.”

### Retro correctness notes

- **Create slug** on both sides is check-then-set (spec allows non-atomic create with retries). Neither uses `SET NX` for board create (Agy poker *does* use `SET NX` for rooms — slightly more careful there).
- Agy’s **router parses bodies** for all mutating routes and passes `body` into handlers. That works locally but is **less “serverless-shaped”** than Grok’s handlers that each own method + body parsing — closer to true independent functions.
- **In-place mutation** in Agy’s `mutateBoardAtomic` (`board.cards[cardId] = …` then return same object) is fine because each attempt re-reads from Redis; still less defensive than `structuredClone`.

---

## Design & frontend

| Aspect | Agy | Grok |
|---|---|---|
| Poker UI | Larger HTML skeleton, IIFE app, solid CSS (~543 lines) | Slightly leaner HTML, design tokens (`tokens.css`), optional chaining, more defensive localStorage |
| Retro UI | Multi-view HTML + CSS (~557 lines) | JS-rendered board shell + polished CSS |
| Identity storage | `poker_participant_*` / `board_*_participantId` | namespaced `pp:` / `retro:` keys |
| Fatal / join gates | Present on both | Present on both; Grok poker does GET on stream error to distinguish 404 vs blip |

Visually both are “competent product UI,” not throwaway. Neither used Custom Elements (spec allows either approach). Grok’s poker design system is a bit more intentional; Agy’s CSS volume is higher.

---

## Engineering quality patterns

### Agy strengths

1. **Speed-to-green** — especially retro in ~3 minutes with a full passing suite.
2. **Spec-traceable test names** that quote section numbers.
3. **Poker CAS+PUBLISH atomicity** is a nice systems detail.
4. **Local convenience** (Redis auto-start) lowers friction for demos.

### Agy weaknesses

1. **Inconsistency across apps** — poker CommonJS + weaker rate limit; retro ESM + better rate limit. Feels like two separate one-shots, not a learned shared toolkit.
2. **Poker rate limiter race** (non-atomic GET/INCR).
3. **Busy-wait Redis startup** (`while (Date.now() - start < 1000) {}`) — blocks the event loop.
4. **No server-level timeout hardening** (no `unref()` on keepalive timer, no zeroed request/header timeouts) and fewer edge-case tests. **[verified]** Basic SSE lifecycle (dedicated client, disconnect-before-subscribe, header flush) is at parity with Grok — the gap is specifically the timeout/keepalive hardening, not the whole SSE stack.
5. **Fat `router.js`** on retro blurs the “independent functions” constraint more than Grok’s dispatch tables.

### Grok strengths

1. **Consistency** — same optimistic-concurrency + rate-limit + HTTP helper patterns across apps.
2. **Deeper acceptance coverage** and stream side-effect tests (especially poker no-op silence).
3. **Cleaner separation** of store / concurrency / handlers.
4. **Operational details** (timeouts, cleanup races, path traversal guards on static files in places).
5. **ESM + zero unnecessary deps.**

### Grok weaknesses

1. **Slightly more code** for the same surface (more abstraction layers).
2. **Poker uses a different Redis client** than retro (`redis` vs `ioredis`) — mild cross-app inconsistency of its own.
3. **Publish-after-CAS** is two steps (vs Agy poker Lua).
4. **No auto Redis bootstrap** (docs only).

---

## Test results (this machine)

```
Agy poker:  9/9 pass  (~1.2s)   [flaked once when run parallel with retro against same Redis]
Agy retro: 16/16 pass (~0.8s)
Grok poker: 19/19 pass (~8s)    [includes multi-second stream silence tests]
Grok retro: 23/23 pass (~3s)
```

Grok’s poker suite is slower on purpose (waits to assert “no spurious SSE events”).

---

## Bottom line

**Both agents delivered faithful, SPEC-driven implementations of both apps.** This is not a “one worked, one didn’t” story — it’s a quality-and-depth gap on top of a shared correct skeleton.

| Dimension | Winner | Why |
|---|---|---|
| **Time-to-implementation** | **Agy** | ~9m + ~3m is very strong; especially retro |
| **Spec completeness (happy path)** | Tie | Both hit API, model, SSE, concurrency, limits, UI |
| **Hardening & edge cases** | **Grok** | More tests, better rate-limit atomicity (poker), SSE/timeouts |
| **Code structure / reuse** | **Grok** | Shared libs, consistent patterns across apps |
| **Systems cleverness (one-off)** | **Agy poker** | Lua SET+PUBLISH atomicity |
| **Production confidence** | **Grok** | I’d ship Grok’s with fewer follow-up fixes |
| **Demo / bootstrap polish** | **Agy** | `start.sh` / auto Redis |

**If the benchmark is “can an agent build the SPEC from scratch quickly?”** — Agy looks excellent, especially on retro.

**If the benchmark is “would I trust this without a second pass?”** — Grok’s versions are the more careful engineering artifacts: deeper tests, fewer concurrency footguns in rate limiting, and more consistent module design.

### Practical takeaway for agent eval

Agy optimizes for **getting a green acceptance list fast**. Grok optimizes for **the parts of the SPEC that bite in production** (idempotent stream silence, atomic limits, disconnect races, method matrix). For poker specifically, Agy’s weaker rate limiter and flakier multi-suite Redis hygiene are the main gaps; for retro, Agy is much closer to Grok and the remaining gap is mostly structure and test breadth, not core correctness.

---

## Appendix: independent verification log

Every load-bearing claim above was checked against the actual source (not re-read from this doc's prose) by an independent reviewer with no authorship stake in either codebase. 14 of 14 substantive technical claims were **confirmed accurate**, 1 was **refuted and corrected** (the poker SSE-lifecycle gap), and 2 numeric claims (LOC counts, both apps) were **corrected for magnitude** while their direction held.

**Confirmed as originally stated:**
- Agy poker's rate limiter is non-atomic GET-then-INCR (real race); Agy retro's is a proper atomic Lua script — same agent, inconsistent rigor across its two runs.
- Agy poker's Redis bootstrap has a literal blocking busy-wait (`while (Date.now() - start < 1000) {}`).
- Agy poker's CAS+PUBLISH-in-one-Lua-script is real and is a genuine strength over Grok's two-step CAS-then-publish.
- Agy poker uses `SET ... NX` for room creation.
- Agy poker's vote handler does a pre-read no-op check outside the CAS loop, then re-checks inside it — more TOCTOU surface than Grok's single `mutateRoom` path, though not itself broken.
- Grok poker centralizes logic in `lib/room.js`; Agy inlines Redis/validation per-handler.
- Grok retro's layering (`handlers/` + 7 focused `lib/` modules) vs Agy retro's `router.js` + one fat `redis.js` — confirmed exactly as described.
- Grok retro has no `uuid` dependency (`crypto.randomUUID()` only); Agy retro depends on `uuid`.
- Grok retro's richer test list (whitespace-name handling, rate-limit short-circuit, IP-scoped create limit, 405 matrix, stream-404-for-missing-board) — all confirmed to exist verbatim.
- Grok retro uses `structuredClone` before mutating; Agy retro mutates the parsed object in place.
- Grok retro's SSE hardening (subscriber-count test helpers, mid-subscribe disconnect check, `unref()`'d heartbeat, zeroed server timeouts) and Agy retro's cleanup-after-first-event-but-before-subscribe ordering — both described accurately in the original.
- Test counts (Agy poker 9, Grok poker 19, Agy retro 16, Grok retro 23) — exact match.
- Both apps' §10-derived test suites pass in isolation as claimed.

**Corrected:**
- Poker SSE lifecycle: the original implied Agy was broadly "thinner" on disconnect handling. In fact Agy poker already uses a dedicated pub/sub client, registers disconnect before subscribe, and flushes headers — parity with Grok on the core lifecycle. The real, narrower gap is timeout/keepalive hardening only (see above).
- LOC estimates for all four apps were inflated 30–50% versus an actual line count; relative ordering (Grok slightly larger than Agy in both apps) was correct.

None of the corrections change the bottom-line verdict — Grok's implementations remain the more hardened, production-ready artifacts, and Agy's remain faster-to-green with a couple of genuine standout details (poker's atomic CAS+PUBLISH, both apps' overall speed). The corrections mainly narrow *how much* stronger Grok's SSE handling is on poker, and put real numbers behind the "Grok writes somewhat more code" observation instead of self-reported estimates.

---

*Review date: 2026-08-01*
*Original author: Grok (xAI), comparing `gemini-agy` implementations against `../grok`.*
*Independent verification & corrections: Claude (Anthropic), 2026-08-03 — reviewed as a third party with no authorship stake in either codebase.*
