const crypto = require('crypto');
const { getRedisClient, createRoomAtomic } = require('../../lib/redis');
const { generateRoomSlug } = require('../../lib/slug');
const { getClientIp, checkRateLimits } = require('../../lib/rate-limit');
const { parseJsonBody, sendJson, send405 } = require('../../lib/http-utils');

const DEFAULT_DECK = [1, 2, 3, 5, 8, 13, 21, '♠', '?'];

module.exports = async function createRoomHandler(req, res) {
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

  // Check rate limit: client IP (10 per 600 seconds)
  const clientIp = getClientIp(req);
  const rlResult = await checkRateLimits(redis, [
    { key: `create:ip:${clientIp}`, limit: 10, windowSeconds: 600 }
  ]);

  if (!rlResult.allowed) {
    return sendJson(res, 429, { error: 'Rate limit exceeded' }, {
      'Retry-After': String(rlResult.retryAfter)
    });
  }

  const finalName = trimmedName.substring(0, 40);
  const participantId = crypto.randomUUID();

  let roomId = null;
  let created = false;

  for (let attempt = 0; attempt < 5; attempt++) {
    const candidateId = generateRoomSlug();
    const roomState = {
      id: candidateId,
      topic: '',
      deck: DEFAULT_DECK,
      revealed: false,
      participants: {
        [participantId]: {
          name: finalName,
          vote: null
        }
      },
      updatedAt: Date.now()
    };

    const success = await createRoomAtomic(redis, candidateId, roomState);
    if (success) {
      roomId = candidateId;
      created = true;
      break;
    }
  }

  if (!created) {
    return sendJson(res, 500, { error: 'Failed to create room' });
  }

  return sendJson(res, 201, { roomId, participantId });
};
