import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  startServer,
  jsonRequest,
  sseEvents,
  waitForSubscriber,
  closeRedis,
  sleep,
} from "./helpers.js";

describe("live stream (§5 / §10)", () => {
  /** @type {{ baseUrl: string, close: () => Promise<void> }} */
  let srv;

  before(async () => {
    srv = await startServer();
  });

  after(async () => {
    await srv.close();
    await closeRedis();
  });

  it("stream first event is full state; card add is pushed after subscription is active", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Streamer",
    });
    assert.equal(create.status, 201);
    const { boardId, participantId } = create.data;

    const ac = new AbortController();
    const res = await fetch(
      `${srv.baseUrl}/api/boards/${encodeURIComponent(boardId)}/stream`,
      {
        headers: { Accept: "text/event-stream" },
        signal: ac.signal,
      }
    );
    assert.equal(res.status, 200);
    assert.ok(
      (res.headers.get("content-type") || "").includes("text/event-stream")
    );

    const iter = sseEvents(res, { signal: ac.signal });

    // First event: full current board state
    const first = await Promise.race([
      iter.next(),
      sleep(3000).then(() => ({ done: true, value: undefined })),
    ]);
    assert.equal(first.done, false, "expected initial SSE event");
    const initialBoard = first.value;
    assert.equal(initialBoard.id, boardId);
    assert.equal(initialBoard.revealed, false);
    assert.deepEqual(initialBoard.cards, {});

    // Deterministically wait for subscription registration (§5 closing note)
    await waitForSubscriber(boardId, 1, 8000);

    const add = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/cards`,
      {
        participantId,
        columnId: "to-improve",
        text: "streamed card",
      }
    );
    assert.equal(add.status, 201);
    const cardId = add.data.cardId;

    let found = false;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !found) {
      const next = await Promise.race([
        iter.next(),
        sleep(400).then(() => null),
      ]);
      if (!next || next.done) continue;
      const board = next.value;
      if (board.cards && board.cards[cardId]) {
        assert.equal(board.cards[cardId].text, "streamed card");
        found = true;
      }
    }

    assert.ok(found, "expected pushed board event containing the new card");

    // Tear down stream so Redis subscriber + HTTP connection don't hang the suite
    ac.abort();
    try {
      await res.body?.cancel();
    } catch {
      /* */
    }
    await sleep(50);
  });

  it("stream for nonexistent board returns 404", async () => {
    const res = await fetch(
      `${srv.baseUrl}/api/boards/nope-board-000/stream`
    );
    assert.equal(res.status, 404);
    const data = await res.json();
    assert.ok(data.error);
  });
});
