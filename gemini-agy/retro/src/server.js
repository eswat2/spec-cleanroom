import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeApiRequest } from './api/router.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const PORT = process.env.PORT || 3000;

export function createRetroServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    // Handle API routes
    if (pathname.startsWith('/api/')) {
      try {
        await routeApiRequest(req, res);
      } catch (err) {
        console.error('Unhandled API error:', err);
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Internal server error" }));
        }
      }
      return;
    }

    // Static file serving or single-page shell routing (§8.1)
    let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);

    // If path doesn't have an extension (e.g. /brave-otter-482), serve index.html
    const ext = path.extname(filePath);
    if (!ext) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        // Fallback to index.html if file not found
        filePath = path.join(PUBLIC_DIR, 'index.html');
      }

      const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.png': 'image/png',
        '.svg': 'image/svg+xml'
      };

      const fileExt = path.extname(filePath);
      const contentType = mimeTypes[fileExt] || 'application/octet-stream';

      res.writeHead(200, { 'Content-Type': contentType });
      fs.createReadStream(filePath).pipe(res);
    });
  });
}

export const server = createRetroServer();

if (process.env.NODE_ENV !== 'test' && !process.env.NO_SERVER_LISTEN) {
  server.listen(PORT, () => {
    console.log(`Team Retro Board server running at http://localhost:${PORT}`);
  });
}

