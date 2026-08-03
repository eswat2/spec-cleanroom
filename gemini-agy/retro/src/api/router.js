import { handleCreateBoard } from './createBoard.js';
import { handleGetBoard } from './getBoard.js';
import { handleJoinBoard } from './joinBoard.js';
import { handleAddCard } from './addCard.js';
import { handleDeleteCard } from './deleteCard.js';
import { handleRevealBoard } from './revealBoard.js';
import { handleStreamBoard } from './streamBoard.js';

export async function routeApiRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = req.method.toUpperCase();

  // Split path parts: e.g. /api/boards/brave-otter-482/join -> ['', 'api', 'boards', 'brave-otter-482', 'join']
  const parts = pathname.split('/').filter(Boolean);

  if (parts[0] !== 'api' || parts[1] !== 'boards') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: "Not found" }));
    return;
  }

  // POST /api/boards
  if (parts.length === 2) {
    if (method !== 'POST') {
      res.writeHead(405);
      res.end();
      return;
    }
    const body = await parseJsonBody(req);
    await handleCreateBoard(req, res, body);
    return;
  }

  const boardId = parts[2];

  // GET /api/boards/:boardId
  if (parts.length === 3) {
    if (method !== 'GET') {
      res.writeHead(405);
      res.end();
      return;
    }
    await handleGetBoard(req, res, boardId);
    return;
  }

  // Action endpoints under /api/boards/:boardId/...
  const action = parts[3];

  if (parts.length === 4) {
    if (action === 'join') {
      if (method !== 'POST') {
        res.writeHead(405);
        res.end();
        return;
      }
      const body = await parseJsonBody(req);
      await handleJoinBoard(req, res, boardId, body);
      return;
    }

    if (action === 'cards') {
      if (method !== 'POST') {
        res.writeHead(405);
        res.end();
        return;
      }
      const body = await parseJsonBody(req);
      await handleAddCard(req, res, boardId, body);
      return;
    }

    if (action === 'reveal') {
      if (method !== 'POST') {
        res.writeHead(405);
        res.end();
        return;
      }
      const body = await parseJsonBody(req);
      await handleRevealBoard(req, res, boardId, body);
      return;
    }

    if (action === 'stream') {
      if (method !== 'GET') {
        res.writeHead(405);
        res.end();
        return;
      }
      await handleStreamBoard(req, res, boardId);
      return;
    }
  }

  // DELETE /api/boards/:boardId/cards/:cardId
  if (parts.length === 5 && action === 'cards') {
    const cardId = parts[4];
    if (method !== 'DELETE') {
      res.writeHead(405);
      res.end();
      return;
    }
    const body = await parseJsonBody(req);
    await handleDeleteCard(req, res, boardId, cardId, body);
    return;
  }

  // Unmatched route under /api
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: "Endpoint not found" }));
}

async function parseJsonBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      if (!data) return resolve(null);
      try {
        resolve(JSON.parse(data));
      } catch (e) {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}
