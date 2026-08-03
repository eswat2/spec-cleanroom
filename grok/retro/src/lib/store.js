import Redis from "ioredis";
import { randomUUID } from "node:crypto";

const BOARD_TTL_SECONDS = 4 * 60 * 60; // 4 hours (§6.2)
const CHANNEL_PREFIX = "board:";
const BOARD_KEY_PREFIX = "board:";
const SUB_COUNT_PREFIX = "board:subcount:";

/** @type {Redis | null} */
let shared = null;

export function getRedisUrl() {
  return process.env.REDIS_URL || "redis://127.0.0.1:6379";
}

/**
 * Shared Redis client for ordinary commands (not for blocking/subscribe).
 */
export function getRedis() {
  if (!shared) {
    shared = new Redis(getRedisUrl(), {
      maxRetriesPerRequest: 3,
      lazyConnect: false,
      enableReadyCheck: true,
    });
  }
  return shared;
}

export function boardKey(boardId) {
  return `${BOARD_KEY_PREFIX}${boardId}`;
}

export function boardChannel(boardId) {
  return `${CHANNEL_PREFIX}${boardId}`;
}

export function subCountKey(boardId) {
  return `${SUB_COUNT_PREFIX}${boardId}`;
}

/**
 * Read board raw string + parsed object. Returns null if missing/expired.
 * @returns {Promise<{ raw: string, board: object } | null>}
 */
export async function readBoard(boardId) {
  const redis = getRedis();
  const raw = await redis.get(boardKey(boardId));
  if (raw == null) return null;
  try {
    const board = JSON.parse(raw);
    return { raw, board };
  } catch {
    return null;
  }
}

/**
 * Atomic conditional write: set only if current value is still byte-identical
 * to expectedRaw. Refreshes TTL on success. Returns true if write applied.
 *
 * Implemented as a Lua script so it is atomic regardless of connection sharing (§7).
 */
const CONDITIONAL_SET_LUA = `
local key = KEYS[1]
local expected = ARGV[1]
local newval = ARGV[2]
local ttl = tonumber(ARGV[3])
local current = redis.call('GET', key)
if current == false then
  if expected == '' then
    redis.call('SET', key, newval, 'EX', ttl)
    return 1
  end
  return 0
end
if current == expected then
  redis.call('SET', key, newval, 'EX', ttl)
  return 1
end
return 0
`;

export async function conditionalWrite(boardId, expectedRaw, newBoard) {
  const redis = getRedis();
  const newRaw = JSON.stringify(newBoard);
  const result = await redis.eval(
    CONDITIONAL_SET_LUA,
    1,
    boardKey(boardId),
    expectedRaw ?? "",
    newRaw,
    String(BOARD_TTL_SECONDS)
  );
  return result === 1 || result === "1";
}

/**
 * Unconditional write used only for board creation (§6.1 — not required to be atomic with id check).
 */
export async function writeBoard(boardId, board) {
  const redis = getRedis();
  await redis.set(
    boardKey(boardId),
    JSON.stringify(board),
    "EX",
    BOARD_TTL_SECONDS
  );
}

/**
 * Publish full board state to subscribers of this board's channel.
 */
export async function publishBoard(boardId, board) {
  const redis = getRedis();
  await redis.publish(boardChannel(boardId), JSON.stringify(board));
}

/**
 * Create a dedicated Redis connection for pub/sub (subscribe blocks a connection).
 */
export function createSubscriber() {
  const sub = new Redis(getRedisUrl(), {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    // Don't auto-reconnect forever after intentional disconnect/tests
    retryStrategy: () => null,
  });
  return sub;
}

/**
 * Track subscriber count so tests can wait until a stream subscription is active (§5).
 */
export async function incrementSubCount(boardId) {
  const redis = getRedis();
  const key = subCountKey(boardId);
  const n = await redis.incr(key);
  // Keep count keys short-lived; streams are long-lived but count is diagnostic.
  await redis.expire(key, BOARD_TTL_SECONDS);
  return n;
}

export async function decrementSubCount(boardId) {
  const redis = getRedis();
  const key = subCountKey(boardId);
  const n = await redis.decr(key);
  if (n <= 0) {
    await redis.del(key);
    return 0;
  }
  return n;
}

export async function getSubCount(boardId) {
  const redis = getRedis();
  const n = await redis.get(subCountKey(boardId));
  return n == null ? 0 : parseInt(n, 10) || 0;
}

export function mintId() {
  return randomUUID();
}

export function nowMs() {
  return Date.now();
}

export { BOARD_TTL_SECONDS };

/**
 * Close shared connection (tests / shutdown).
 */
export async function closeRedis() {
  if (shared) {
    try {
      shared.disconnect();
    } catch {
      /* */
    }
    shared = null;
  }
}
