import { v4 as uuidv4 } from 'uuid';
import { getClientIp } from '../utils/ip.js';
import { mutateBoardAtomic, evaluateRateLimits } from '../redis.js';

export async function handleJoinBoard(req, res, boardId, body) {
  // 1. Validation check
  const name = body?.name;
  if (!name || typeof name !== 'string') {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "Name is required and must be a string" }));
    return;
  }

  // 2. Rate limit check (IP + boardId: 20 per 10 minutes)
  const ip = getClientIp(req);
  const rateLimitResult = await evaluateRateLimits([
    { key: `ratelimit:join:ip:${ip}:board:${boardId}`, windowSeconds: 600, threshold: 20 }
  ]);

  if (!rateLimitResult.allowed) {
    res.writeHead(429, {
      'Content-Type': 'application/json',
      'Retry-After': String(rateLimitResult.ttl)
    });
    res.end(JSON.stringify({ error: "Rate limit exceeded" }));
    return;
  }

  const processedName = name.trim().slice(0, 40);
  // Rule (§7): Mint participantId ONCE up front before retry loop
  const participantId = uuidv4();

  const result = await mutateBoardAtomic(boardId, (board) => {
    board.participants[participantId] = { name: processedName };
    return {
      newBoard: board,
      successStatus: 200,
      response: { participantId }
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
