import { clientIp, readJsonBody, sendJson, withMethod } from '../../lib/http.js';
import { mutateRoom, requireParticipantId } from '../../lib/room.js';
import { limitVote, sendRateLimited } from '../../lib/rate-limit.js';

/**
 * POST /api/rooms/:roomId/vote
 * Body: { participantId, value }
 * Success: 200 { ok: true }
 *
 * Same-value re-cast is a no-op (no write, no broadcast, no TTL refresh).
 * Unknown participant → 404 (ambiguous with room-not-found).
 */
async function handler(req, res, { roomId }) {
  const body = await readJsonBody(req);
  const pidResult = requireParticipantId(body);
  if (!pidResult.ok) {
    sendJson(res, 400, { error: pidResult.error });
    return;
  }
  const participantId = pidResult.value;
  // value may be any JSON value — not validated against deck
  const value = body.value;

  const ip = clientIp(req);
  const rl = await limitVote(participantId, roomId, ip);
  if (!rl.allowed) {
    sendRateLimited(res, rl.retryAfterSec);
    return;
  }

  const result = await mutateRoom(roomId, (room) => {
    const participant = room.participants[participantId];
    if (!participant) {
      const err = new Error('not found');
      err.code = 'NOT_FOUND';
      throw err;
    }
    // Deep-ish equality for no-op: same JSON value already recorded
    if (Object.is(participant.vote, value) || jsonEqual(participant.vote, value)) {
      return { noOp: true };
    }
    participant.vote = value;
    return room;
  });

  if (result.notFound) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  sendJson(res, 200, { ok: true });
}

function jsonEqual(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export default withMethod('POST', handler);
