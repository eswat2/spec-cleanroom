import { readJsonBody, sendJson, sendError, methodNotAllowed } from "../lib/http.js";
import { clientIp } from "../lib/client-ip.js";
import {
  checkRateLimit,
  addCardParticipantKey,
  addCardIpKey,
  LIMITS,
} from "../lib/rate-limit.js";
import { mintId } from "../lib/store.js";
import { COLUMN_IDS } from "../lib/columns.js";
import { mutateBoard } from "../lib/optimistic.js";

/**
 * POST /api/boards/:boardId/cards — add a card (§4 Add card)
 */
export async function handleAddCard(req, res, { boardId }) {
  if (req.method !== "POST") {
    methodNotAllowed(res);
    return;
  }

  const parsed = await readJsonBody(req);
  if (!parsed.ok) {
    sendError(res, 400, parsed.error || "Invalid JSON");
    return;
  }
  const { participantId, columnId, text } = parsed.body;

  // 1. participantId presence-only (falsy) — no type check
  if (!participantId) {
    sendError(res, 400, "participantId is required");
    return;
  }

  // 2. columnId absent (falsy) or not a string
  if (!columnId || typeof columnId !== "string") {
    sendError(res, 400, "columnId is required");
    return;
  }

  // 3. text absent, not a string, or empty after trim
  if (!text || typeof text !== "string" || text.trim() === "") {
    sendError(res, 400, "text is required");
    return;
  }

  // 4. Rate limits — participant first, then IP; stop at first failure
  const ip = clientIp(req);
  const rlPart = await checkRateLimit(
    addCardParticipantKey(participantId, boardId),
    LIMITS.addCard.participant.limit,
    LIMITS.addCard.participant.window
  );
  if (!rlPart.allowed) {
    res.setHeader("Retry-After", String(rlPart.retryAfter));
    sendError(res, 429, "Rate limit exceeded");
    return;
  }
  const rlIp = await checkRateLimit(
    addCardIpKey(ip, boardId),
    LIMITS.addCard.ip.limit,
    LIMITS.addCard.ip.window
  );
  if (!rlIp.allowed) {
    res.setHeader("Retry-After", String(rlIp.retryAfter));
    sendError(res, 429, "Rate limit exceeded");
    return;
  }

  // Mint cardId once outside retry loop (§7)
  const cardId = mintId();
  const storedText = text.trim().slice(0, 280);
  const createdAt = Date.now();

  // 5. 404 if board missing OR columnId not fixed OR participant not member
  const result = await mutateBoard(boardId, (board) => {
    if (!COLUMN_IDS.has(columnId)) {
      return { ok: false, status: 404, error: "Not found" };
    }
    if (!board.participants[participantId]) {
      return { ok: false, status: 404, error: "Not found" };
    }
    board.cards[cardId] = {
      id: cardId,
      columnId,
      authorId: participantId,
      text: storedText,
      createdAt,
    };
    return { ok: true, board };
  });

  if (!result.ok) {
    sendError(res, result.status, result.error);
    return;
  }

  sendJson(res, 201, { cardId });
}
