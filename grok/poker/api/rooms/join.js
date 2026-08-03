import { clientIp, readJsonBody, sendJson, withMethod } from '../../lib/http.js';
import { mintParticipantId, mutateRoom, validateName } from '../../lib/room.js';
import { limitJoin, sendRateLimited } from '../../lib/rate-limit.js';

/**
 * POST /api/rooms/:roomId/join
 * Body: { name }
 * Success: 200 { participantId }
 */
async function handler(req, res, { roomId }) {
  const body = await readJsonBody(req);
  const nameResult = validateName(body.name);
  if (!nameResult.ok) {
    sendJson(res, 400, { error: nameResult.error });
    return;
  }

  const ip = clientIp(req);
  const rl = await limitJoin(ip, roomId);
  if (!rl.allowed) {
    sendRateLimited(res, rl.retryAfterSec);
    return;
  }

  const participantId = mintParticipantId();
  const result = await mutateRoom(roomId, (room) => {
    room.participants[participantId] = { name: nameResult.value, vote: null };
    return room;
  });

  if (result.notFound) {
    sendJson(res, 404, { error: 'Room not found' });
    return;
  }

  sendJson(res, 200, { participantId });
}

export default withMethod('POST', handler);
