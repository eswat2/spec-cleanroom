import { getClientIp } from '../utils/ip.js';
import { mutateBoardAtomic, evaluateRateLimits } from '../redis.js';

export async function handleDeleteCard(req, res, boardId, cardId, body) {
  const participantId = body?.participantId;

  // Step 1: presence-only check on participantId
  if (!participantId) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "participantId is required" }));
    return;
  }

  // Step 2: Rate limit check
  const ip = getClientIp(req);
  const rateLimitResult = await evaluateRateLimits([
    { key: `ratelimit:delcard:part:${participantId}:board:${boardId}`, windowSeconds: 10, threshold: 30 },
    { key: `ratelimit:delcard:ip:${ip}:board:${boardId}`, windowSeconds: 10, threshold: 100 }
  ]);

  if (!rateLimitResult.allowed) {
    res.writeHead(429, {
      'Content-Type': 'application/json',
      'Retry-After': String(rateLimitResult.ttl)
    });
    res.end(JSON.stringify({ error: "Rate limit exceeded" }));
    return;
  }

  const result = await mutateBoardAtomic(boardId, (board) => {
    // Step 3: Check card existence and authorship
    const card = board.cards ? board.cards[cardId] : null;
    if (!card || card.authorId !== participantId) {
      return { status: 404, error: "Card not found or access denied" };
    }

    delete board.cards[cardId];

    return {
      newBoard: board,
      successStatus: 200,
      response: { ok: true }
    };
  });

  if (result.error) {
    res.writeHead(result.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: result.error }));
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(result.response));
}
