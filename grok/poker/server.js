/**
 * Local process that mounts independent serverless-style handlers and
 * serves the zero-build frontend. Each API route lives in its own module
 * under ./api and is self-contained; this file is only a thin dispatcher
 * for local (non-deployed) execution.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import createRoom from './api/rooms/create.js';
import getRoom from './api/rooms/get.js';
import joinRoom from './api/rooms/join.js';
import voteRoom from './api/rooms/vote.js';
import revealRoom from './api/rooms/reveal.js';
import newRound from './api/rooms/new-round.js';
import topicRoom from './api/rooms/topic.js';
import streamRoom from './api/rooms/stream.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.json': 'application/json',
};

/**
 * Route table maps exact path patterns to independent handlers.
 * Handlers are separate modules — not methods on a monolithic router class.
 */
async function dispatchApi(req, res, url) {
  const pathname = url.pathname;

  // POST /api/rooms
  if (pathname === '/api/rooms') {
    return createRoom(req, res, {});
  }

  // /api/rooms/:roomId[/action]
  const m = pathname.match(/^\/api\/rooms\/([^/]+)(?:\/([^/]+))?$/);
  if (!m) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  const roomId = decodeURIComponent(m[1]);
  const action = m[2] || null;
  const params = { roomId };

  if (!action) {
    return getRoom(req, res, params);
  }

  switch (action) {
    case 'join':
      return joinRoom(req, res, params);
    case 'vote':
      return voteRoom(req, res, params);
    case 'reveal':
      return revealRoom(req, res, params);
    case 'new-round':
      return newRound(req, res, params);
    case 'topic':
      return topicRoom(req, res, params);
    case 'stream':
      return streamRoom(req, res, params);
    default:
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
  }
}

function safeJoin(base, requestPath) {
  const resolved = path.normalize(path.join(base, requestPath));
  if (!resolved.startsWith(base)) return null;
  return resolved;
}

function serveStatic(req, res, url) {
  let rel = url.pathname;
  if (rel === '/' || rel === '') {
    rel = '/index.html';
  }

  // Static assets under known extensions
  const ext = path.extname(rel);
  if (ext && MIME[ext]) {
    const filePath = safeJoin(PUBLIC_DIR, rel);
    if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[ext] });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // Any non-empty path without a static extension is a room id → full page
  // navigation serves the same shell (real URL change, not SPA pushState).
  const shell = path.join(PUBLIC_DIR, 'index.html');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  fs.createReadStream(shell).pipe(res);
}

const server = http.createServer(async (req, res) => {
  // CORS not required for same-origin local app; allow simple testing
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await dispatchApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  } catch (err) {
    console.error('[server]', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  }
});

// Long-lived SSE connections need a generous timeout (§5.8)
server.requestTimeout = 0;
server.headersTimeout = 0;
server.timeout = 0;
server.keepAliveTimeout = 120_000;

if (process.env.NODE_ENV !== 'test' || process.env.FORCE_LISTEN === '1') {
  server.listen(PORT, () => {
    console.log(`Planning Poker listening on http://localhost:${PORT}`);
  });
}

export { server, PORT };
