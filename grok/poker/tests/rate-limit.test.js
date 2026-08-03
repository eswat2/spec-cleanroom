/**
 * Rate limiting acceptance (§9, §10) against real Redis counters.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startServer,
  stopServer,
  jsonFetch,
  clearRateLimits,
} from './helpers.js';

describe('rate limiting', () => {
  before(async () => {
    await startServer();
    await clearRateLimits();
  });

  after(async () => {
    await clearRateLimits();
    await stopServer();
  });

  it('under threshold allows requests; over threshold returns 429 with Retry-After', async () => {
    await clearRateLimits();
    // create limit: 10 per 10 minutes per IP
    const successes = [];
    for (let i = 0; i < 10; i++) {
      const { res, data } = await jsonFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ name: `User${i}` }),
        headers: { 'X-Forwarded-For': '203.0.113.50' },
      });
      assert.equal(res.status, 201, `request ${i} should succeed`);
      successes.push(data.roomId);
    }

    const blocked = await jsonFetch('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name: 'Blocked' }),
      headers: { 'X-Forwarded-For': '203.0.113.50' },
    });
    assert.equal(blocked.res.status, 429);
    assert.equal(typeof blocked.data.error, 'string');
    const retryAfter = blocked.headers.get('Retry-After');
    assert.ok(retryAfter, 'Retry-After header required');
    assert.ok(Number(retryAfter) >= 1);

    // Independent key (different IP) still allowed
    const other = await jsonFetch('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name: 'OtherIP' }),
      headers: { 'X-Forwarded-For': '203.0.113.99' },
    });
    assert.equal(other.res.status, 201);
  });

  it('validation failures do not consume rate-limit budget', async () => {
    await clearRateLimits();
    const ip = '203.0.113.77';

    // Many invalid creates — must not count toward limit
    for (let i = 0; i < 15; i++) {
      const { res } = await jsonFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ name: '   ' }),
        headers: { 'X-Forwarded-For': ip },
      });
      assert.equal(res.status, 400);
    }

    // Still able to create up to the full threshold
    for (let i = 0; i < 10; i++) {
      const { res } = await jsonFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ name: `Ok${i}` }),
        headers: { 'X-Forwarded-For': ip },
      });
      assert.equal(res.status, 201, `valid create ${i} should be allowed`);
    }

    const blocked = await jsonFetch('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name: 'Nope' }),
      headers: { 'X-Forwarded-For': ip },
    });
    assert.equal(blocked.res.status, 429);
  });

  it('participant-scoped vote limit is independent across participants', async () => {
    await clearRateLimits();
    // Use a unique IP so create/join aren't blocked by other tests
    const ip = '198.51.100.10';
    const { res: createRes, data: created } = await jsonFetch('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ name: 'Host' }),
      headers: { 'X-Forwarded-For': ip },
    });
    assert.equal(createRes.status, 201);
    const roomId = created.roomId;
    const hostId = created.participantId;

    const join = await jsonFetch(`/api/rooms/${roomId}/join`, {
      method: 'POST',
      body: JSON.stringify({ name: 'Guest' }),
      headers: { 'X-Forwarded-For': ip },
    });
    assert.equal(join.res.status, 200);
    const guestId = join.data.participantId;

    // vote participant limit: 30 per 10 seconds
    for (let i = 0; i < 30; i++) {
      const { res } = await jsonFetch(`/api/rooms/${roomId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ participantId: hostId, value: i }),
        headers: { 'X-Forwarded-For': ip },
      });
      assert.equal(res.status, 200, `host vote ${i}`);
    }

    const hostBlocked = await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: hostId, value: 999 }),
      headers: { 'X-Forwarded-For': ip },
    });
    assert.equal(hostBlocked.res.status, 429);
    assert.ok(hostBlocked.headers.get('Retry-After'));

    // Guest has independent participant key — still allowed
    const guestOk = await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: guestId, value: 3 }),
      headers: { 'X-Forwarded-For': ip },
    });
    assert.equal(guestOk.res.status, 200);
  });
});
