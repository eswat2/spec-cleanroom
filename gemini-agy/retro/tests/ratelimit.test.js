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

describe('Rate Limiting Acceptance Tests (§9, §10)', () => {
  it('Allows requests under threshold, rejects over threshold with 429 & Retry-After, tracks independent keys', async () => {
    const testIp = '198.51.100.1';

    // Create threshold is 10 per 10 minutes for an IP
    for (let i = 0; i < 10; i++) {
      const res = await fetch(`${baseUrl}/api/boards`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': testIp
        },
        body: JSON.stringify({ name: `User ${i}` })
      });
      assert.equal(res.status, 201, `Request ${i + 1} under threshold should succeed`);
    }

    // 11th request over threshold -> 429
    const overRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': testIp
      },
      body: JSON.stringify({ name: 'User 11' })
    });
    assert.equal(overRes.status, 429, 'Request over threshold must return 429');
    const retryAfter = overRes.headers.get('Retry-After');
    assert.ok(retryAfter, 'Retry-After header must be present');
    assert.ok(parseInt(retryAfter, 10) > 0, 'Retry-After must be positive integer');

    // Independent key (different IP) is NOT rate limited
    const diffIpRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '198.51.100.2'
      },
      body: JSON.stringify({ name: 'Diff IP User' })
    });
    assert.equal(diffIpRes.status, 201, 'Independent key must not be affected by limited IP');
  });

  it('Short-circuited check leaves subsequent rate-limit counter untouched', async () => {
    const testIp = '198.51.100.50';

    // Create board
    const createRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': testIp
      },
      body: JSON.stringify({ name: 'ShortCircuitUser' })
    });
    const { boardId, participantId } = await createRes.json();

    // Add Card has two limits:
    // Limit 1: participantId + boardId (threshold 30)
    // Limit 2: client IP + boardId (threshold 100)

    const partKey = `ratelimit:addcard:part:${participantId}:board:${boardId}`;
    const ipKey = `ratelimit:addcard:ip:${testIp}:board:${boardId}`;

    // Exhaust Limit 1 (30 requests)
    for (let i = 0; i < 30; i++) {
      const res = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': testIp
        },
        body: JSON.stringify({ participantId, columnId: 'went-well', text: `Card ${i}` })
      });
      assert.equal(res.status, 201);
    }

    // Verify limit 2 counter is 30
    const ipCountBefore = await redisClient.get(ipKey);
    assert.equal(ipCountBefore, '30');

    // 31st request: Limit 1 is exceeded (30/30) and should short-circuit -> 429
    const blockedRes = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': testIp
      },
      body: JSON.stringify({ participantId, columnId: 'went-well', text: 'Blocked Card' })
    });
    assert.equal(blockedRes.status, 429);

    // CRITICAL REQUIREMENT (§9): Limit 2 counter must STILL be 30 (untouched!)
    const ipCountAfter = await redisClient.get(ipKey);
    assert.equal(ipCountAfter, '30', 'Subsequent rate-limit counter must remain untouched when prior check fails');
  });

  it('Validation failure (400) does NOT touch rate-limit counter (§9)', async () => {
    const testIp = '198.51.100.99';

    const createRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': testIp
      },
      body: JSON.stringify({ name: 'ValidationUser' })
    });
    const { boardId } = await createRes.json();

    const ipKey = `ratelimit:addcard:ip:${testIp}:board:${boardId}`;

    // Send invalid add-card request (missing participantId) -> 400
    const invRes = await fetch(`${baseUrl}/api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': testIp
      },
      body: JSON.stringify({ columnId: 'went-well', text: 'Text' })
    });
    assert.equal(invRes.status, 400);

    // Counter key should not exist in Redis at all
    const exists = await redisClient.exists(ipKey);
    assert.equal(exists, 0, 'Malformed requests (400) must not touch rate-limit counters');
  });
});
