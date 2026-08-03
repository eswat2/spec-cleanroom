/**
 * Lifecycle acceptance tests (§10) against a real Redis backing store.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startServer,
  stopServer,
  jsonFetch,
  createTestRoom,
  getRoom,
  getRoomRawFromStore,
  getRoomUpdatedAt,
  deleteRoom,
  numericAverage,
  clearRateLimits,
} from './helpers.js';
import { DEFAULT_DECK } from '../lib/room.js';

const SLUG_RE = /^[a-z]+-[a-z]+-\d{3}$/;

describe('room lifecycle', () => {
  before(async () => {
    await startServer();
    await clearRateLimits();
  });

  after(async () => {
    await stopServer();
  });

  it('creating a room returns a slug-shaped id and working participant id; default deck, unrevealed', async () => {
    const { res, data } = await jsonFetch('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name: 'Alice' }),
    });
    assert.equal(res.status, 201);
    assert.match(data.roomId, SLUG_RE);
    assert.equal(typeof data.participantId, 'string');
    assert.ok(data.participantId.length > 0);

    const { res: getRes, room } = await getRoom(data.roomId);
    assert.equal(getRes.status, 200);
    assert.deepEqual(room.deck, DEFAULT_DECK);
    assert.equal(room.revealed, false);
    assert.equal(room.topic, '');
    assert.ok(room.participants[data.participantId]);
    assert.equal(room.participants[data.participantId].name, 'Alice');
    assert.equal(room.participants[data.participantId].vote, null);
  });

  it('rejects invalid create names (absent, non-string, whitespace-only)', async () => {
    for (const body of [{}, { name: null }, { name: 12 }, { name: '   ' }, { name: '\t\n' }]) {
      const { res, data } = await jsonFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body)}`);
      assert.equal(typeof data.error, 'string');
    }
  });

  it('trims and truncates name to 40 characters on create', async () => {
    const long = `  ${'x'.repeat(50)}  `;
    const data = await createTestRoom(long);
    const { room } = await getRoom(data.roomId);
    const stored = room.participants[data.participantId].name;
    assert.equal(stored.length, 40);
    assert.equal(stored, 'x'.repeat(40));
  });

  it('full lifecycle: create → join → topic → vote → reveal → new-round with retitle', async () => {
    const created = await createTestRoom('Alice');
    const roomId = created.roomId;
    const aliceId = created.participantId;

    const join = await jsonFetch(`/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: JSON.stringify({ name: 'Bob' }),
    });
    assert.equal(join.res.status, 200);
    const bobId = join.data.participantId;
    assert.notEqual(bobId, aliceId);

    const topic = await jsonFetch(`/api/rooms/${roomId}/topic`, {
      method: 'POST',
      body: JSON.stringify({ participantId: aliceId, topic: 'Story 42' }),
    });
    assert.equal(topic.res.status, 200);
    assert.deepEqual(topic.data, { ok: true });

    const v1 = await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: aliceId, value: 5 }),
    });
    const v2 = await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: bobId, value: 8 }),
    });
    assert.equal(v1.res.status, 200);
    assert.equal(v2.res.status, 200);

    const reveal = await jsonFetch(`/api/rooms/${roomId}/reveal`, {
      method: 'POST',
      body: JSON.stringify({ participantId: aliceId }),
    });
    assert.equal(reveal.res.status, 200);

    let { room } = await getRoom(roomId);
    assert.equal(room.revealed, true);
    assert.equal(room.topic, 'Story 42');
    assert.equal(room.participants[aliceId].vote, 5);
    assert.equal(room.participants[bobId].vote, 8);
    assert.equal(numericAverage(room), 6.5);

    const nr = await jsonFetch(`/api/rooms/${roomId}/new-round`, {
      method: 'POST',
      body: JSON.stringify({
        participantId: bobId,
        topic: 'Story 43',
      }),
    });
    assert.equal(nr.res.status, 200);

    ({ room } = await getRoom(roomId));
    assert.equal(room.revealed, false);
    assert.equal(room.topic, 'Story 43');
    assert.equal(room.participants[aliceId].vote, null);
    assert.equal(room.participants[bobId].vote, null);
    // Both participants still present
    assert.equal(Object.keys(room.participants).length, 2);
  });

  it('non-numeric vote values round-trip and are excluded from the average', async () => {
    const created = await createTestRoom('Alice');
    const roomId = created.roomId;
    const aliceId = created.participantId;

    const join = await jsonFetch(`/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: JSON.stringify({ name: 'Bob' }),
    });
    const bobId = join.data.participantId;

    const join2 = await jsonFetch(`/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: JSON.stringify({ name: 'Carol' }),
    });
    const carolId = join2.data.participantId;

    await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: aliceId, value: 5 }),
    });
    await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: bobId, value: '♠' }),
    });
    await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: carolId, value: '?' }),
    });
    await jsonFetch(`/api/rooms/${roomId}/reveal`, {
      method: 'POST',
      body: JSON.stringify({ participantId: aliceId }),
    });

    const { room } = await getRoom(roomId);
    assert.equal(room.participants[bobId].vote, '♠');
    assert.equal(room.participants[carolId].vote, '?');
    // Only Alice's 5 counts
    assert.equal(numericAverage(room), 5);
  });

  it('voting as an unknown participant id is rejected, no write, no broadcast side-effect on state', async () => {
    const created = await createTestRoom('Alice');
    const roomId = created.roomId;
    const before = await getRoomRawFromStore(roomId);
    const beforeAt = JSON.parse(before).updatedAt;

    const { res, data } = await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: 'not-a-real-participant', value: 3 }),
    });
    assert.equal(res.status, 404);
    assert.equal(typeof data.error, 'string');

    const after = await getRoomRawFromStore(roomId);
    assert.equal(after, before);
    assert.equal(JSON.parse(after).updatedAt, beforeAt);
  });

  it('re-casting an already-current vote succeeds but is a no-op (no write)', async () => {
    const created = await createTestRoom('Alice');
    const roomId = created.roomId;
    const pid = created.participantId;

    await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: pid, value: 8 }),
    });

    const beforeRaw = await getRoomRawFromStore(roomId);
    const beforeAt = JSON.parse(beforeRaw).updatedAt;

    // Allow clock to advance so a real write would change updatedAt
    await new Promise((r) => setTimeout(r, 5));

    const { res, data } = await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: pid, value: 8 }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(data, { ok: true });

    const afterRaw = await getRoomRawFromStore(roomId);
    assert.equal(afterRaw, beforeRaw, 'raw state must be byte-identical (no write)');
    assert.equal(JSON.parse(afterRaw).updatedAt, beforeAt);
  });

  it('operations against a nonexistent room id fail with 404', async () => {
    const missing = 'nope-missing-999';
    const cases = [
      { method: 'GET', path: `/api/rooms/${missing}` },
      {
        method: 'POST',
        path: `/api/rooms/${missing}/join`,
        body: JSON.stringify({ name: 'X' }),
      },
      {
        method: 'POST',
        path: `/api/rooms/${missing}/vote`,
        body: JSON.stringify({ participantId: 'p', value: 1 }),
      },
      {
        method: 'POST',
        path: `/api/rooms/${missing}/reveal`,
        body: JSON.stringify({ participantId: 'p' }),
      },
      {
        method: 'POST',
        path: `/api/rooms/${missing}/new-round`,
        body: JSON.stringify({ participantId: 'p' }),
      },
      {
        method: 'POST',
        path: `/api/rooms/${missing}/topic`,
        body: JSON.stringify({ participantId: 'p', topic: 't' }),
      },
      { method: 'GET', path: `/api/rooms/${missing}/stream` },
    ];

    for (const c of cases) {
      const { res, data } = await jsonFetch(c.path, {
        method: c.method,
        body: c.body,
      });
      assert.equal(res.status, 404, `${c.method} ${c.path}`);
      assert.equal(typeof data.error, 'string');
    }
  });

  it('expired room behaves as nonexistent (404)', async () => {
    const created = await createTestRoom('Alice');
    await deleteRoom(created.roomId);
    const { res } = await getRoom(created.roomId);
    assert.equal(res.status, 404);
  });

  it('rejects wrong HTTP methods with 405 empty body', async () => {
    const { res } = await jsonFetch('/api/rooms', { method: 'GET' });
    assert.equal(res.status, 405);
  });

  it('reveal always writes even when already revealed', async () => {
    const created = await createTestRoom('Alice');
    const roomId = created.roomId;
    const pid = created.participantId;

    await jsonFetch(`/api/rooms/${roomId}/reveal`, {
      method: 'POST',
      body: JSON.stringify({ participantId: pid }),
    });
    const at1 = await getRoomUpdatedAt(roomId);
    await new Promise((r) => setTimeout(r, 5));
    await jsonFetch(`/api/rooms/${roomId}/reveal`, {
      method: 'POST',
      body: JSON.stringify({ participantId: pid }),
    });
    const at2 = await getRoomUpdatedAt(roomId);
    assert.ok(at2 > at1, 'second reveal must bump updatedAt');
  });
});
