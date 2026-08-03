import { Redis } from 'ioredis';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

export const redisClient = new Redis(REDIS_URL, {
  maxRetriesPerRequest: null,
});

// Pub/Sub requires a dedicated connection for subscribing
export function createSubscriberClient() {
  return new Redis(REDIS_URL, {
    maxRetriesPerRequest: null,
  });
}

const CONDITIONAL_WRITE_LUA = `
local current = redis.call('GET', KEYS[1])
if current == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[3]))
  return 1
else
  return 0
end
`;

const RATE_LIMIT_LUA = `
local current = tonumber(redis.call('GET', KEYS[1]) or "0")
if current >= tonumber(ARGV[2]) then
  local ttl = redis.call('TTL', KEYS[1])
  if ttl < 0 then ttl = tonumber(ARGV[1]) end
  return {0, ttl}
end
current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then ttl = tonumber(ARGV[1]) end
return {1, ttl}
`;

/**
 * Perform atomic conditional write with optimistic concurrency retry loop (§7)
 */
export async function mutateBoardAtomic(boardId, mutateFn) {
  const key = `board:${boardId}`;
  const maxAttempts = 10;
  
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const currentRaw = await redisClient.get(key);
    if (!currentRaw) {
      return { status: 404, error: "Board not found" };
    }
    
    let currentBoard;
    try {
      currentBoard = JSON.parse(currentRaw);
    } catch (e) {
      return { status: 404, error: "Invalid board state" };
    }

    const result = mutateFn(currentBoard);
    if (result.error) {
      // Abort attempt: return 404/error without retry, write, or broadcast
      return { status: result.status || 404, error: result.error };
    }

    // Bump updatedAt
    result.newBoard.updatedAt = Date.now();
    const newRaw = JSON.stringify(result.newBoard);

    // Atomic compare-and-set
    const writeOk = await redisClient.eval(
      CONDITIONAL_WRITE_LUA,
      1,
      key,
      currentRaw,
      newRaw,
      14400 // 4 hours TTL
    );

    if (writeOk === 1) {
      // Only on successful conditional write, publish to real-time subscribers
      await redisClient.publish(`board:${boardId}:events`, newRaw);
      return { status: result.successStatus || 200, data: result.newBoard, response: result.response };
    }

    // Conflict: backoff and retry
    const backoff = 5 * attempt + Math.floor(Math.random() * 10);
    await new Promise(resolve => setTimeout(resolve, backoff));
  }

  throw new Error(`Concurrency retry cap reached for board ${boardId}`);
}

/**
 * Check rate limit for a single key
 */
export async function checkRateLimit(key, windowSeconds, threshold) {
  const res = await redisClient.eval(
    RATE_LIMIT_LUA,
    1,
    key,
    windowSeconds,
    threshold
  );
  const allowed = res[0] === 1;
  const ttl = res[1] > 0 ? res[1] : windowSeconds;
  return { allowed, ttl };
}

/**
 * Evaluate rate limits sequentially. Stops at the first failure.
 */
export async function evaluateRateLimits(limits) {
  for (const lim of limits) {
    const { allowed, ttl } = await checkRateLimit(lim.key, lim.windowSeconds, lim.threshold);
    if (!allowed) {
      return { allowed: false, ttl };
    }
  }
  return { allowed: true, ttl: 0 };
}
