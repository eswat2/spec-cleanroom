const Redis = require('ioredis');
const { execSync, spawn } = require('child_process');

let sharedRedis = null;

function ensureRedisRunning() {
  try {
    execSync('redis-cli ping', { stdio: 'ignore' });
  } catch (e) {
    console.log('Redis server not responding, attempting to start redis-server...');
    try {
      const proc = spawn('redis-server', [], { detached: true, stdio: 'ignore' });
      proc.unref();
      const start = Date.now();
      while (Date.now() - start < 1000) {}
    } catch (err) {
      console.error('Could not auto-start redis-server:', err);
    }
  }
}

function getRedisClient() {
  if (!sharedRedis) {
    ensureRedisRunning();
    const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
    sharedRedis = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false
    });
  }
  return sharedRedis;
}

function createNewRedisClient() {
  ensureRedisRunning();
  const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false
  });
}

const UPDATE_ROOM_LUA = `
local current = redis.call('GET', KEYS[1])
if current == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2], 'EX', 14400)
  redis.call('PUBLISH', KEYS[2], ARGV[2])
  return 1
else
  return 0
end
`;

async function createRoomAtomic(redis, roomId, roomData) {
  const key = `room:${roomId}`;
  const rawData = JSON.stringify(roomData);
  const res = await redis.set(key, rawData, 'NX', 'EX', 14400);
  return res === 'OK';
}

async function getRawRoomState(redis, roomId) {
  const key = `room:${roomId}`;
  return await redis.get(key);
}

async function updateRoomState(redis, roomId, mutateFn) {
  const key = `room:${roomId}`;
  const streamChannel = `room:${roomId}:stream`;

  for (let attempt = 0; attempt < 10; attempt++) {
    const rawState = await redis.get(key);
    if (!rawState) {
      return { error: 'Room not found', status: 404 };
    }

    let state;
    try {
      state = JSON.parse(rawState);
    } catch (e) {
      return { error: 'Corrupt room state', status: 500 };
    }

    const mutationResult = await mutateFn(state);
    if (mutationResult && mutationResult.error) {
      return mutationResult;
    }
    if (mutationResult && mutationResult.isNoOp) {
      return { ok: true, isNoOp: true, state };
    }

    state.updatedAt = Date.now();
    const newRawState = JSON.stringify(state);

    const result = await redis.eval(UPDATE_ROOM_LUA, 2, key, streamChannel, rawState, newRawState);

    if (result === 1) {
      return { ok: true, isNoOp: false, state };
    }

    const backoffMs = Math.floor(Math.random() * 20) + 10 * (attempt + 1);
    await new Promise((r) => setTimeout(r, backoffMs));
  }

  throw new Error(`CONCURRENCY_EXHAUSTED: Failed to update room ${roomId} state after 10 retries`);
}

async function clearRateLimits(redis) {
  const client = redis || getRedisClient();
  const keys = await client.keys('rl:*');
  if (keys.length > 0) {
    await client.del(...keys);
  }
}

async function closeRedisConnections() {
  if (sharedRedis) {
    try {
      await sharedRedis.quit();
    } catch (e) {}
    sharedRedis = null;
  }
}

module.exports = {
  getRedisClient,
  createNewRedisClient,
  createRoomAtomic,
  getRawRoomState,
  updateRoomState,
  clearRateLimits,
  closeRedisConnections
};
