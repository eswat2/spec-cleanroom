import { readJsonBody, sendJson, sendError, methodNotAllowed } from "../lib/http.js";
import { clientIp } from "../lib/client-ip.js";
import {
  checkRateLimit,
  revealParticipantKey,
  revealIpKey,
  LIMITS,
} from "../lib/rate-limit.js";
import { mutateBoard } from "../lib/optimistic.js";

/**
 * POST /api/boards/:boardId/reveal — reveal all cards (§4 Reveal)
 */
export async function handleRevealBoard(req, res, { boardId }) {
  if (req.method !== "POST") {
    methodNotAllowed(res);
    return;
  }

  const parsed = await readJsonBody(req);
  if (!parsed.ok) {
    sendError(res, 400, parsed.error || "Invalid JSON");
    return;
  }
  const { participantId } = parsed.body;

  // 1. participantId presence-only — no membership check
  if (!participantId) {
    sendError(res, 400, "participantId is required");
    return;
  }

  // 2. Rate limits — participant first, then IP
  const ip = clientIp(req);
  const rlPart = await checkRateLimit(
    revealParticipantKey(participantId, boardId),
    LIMITS.reveal.participant.limit,
    LIMITS.reveal.participant.window
  );
  if (!rlPart.allowed) {
    res.setHeader("Retry-After", String(rlPart.retryAfter));
    sendError(res, 429, "Rate limit exceeded");
    return;
  }
  const rlIp = await checkRateLimit(
    revealIpKey(ip, boardId),
    LIMITS.reveal.ip.limit,
    LIMITS.reveal.ip.window
  );
  if (!rlIp.allowed) {
    res.setHeader("Retry-After", String(rlIp.retryAfter));
    sendError(res, 429, "Rate limit exceeded");
    return;
  }

  // 3–5. 404 if board missing; set revealed true unconditionally (even if already true)
  const result = await mutateBoard(boardId, (board) => {
    board.revealed = true;
    return { ok: true, board };
  });

  if (!result.ok) {
    sendError(res, result.status, result.error);
    return;
  }

  sendJson(res, 200, { ok: true });
}
