const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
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

test('8. Connecting to live stream immediately yields current state, and a mutation made after connecting is pushed down that open connection', async () => {
  // Create room
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'StreamUser' })
  });
  assert.equal(createRes.status, 201);
  const { roomId, participantId } = await createRes.json();

  // Connect to SSE stream via http.get
  const receivedEvents = [];

  const streamPromise = new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}/api/rooms/${roomId}/stream`, (res) => {
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['content-type'], 'text/event-stream');

      let buffer = '';

      res.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n\n');
        // Keep unfinished tail in buffer
        buffer = lines.pop();

        for (const block of lines) {
          const dataLine = block.split('\n').find(l => l.startsWith('data: '));
          if (dataLine) {
            const rawJson = dataLine.replace(/^data:\s*/, '');
            try {
              const state = JSON.parse(rawJson);
              receivedEvents.push(state);
              if (receivedEvents.length === 2) {
                req.destroy();
                resolve(receivedEvents);
              }
            } catch (e) {}
          }
        }
      });

      res.on('error', (err) => {
        if (receivedEvents.length >= 2) {
          resolve(receivedEvents);
        } else {
          reject(err);
        }
      });
    });

    req.on('error', (err) => {
      if (receivedEvents.length >= 2) {
        resolve(receivedEvents);
      } else {
        reject(err);
      }
    });
  });

  // Wait a tick for stream connection to establish and receive 1st event
  await new Promise(r => setTimeout(r, 100));

  assert.equal(receivedEvents.length, 1, 'Initial state should be received immediately');
  assert.equal(receivedEvents[0].id, roomId);
  assert.equal(receivedEvents[0].topic, '');

  // Perform mutation while stream remains open
  const topicRes = await fetch(`${baseUrl}/api/rooms/${roomId}/topic`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participantId, topic: 'Stream Push Topic' })
  });
  assert.equal(topicRes.status, 200);

  // Await the 2nd event pushed down the open stream
  const events = await streamPromise;

  assert.equal(events.length, 2, 'Should receive 2 events over the single open stream');
  assert.equal(events[1].topic, 'Stream Push Topic');
});
