const http = require('http');
const fs = require('fs');
const path = require('path');

const createRoomHandler = require('./api/rooms/create');
const getRoomHandler = require('./api/rooms/get');
const joinRoomHandler = require('./api/rooms/join');
const voteHandler = require('./api/rooms/vote');
const revealHandler = require('./api/rooms/reveal');
const newRoundHandler = require('./api/rooms/new-round');
const topicHandler = require('./api/rooms/topic');
const streamHandler = require('./api/rooms/stream');
const { getRedisClient } = require('./lib/redis');

const PORT = process.env.PORT || 3000;

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  try {
    // API Routing
    if (pathname === '/api/rooms' || pathname === '/api/rooms/') {
      return await createRoomHandler(req, res);
    }

    const roomMatch = pathname.match(/^\/api\/rooms\/([^\/]+)(\/(join|vote|reveal|new-round|topic|stream))?$/);
    if (roomMatch) {
      const roomId = roomMatch[1];
      const subpath = roomMatch[3];

      if (!subpath) {
        return await getRoomHandler(req, res, { roomId });
      } else if (subpath === 'join') {
        return await joinRoomHandler(req, res, { roomId });
      } else if (subpath === 'vote') {
        return await voteHandler(req, res, { roomId });
      } else if (subpath === 'reveal') {
        return await revealHandler(req, res, { roomId });
      } else if (subpath === 'new-round') {
        return await newRoundHandler(req, res, { roomId });
      } else if (subpath === 'topic') {
        return await topicHandler(req, res, { roomId });
      } else if (subpath === 'stream') {
        return await streamHandler(req, res, { roomId });
      }
    }

    // Static Assets
    if (pathname === '/styles.css') {
      res.writeHead(200, { 'Content-Type': 'text/css' });
      return fs.createReadStream(path.join(__dirname, 'public', 'styles.css')).pipe(res);
    }
    if (pathname === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      return fs.createReadStream(path.join(__dirname, 'public', 'app.js')).pipe(res);
    }

    // Non-API routes serve index.html
    if (!pathname.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Endpoint not found' }));
  } catch (err) {
    console.error('Server Unhandled Error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  }
});

if (require.main === module) {
  getRedisClient();
  server.listen(PORT, () => {
    console.log(`Planning Poker server running at http://localhost:${PORT}`);
  });
}

module.exports = server;
