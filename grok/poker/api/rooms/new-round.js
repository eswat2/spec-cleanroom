import { clientIp, readJsonBody, sendJson, withMethod } from '../../lib/http.js';
import { mutateRoom, requireParticipantId } from '../../lib/room.js';
import { limitNewRound, sendRateLimited } from '../../lib/rate-limit.js';

/**
 * POST /api/rooms/:roomId/new-round
 * Body: { participantId, topic? }
 * Success: 200 { ok: true }
 *
 * Always a write. Optional topic string replaces room topic.
 */
async function handler(req, res, { roomId }) {
  const body = await readJsonBody(req);
  const pidResult = requireParticipantId(body);
  if (!pidResult.ok) {
    sendJson(res, 400, { error: pidResult.error });
    return;
  }
  const participantId = pidResult.value;

  const ip = clientIp(req);
  const rl = await limitNewRound(participantId, roomId, ip);
  if (!rl.allowed) {
    sendRateLimited(res, rl.retryAfterSec);
    return;
  }

  const result = await mutateRoom(roomId, (room) => {
    room.revealed = false;
    for (const id of Object.keys(room.participants)) {
      room.participants[id].vote = null;
    }
    if (typeof body.topic === 'string') {
      room.topic = body.topic.slice(0, 200);
    }
    return room;
  });

  if (result.notFound) {
    sendJson(res, 404, { error: 'Room not found' });
    return;
  }

  sendJson(res, 200, { ok: true });
}

export default withMethod('POST', handler);
