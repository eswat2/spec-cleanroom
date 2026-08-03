import { getRedis } from "./store.js";

/**
 * Fixed-window rate limiter (§9).
 * Increment-and-check; window expiry set only on that window's first request.
 *
 * @param {string} key - full rate-limit key
 * @param {number} limit - max requests in window
 * @param {number} windowSeconds
 * @returns {Promise<{ allowed: boolean, retryAfter: number }>}
 */
export async function checkRateLimit(key, limit, windowSeconds) {
  const redis = getRedis();
  const fullKey = `rl:${key}`;

  const count = await redis.incr(fullKey);
  if (count === 1) {
    await redis.expire(fullKey, windowSeconds);
  }

  if (count > limit) {
    let ttl = await redis.ttl(fullKey);
    // ttl can be -1 (no expiry yet, benign edge case) or -2 (gone)
    if (ttl < 0) ttl = windowSeconds;
    return { allowed: false, retryAfter: Math.max(1, ttl) };
  }

  return { allowed: true, retryAfter: 0 };
}

/**
 * Read current counter without incrementing (for tests / inspection).
 */
export async function getRateLimitCount(key) {
  const redis = getRedis();
  const n = await redis.get(`rl:${key}`);
  return n == null ? 0 : parseInt(n, 10) || 0;
}

/** Limit definitions from §9 */
export const LIMITS = {
  create: { ip: { limit: 10, window: 10 * 60 } },
  join: { ipBoard: { limit: 20, window: 10 * 60 } },
  addCard: {
    participant: { limit: 30, window: 10 },
    ip: { limit: 100, window: 10 },
  },
  deleteCard: {
    participant: { limit: 30, window: 10 },
    ip: { limit: 100, window: 10 },
  },
  reveal: {
    participant: { limit: 10, window: 10 },
    ip: { limit: 30, window: 10 },
  },
};

export function createKey(ip) {
  return `create:ip:${ip}`;
}

export function joinKey(ip, boardId) {
  return `join:ip:${ip}:board:${boardId}`;
}

export function addCardParticipantKey(participantId, boardId) {
  return `add:part:${participantId}:board:${boardId}`;
}

export function addCardIpKey(ip, boardId) {
  return `add:ip:${ip}:board:${boardId}`;
}

export function deleteCardParticipantKey(participantId, boardId) {
  return `del:part:${participantId}:board:${boardId}`;
}

export function deleteCardIpKey(ip, boardId) {
  return `del:ip:${ip}:board:${boardId}`;
}

export function revealParticipantKey(participantId, boardId) {
  return `rev:part:${participantId}:board:${boardId}`;
}

export function revealIpKey(ip, boardId) {
  return `rev:ip:${ip}:board:${boardId}`;
}
