import { clientIp, readJsonBody, sendJson, withMethod } from '../../lib/http.js';
import { createRoom, validateName } from '../../lib/room.js';
import { limitCreate, sendRateLimited } from '../../lib/rate-limit.js';

/**
 * POST /api/rooms
 * Body: { name }
 * Success: 201 { roomId, participantId }
 */
async function handler(req, res) {
  const body = await readJsonBody(req);
  const nameResult = validateName(body.name);
  if (!nameResult.ok) {
    sendJson(res, 400, { error: nameResult.error });
    return;
  }

  const ip = clientIp(req);
  const rl = await limitCreate(ip);
  if (!rl.allowed) {
    sendRateLimited(res, rl.retryAfterSec);
    return;
  }

  const { room, participantId } = await createRoom(nameResult.value);
  sendJson(res, 201, { roomId: room.id, participantId });
}

export default withMethod('POST', handler);
