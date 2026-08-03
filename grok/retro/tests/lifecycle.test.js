import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  startServer,
  jsonRequest,
  rawBoard,
  closeRedis,
} from "./helpers.js";

const SLUG_RE = /^[a-z]+-[a-z]+-\d{3}$/;
const FIXED_COLUMNS = [
  { id: "went-well", title: "Went well" },
  { id: "to-improve", title: "To improve" },
  { id: "action-items", title: "Action items" },
];

describe("lifecycle & validation (§10)", () => {
  /** @type {{ baseUrl: string, close: () => Promise<void> }} */
  let srv;

  before(async () => {
    srv = await startServer();
  });

  after(async () => {
    await srv.close();
    await closeRedis();
  });

  it("creating a board returns slug id, fixed columns, empty cards, revealed false, and participant name", async () => {
    const { status, data } = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Alice",
    });
    assert.equal(status, 201);
    assert.ok(data.boardId);
    assert.match(data.boardId, SLUG_RE);
    assert.ok(data.participantId);

    const get = await jsonRequest(
      srv.baseUrl,
      "GET",
      `/api/boards/${data.boardId}`
    );
    assert.equal(get.status, 200);
    const board = get.data.board;
    assert.equal(board.id, data.boardId);
    assert.deepEqual(board.columns, FIXED_COLUMNS);
    assert.deepEqual(board.cards, {});
    assert.equal(board.revealed, false);
    assert.equal(board.participants[data.participantId].name, "Alice");
  });

  it("full lifecycle: create → join → add cards → reveal", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Creator",
    });
    assert.equal(create.status, 201);
    const { boardId, participantId: p1 } = create.data;

    const join = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/join`,
      { name: "Joiner" }
    );
    assert.equal(join.status, 200);
    const p2 = join.data.participantId;
    assert.notEqual(p1, p2);

    let board = (
      await jsonRequest(srv.baseUrl, "GET", `/api/boards/${boardId}`)
    ).data.board;
    assert.equal(Object.keys(board.participants).length, 2);

    const c1 = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/cards`,
      { participantId: p1, columnId: "went-well", text: "Shipped on time" }
    );
    assert.equal(c1.status, 201);

    const c2 = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/cards`,
      { participantId: p2, columnId: "to-improve", text: "Fewer meetings" }
    );
    assert.equal(c2.status, 201);

    board = (await jsonRequest(srv.baseUrl, "GET", `/api/boards/${boardId}`))
      .data.board;
    assert.equal(board.revealed, false);
    assert.equal(board.cards[c1.data.cardId].columnId, "went-well");
    assert.equal(board.cards[c1.data.cardId].authorId, p1);
    assert.equal(board.cards[c2.data.cardId].columnId, "to-improve");
    assert.equal(board.cards[c2.data.cardId].authorId, p2);

    const rev = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/reveal`,
      { participantId: p1 }
    );
    assert.equal(rev.status, 200);
    assert.equal(rev.data.ok, true);

    board = (await jsonRequest(srv.baseUrl, "GET", `/api/boards/${boardId}`))
      .data.board;
    assert.equal(board.revealed, true);
  });

  it("add card with unknown participantId: 404, no write, no broadcast side-effect on state", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Owner",
    });
    const { boardId, participantId } = create.data;

    // Establish baseline raw bytes after a real write settles
    await jsonRequest(srv.baseUrl, "POST", `/api/boards/${boardId}/cards`, {
      participantId,
      columnId: "went-well",
      text: "baseline",
    });
    const beforeRaw = await rawBoard(boardId);
    assert.ok(beforeRaw);

    const bad = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/cards`,
      {
        participantId: "not-a-real-member-uuid",
        columnId: "went-well",
        text: "should fail",
      }
    );
    assert.equal(bad.status, 404);
    assert.ok(bad.data?.error);

    const afterRaw = await rawBoard(boardId);
    assert.equal(afterRaw, beforeRaw, "board bytes must be unchanged");
  });

  it("add card with invalid columnId: 404, no write (even with valid participant)", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Owner",
    });
    const { boardId, participantId } = create.data;
    const beforeRaw = await rawBoard(boardId);

    const bad = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/cards`,
      {
        participantId,
        columnId: "not-a-real-column",
        text: "nope",
      }
    );
    assert.equal(bad.status, 404);

    const afterRaw = await rawBoard(boardId);
    assert.equal(afterRaw, beforeRaw);
  });

  it("delete card as non-author: 404, card still present", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Author",
    });
    const { boardId, participantId: author } = create.data;
    const join = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/join`,
      { name: "Other" }
    );
    const other = join.data.participantId;

    const add = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/cards`,
      { participantId: author, columnId: "action-items", text: "Do the thing" }
    );
    const cardId = add.data.cardId;
    const beforeRaw = await rawBoard(boardId);

    const del = await jsonRequest(
      srv.baseUrl,
      "DELETE",
      `/api/boards/${boardId}/cards/${cardId}`,
      { participantId: other }
    );
    assert.equal(del.status, 404);

    const afterRaw = await rawBoard(boardId);
    assert.equal(afterRaw, beforeRaw);
    const board = (
      await jsonRequest(srv.baseUrl, "GET", `/api/boards/${boardId}`)
    ).data.board;
    assert.ok(board.cards[cardId]);
  });

  it("delete card as author succeeds and removes the card", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Author",
    });
    const { boardId, participantId } = create.data;
    const add = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${boardId}/cards`,
      { participantId, columnId: "went-well", text: "temp" }
    );
    const cardId = add.data.cardId;

    const del = await jsonRequest(
      srv.baseUrl,
      "DELETE",
      `/api/boards/${boardId}/cards/${cardId}`,
      { participantId }
    );
    assert.equal(del.status, 200);
    assert.equal(del.data.ok, true);

    const board = (
      await jsonRequest(srv.baseUrl, "GET", `/api/boards/${boardId}`)
    ).data.board;
    assert.equal(board.cards[cardId], undefined);
  });

  it("operations against nonexistent board fail with 404 (no throw)", async () => {
    const badId = "missing-board-000";

    const get = await jsonRequest(srv.baseUrl, "GET", `/api/boards/${badId}`);
    assert.equal(get.status, 404);

    const join = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${badId}/join`,
      { name: "X" }
    );
    assert.equal(join.status, 404);

    // Need a real board to get a participant for rate-limit path, but
    // add-card against bad board: validation passes then 404
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "Temp",
    });
    const pid = create.data.participantId;

    const add = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${badId}/cards`,
      { participantId: pid, columnId: "went-well", text: "hi" }
    );
    assert.equal(add.status, 404);

    const del = await jsonRequest(
      srv.baseUrl,
      "DELETE",
      `/api/boards/${badId}/cards/fake-card`,
      { participantId: pid }
    );
    assert.equal(del.status, 404);

    const rev = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${badId}/reveal`,
      { participantId: pid }
    );
    assert.equal(rev.status, 404);
  });

  it("rejects wrong HTTP methods with 405", async () => {
    const r = await jsonRequest(srv.baseUrl, "GET", "/api/boards");
    assert.equal(r.status, 405);
  });

  it("name whitespace-only is accepted and stored as empty string", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "   ",
    });
    assert.equal(create.status, 201);
    const board = (
      await jsonRequest(
        srv.baseUrl,
        "GET",
        `/api/boards/${create.data.boardId}`
      )
    ).data.board;
    assert.equal(board.participants[create.data.participantId].name, "");
  });

  it("whitespace-only card text is rejected with 400", async () => {
    const create = await jsonRequest(srv.baseUrl, "POST", "/api/boards", {
      name: "A",
    });
    const bad = await jsonRequest(
      srv.baseUrl,
      "POST",
      `/api/boards/${create.data.boardId}/cards`,
      {
        participantId: create.data.participantId,
        columnId: "went-well",
        text: "   ",
      }
    );
    assert.equal(bad.status, 400);
  });
});
