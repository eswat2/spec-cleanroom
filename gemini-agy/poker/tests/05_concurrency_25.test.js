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

test('7. 25 participants joining and voting at the exact same instant all land with none lost (§7 concurrency guarantee)', async () => {
  // Step 1: Create room (P0)
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '10.0.0.0'
    },
    body: JSON.stringify({ name: 'User_0' })
  });
  assert.equal(createRes.status, 201);
  const { roomId, participantId: p0 } = await createRes.json();

  // Step 2: 24 concurrent joins in the same instant from simulated distinct client IPs
  const joinPromises = [];
  for (let i = 1; i <= 24; i++) {
    joinPromises.push(
      fetch(`${baseUrl}/api/rooms/${roomId}/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `10.0.0.${i}`
        },
        body: JSON.stringify({ name: `User_${i}` })
      }).then(async r => {
        assert.equal(r.status, 200, `Join for User_${i} should succeed (got ${r.status})`);
        const data = await r.json();
        return data.participantId;
      })
    );
  }

  const joinedParticipantIds = await Promise.all(joinPromises);
  const allParticipantIds = [p0, ...joinedParticipantIds];
  assert.equal(allParticipantIds.length, 25);

  // Check state after 25 joins
  const roomAfterJoins = (await (await fetch(`${baseUrl}/api/rooms/${roomId}`)).json()).room;
  assert.equal(Object.keys(roomAfterJoins.participants).length, 25, 'All 25 participants must exist');

  // Step 3: All 25 participants vote distinct values at the exact same instant
  const votePromises = [];
  for (let i = 0; i < 25; i++) {
    const pId = allParticipantIds[i];
    const voteValue = (i + 1) * 2; // Distinct vote values 2, 4, 6, ..., 50
    votePromises.push(
      fetch(`${baseUrl}/api/rooms/${roomId}/vote`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': `10.0.0.${i}`
        },
        body: JSON.stringify({ participantId: pId, value: voteValue })
      }).then(async r => {
        assert.equal(r.status, 200, `Vote for participant ${i} should succeed`);
        const data = await r.json();
        assert.equal(data.ok, true);
      })
    );
  }

  await Promise.all(votePromises);

  // Step 4: Verify final state
  const finalRoom = (await (await fetch(`${baseUrl}/api/rooms/${roomId}`)).json()).room;
  const finalParticipants = finalRoom.participants;

  assert.equal(Object.keys(finalParticipants).length, 25, 'All 25 participants must still exist');

  for (let i = 0; i < 25; i++) {
    const pId = allParticipantIds[i];
    const expectedVote = (i + 1) * 2;
    assert.ok(finalParticipants[pId], `Participant ${pId} must exist`);
    assert.equal(
      finalParticipants[pId].vote,
      expectedVote,
      `Participant ${pId} vote should be ${expectedVote}, got ${finalParticipants[pId].vote}`
    );
  }
});
