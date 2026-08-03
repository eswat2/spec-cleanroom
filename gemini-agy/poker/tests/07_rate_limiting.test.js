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

test('9. Rate limit under threshold allows requests; over threshold rejected with Retry-After; independent keys tracked independently', async () => {
  const testIp = '192.168.99.1';

  // Endpoint: create (limit: 10 per 600s per IP)
  // 1. Send 10 requests under threshold
  for (let i = 1; i <= 10; i++) {
    const res = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': testIp
      },
      body: JSON.stringify({ name: `User_${i}` })
    });
    assert.equal(res.status, 201, `Request ${i} should be allowed (201)`);
  }

  // 2. Send 11th request over threshold
  const overRes = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': testIp
    },
    body: JSON.stringify({ name: 'User_11' })
  });

  assert.equal(overRes.status, 429, '11th request should be rate limited (429)');
  const retryAfter = overRes.headers.get('Retry-After');
  assert.ok(retryAfter, 'Retry-After header should be present');
  assert.ok(parseInt(retryAfter, 10) > 0, 'Retry-After should be a positive integer');
  const errBody = await overRes.json();
  assert.ok(errBody.error, 'Error message present');

  // 3. Independent IP key (192.168.99.2) should be allowed (independent key tracking)
  const diffIpRes = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '192.168.99.2'
    },
    body: JSON.stringify({ name: 'DiffIpUser' })
  });
  assert.equal(diffIpRes.status, 201, 'Request from different IP should be allowed (201)');

  // 4. Invalid requests (400) do NOT consume rate limit counters (§9 rule)
  const freshIp = '192.168.99.3';
  // Send invalid body (empty name)
  const invRes = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': freshIp
    },
    body: JSON.stringify({ name: '   ' })
  });
  assert.equal(invRes.status, 400);

  // Since invalid request did not consume counter, 10 valid requests should still succeed
  for (let i = 1; i <= 10; i++) {
    const res = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': freshIp
      },
      body: JSON.stringify({ name: `ValidUser_${i}` })
    });
    assert.equal(res.status, 201);
  }
});
