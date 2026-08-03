import { checkRateLimit } from './redis.js';

/**
 * Rate limit tables from §9.
 * Windows and thresholds are fixed.
 *
 * Ordering: validation first (caller responsibility), then participant-
 * scoped limit (if any), then IP-scoped limit. Stop at first failure
 * without incrementing subsequent counters — implemented by checking
 * sequentially and only calling checkRateLimit for the next key if the
 * previous passed. Note: checkRateLimit increments on every call, so we
 * must not call later keys after a failure.
 */

const TEN_MIN_MS = 10 * 60 * 1000;
const TEN_SEC_MS = 10 * 1000;

export async function limitCreate(ip) {
  return checkRateLimit(`rl:create:ip:${ip}`, 10, TEN_MIN_MS);
}

export async function limitJoin(ip, roomId) {
  return checkRateLimit(`rl:join:ip:${ip}:room:${roomId}`, 20, TEN_MIN_MS);
}

/**
 * Check dual limits: participant first, then IP. Stops after first failure.
 */
export async function limitDual({
  participantId,
  roomId,
  ip,
  participantMax,
  participantWindowMs,
  ipMax,
  ipWindowMs,
  action,
}) {
  const pKey = `rl:${action}:p:${participantId}:room:${roomId}`;
  const pResult = await checkRateLimit(pKey, participantMax, participantWindowMs);
  if (!pResult.allowed) {
    return pResult;
  }
  const ipKey = `rl:${action}:ip:${ip}:room:${roomId}`;
  return checkRateLimit(ipKey, ipMax, ipWindowMs);
}

export async function limitVote(participantId, roomId, ip) {
  return limitDual({
    participantId,
    roomId,
    ip,
    participantMax: 30,
    participantWindowMs: TEN_SEC_MS,
    ipMax: 100,
    ipWindowMs: TEN_SEC_MS,
    action: 'vote',
  });
}

export async function limitReveal(participantId, roomId, ip) {
  return limitDual({
    participantId,
    roomId,
    ip,
    participantMax: 10,
    participantWindowMs: TEN_SEC_MS,
    ipMax: 30,
    ipWindowMs: TEN_SEC_MS,
    action: 'reveal',
  });
}

export async function limitNewRound(participantId, roomId, ip) {
  return limitDual({
    participantId,
    roomId,
    ip,
    participantMax: 10,
    participantWindowMs: TEN_SEC_MS,
    ipMax: 30,
    ipWindowMs: TEN_SEC_MS,
    action: 'new-round',
  });
}

export async function limitTopic(participantId, roomId, ip) {
  return limitDual({
    participantId,
    roomId,
    ip,
    participantMax: 10,
    participantWindowMs: TEN_SEC_MS,
    ipMax: 30,
    ipWindowMs: TEN_SEC_MS,
    action: 'topic',
  });
}

export function sendRateLimited(res, retryAfterSec) {
  const body = JSON.stringify({ error: 'Rate limit exceeded' });
  res.writeHead(429, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Retry-After': String(retryAfterSec),
  });
  res.end(body);
}
