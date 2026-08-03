import { createDedicatedClient, getRaw, roomChannel, roomKey } from '../../lib/redis.js';
import { sendJson, withMethod } from '../../lib/http.js';

/**
 * GET /api/rooms/:roomId/stream
 * Server-Sent Events: full room state on connect, then on every mutation.
 * Keep-alive comments every ~25s. Dedicated Redis connection for pub/sub.
 *
 * Cleanup is wired before any awaitable subscribe step so a client that
 * disconnects mid-setup cannot leak the subscription (§5.7).
 */
async function handler(req, res, { roomId }) {
  // Existence check before opening the stream
  const initialRaw = await getRaw(roomKey(roomId));
  if (initialRaw == null) {
    sendJson(res, 404, { error: 'Room not found' });
    return;
  }

  let cleaned = false;
  let subClient = null;
  let keepAliveTimer = null;
  let subscribed = false;
  const channel = roomChannel(roomId);

  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    if (keepAliveTimer) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
    if (subClient) {
      try {
        if (subscribed) {
          await subClient.unsubscribe(channel);
        }
      } catch {
        // ignore
      }
      try {
        await subClient.quit();
      } catch {
        try {
          await subClient.disconnect();
        } catch {
          // ignore
        }
      }
      subClient = null;
    }
  };

  // Register disconnect handlers BEFORE any further async work / subscribe (§5.7)
  req.on('close', () => {
    cleanup();
  });
  res.on('close', () => {
    cleanup();
  });

  // Flush headers immediately before any further async work (§5.2)
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  // Explicit flush of headers (Node ends headers on first writeHead + write;
  // write a padding comment to force flush through proxies)
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }
  res.write(': connected\n\n');

  if (cleaned) {
    await cleanup();
    return;
  }

  // First event: entire current room state (§5.3)
  res.write(`data: ${initialRaw}\n\n`);

  try {
    subClient = await createDedicatedClient();
    if (cleaned) {
      await cleanup();
      return;
    }

    await subClient.subscribe(channel, (message) => {
      if (cleaned || res.writableEnded) return;
      try {
        res.write(`data: ${message}\n\n`);
      } catch {
        cleanup();
      }
    });
    subscribed = true;

    if (cleaned) {
      await cleanup();
      return;
    }

    // Keep-alive every 25 seconds (§5.5)
    keepAliveTimer = setInterval(() => {
      if (cleaned || res.writableEnded) {
        cleanup();
        return;
      }
      try {
        res.write(': keepalive\n\n');
      } catch {
        cleanup();
      }
    }, 25_000);
    // Unref so the timer alone doesn't keep the process alive in tests
    if (typeof keepAliveTimer.unref === 'function') {
      keepAliveTimer.unref();
    }
  } catch (err) {
    console.error('[stream]', err);
    await cleanup();
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'Stream failed' });
    } else {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
  }
}

export default withMethod('GET', handler);
