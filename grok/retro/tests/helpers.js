/**
 * Shared test helpers — real HTTP server + real Redis (not mocked).
 */
import http from "node:http";
import { once } from "node:events";
import { getRedis, getSubCount, closeRedis, boardKey } from "../src/lib/store.js";

const PORT_BASE = 3100 + Math.floor(Math.random() * 200);

/** Unique test IP so suite creates don't share the create rate-limit bucket. */
let ipSeq = 0;
export function uniqueTestIp() {
  ipSeq = (ipSeq + 1) % 250;
  const b = 10 + Math.floor(Math.random() * 200);
  const c = ipSeq;
  const d = 1 + Math.floor(Math.random() * 250);
  return `203.0.${b}.${c === 0 ? d : c}`;
}

/**
 * Start the app server on an ephemeral port. Returns { baseUrl, close }.
 */
export async function startServer() {
  // Import server factory pieces and mount the same way as server.js
  const { matchApi } = await import("../server.js");
  const { sendError } = await import("../src/lib/http.js");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const PUBLIC_DIR = path.join(__dirname, "..", "public");

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || "localhost";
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
      // minimal static for completeness
      const file = pathname === "/" || !pathname.includes(".")
        ? path.join(PUBLIC_DIR, "index.html")
        : path.join(PUBLIC_DIR, pathname);
      fs.readFile(file, (err, data) => {
        if (err) {
          sendError(res, 404, "Not found");
          return;
        }
        res.writeHead(200);
        res.end(data);
      });
    } catch (e) {
      console.error(e);
      if (!res.headersSent) sendError(res, 500, "error");
    }
  });
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.timeout = 0;

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    async close() {
      if (typeof server.closeAllConnections === "function") {
        server.closeAllConnections();
      }
      server.close();
      await once(server, "close").catch(() => {});
    },
  };
}

/**
 * JSON request helper. By default attaches a unique x-forwarded-for so tests
 * don't share create/join IP rate-limit buckets (unless headers override it).
 */
export async function jsonRequest(baseUrl, method, path, body, headers = {}) {
  const opts = {
    method,
    headers: {
      "x-forwarded-for": uniqueTestIp(),
      ...headers,
    },
  };
  if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, opts);
  const retryAfter = res.headers.get("retry-after");
  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return {
    status: res.status,
    data,
    retryAfter: retryAfter != null ? Number(retryAfter) : null,
    headers: res.headers,
  };
}

/**
 * Parse SSE stream: collect events until predicate or timeout.
 */
export async function openSse(baseUrl, boardId) {
  const res = await fetch(
    `${baseUrl}/api/boards/${encodeURIComponent(boardId)}/stream`,
    {
      headers: { Accept: "text/event-stream" },
    }
  );
  return res;
}

/**
 * Read SSE events from a Response body.
 * Yields parsed JSON boards from data: lines (ignores comments).
 */
export async function* sseEvents(res, { signal } = {}) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const lines = chunk.split("\n");
        for (const line of lines) {
          if (line.startsWith("data:")) {
            const payload = line.slice(5).trimStart();
            try {
              yield JSON.parse(payload);
            } catch {
              // skip
            }
          }
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* */
    }
  }
}

/**
 * Wait until Redis reports at least minCount subscribers for board (§5 test guard).
 */
export async function waitForSubscriber(boardId, minCount = 1, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const n = await getSubCount(boardId);
    if (n >= minCount) return n;
    await sleep(30);
  }
  throw new Error(
    `Timed out waiting for subscriber on board ${boardId} (count never reached ${minCount})`
  );
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Direct Redis helpers for asserting "no write" (byte-identical state).
 */
export async function rawBoard(boardId) {
  const redis = getRedis();
  return redis.get(boardKey(boardId));
}

export async function flushTestKeys() {
  // Prefer not to FLUSHDB (shared redis); leave data with TTL.
  // Tests use unique board ids so isolation is natural.
}

export { getRedis, closeRedis, PORT_BASE };
