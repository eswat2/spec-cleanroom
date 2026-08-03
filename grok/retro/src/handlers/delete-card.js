import { readJsonBody, sendJson, sendError, methodNotAllowed } from "../lib/http.js";
import { clientIp } from "../lib/client-ip.js";
import {
  checkRateLimit,
  deleteCardParticipantKey,
  deleteCardIpKey,
  LIMITS,
} from "../lib/rate-limit.js";
import { mutateBoard } from "../lib/optimistic.js";

/**
 * DELETE /api/boards/:boardId/cards/:cardId — delete own card (§4 Delete)
 */
export async function handleDeleteCard(req, res, { boardId, cardId }) {
  if (req.method !== "DELETE") {
    methodNotAllowed(res);
    return;
  }

  const parsed = await readJsonBody(req);
  if (!parsed.ok) {
    sendError(res, 400, parsed.error || "Invalid JSON");
    return;
  }
  const { participantId } = parsed.body;

  // 1. participantId presence-only
  if (!participantId) {
    sendError(res, 400, "participantId is required");
    return;
  }

  // 2. Rate limits — participant first, then IP
  const ip = clientIp(req);
  const rlPart = await checkRateLimit(
    deleteCardParticipantKey(participantId, boardId),
    LIMITS.deleteCard.participant.limit,
    LIMITS.deleteCard.participant.window
  );
  if (!rlPart.allowed) {
    res.setHeader("Retry-After", String(rlPart.retryAfter));
    sendError(res, 429, "Rate limit exceeded");
    return;
  }
  const rlIp = await checkRateLimit(
    deleteCardIpKey(ip, boardId),
    LIMITS.deleteCard.ip.limit,
    LIMITS.deleteCard.ip.window
  );
  if (!rlIp.allowed) {
    res.setHeader("Retry-After", String(rlIp.retryAfter));
    sendError(res, 429, "Rate limit exceeded");
    return;
  }

  // 3. 404 if board missing OR card missing OR not author
  const result = await mutateBoard(boardId, (board) => {
    const card = board.cards[cardId];
    if (!card || card.authorId !== participantId) {
      return { ok: false, status: 404, error: "Not found" };
    }
    delete board.cards[cardId];
    return { ok: true, board };
  });

  if (!result.ok) {
    sendError(res, result.status, result.error);
    return;
  }

  sendJson(res, 200, { ok: true });
}
