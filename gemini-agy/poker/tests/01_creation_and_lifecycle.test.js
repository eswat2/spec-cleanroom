const test = require('node:test');
const assert = require('node:assert/strict');
const server = require('../server');
const { clearRateLimits, closeRedisConnections } = require('../lib/redis');

let PORT;
let baseUrl;
let serverInstance;

test.before(async () => {
  await clearRateLimits();
  await new Promise((resolve) => {
    serverInstance = server.listen(0, () => {
      PORT = serverInstance.address().port;
      baseUrl = `http://localhost:${PORT}`;
      resolve();
    });
  });
});

test.beforeEach(async () => {
  await clearRateLimits();
});

test.after(async () => {
  await clearRateLimits();
  await new Promise((resolve) => serverInstance.close(resolve));
  await closeRedisConnections();
});

test('1. Creating a room returns slug-shaped id, working participant id, default deck, and starts unrevealed', async () => {
  const res = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '  Alice  ' })
  });

  assert.equal(res.status, 201);
  const data = await res.json();
  assert.ok(data.roomId, 'roomId should be present');
  assert.ok(data.participantId, 'participantId should be present');

  // Slug check: ^[a-z]+-[a-z]+-\d{3}$
  assert.match(data.roomId, /^[a-z]+-[a-z]+-\d{3}$/);

  // Fetch room state
  const getRes = await fetch(`${baseUrl}/api/rooms/${data.roomId}`);
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json();
  const room = getBody.room;

  assert.equal(room.id, data.roomId);
  assert.equal(room.topic, '');
  assert.equal(room.revealed, false);
  assert.deepEqual(room.deck, [1, 2, 3, 5, 8, 13, 21, '♠', '?']);
  assert.ok(room.participants[data.participantId]);
  assert.equal(room.participants[data.participantId].name, 'Alice'); // Trimmed
  assert.equal(room.participants[data.participantId].vote, null);
});

test('2. Full lifecycle: create -> second participant joins -> topic set -> both vote -> reveal -> new round with retitle', async () => {
  // Create
  const res1 = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Alice' })
  });
  assert.equal(res1.status, 201);
  const { roomId, participantId: p1 } = await res1.json();

  // Second participant joins
  const res2 = await fetch(`${baseUrl}/api/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Bob' })
  });
  assert.equal(res2.status, 200);
  const { participantId: p2 } = await res2.json();
  assert.notEqual(p1, p2);

  // Set topic
  const topicRes = await fetch(`${baseUrl}/api/rooms/${roomId}/topic`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p1, topic: 'Sprint 42 Task' })
  });
  assert.equal(topicRes.status, 200);

  // Both vote
  const v1 = await fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p1, value: 5 })
  });
  assert.equal(v1.status, 200);

  const v2 = await fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p2, value: 8 })
  });
  assert.equal(v2.status, 200);

  // Reveal votes
  const rev = await fetch(`${baseUrl}/api/rooms/${roomId}/reveal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p1 })
  });
  assert.equal(rev.status, 200);

  // Check state after reveal
  const r1 = await (await fetch(`${baseUrl}/api/rooms/${roomId}`)).json();
  assert.equal(r1.room.topic, 'Sprint 42 Task');
  assert.equal(r1.room.revealed, true);
  assert.equal(r1.room.participants[p1].vote, 5);
  assert.equal(r1.room.participants[p2].vote, 8);

  // New round with retitle in same call
  const nr = await fetch(`${baseUrl}/api/rooms/${roomId}/new-round`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p2, topic: 'Next Feature' })
  });
  assert.equal(nr.status, 200);

  // Check state after new round
  const r2 = await (await fetch(`${baseUrl}/api/rooms/${roomId}`)).json();
  assert.equal(r2.room.topic, 'Next Feature');
  assert.equal(r2.room.revealed, false);
  assert.equal(r2.room.participants[p1].vote, null);
  assert.equal(r2.room.participants[p2].vote, null);
});
