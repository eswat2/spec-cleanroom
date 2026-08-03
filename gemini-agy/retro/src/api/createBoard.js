import { v4 as uuidv4 } from 'uuid';
import { generateBoardSlug } from '../utils/slug.js';
import { getClientIp } from '../utils/ip.js';
import { redisClient, evaluateRateLimits } from '../redis.js';

export async function handleCreateBoard(req, res, body) {
  // 1. Validation check
  const name = body?.name;
  if (!name || typeof name !== 'string') {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "Name is required and must be a string" }));
    return;
  }

  // 2. Rate limit check (evaluated only after step 1 passes)
  const ip = getClientIp(req);
  const rateLimitResult = await evaluateRateLimits([
    { key: `ratelimit:create:ip:${ip}`, windowSeconds: 600, threshold: 10 }
  ]);

  if (!rateLimitResult.allowed) {
    res.writeHead(429, {
      'Content-Type': 'application/json',
      'Retry-After': String(rateLimitResult.ttl)
    });
    res.end(JSON.stringify({ error: "Rate limit exceeded" }));
    return;
  }

  // Process name: trim and truncate to 40 characters
  const processedName = name.trim().slice(0, 40);
  const participantId = uuidv4();

  // Generate board ID with collision retries
  let boardId = generateBoardSlug();
  for (let attempt = 0; attempt < 5; attempt++) {
    const exists = await redisClient.exists(`board:${boardId}`);
    if (!exists) break;
    boardId = generateBoardSlug();
  }

  const now = Date.now();
  const board = {
    id: boardId,
    columns: [
      { id: "went-well", title: "Went well" },
      { id: "to-improve", title: "To improve" },
      { id: "action-items", title: "Action items" }
    ],
    cards: {},
    participants: {
      [participantId]: { name: processedName }
    },
    revealed: false,
    updatedAt: now
  };

  await redisClient.set(`board:${boardId}`, JSON.stringify(board), 'EX', 14400);

  res.writeHead(201, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ boardId, participantId }));
}
