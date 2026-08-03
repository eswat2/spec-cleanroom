const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
return { count, ttl }
`;

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

/**
 * Checks and consumes rate limit(s) in fixed order.
 * Stops on first limit exceeded without touching remaining limits.
 *
 * @param {object} redis - Redis client
 * @param {Array<{ key: string, limit: number, windowSeconds: number }>} limitsSpecs
 * @returns {Promise<{ allowed: boolean, retryAfter?: number }>}
 */
async function checkRateLimits(redis, limitsSpecs) {
  for (const spec of limitsSpecs) {
    const { key, limit, windowSeconds } = spec;
    const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
    const fullKey = `rl:${key}:${bucket}`;

    // Read current count before incrementing
    const currentStr = await redis.get(fullKey);
    const current = currentStr ? parseInt(currentStr, 10) : 0;

    if (current >= limit) {
      let ttl = await redis.ttl(fullKey);
      if (ttl < 1) ttl = windowSeconds;
      return { allowed: false, retryAfter: ttl };
    }

    // Increment counter
    const res = await redis.eval(RATE_LIMIT_LUA, 1, fullKey, windowSeconds);
    const count = res[0];
    let ttl = res[1];

    if (count > limit) {
      if (ttl < 1) ttl = windowSeconds;
      return { allowed: false, retryAfter: ttl };
    }
  }

  return { allowed: true };
}

module.exports = {
  getClientIp,
  checkRateLimits
};
