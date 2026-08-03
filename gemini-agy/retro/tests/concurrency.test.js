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

describe('Concurrency Acceptance Test (§7, §10)', () => {
  it('25 concurrent joins followed by 25 concurrent card adds to the same column land without data loss', async () => {
    // 1. Create a fresh board
    const createRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '10.0.0.1'
      },
      body: JSON.stringify({ name: 'Creator' })
    });
    assert.equal(createRes.status, 201);
    const { boardId } = await createRes.json();

    // 2. 25 participants joining in the EXACT same instant, each with a distinct client IP
    const joinPromises = [];
    for (let i = 0; i < 25; i++) {
      joinPromises.push(
        fetch(`${baseUrl}/api/boards/${boardId}/join`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': `10.0.1.${i + 1}`
          },
          body: JSON.stringify({ name: `User ${i}` })
        }).then(async res => {
          assert.equal(res.status, 200, `Join for user ${i} should succeed`);
          return res.json();
        })
      );
    }

    const joinResults = await Promise.all(joinPromises);
    const participantIds = joinResults.map(r => r.participantId);
    assert.equal(participantIds.length, 25);

    // Verify all 25 participants + creator exist (total 26)
    const b1 = (await (await fetch(`${baseUrl}/api/boards/${boardId}`)).json()).board;
    assert.equal(Object.keys(b1.participants).length, 26);

    // 3. All 25 participants adding a card to the SAME column in the EXACT same instant
    const cardPromises = [];
    for (let i = 0; i < 25; i++) {
      cardPromises.push(
        fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': `10.0.1.${i + 1}`
          },
          body: JSON.stringify({
            participantId: participantIds[i],
            columnId: 'went-well',
            text: `Card from user ${i}`
          })
        }).then(async res => {
          assert.equal(res.status, 201, `Card add for user ${i} should succeed`);
          return res.json();
        })
      );
    }

    const cardResults = await Promise.all(cardPromises);
    assert.equal(cardResults.length, 25);

    // 4. Verify after all 25 card adds land, exactly 25 cards exist on the board
    const b2 = (await (await fetch(`${baseUrl}/api/boards/${boardId}`)).json()).board;
    const cards = b2.cards;
    assert.equal(Object.keys(cards).length, 25, 'Exactly 25 cards must exist on the board');

    // Verify all 25 participants' authorIds are represented in cards
    const authorsOnCards = new Set(Object.values(cards).map(c => c.authorId));
    assert.equal(authorsOnCards.size, 25, 'All 25 distinct authors must have their card present');
  });
});
