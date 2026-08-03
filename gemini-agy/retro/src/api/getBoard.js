import { redisClient } from '../redis.js';

export async function handleGetBoard(req, res, boardId) {
  const raw = await redisClient.get(`board:${boardId}`);
  if (!raw) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "Board not found" }));
    return;
  }

  let board;
  try {
    board = JSON.parse(raw);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "Board not found" }));
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ board }));
}
