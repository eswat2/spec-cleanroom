import { readJsonBody, sendJson, sendError, methodNotAllowed } from "../lib/http.js";
import { clientIp } from "../lib/client-ip.js";
import { checkRateLimit, createKey, LIMITS } from "../lib/rate-limit.js";
import { generateBoardId } from "../lib/words.js";
import { FIXED_COLUMNS } from "../lib/columns.js";
import { readBoard, writeBoard, mintId, nowMs } from "../lib/store.js";

/**
 * POST /api/boards — create a board (§4 Create)
 */
export async function handleCreateBoard(req, res) {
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

  // 1. 400 if name is absent (falsy) or not a string.
  // Whitespace-only passes; trim+truncate to 40 after validation.
  if (!name || typeof name !== "string") {
    sendError(res, 400, "Name is required");
    return;
  }

  // 2. Rate limit — only after step 1 passes
  const ip = clientIp(req);
  const rl = await checkRateLimit(
    createKey(ip),
    LIMITS.create.ip.limit,
    LIMITS.create.ip.window
  );
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfter));
    sendError(res, 429, "Rate limit exceeded");
    return;
  }

  // 3. Create board: slug id with collision retry (up to 5), non-atomic (§6.1)
  let boardId = generateBoardId();
  for (let i = 0; i < 5; i++) {
    const existing = await readBoard(boardId);
    if (existing == null) break;
    boardId = generateBoardId();
  }

  const participantId = mintId();
  const storedName = name.trim().slice(0, 40);
  const ts = nowMs();

  const board = {
    id: boardId,
    columns: FIXED_COLUMNS.map((c) => ({ ...c })),
    cards: {},
    participants: {
      [participantId]: { name: storedName },
    },
    revealed: false,
    updatedAt: ts,
  };

  await writeBoard(boardId, board);

  sendJson(res, 201, { boardId, participantId });
}
