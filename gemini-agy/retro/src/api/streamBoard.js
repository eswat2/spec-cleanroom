import { redisClient, createSubscriberClient } from '../redis.js';

export async function handleStreamBoard(req, res, boardId) {
  const raw = await redisClient.get(`board:${boardId}`);
  if (!raw) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "Board not found" }));
    return;
  }

  // 1. Begin streamed response and explicitly flush headers immediately
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  // 2. Send entire current board state as the first event immediately
  res.write(`data: ${raw}\n\n`);

  // 3. Register disconnect listener BEFORE any awaitable subscribe step (§5.7)
  let isClosed = false;
  let subClient = null;
  let heartbeatTimer = null;

  const cleanup = async () => {
    if (isClosed) return;
    isClosed = true;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (subClient) {
      try {
        await subClient.unsubscribe(`board:${boardId}:events`);
        subClient.quit();
      } catch (e) {
        // ignore
      }
    }
  };

  req.on('close', cleanup);
  req.on('end', cleanup);

  // 4. Set up periodic keep-alive heartbeat (every 20 seconds)
  heartbeatTimer = setInterval(() => {
    if (!isClosed) {
      res.write(': heartbeat\n\n');
    }
  }, 20000);

  // 5. Connect subscriber client and subscribe
  try {
    subClient = createSubscriberClient();
    
    subClient.on('message', (channel, message) => {
      if (!isClosed && channel === `board:${boardId}:events`) {
        res.write(`data: ${message}\n\n`);
      }
    });

    await subClient.subscribe(`board:${boardId}:events`);

    // Check if client already disconnected while subscribe was pending
    if (isClosed) {
      cleanup();
    }
  } catch (err) {
    cleanup();
  }
}
