const { getRedisClient, getRawRoomState, updateRoomState } = require('../../lib/redis');
const { getClientIp, checkRateLimits } = require('../../lib/rate-limit');
const { parseJsonBody, sendJson, send405 } = require('../../lib/http-utils');

function isEqualVote(v1, v2) {
  if (v1 === v2) return true;
  if (v1 === null || v2 === null || v1 === undefined || v2 === undefined) return false;
  if (typeof v1 === 'object' || typeof v2 === 'object') {
    return JSON.stringify(v1) === JSON.stringify(v2);
  }
  return false;
}

module.exports = async function voteHandler(req, res, { roomId }) {
  if (req.method !== 'POST') {
    return send405(res);
  }

  const body = await parseJsonBody(req);
  if (!body || typeof body.participantId !== 'string' || body.participantId.trim().length === 0) {
    return sendJson(res, 400, { error: 'participantId is required' });
  }

  const participantId = body.participantId;
  const value = body.value !== undefined ? body.value : null;

  const redis = getRedisClient();

  // Check room and participant existence
  const rawState = await getRawRoomState(redis, roomId);
  if (!rawState) {
    return sendJson(res, 404, { error: 'Room or participant not found' });
  }

  let state;
  try {
    state = JSON.parse(rawState);
  } catch (e) {
    return sendJson(res, 500, { error: 'Corrupt room state' });
  }

  if (!state.participants || !state.participants[participantId]) {
    return sendJson(res, 404, { error: 'Room or participant not found' });
  }

  // Check rate limits: 1) participantId + roomId (30 per 10s), 2) client IP + roomId (100 per 10s)
  const clientIp = getClientIp(req);
  const rlResult = await checkRateLimits(redis, [
    { key: `vote:part:${roomId}:${participantId}`, limit: 30, windowSeconds: 10 },
    { key: `vote:ip:${roomId}:${clientIp}`, limit: 100, windowSeconds: 10 }
  ]);

  if (!rlResult.allowed) {
    return sendJson(res, 429, { error: 'Rate limit exceeded' }, {
      'Retry-After': String(rlResult.retryAfter)
    });
  }

  // Check no-op rule
  const currentVote = state.participants[participantId].vote;
  if (isEqualVote(currentVote, value)) {
    // Exact same value re-cast: 200 { ok: true }, but no-op (no write, no broadcast, no TTL bump)
    return sendJson(res, 200, { ok: true });
  }

  const updateResult = await updateRoomState(redis, roomId, (currentState) => {
    if (!currentState.participants || !currentState.participants[participantId]) {
      return { error: 'Room or participant not found', status: 404 };
    }

    // Re-check no-op inside loop just in case state changed
    if (isEqualVote(currentState.participants[participantId].vote, value)) {
      return { isNoOp: true };
    }

    currentState.participants[participantId].vote = value;
  });

  if (updateResult.error) {
    return sendJson(res, updateResult.status || 404, { error: updateResult.error });
  }

  return sendJson(res, 200, { ok: true });
};
