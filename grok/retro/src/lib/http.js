/**
 * Minimal HTTP helpers for self-contained handlers.
 */

export function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

export function sendError(res, status, error) {
  sendJson(res, status, { error: String(error) });
}

export function sendEmpty(res, status) {
  res.writeHead(status);
  res.end();
}

/**
 * Read and parse JSON body. Returns { ok: true, body } or { ok: false }.
 * Empty body yields {}.
 */
export async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return { ok: true, body: {} };
  try {
    const body = JSON.parse(raw);
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return { ok: true, body: {} };
    }
    return { ok: true, body };
  } catch {
    return { ok: false, error: "Invalid JSON" };
  }
}

export function methodNotAllowed(res) {
  sendEmpty(res, 405);
}

/**
 * CORS-friendly headers for local browser use (optional, same-origin by default).
 */
export function setCors(res) {
  // Same-origin app; no special CORS needed. Left as no-op for clarity.
}
