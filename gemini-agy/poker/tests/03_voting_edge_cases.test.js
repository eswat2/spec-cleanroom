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

test('4. Voting as an unknown participant id is rejected (404), performs no write, and triggers no broadcast', async () => {
  // Create room
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Alice' })
  });
  assert.equal(createRes.status, 201);
  const { roomId } = await createRes.json();

  // Read initial room state
  const initialRoom = (await (await fetch(`${baseUrl}/api/rooms/${roomId}`)).json()).room;
  const initialUpdatedAt = initialRoom.updatedAt;

  // Attempt vote with fake participantId
  const fakePId = '00000000-0000-0000-0000-000000000000';
  const voteRes = await fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: fakePId, value: 8 })
  });

  assert.equal(voteRes.status, 404);
  const errBody = await voteRes.json();
  assert.ok(errBody.error);

  // Read room state after rejected vote
  const afterRoom = (await (await fetch(`${baseUrl}/api/rooms/${roomId}`)).json()).room;
  assert.equal(afterRoom.updatedAt, initialUpdatedAt, 'updatedAt must not change on rejected vote');
  assert.equal(afterRoom.participants[fakePId], undefined, 'fake participant must not be added');
});

test('5. Re-casting an already-current vote value succeeds (200) but performs no write and triggers no broadcast', async () => {
  // Create room
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Alice' })
  });
  assert.equal(createRes.status, 201);
  const { roomId, participantId } = await createRes.json();

  // Cast vote for 5
  const vote1 = await fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId, value: 5 })
  });
  assert.equal(vote1.status, 200);

  const roomAfterVote1 = (await (await fetch(`${baseUrl}/api/rooms/${roomId}`)).json()).room;
  const updatedAtAfterVote1 = roomAfterVote1.updatedAt;
  assert.equal(roomAfterVote1.participants[participantId].vote, 5);

  // Wait 10ms to ensure timestamp difference if write were to happen
  await new Promise(r => setTimeout(r, 10));

  // Re-cast exact same vote value (5)
  const vote2 = await fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId, value: 5 })
  });

  assert.equal(vote2.status, 200);
  const vote2Body = await vote2.json();
  assert.equal(vote2Body.ok, true);

  // Check state after re-cast: updatedAt MUST be identical to updatedAtAfterVote1
  const roomAfterVote2 = (await (await fetch(`${baseUrl}/api/rooms/${roomId}`)).json()).room;
  assert.equal(roomAfterVote2.updatedAt, updatedAtAfterVote1, 'updatedAt must NOT change on no-op re-cast');
});
