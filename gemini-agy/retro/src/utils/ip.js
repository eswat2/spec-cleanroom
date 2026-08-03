/**
 * Exact client IP extraction predicate as specified in SPEC.md §9:
 * 1. If request carries x-forwarded-for header, split on commas and take only the first entry, trimmed.
 * 2. Otherwise, fall back to raw socket/connection remoteAddress.
 * 3. Otherwise, fall back to fixed placeholder string "unknown".
 */
export function getClientIp(req) {
  if (!req) return "unknown";
  
  const headers = req.headers || {};
  const xForwardedFor = headers['x-forwarded-for'];
  
  if (xForwardedFor && typeof xForwardedFor === 'string') {
    const first = xForwardedFor.split(',')[0].trim();
    if (first) {
      return first;
    }
  }
  
  if (req.socket && req.socket.remoteAddress) {
    return req.socket.remoteAddress;
  }
  
  if (req.connection && req.connection.remoteAddress) {
    return req.connection.remoteAddress;
  }
  
  return "unknown";
}
