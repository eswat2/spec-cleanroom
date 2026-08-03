import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  startServer,
  jsonRequest,
  closeRedis,
  uniqueTestIp,
} from "./helpers.js";

describe("write concurrency (§7 / §10)", () => {
  /** @type {{ baseUrl: string, close: () => Promise<void> }} */
  let srv;

  before(async () => {
    srv = await startServer();
  });

  after(async () => {
    await srv.close();
    await closeRedis();
  });

  it("25 concurrent joins then 25 concurrent adds to same column lose none", async () => {
    // Create an empty-ish board (1 host participant), then stress-join 24 more
    // concurrently so we end at exactly 25 participants / 25 cards.
    // Distinct client IPs avoid the join IP rate limit (20/10min) while still
    // exercising board-state write concurrency under §7.
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Host",
    });
    assert.equal(create.status, 201);
    const { boardId, participantId: hostId } = create.data;

    const joinPromises = Array.from({ length: 24 }, (_, i) =>
      jsonRequest(
        srv.baseUrl,
        "POST",
        `/api/boards/${boardId}/join`,
        { name: `P${i + 2}` },
        { "x-forwarded-for": uniqueTestIp() }
      )
    );
    const joins = await Promise.all(joinPromises);
    for (const j of joins) {
      assert.equal(j.status, 200, `join failed: ${JSON.stringify(j.data)}`);
      assert.ok(j.data.participantId);
    }

    const participantIds = [hostId, ...joins.map((j) => j.data.participantId)];
    assert.equal(participantIds.length, 25);

    // All 25 add a distinct card to the same column at the same instant
    const addPromises = participantIds.map((pid, i) =>
      jsonRequest(
        srv.baseUrl,
        "POST",
        `/api/boards/${boardId}/cards`,
        {
          participantId: pid,
          columnId: "went-well",
          text: `card-from-${i}`,
        },
        { "x-forwarded-for": uniqueTestIp() }
      )
    );
    const adds = await Promise.all(addPromises);
    for (const a of adds) {
      assert.equal(a.status, 201, `add failed: ${JSON.stringify(a.data)}`);
      assert.ok(a.data.cardId);
    }

    const get = await jsonRequest(
      srv.baseUrl,
      "GET",
      `/api/boards/${boardId}`
    );
    assert.equal(get.status, 200);
    const board = get.data.board;
    assert.equal(
      Object.keys(board.participants).length,
      25,
      "expected exactly 25 participants"
    );
    assert.equal(
      Object.keys(board.cards).length,
      25,
      "expected exactly 25 cards"
    );

    const texts = new Set(Object.values(board.cards).map((c) => c.text));
    assert.equal(texts.size, 25);
    for (const c of Object.values(board.cards)) {
      assert.equal(c.columnId, "went-well");
    }
  });
});
