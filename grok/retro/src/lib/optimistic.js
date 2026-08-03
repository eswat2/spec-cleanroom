import { readBoard, conditionalWrite, publishBoard, nowMs } from "./store.js";

const MAX_ATTEMPTS = 10;

function backoffMs(attempt) {
  // Small jittered/randomized backoff that increases with attempt count (§7.4)
  const base = Math.min(50 * Math.pow(1.5, attempt), 500);
  const jitter = Math.random() * base * 0.5;
  return base + jitter;
}

/**
 * Optimistic concurrency loop for mutations on an existing board (§7).
 *
 * @param {string} boardId
 * @param {(board: object) => { ok: true, board: object } | { ok: false, status: number, error: string }} apply
 *   Pure application of change to a board copy. On validation failure for this
 *   board state, return ok:false (abort, no retry). On success, return the new board
 *   (caller should bump updatedAt inside apply, or we bump here — we bump here).
 * @returns {Promise<{ ok: true, board: object } | { ok: false, status: number, error: string }>}
 */
export async function mutateBoard(boardId, apply) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await readBoard(boardId);
    if (current == null) {
      return { ok: false, status: 404, error: "Board not found" };
    }

    const result = apply(structuredClone(current.board));
    if (!result.ok) {
      // Validation failure for this board state — abort, do not retry or write (§7.2)
      return result;
    }

    result.board.updatedAt = nowMs();

    const written = await conditionalWrite(
      boardId,
      current.raw,
      result.board
    );
    if (written) {
      // Publish only on successful conditional write (§7.6)
      await publishBoard(boardId, result.board);
      return { ok: true, board: result.board };
    }

    // Someone else won the race — backoff and retry
    if (attempt < MAX_ATTEMPTS - 1) {
      await new Promise((r) => setTimeout(r, backoffMs(attempt)));
    }
  }

  return {
    ok: false,
    status: 500,
    error: "Could not save changes due to contention",
  };
}
