/**
 * Derive client IP for rate limiting (§9).
 * Exact, unit-testable predicate:
 * 1. x-forwarded-for: first comma-separated entry, trimmed
 * 2. else raw transport remote address (socket.remoteAddress)
 * 3. else fixed placeholder "unknown"
 *
 * @param {{ headers?: Record<string, string | string[] | undefined>, socket?: { remoteAddress?: string } }} req
 * @returns {string}
 */
export function clientIp(req) {
  const headers = req?.headers ?? {};
  const xff = headers["x-forwarded-for"] ?? headers["X-Forwarded-For"];
  if (xff != null && xff !== "") {
    const raw = Array.isArray(xff) ? xff[0] : String(xff);
    const first = raw.split(",")[0].trim();
    if (first) return first;
  }
  const remote = req?.socket?.remoteAddress;
  if (remote != null && remote !== "") {
    return String(remote);
  }
  return "unknown";
}
