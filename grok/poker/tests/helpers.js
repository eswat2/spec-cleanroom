/**
 * Test helpers: start an in-process server against real Redis.
 * Each test file should use a unique key namespace via REDIS_URL if needed;
 * we use the same Redis and clean up room keys created during tests.
 */
import http from 'node:http';
import { once } from 'node:events';
import { createClient } from 'redis';

// Ensure handlers import a clean redis module state
process.env.NODE_ENV = 'test';

const { server } = await import('../server.js');
const { getClient, disconnectClient, roomKey } = await import('../lib/redis.js');

let baseUrl = null;
let listening = false;

export async function startServer() {
  if (!listening) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    listening = true;
  }
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
  return baseUrl;
}

export function getBaseUrl() {
  return baseUrl;
}

export async function stopServer() {
  if (listening) {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    listening = false;
  }
  await disconnectClient();
}

export async function jsonFetch(path, options = {}) {
  const url = `${baseUrl}${path}`;
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { res, data, headers: res.headers };
}

export async function createTestRoom(name = 'Alice') {
  const { res, data } = await jsonFetch('/api/rooms', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  if (res.status !== 201) {
    throw new Error(`create failed: ${res.status} ${JSON.stringify(data)}`);
  }
  return data; // { roomId, participantId }
}

export async function getRoom(roomId) {
  const { res, data } = await jsonFetch(`/api/rooms/${roomId}`);
  return { res, room: data?.room, data };
}

/** Read raw room from Redis for no-op / write-detection assertions. */
export async function getRoomRawFromStore(roomId) {
  const client = await getClient();
  return client.get(roomKey(roomId));
}

export async function getRoomUpdatedAt(roomId) {
  const raw = await getRoomRawFromStore(roomId);
  if (!raw) return null;
  return JSON.parse(raw).updatedAt;
}

/** Delete a room key (simulate expiry). */
export async function deleteRoom(roomId) {
  const client = await getClient();
  await client.del(roomKey(roomId));
}

/**
 * Consume SSE until `count` data events or timeout.
 * Connection setup resolves once headers arrive; a background pump fills
 * `events` for the life of the stream.
 */
export function openStream(roomId) {
  const url = `${baseUrl}/api/rooms/${encodeURIComponent(roomId)}/stream`;
  const controller = new AbortController();
  const events = [];
  let status = null;
  let initError = null;
  const waiters = new Set();

  function wake() {
    for (const fn of [...waiters]) fn();
  }

  let resolveConnected;
  const connected = new Promise((r) => {
    resolveConnected = r;
  });

  (async () => {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      status = res.status;
      if (!res.ok) {
        const text = await res.text();
        let data = null;
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
        initError = { ok: false, status: res.status, data, events: [] };
        resolveConnected();
        wake();
        return;
      }

      resolveConnected();

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n');
        buffer = parts.pop() || '';
        for (const line of parts) {
          if (line.startsWith('data: ')) {
            const payload = line.slice(6);
            try {
              events.push(JSON.parse(payload));
            } catch {
              events.push(payload);
            }
            wake();
          }
        }
      }
    } catch (err) {
      // AbortError is expected when tests close the stream
      if (err?.name !== 'AbortError') {
        initError = initError || {
          ok: false,
          status: status || 0,
          data: { error: String(err.message || err) },
          events: [],
        };
      }
      resolveConnected();
    } finally {
      wake();
    }
  })();

  async function collect(maxEvents, timeoutMs = 5000) {
    await connected;
    if (initError) {
      return { ...initError, events: [...events] };
    }

    const deadline = Date.now() + timeoutMs;
    while (events.length < maxEvents && Date.now() < deadline) {
      await new Promise((resolve) => {
        const remaining = Math.max(1, deadline - Date.now());
        const timer = setTimeout(() => {
          waiters.delete(onWake);
          resolve();
        }, remaining);
        const onWake = () => {
          clearTimeout(timer);
          waiters.delete(onWake);
          resolve();
        };
        waiters.add(onWake);
        if (events.length >= maxEvents) onWake();
      });
    }
    return { ok: true, status, events: [...events] };
  }

  function close() {
    controller.abort();
    wake();
  }

  return { collect, close };
}

/** Clear all rate-limit keys (test isolation). */
export async function clearRateLimits() {
  const client = await getClient();
  const keys = await client.keys('rl:*');
  if (keys.length) {
    await client.del(keys);
  }
}

/** Average of numeric votes only (mirrors §8.5 client logic for assertions). */
export function numericAverage(room) {
  const nums = [];
  for (const p of Object.values(room.participants || {})) {
    if (typeof p.vote === 'number' && Number.isFinite(p.vote)) {
      nums.push(p.vote);
    }
  }
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export { http };
