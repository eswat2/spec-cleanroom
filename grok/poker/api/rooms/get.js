import { sendJson, withMethod } from '../../lib/http.js';
import { getRoom } from '../../lib/room.js';

/**
 * GET /api/rooms/:roomId
 * Success: 200 { room }
 */
async function handler(req, res, { roomId }) {
  const room = await getRoom(roomId);
  if (!room) {
    sendJson(res, 404, { error: 'Room not found' });
    return;
  }
  sendJson(res, 200, { room });
}

export default withMethod('GET', handler);
