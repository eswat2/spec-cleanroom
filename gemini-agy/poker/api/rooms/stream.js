const { getRedisClient, createNewRedisClient, getRawRoomState } = require('../../lib/redis');
const { sendJson, send405 } = require('../../lib/http-utils');

module.exports = async function streamHandler(req, res, { roomId }) {
  if (req.method !== 'GET') {
    return send405(res);
  }

  const redis = getRedisClient();
  const initialRawState = await getRawRoomState(redis, roomId);

  if (!initialRawState) {
    return sendJson(res, 404, { error: 'Room not found' });
  }

  let isClosed = false;
  let redisSub = null;
  let keepAliveTimer = null;

  const cleanup = async () => {
    if (isClosed) return;
    isClosed = true;
    if (keepAliveTimer) clearInterval(keepAliveTimer);
    if (redisSub) {
      try {
        await redisSub.unsubscribe(`room:${roomId}:stream`);
        await redisSub.quit();
      } catch (e) {}
    }
  };

  req.on('close', cleanup);
  req.on('end', cleanup);
  req.on('error', cleanup);
  res.on('close', cleanup);

  // Flush headers immediately before any async work
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  if (isClosed) return;

  // Send initial room state immediately
  res.write(`data: ${initialRawState}\n\n`);

  // Keep-alive timer every 25s
  keepAliveTimer = setInterval(() => {
    if (isClosed) return;
    res.write(': keep-alive\n\n');
  }, 25000);

  try {
    redisSub = createNewRedisClient();
    if (isClosed) {
      await redisSub.quit();
      return;
    }

    const channel = `room:${roomId}:stream`;
    await redisSub.subscribe(channel);

    if (isClosed) {
      await redisSub.unsubscribe(channel);
      await redisSub.quit();
      return;
    }

    redisSub.on('message', (ch, message) => {
      if (ch === channel && !isClosed) {
        res.write(`data: ${message}\n\n`);
      }
    });
  } catch (e) {
    cleanup();
  }
};
