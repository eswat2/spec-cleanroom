const { getRedisClient, getRawRoomState } = require('../../lib/redis');
const { sendJson, send405 } = require('../../lib/http-utils');

module.exports = async function getRoomHandler(req, res, { roomId }) {
  if (req.method !== 'GET') {
    return send405(res);
  }

  const redis = getRedisClient();
  const rawState = await getRawRoomState(redis, roomId);

  if (!rawState) {
    return sendJson(res, 404, { error: 'Room not found' });
  }

  try {
    const room = JSON.parse(rawState);
    return sendJson(res, 200, { room });
  } catch (e) {
    return sendJson(res, 500, { error: 'Corrupt room state' });
  }
};
