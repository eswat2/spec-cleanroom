import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  startServer,
  jsonRequest,
  closeRedis,
} from "./helpers.js";
import {
  getRateLimitCount,
  revealParticipantKey,
  revealIpKey,
  LIMITS,
  checkRateLimit,
} from "../src/lib/rate-limit.js";
import { getRedis } from "../src/lib/store.js";

describe("rate limiting (§9 / §10)", () => {
  /** @type {{ baseUrl: string, close: () => Promise<void> }} */
  let srv;

  before(async () => {
    srv = await startServer();
  });

  after(async () => {
    await srv.close();
    await closeRedis();
  });

  it("under threshold allows; over threshold returns 429 with positive Retry-After", async () => {
    // Use reveal's participant limit (10 / 10s) — small enough to exhaust quickly.
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "RL",
    });
    const { boardId, participantId } = create.data;
    const uniqueIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;

    // Exhaust participant limit (10). IP limit is 30 so participant hits first.
    let lastOk = 0;
    for (let i = 0; i < LIMITS.reveal.participant.limit; i++) {
      const r = await jsonRequest(
        srv.baseUrl,
        "POST",
        `/api/boards/${boardId}/reveal`,
        { participantId },
        { "x-forwarded-for": uniqueIp }
      );
      assert.equal(r.status, 200, `request ${i} should succeed`);
      lastOk++;
    }
    assert.equal(lastOk, LIMITS.reveal.participant.limit);

    const blocked = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/reveal`,
      { participantId },
      { "x-forwarded-for": uniqueIp }
    );
    assert.equal(blocked.status, 429);
    assert.ok(blocked.retryAfter != null && blocked.retryAfter > 0);
    assert.ok(blocked.data?.error);
  });

  it("independent keys are tracked independently", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Indep",
    });
    const boardId = create.data.boardId;

    // Two different participant ids on same board
    const j1 = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/join`,
      { name: "A" }
    );
    const j2 = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/join`,
      { name: "B" }
    );
    const p1 = j1.data.participantId;
    const p2 = j2.data.participantId;
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;

    // Exhaust p1's reveal participant limit
    for (let i = 0; i < LIMITS.reveal.participant.limit; i++) {
      const r = await jsonRequest(
        srv.baseUrl,
        "POST",
        `/api/boards/${boardId}/reveal`,
        { participantId: p1 },
        { "x-forwarded-for": ip }
      );
      assert.equal(r.status, 200);
    }
    const p1Blocked = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/reveal`,
      { participantId: p1 },
      { "x-forwarded-for": ip }
    );
    assert.equal(p1Blocked.status, 429);

    // p2 still allowed under its own participant key
    const p2Ok = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/reveal`,
      { participantId: p2 },
      { "x-forwarded-for": ip }
    );
    assert.equal(p2Ok.status, 200);
  });

  it("short-circuit on first limit leaves later check's counter untouched", async () => {
    // Direct unit of the check order using the rate-limit primitives,
    // then confirm via HTTP that participant failure does not bump IP counter
    // beyond the successful requests that preceded the failure.
    const boardId = `rl-shortcircuit-${Date.now()}`;
    const participantId = `part-${Date.now()}`;
    const ip = `192.0.2.${Math.floor(Math.random() * 200) + 1}`;

    const partKey = revealParticipantKey(participantId, boardId);
    const ipKey = revealIpKey(ip, boardId);

    // Pre-exhaust participant limit via direct counter increments
    for (let i = 0; i < LIMITS.reveal.participant.limit + 1; i++) {
      await checkRateLimit(
        partKey,
        LIMITS.reveal.participant.limit,
        LIMITS.reveal.participant.window
      );
    }
    // Confirm participant is over
    const over = await checkRateLimit(
      partKey,
      LIMITS.reveal.participant.limit,
      LIMITS.reveal.participant.window
    );
    assert.equal(over.allowed, false);

    const ipCountBefore = await getRateLimitCount(ipKey);

    // HTTP path: create real board and use headers so IP key is known.
    // We need a real board for reveal to get past... actually rate limit
    // runs before board existence check? Order per §4 Reveal:
    // 1. participantId presence 2. rate limit 3. 404 board
    // So rate limit runs even if board doesn't exist — good for this test.
    // But wait - we already exhausted partKey with the exact key formula.
    // The handler uses the same key helpers, so:
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "SC",
    });
    // Use the real boardId and pre-exhaust with matching keys
    const realBoard = create.data.boardId;
    const realPart = create.data.participantId;
    const realPartKey = revealParticipantKey(realPart, realBoard);
    const realIpKey = revealIpKey(ip, realBoard);

    // Pre-exhaust participant only
    for (let i = 0; i < LIMITS.reveal.participant.limit + 1; i++) {
      await checkRateLimit(
        realPartKey,
        LIMITS.reveal.participant.limit,
        LIMITS.reveal.participant.window
      );
    }

    const ipBefore = await getRateLimitCount(realIpKey);
    assert.equal(ipBefore, 0, "IP counter should start at 0");

    const blocked = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${realBoard}/reveal`,
      { participantId: realPart },
      { "x-forwarded-for": ip }
    );
    assert.equal(blocked.status, 429);

    const ipAfter = await getRateLimitCount(realIpKey);
    assert.equal(
      ipAfter,
      0,
      "IP counter must remain untouched when participant limit short-circuits"
    );

    // silence unused var warnings in mind
    void ipCountBefore;
    void participantId;
    void boardId;
  });

  it("validation failure does not consume rate limit", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Val",
    });
    const boardId = create.data.boardId;
    const ip = `203.0.113.${50 + Math.floor(Math.random() * 50)}`;

    // Missing participantId → 400, no rate limit touch
    const bad = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/reveal`,
      {},
      { "x-forwarded-for": ip }
    );
    assert.equal(bad.status, 400);

    // A valid request still works (not burned by the 400s)
    const ok = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/reveal`,
      { participantId: create.data.participantId },
      { "x-forwarded-for": ip }
    );
    assert.equal(ok.status, 200);
  });

  it("create rate limit is IP-scoped", async () => {
    // Use a unique IP and directly poke near the limit via Redis then one HTTP
    const ip = `198.18.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`;
    const { createKey, LIMITS: L, checkRateLimit: check } = await import(
      "../src/lib/rate-limit.js"
    );
    const key = createKey(ip);
    for (let i = 0; i < L.create.ip.limit; i++) {
      await check(key, L.create.ip.limit, L.create.ip.window);
    }
    const blocked = await jsonRequest(
      srv.baseUrl,
      "POST",
      "/api/boards",
      { name: "X" },
      { "x-forwarded-for": ip }
    );
    assert.equal(blocked.status, 429);
    assert.ok(blocked.retryAfter > 0);

    // Different IP still works
    const other = await jsonRequest(
      srv.baseUrl,
      "POST",
      "/api/boards",
      { name: "Y" },
      { "x-forwarded-for": "198.18.255.255" }
    );
    assert.equal(other.status, 201);
  });
});
