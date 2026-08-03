const { getRedisClient, getRawRoomState, updateRoomState } = require('../../lib/redis');
const { getClientIp, checkRateLimits } = require('../../lib/rate-limit');
const { parseJsonBody, sendJson, send405 } = require('../../lib/http-utils');

module.exports = async function newRoundHandler(req, res, { roomId }) {
  if (req.method !== 'POST') {
    return send405(res);
  }

  const body = await parseJsonBody(req);
  if (!body || typeof body.participantId !== 'string' || body.participantId.trim().length === 0) {
    return sendJson(res, 400, { error: 'participantId is required' });
  }

  const participantId = body.participantId;
  const redis = getRedisClient();

  // Check room existence
  const exists = await getRawRoomState(redis, roomId);
  if (!exists) {
    return sendJson(res, 404, { error: 'Room not found' });
  }

  // Check rate limits: 1) participantId + roomId (10 per 10s), 2) client IP + roomId (30 per 10s)
  const clientIp = getClientIp(req);
  const rlResult = await checkRateLimits(redis, [
    { key: `new-round:part:${roomId}:${participantId}`, limit: 10, windowSeconds: 10 },
    { key: `new-round:ip:${roomId}:${clientIp}`, limit: 30, windowSeconds: 10 }
  ]);

  if (!rlResult.allowed) {
    return sendJson(res, 429, { error: 'Rate limit exceeded' }, {
      'Retry-After': String(rlResult.retryAfter)
    });
  }

  const newTopicProvided = typeof body.topic === 'string';
  const finalTopic = newTopicProvided ? body.topic.substring(0, 200) : null;

  const updateResult = await updateRoomState(redis, roomId, (currentState) => {
    currentState.revealed = false;
    if (currentState.participants) {
      for (const pid of Object.keys(currentState.participants)) {
        currentState.participants[pid].vote = null;
      }
    }
    if (newTopicProvided) {
      currentState.topic = finalTopic;
    }
  });

  if (updateResult.error) {
    return sendJson(res, updateResult.status || 404, { error: updateResult.error });
  }

  return sendJson(res, 200, { ok: true });
};
