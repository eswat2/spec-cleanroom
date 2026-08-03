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

test('3. Non-numeric vote values ("♠" and "?") round-trip faithfully and are excluded from numeric average', async () => {
  // Create room with 4 participants
  const res1 = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'User1' })
  });
  assert.equal(res1.status, 201);
  const { roomId, participantId: p1 } = await res1.json();

  const p2 = (await (await fetch(`${baseUrl}/api/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'User2' })
  })).json()).participantId;

  const p3 = (await (await fetch(`${baseUrl}/api/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'User3' })
  })).json()).participantId;

  const p4 = (await (await fetch(`${baseUrl}/api/rooms/${roomId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'User4' })
  })).json()).participantId;

  // Cast votes: P1 = 5, P2 = 13, P3 = "♠", P4 = "?"
  await fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p1, value: 5 })
  });

  await fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p2, value: 13 })
  });

  await fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p3, value: '♠' })
  });

  await fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p4, value: '?' })
  });

  // Reveal votes
  await fetch(`${baseUrl}/api/rooms/${roomId}/reveal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId: p1 })
  });

  // Read state
  const stateRes = await fetch(`${baseUrl}/api/rooms/${roomId}`);
  const { room } = await stateRes.json();

  assert.equal(room.participants[p1].vote, 5);
  assert.equal(room.participants[p2].vote, 13);
  assert.equal(room.participants[p3].vote, '♠');
  assert.equal(room.participants[p4].vote, '?');

  // Compute average of numeric votes (5 + 13) / 2 = 9.0
  const numericVotes = Object.values(room.participants)
    .map(p => p.vote)
    .filter(v => v !== null && v !== '♠' && v !== '?' && !isNaN(Number(v)));

  assert.deepEqual(numericVotes, [5, 13]);
  const avg = (numericVotes.reduce((a, b) => a + Number(b), 0) / numericVotes.length).toFixed(1);
  assert.equal(avg, '9.0');
});
