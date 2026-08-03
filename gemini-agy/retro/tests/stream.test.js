import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRetroServer } from '../src/server.js';
import { redisClient } from '../src/redis.js';

let baseUrl = '';
let port = 0;
let server;

before(async () => {
  await redisClient.flushdb();
  server = createRetroServer();
  await new Promise((resolve) => {
    server.listen(0, () => {
      port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await redisClient.quit();
});

describe('Live Streaming SSE Acceptance Test (§5, §10)', () => {
  it('Immediately yields board state as first message, and pushes subsequent card add without reconnect', async () => {
    // 1. Create a board
    const createRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Streamer' })
    });
    const { boardId, participantId } = await createRes.json();

    // 2. Open SSE stream connection using http.get
    const events = [];
    let resolveFirstEvent;
    const firstEventPromise = new Promise(r => { resolveFirstEvent = r; });
    let resolveSecondEvent;
    const secondEventPromise = new Promise(r => { resolveSecondEvent = r; });

    const req = http.get(`${baseUrl}/api/boards/${boardId}/stream`, (res) => {
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['content-type'], 'text/event-stream');

      let buffer = '';
      res.on('data', (chunk) => {
        buffer += chunk.toString();
        const parts = buffer.split('\n\n');
        buffer = parts.pop(); // keep last incomplete chunk

        for (const part of parts) {
          const lines = part.split('\n');
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const jsonStr = line.slice(6);
              try {
                const parsed = JSON.parse(jsonStr);
                events.push(parsed);
                if (events.length === 1) resolveFirstEvent(parsed);
                if (events.length === 2) resolveSecondEvent(parsed);
              } catch (e) {
                // ignore
              }
            }
          }
        }
      });
    });

    // 3. Wait for first event to be received
    const firstBoard = await firstEventPromise;
    assert.equal(firstBoard.id, boardId);
    assert.deepEqual(firstBoard.cards, {});

    // 4. Deterministically wait for server subscription on board channel to be active (§5 closing note)
    const channel = `board:${boardId}:events`;
    let numsub = 0;
    const startTime = Date.now();
    while (numsub < 1 && Date.now() - startTime < 5000) {
      const res = await redisClient.pubsub('NUMSUB', channel);
      // res format: [channel, count]
      numsub = res[1];
      if (numsub < 1) {
        await new Promise(r => setTimeout(r, 10));
      }
    }
    assert.ok(numsub >= 1, 'Server must be subscribed to Redis channel before triggering mutation');

    // 5. Now trigger mutation (add card)
    const cardRes = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId, columnId: 'went-well', text: 'Streamed card' })
    });
    assert.equal(cardRes.status, 201);
    const { cardId } = await cardRes.json();

    // 6. Wait for second event on the same open SSE stream
    const secondBoard = await secondEventPromise;
    assert.equal(secondBoard.id, boardId);
    assert.ok(secondBoard.cards[cardId], 'Newly added card must be present in streamed event');
    assert.equal(secondBoard.cards[cardId].text, 'Streamed card');

    req.destroy();
  });
});
