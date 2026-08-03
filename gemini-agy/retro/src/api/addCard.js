import { v4 as uuidv4 } from 'uuid';
import { getClientIp } from '../utils/ip.js';
import { mutateBoardAtomic, evaluateRateLimits } from '../redis.js';

const VALID_COLUMNS = new Set(['went-well', 'to-improve', 'action-items']);

export async function handleAddCard(req, res, boardId, body) {
  const participantId = body?.participantId;
  const columnId = body?.columnId;
  const text = body?.text;

  // Step 1: presence-only check on participantId
  if (!participantId) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "participantId is required" }));
    return;
  }

  // Step 2: presence and type check on columnId
  if (!columnId || typeof columnId !== 'string') {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "columnId is required and must be a string" }));
    return;
  }

  // Step 3: presence, type check, and trimmed empty check on text
  if (!text || typeof text !== 'string' || text.trim() === '') {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "text is required, must be a string, and cannot be whitespace-only" }));
    return;
  }

  // Step 4: Rate limit check (evaluated only after steps 1-3 all pass)
  const ip = getClientIp(req);
  const rateLimitResult = await evaluateRateLimits([
    { key: `ratelimit:addcard:part:${participantId}:board:${boardId}`, windowSeconds: 10, threshold: 30 },
    { key: `ratelimit:addcard:ip:${ip}:board:${boardId}`, windowSeconds: 10, threshold: 100 }
  ]);

  if (!rateLimitResult.allowed) {
    res.writeHead(429, {
      'Content-Type': 'application/json',
      'Retry-After': String(rateLimitResult.ttl)
    });
    res.end(JSON.stringify({ error: "Rate limit exceeded" }));
    return;
  }

  // Rule (§7): Mint cardId ONCE up front before retry loop
  const cardId = uuidv4();
  const trimmedText = text.trim().slice(0, 280);

  const result = await mutateBoardAtomic(boardId, (board) => {
    // Step 5: Check column validity and participant membership
    if (!VALID_COLUMNS.has(columnId) || !board.participants || !board.participants[participantId]) {
      return { status: 404, error: "Resource not found" };
    }

    const now = Date.now();
    board.cards[cardId] = {
      id: cardId,
      columnId,
      authorId: participantId,
      text: trimmedText,
      createdAt: now
    };

    return {
      newBoard: board,
      successStatus: 201,
      response: { cardId }
    };
  });

  if (result.error) {
    res.writeHead(result.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: result.error }));
    return;
  }

  res.writeHead(201, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(result.response));
}
