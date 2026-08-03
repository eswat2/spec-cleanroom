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

test('6. Operations against a nonexistent/expired room id fail predictably (404)', async () => {
  const fakeRoomId = 'nonexistent-room-999';
  const fakePId = '11111111-1111-1111-1111-111111111111';

  // GET /api/rooms/:roomId
  const getRes = await fetch(`${baseUrl}/api/rooms/${fakeRoomId}`);
  assert.equal(getRes.status, 404);
  assert.ok((await getRes.json()).error);

  // POST .../join
  const joinRes = await fetch(`${baseUrl}/api/rooms/${fakeRoomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Alice' })
  });
  assert.equal(joinRes.status, 404);
  assert.ok((await joinRes.json()).error);

  // POST .../vote
  const voteRes = await fetch(`${baseUrl}/api/rooms/${fakeRoomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: fakePId, value: 5 })
  });
  assert.equal(voteRes.status, 404);
  assert.ok((await voteRes.json()).error);

  // POST .../reveal
  const revealRes = await fetch(`${baseUrl}/api/rooms/${fakeRoomId}/reveal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: fakePId })
  });
  assert.equal(revealRes.status, 404);
  assert.ok((await revealRes.json()).error);

  // POST .../new-round
  const nrRes = await fetch(`${baseUrl}/api/rooms/${fakeRoomId}/new-round`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: fakePId })
  });
  assert.equal(nrRes.status, 404);
  assert.ok((await nrRes.json()).error);

  // POST .../topic
  const topicRes = await fetch(`${baseUrl}/api/rooms/${fakeRoomId}/topic`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: fakePId, topic: 'New Topic' })
  });
  assert.equal(topicRes.status, 404);
  assert.ok((await topicRes.json()).error);

  // GET .../stream
  const streamRes = await fetch(`${baseUrl}/api/rooms/${fakeRoomId}/stream`);
  assert.equal(streamRes.status, 404);
  assert.ok((await streamRes.json()).error);
});
