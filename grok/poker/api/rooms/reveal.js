import { clientIp, readJsonBody, sendJson, withMethod } from '../../lib/http.js';
import { mutateRoom, requireParticipantId } from '../../lib/room.js';
import { limitReveal, sendRateLimited } from '../../lib/rate-limit.js';

/**
 * POST /api/rooms/:roomId/reveal
 * Body: { participantId }
 * Success: 200 { ok: true }
 *
 * participantId is not membership-checked (rate-limit key only).
 * Always a write, even if already revealed.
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
  const rl = await limitReveal(participantId, roomId, ip);
  if (!rl.allowed) {
    sendRateLimited(res, rl.retryAfterSec);
    return;
  }

  const result = await mutateRoom(roomId, (room) => {
    room.revealed = true;
    return room;
  });

  if (result.notFound) {
    sendJson(res, 404, { error: 'Room not found' });
    return;
  }

  sendJson(res, 200, { ok: true });
}

export default withMethod('POST', handler);
