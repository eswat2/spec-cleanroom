import { sendError, methodNotAllowed } from "../lib/http.js";
import {
  readBoard,
  createSubscriber,
  boardChannel,
  incrementSubCount,
  decrementSubCount,
} from "../lib/store.js";

const HEARTBEAT_MS = 25_000; // within 20–30s range (§5.5)

/**
 * GET /api/boards/:boardId/stream — SSE live state feed (§5)
 */
export async function handleStreamBoard(req, res, { boardId }) {
  if (req.method !== "GET") {
    methodNotAllowed(res);
    return;
  }

  // 1. 404 if board doesn't exist
  const initial = await readBoard(boardId);
  if (initial == null) {
    sendError(res, 404, "Board not found");
    return;
  }

  // 2. Begin streamed response and flush headers immediately
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  // Explicit flush of headers before any further async work
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  // 3. Immediately send entire current board state as first event
  writeEvent(res, initial.board);

  let closed = false;
  /** @type {import('ioredis').default | null} */
  let sub = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let heartbeat = null;
  let subscribed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    if (sub) {
      const s = sub;
      sub = null;
      // Fire-and-forget cleanup so disconnect path never awaits after close
      (async () => {
        try {
          if (subscribed) {
            try {
              await s.unsubscribe(boardChannel(boardId));
            } catch {
              /* */
            }
            try {
              await decrementSubCount(boardId);
            } catch {
              /* */
            }
          }
          s.removeAllListeners();
          s.disconnect();
        } catch {
          /* ignore cleanup errors */
        }
      })();
    }
    try {
      if (!res.writableEnded) res.end();
    } catch {
      // already closed
    }
  };

  // 7. Register disconnect listener BEFORE any await-able subscribe step
  req.on("close", cleanup);
  res.on("close", cleanup);

  // Guard: client may already be gone
  if (closed || req.destroyed || res.writableEnded) {
    cleanup();
    return;
  }

  // 4. Subscribe to board channel for full-state broadcasts
  sub = createSubscriber();

  try {
    await sub.subscribe(boardChannel(boardId));
  } catch {
    cleanup();
    return;
  }

  // If client disconnected during subscribe, clean up immediately (§5.7)
  if (closed || req.destroyed || res.writableEnded) {
    subscribed = true; // so cleanup unsubscribes/decrements
    cleanup();
    return;
  }

  subscribed = true;
  await incrementSubCount(boardId);

  // Re-check after the await — client may have left during incr
  if (closed || req.destroyed || res.writableEnded) {
    cleanup();
    return;
  }

  sub.on("message", (channel, message) => {
    if (closed) return;
    if (channel !== boardChannel(boardId)) return;
    try {
      const board = JSON.parse(message);
      writeEvent(res, board);
    } catch {
      // ignore malformed
    }
  });

  // 5. Keep-alive every ~25s (unref so it alone cannot keep the process alive)
  heartbeat = setInterval(() => {
    if (closed) return;
    try {
      res.write(": keepalive\n\n");
    } catch {
      cleanup();
    }
  }, HEARTBEAT_MS);
  if (typeof heartbeat.unref === "function") heartbeat.unref();
}

function writeEvent(res, board) {
  const data = JSON.stringify(board);
  res.write(`data: ${data}\n\n`);
}
