/**
 * Concurrency acceptance: 25 concurrent joins + 25 concurrent distinct votes
 * must all land with none lost (§7, §10).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startServer,
  stopServer,
  jsonFetch,
  createTestRoom,
  getRoom,
  clearRateLimits,
} from './helpers.js';

describe('write concurrency', () => {
  before(async () => {
    await startServer();
    await clearRateLimits();
  });

  after(async () => {
    await stopServer();
  });

  it('25 participants joining then voting at the same instant all land', async () => {
    await clearRateLimits();
    const created = await createTestRoom('Host');
    const roomId = created.roomId;
    const hostId = created.participantId;

    // 24 more joiners in parallel (host already counts as 1 → total 25).
    // Join limit is 20/10min per IP+room (§9), so use distinct client IPs
    // to exercise concurrency without tripping abuse limits.
    const joinPromises = Array.from({ length: 24 }, (_, i) =>
      jsonFetch(`/api/rooms/${roomId}/join`, {
        method: 'POST',
        body: JSON.stringify({ name: `P${i}` }),
        headers: { 'X-Forwarded-For': `198.51.100.${i + 1}` },
      }),
    );
    const joinResults = await Promise.all(joinPromises);
    for (const r of joinResults) {
      assert.equal(r.res.status, 200, JSON.stringify(r.data));
      assert.ok(r.data.participantId);
    }

    const participantIds = [hostId, ...joinResults.map((r) => r.data.participantId)];
    assert.equal(participantIds.length, 25);
    assert.equal(new Set(participantIds).size, 25);

    // Distinct vote values — use numbers 1..25 (server does not validate deck)
    const votePromises = participantIds.map((pid, i) =>
      jsonFetch(`/api/rooms/${roomId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ participantId: pid, value: i + 1 }),
        headers: { 'X-Forwarded-For': `203.0.113.${(i % 200) + 1}` },
      }),
    );
    const voteResults = await Promise.all(votePromises);
    for (const r of voteResults) {
      assert.equal(r.res.status, 200, JSON.stringify(r.data));
      assert.deepEqual(r.data, { ok: true });
    }

    const { res, room } = await getRoom(roomId);
    assert.equal(res.status, 200);
    assert.equal(Object.keys(room.participants).length, 25);

    for (let i = 0; i < 25; i++) {
      const pid = participantIds[i];
      assert.ok(room.participants[pid], `missing participant ${pid}`);
      assert.equal(
        room.participants[pid].vote,
        i + 1,
        `vote lost or overwritten for ${pid}`,
      );
    }
  });
});
