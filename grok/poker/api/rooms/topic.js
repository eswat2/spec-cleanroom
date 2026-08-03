import { clientIp, readJsonBody, sendJson, withMethod } from '../../lib/http.js';
import { mutateRoom, requireParticipantId } from '../../lib/room.js';
import { limitTopic, sendRateLimited } from '../../lib/rate-limit.js';

/**
 * POST /api/rooms/:roomId/topic
 * Body: { participantId, topic }
 * Success: 200 { ok: true }
 *
 * Always a write, even if topic is identical. Truncate to 200 chars.
 */
async function handler(req, res, { roomId }) {
  const body = await readJsonBody(req);
  const pidResult = requireParticipantId(body);
  if (!pidResult.ok) {
    sendJson(res, 400, { error: pidResult.error });
    return;
  }
  if (body.topic === undefined || body.topic === null || typeof body.topic !== 'string') {
    sendJson(res, 400, { error: 'topic is required' });
    return;
  }
  const participantId = pidResult.value;
  const topic = body.topic.slice(0, 200);

  const ip = clientIp(req);
  const rl = await limitTopic(participantId, roomId, ip);
  if (!rl.allowed) {
    sendRateLimited(res, rl.retryAfterSec);
    return;
  }

  const result = await mutateRoom(roomId, (room) => {
    room.topic = topic;
    return room;
  });

  if (result.notFound) {
    sendJson(res, 404, { error: 'Room not found' });
    return;
  }

  sendJson(res, 200, { ok: true });
}

export default withMethod('POST', handler);
