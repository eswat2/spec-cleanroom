const crypto = require('crypto');
const { getRedisClient, getRawRoomState, updateRoomState } = require('../../lib/redis');
const { getClientIp, checkRateLimits } = require('../../lib/rate-limit');
const { parseJsonBody, sendJson, send405 } = require('../../lib/http-utils');

module.exports = async function joinRoomHandler(req, res, { roomId }) {
  if (req.method !== 'POST') {
    return send405(res);
  }

  const body = await parseJsonBody(req);
  if (!body || typeof body.name !== 'string') {
    return sendJson(res, 400, { error: 'Name is required' });
  }

  const trimmedName = body.name.trim();
  if (trimmedName.length === 0) {
    return sendJson(res, 400, { error: 'Name cannot be empty' });
  }

  const redis = getRedisClient();

  // Check if room exists
  const exists = await getRawRoomState(redis, roomId);
  if (!exists) {
    return sendJson(res, 404, { error: 'Room not found' });
  }

  // Check rate limit: Client IP + roomId (20 per 600s)
  const clientIp = getClientIp(req);
  const rlResult = await checkRateLimits(redis, [
    { key: `join:ip:${roomId}:${clientIp}`, limit: 20, windowSeconds: 600 }
  ]);

  if (!rlResult.allowed) {
    return sendJson(res, 429, { error: 'Rate limit exceeded' }, {
      'Retry-After': String(rlResult.retryAfter)
    });
  }

  const finalName = trimmedName.substring(0, 40);
  const participantId = crypto.randomUUID();

  const updateResult = await updateRoomState(redis, roomId, (state) => {
    state.participants[participantId] = {
      name: finalName,
      vote: null
    };
  });

  if (updateResult.error) {
    return sendJson(res, updateResult.status || 404, { error: updateResult.error });
  }

  return sendJson(res, 200, { participantId });
};
