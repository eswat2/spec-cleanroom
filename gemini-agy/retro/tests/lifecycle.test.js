import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRetroServer } from '../src/server.js';
import { redisClient } from '../src/redis.js';

let baseUrl = '';
let server;

before(async () => {
  await redisClient.flushdb();
  server = createRetroServer();
  await new Promise((resolve) => {
    server.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await redisClient.quit();
});

describe('Board Lifecycle Acceptance Tests (§10)', () => {

  it('Creating a board returns valid slug, fixed columns, empty cards, revealed: false, working participantId', async () => {
    const res = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Alice' })
    });

    assert.equal(res.status, 201);
    const data = await res.json();

    assert.ok(data.boardId, 'boardId should exist');
    assert.ok(data.participantId, 'participantId should exist');
    assert.match(data.boardId, /^[a-z]+-[a-z]+-\d{3}$/, 'boardId matches pattern ^[a-z]+-[a-z]+-\\d{3}$');

    // Fetch board state
    const getRes = await fetch(`${baseUrl}/api/boards/${data.boardId}`);
    assert.equal(getRes.status, 200);
    const { board } = await getRes.json();

    assert.equal(board.id, data.boardId);
    assert.deepEqual(board.columns, [
      { id: "went-well", title: "Went well" },
      { id: "to-improve", title: "To improve" },
      { id: "action-items", title: "Action items" }
    ]);
    assert.deepEqual(board.cards, {});
    assert.equal(board.revealed, false);
    assert.ok(board.participants[data.participantId]);
    assert.equal(board.participants[data.participantId].name, 'Alice');
  });

  it('Full lifecycle: create -> second participant joins -> both add cards -> reveal', async () => {
    // 1. Create board by P1
    const createRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Participant 1' })
    });
    const { boardId, participantId: p1 } = await createRes.json();

    // 2. Join by P2
    const joinRes = await fetch(`${baseUrl}/api/boards/${boardId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Participant 2' })
    });
    assert.equal(joinRes.status, 200);
    const { participantId: p2 } = await joinRes.json();

    // Verify participant count is 2
    const b1 = (await (await fetch(`${baseUrl}/api/boards/${boardId}`)).json()).board;
    assert.equal(Object.keys(b1.participants).length, 2);

    // 3. P1 adds card to went-well
    const card1Res = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId: p1, columnId: 'went-well', text: 'Good teamwork' })
    });
    assert.equal(card1Res.status, 201);
    const { cardId: c1 } = await card1Res.json();

    // P2 adds card to to-improve
    const card2Res = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId: p2, columnId: 'to-improve', text: 'More documentation' })
    });
    assert.equal(card2Res.status, 201);
    const { cardId: c2 } = await card2Res.json();

    // Verify cards state and board is still unrevealed
    const b2 = (await (await fetch(`${baseUrl}/api/boards/${boardId}`)).json()).board;
    assert.equal(b2.revealed, false);
    assert.equal(b2.cards[c1].columnId, 'went-well');
    assert.equal(b2.cards[c1].authorId, p1);
    assert.equal(b2.cards[c2].columnId, 'to-improve');
    assert.equal(b2.cards[c2].authorId, p2);

    // 4. Reveal
    const revealRes = await fetch(`${baseUrl}/api/boards/${boardId}/reveal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId: p1 })
    });
    assert.equal(revealRes.status, 200);

    const b3 = (await (await fetch(`${baseUrl}/api/boards/${boardId}`)).json()).board;
    assert.equal(b3.revealed, true);
  });

  it('Adding card with unknown/non-member participantId is rejected (no write)', async () => {
    const createRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Valid User' })
    });
    const { boardId } = await createRes.json();

    const beforeRaw = await redisClient.get(`board:${boardId}`);

    const res = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId: 'non-existent-uuid', columnId: 'went-well', text: 'Invalid card' })
    });

    assert.equal(res.status, 404);

    const afterRaw = await redisClient.get(`board:${boardId}`);
    assert.equal(beforeRaw, afterRaw, 'Board state must be byte-for-byte unchanged');
  });

  it('Adding card with invalid columnId is rejected (no write)', async () => {
    const createRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Valid User' })
    });
    const { boardId, participantId } = await createRes.json();

    const beforeRaw = await redisClient.get(`board:${boardId}`);

    const res = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId, columnId: 'invalid-column', text: 'Invalid card' })
    });

    assert.equal(res.status, 404);

    const afterRaw = await redisClient.get(`board:${boardId}`);
    assert.equal(beforeRaw, afterRaw, 'Board state must be byte-for-byte unchanged');
  });

  it('Deleting card as non-author is rejected (no write)', async () => {
    const createRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Author' })
    });
    const { boardId, participantId: authorId } = await createRes.json();

    const joinRes = await fetch(`${baseUrl}/api/boards/${boardId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Other User' })
    });
    const { participantId: otherId } = await joinRes.json();

    const cardRes = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId: authorId, columnId: 'went-well', text: 'Author card' })
    });
    const { cardId } = await cardRes.json();

    const beforeRaw = await redisClient.get(`board:${boardId}`);

    const delRes = await fetch(`${baseUrl}/api/boards/${boardId}/cards/${cardId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId: otherId })
    });

    assert.equal(delRes.status, 404);

    const afterRaw = await redisClient.get(`board:${boardId}`);
    assert.equal(beforeRaw, afterRaw, 'Board state must be byte-for-byte unchanged');
  });

  it('Deleting card as actual author succeeds', async () => {
    const createRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Author' })
    });
    const { boardId, participantId } = await createRes.json();

    const cardRes = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId, columnId: 'went-well', text: 'To be deleted' })
    });
    const { cardId } = await cardRes.json();

    const delRes = await fetch(`${baseUrl}/api/boards/${boardId}/cards/${cardId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId })
    });

    assert.equal(delRes.status, 200);

    const b = (await (await fetch(`${baseUrl}/api/boards/${boardId}`)).json()).board;
    assert.equal(b.cards[cardId], undefined);
  });

  it('Operations against non-existent board id fail predictably with 404', async () => {
    const badId = 'non-existent-board-id-999';
    const fakeUuid = '00000000-0000-0000-0000-000000000000';

    // GET
    const getRes = await fetch(`${baseUrl}/api/boards/${badId}`);
    assert.equal(getRes.status, 404);

    // JOIN
    const joinRes = await fetch(`${baseUrl}/api/boards/${badId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bob' })
    });
    assert.equal(joinRes.status, 404);

    // ADD CARD
    const cardRes = await fetch(`${baseUrl}/api/boards/${badId}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId: fakeUuid, columnId: 'went-well', text: 'Hello' })
    });
    assert.equal(cardRes.status, 404);

    // DELETE CARD
    const delRes = await fetch(`${baseUrl}/api/boards/${badId}/cards/some-card-id`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId: fakeUuid })
    });
    assert.equal(delRes.status, 404);

    // REVEAL
    const revealRes = await fetch(`${baseUrl}/api/boards/${badId}/reveal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId: fakeUuid })
    });
    assert.equal(revealRes.status, 404);
  });
});
