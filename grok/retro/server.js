/**
 * Local entry point: thin dispatcher that mounts independent serverless-style
 * handlers under /api and serves the zero-build frontend.
 *
 * Each API route is a self-contained handler module; this file only routes
 * and serves static assets so the app can run locally without a FaaS deploy.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { handleCreateBoard } from "./src/handlers/create-board.js";
import { handleGetBoard } from "./src/handlers/get-board.js";
import { handleJoinBoard } from "./src/handlers/join-board.js";
import { handleAddCard } from "./src/handlers/add-card.js";
import { handleDeleteCard } from "./src/handlers/delete-card.js";
import { handleRevealBoard } from "./src/handlers/reveal-board.js";
import { handleStreamBoard } from "./src/handlers/stream-board.js";
import { sendError } from "./src/lib/http.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

/**
 * Match API routes to independent handlers.
 * Returns an async function (req, res) => void, or null.
 */
function matchApi(pathname) {
  // POST /api/boards
  if (pathname === "/api/boards") {
    return (req, res) => handleCreateBoard(req, res);
  }

  // /api/boards/:boardId[...]
  const m = pathname.match(
    /^\/api\/boards\/([^/]+)(?:\/(join|cards|reveal|stream)(?:\/([^/]+))?)?$/
  );
  if (!m) return null;

  const boardId = decodeURIComponent(m[1]);
  const action = m[2]; // join | cards | reveal | stream | undefined
  const cardId = m[3] ? decodeURIComponent(m[3]) : undefined;

  if (!action) {
    return (req, res) => handleGetBoard(req, res, { boardId });
  }
  if (action === "join") {
    return (req, res) => handleJoinBoard(req, res, { boardId });
  }
  if (action === "reveal") {
    return (req, res) => handleRevealBoard(req, res, { boardId });
  }
  if (action === "stream") {
    return (req, res) => handleStreamBoard(req, res, { boardId });
  }
  if (action === "cards" && !cardId) {
    return (req, res) => handleAddCard(req, res, { boardId });
  }
  if (action === "cards" && cardId) {
    return (req, res) => handleDeleteCard(req, res, { boardId, cardId });
  }
  return null;
}

function serveStatic(req, res, urlPath) {
  // Full-page navigation: / and /{boardId} both serve index.html (§8.1)
  let filePath;
  if (urlPath === "/" || urlPath === "") {
    filePath = path.join(PUBLIC_DIR, "index.html");
  } else if (urlPath.startsWith("/assets/") || urlPath.match(/\.\w+$/)) {
    // Static assets only when path looks like a file
    const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "");
    filePath = path.join(PUBLIC_DIR, safe);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      sendError(res, 403, "Forbidden");
      return;
    }
  } else {
    // Any non-empty path without extension → board view shell (same index.html)
    filePath = path.join(PUBLIC_DIR, "index.html");
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (err.code === "ENOENT") {
        sendError(res, 404, "Not found");
        return;
      }
      sendError(res, 500, "Internal error");
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${PORT}`;
    const url = new URL(req.url || "/", `http://${host}`);
    const pathname = url.pathname;

    if (pathname.startsWith("/api/")) {
      const handler = matchApi(pathname);
      if (!handler) {
        sendError(res, 404, "Not found");
        return;
      }
      await handler(req, res);
      return;
    }

    serveStatic(req, res, pathname);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      sendError(res, 500, "Internal server error");
    } else {
      res.end();
    }
  }
});

// Long-lived streams need longer timeouts
server.requestTimeout = 0;
server.headersTimeout = 0;
server.timeout = 0;
server.keepAliveTimeout = 120_000;

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain || process.env.FORCE_LISTEN === "1") {
  server.listen(PORT, () => {
    console.log(`Retro board listening on http://localhost:${PORT}`);
  });
}

export { server, matchApi };
