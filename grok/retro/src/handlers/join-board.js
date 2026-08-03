import { readJsonBody, sendJson, sendError, methodNotAllowed } from "../lib/http.js";
import { clientIp } from "../lib/client-ip.js";
import { checkRateLimit, joinKey, LIMITS } from "../lib/rate-limit.js";
import { mintId } from "../lib/store.js";
import { mutateBoard } from "../lib/optimistic.js";

/**
 * POST /api/boards/:boardId/join — join a board (§4 Join)
 */
export async function handleJoinBoard(req, res, { boardId }) {
  if (req.method !== "POST") {
    methodNotAllowed(res);
    return;
  }

  const parsed = await readJsonBody(req);
  if (!parsed.ok) {
    sendError(res, 400, parsed.error || "Invalid JSON");
    return;
  }
  const { name } = parsed.body;

  // 1. Same name predicate as create
  if (!name || typeof name !== "string") {
    sendError(res, 400, "Name is required");
    return;
  }

  // 2. Rate limit
  const ip = clientIp(req);
  const rl = await checkRateLimit(
    joinKey(ip, boardId),
    LIMITS.join.ipBoard.limit,
    LIMITS.join.ipBoard.window
  );
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfter));
    sendError(res, 429, "Rate limit exceeded");
    return;
  }

  // Mint participantId once, outside the retry loop (§7)
  const participantId = mintId();
  const storedName = name.trim().slice(0, 40);

  // 3–4. Optimistic mutate: 404 if missing; add participant on success
  const result = await mutateBoard(boardId, (board) => {
    board.participants[participantId] = { name: storedName };
    return { ok: true, board };
  });

  if (!result.ok) {
    sendError(res, result.status, result.error);
    return;
  }

  sendJson(res, 200, { participantId });
}
