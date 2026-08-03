import { createClient } from 'redis';

const ROOM_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
const ROOM_KEY_PREFIX = 'room:';
const PUBSUB_CHANNEL_PREFIX = 'room-events:';

let clientPromise = null;

/**
 * Shared Redis client for request handlers (KV + scripts).
 * Separate connections are used for pub/sub subscriptions (§2.3, §5).
 */
export function getRedisUrl() {
  return process.env.REDIS_URL || 'redis://127.0.0.1:6379';
}

export async function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const client = createClient({ url: getRedisUrl() });
      client.on('error', (err) => {
        console.error('[redis]', err.message);
      });
      await client.connect();
      return client;
    })();
  }
  return clientPromise;
}

/** Create a dedicated client (for SSE pub/sub, which needs its own connection). */
export async function createDedicatedClient() {
  const client = createClient({ url: getRedisUrl() });
  client.on('error', (err) => {
    console.error('[redis-dedicated]', err.message);
  });
  await client.connect();
  return client;
}

export function roomKey(roomId) {
  return `${ROOM_KEY_PREFIX}${roomId}`;
}

export function roomChannel(roomId) {
  return `${PUBSUB_CHANNEL_PREFIX}${roomId}`;
}

export { ROOM_TTL_MS };

/**
 * Atomic conditional write: replace key only if current value is still
 * byte-identical to `expectedRaw` (or key is absent when expectedRaw is null).
 * Returns true if write succeeded.
 *
 * Implemented as a server-side Lua script so atomicity holds even when the
 * app shares one Redis connection across concurrent requests (§7).
 */
const COMPARE_AND_SET_LUA = `
local current = redis.call('GET', KEYS[1])
if current == false then
  current = nil
end
local expected = ARGV[1]
if expected == '' then
  expected = nil
end
if current == expected then
  redis.call('SET', KEYS[1], ARGV[2], 'PX', tonumber(ARGV[3]))
  return 1
end
return 0
`;

/**
 * Atomic create-if-absent: write only if key does not exist.
 * Returns true if write succeeded.
 */
const SET_IF_ABSENT_LUA = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  redis.call('SET', KEYS[1], ARGV[1], 'PX', tonumber(ARGV[2]))
  return 1
end
return 0
`;

export async function compareAndSet(key, expectedRaw, newRaw, ttlMs = ROOM_TTL_MS) {
  const client = await getClient();
  // Encode "absent" as empty string for the script (we never store empty room JSON)
  const expectedArg = expectedRaw === null || expectedRaw === undefined ? '' : expectedRaw;
  const result = await client.eval(COMPARE_AND_SET_LUA, {
    keys: [key],
    arguments: [expectedArg, newRaw, String(ttlMs)],
  });
  return result === 1;
}

export async function setIfAbsent(key, raw, ttlMs = ROOM_TTL_MS) {
  const client = await getClient();
  const result = await client.eval(SET_IF_ABSENT_LUA, {
    keys: [key],
    arguments: [raw, String(ttlMs)],
  });
  return result === 1;
}

export async function getRaw(key) {
  const client = await getClient();
  return client.get(key);
}

export async function publishRoomUpdate(roomId, roomJson) {
  const client = await getClient();
  await client.publish(roomChannel(roomId), roomJson);
}

/**
 * Fixed-window rate limit: increment-and-check; set expiry only on first
 * request in the window (§9).
 * Returns { allowed: boolean, retryAfterSec?: number }.
 */
const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call('PTTL', KEYS[1])
if count > tonumber(ARGV[2]) then
  return {0, ttl}
end
return {1, ttl}
`;

export async function checkRateLimit(key, maxCount, windowMs) {
  const client = await getClient();
  const result = await client.eval(RATE_LIMIT_LUA, {
    keys: [key],
    arguments: [String(windowMs), String(maxCount)],
  });
  const allowed = Number(result[0]) === 1;
  const ttlMs = Number(result[1]);
  if (allowed) {
    return { allowed: true };
  }
  const retryAfterSec = Math.max(1, Math.ceil(ttlMs / 1000));
  return { allowed: false, retryAfterSec };
}

/** Test helper: flush keys matching a prefix (or use FLUSHDB carefully in tests). */
export async function disconnectClient() {
  if (clientPromise) {
    try {
      const client = await clientPromise;
      await client.quit();
    } catch {
      // ignore
    }
    clientPromise = null;
  }
}
