/**
 * Streaming acceptance: immediate current state on connect; mutations pushed
 * on the open connection without reconnect (§5, §10).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startServer,
  stopServer,
  jsonFetch,
  createTestRoom,
  openStream,
  getRoomRawFromStore,
  clearRateLimits,
} from './helpers.js';

describe('live stream', () => {
  before(async () => {
    await startServer();
    await clearRateLimits();
  });

  after(async () => {
    await stopServer();
  });

  it('connecting yields current state immediately, then pushes mutations', async () => {
    const created = await createTestRoom('Alice');
    const roomId = created.roomId;
    const pid = created.participantId;

    // Set topic so initial state is distinctive
    await jsonFetch(`/api/rooms/${roomId}/topic`, {
      method: 'POST',
      body: JSON.stringify({ participantId: pid, topic: 'Initial topic' }),
    });

    const stream = openStream(roomId);
    try {
      // First data event should be current full state
      const first = await stream.collect(1, 4000);
      assert.equal(first.ok, true);
      assert.equal(first.events.length, 1);
      assert.equal(first.events[0].id, roomId);
      assert.equal(first.events[0].topic, 'Initial topic');
      assert.ok(first.events[0].participants[pid]);

      // Mutate after connecting — should arrive on the same open connection
      const votePromise = stream.collect(2, 5000);
      // Small delay to ensure the first collect's reader is active for event 2
      // (collect(2) continues from already-buffered + new events)
      await jsonFetch(`/api/rooms/${roomId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ participantId: pid, value: 13 }),
      });

      const second = await votePromise;
      assert.equal(second.ok, true);
      assert.ok(second.events.length >= 2, `expected ≥2 events, got ${second.events.length}`);
      const latest = second.events[second.events.length - 1];
      assert.equal(latest.participants[pid].vote, 13);
      assert.equal(latest.topic, 'Initial topic');
    } finally {
      stream.close();
    }
  });

  it('vote no-op does not push a stream event', async () => {
    const created = await createTestRoom('Alice');
    const roomId = created.roomId;
    const pid = created.participantId;

    await jsonFetch(`/api/rooms/${roomId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ participantId: pid, value: 5 }),
    });

    const stream = openStream(roomId);
    try {
      const first = await stream.collect(1, 4000);
      assert.equal(first.events.length, 1);
      assert.equal(first.events[0].participants[pid].vote, 5);

      // Re-cast same value — no-op, should not produce another event
      const waitMore = stream.collect(2, 1500);
      await jsonFetch(`/api/rooms/${roomId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ participantId: pid, value: 5 }),
      });
      const result = await waitMore;
      // Still only the initial event (timeout waiting for a second)
      assert.equal(result.events.length, 1);

      // A real mutation should still push
      const waitReal = stream.collect(2, 4000);
      await jsonFetch(`/api/rooms/${roomId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ participantId: pid, value: 8 }),
      });
      const real = await waitReal;
      assert.ok(real.events.length >= 2);
      assert.equal(real.events[real.events.length - 1].participants[pid].vote, 8);
    } finally {
      stream.close();
    }
  });

  it('unknown participant vote does not push a stream event', async () => {
    const created = await createTestRoom('Alice');
    const roomId = created.roomId;

    const stream = openStream(roomId);
    try {
      const first = await stream.collect(1, 4000);
      assert.equal(first.events.length, 1);
      const beforeRaw = await getRoomRawFromStore(roomId);

      const waitMore = stream.collect(2, 1500);
      const { res } = await jsonFetch(`/api/rooms/${roomId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ participantId: 'ghost-id', value: 1 }),
      });
      assert.equal(res.status, 404);
      const result = await waitMore;
      assert.equal(result.events.length, 1);
      assert.equal(await getRoomRawFromStore(roomId), beforeRaw);
    } finally {
      stream.close();
    }
  });

  it('stream for missing room returns 404 JSON', async () => {
    const stream = openStream('absent-room-404');
    try {
      const result = await stream.collect(1, 2000);
      assert.equal(result.ok, false);
      assert.equal(result.status, 404);
      assert.equal(typeof result.data.error, 'string');
    } finally {
      stream.close();
    }
  });
});
