import { randomUUID } from 'node:crypto';
import {
  compareAndSet,
  getRaw,
  publishRoomUpdate,
  roomKey,
  ROOM_TTL_MS,
  setIfAbsent,
} from './redis.js';
import { generateRoomId } from './words.js';

export const DEFAULT_DECK = [1, 2, 3, 5, 8, 13, 21, '♠', '?'];

const MAX_WRITE_ATTEMPTS = 10;

export function createEmptyRoom(id, firstParticipantId, firstName) {
  return {
    id,
    topic: '',
    deck: [...DEFAULT_DECK],
    revealed: false,
    participants: {
      [firstParticipantId]: { name: firstName, vote: null },
    },
    updatedAt: Date.now(),
  };
}

export function parseRoom(raw) {
  if (raw == null) return null;
  return JSON.parse(raw);
}

export async function getRoom(roomId) {
  const raw = await getRaw(roomKey(roomId));
  return parseRoom(raw);
}

export async function getRoomRaw(roomId) {
  return getRaw(roomKey(roomId));
}

/**
 * Create a room with atomic create-if-absent for the generated id (§6.1).
 * Retries a handful of times on collision, then uses the last id anyway
 * (still via conditional write — if that fails, try once more with a new id).
 */
export async function createRoom(trimmedName) {
  const participantId = randomUUID();
  let lastError = null;

  for (let attempt = 0; attempt < 5; attempt++) {
    const id = generateRoomId();
    const room = createEmptyRoom(id, participantId, trimmedName);
    const raw = JSON.stringify(room);
    const ok = await setIfAbsent(roomKey(id), raw, ROOM_TTL_MS);
    if (ok) {
      return { room, participantId };
    }
    lastError = new Error('collision');
  }

  // Final attempt: still atomic; if collision, generate one more id
  for (let extra = 0; extra < 3; extra++) {
    const id = generateRoomId();
    const room = createEmptyRoom(id, participantId, trimmedName);
    const raw = JSON.stringify(room);
    const ok = await setIfAbsent(roomKey(id), raw, ROOM_TTL_MS);
    if (ok) {
      return { room, participantId };
    }
  }

  throw lastError || new Error('Failed to allocate room id');
}

/**
 * Optimistic concurrency loop (§7):
 * read → apply → conditional write → publish only on success.
 * Returns { ok, room?, notFound?, noOp? }.
 *
 * mutator(room) may return { noOp: true } to skip write/broadcast/TTL.
 * mutator throws with code 'NOT_FOUND' for ambiguous 404 cases that need
 * participant checks, or returns null room for room-not-found.
 */
export async function mutateRoom(roomId, mutator) {
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    const expectedRaw = await getRoomRaw(roomId);
    if (expectedRaw == null) {
      return { ok: false, notFound: true };
    }

    let room;
    try {
      room = JSON.parse(expectedRaw);
    } catch {
      return { ok: false, notFound: true };
    }

    let result;
    try {
      result = mutator(room);
    } catch (err) {
      if (err && err.code === 'NOT_FOUND') {
        return { ok: false, notFound: true };
      }
      throw err;
    }

    if (result && result.noOp) {
      return { ok: true, noOp: true, room };
    }

    room.updatedAt = Date.now();
    const newRaw = JSON.stringify(room);
    const written = await compareAndSet(roomKey(roomId), expectedRaw, newRaw, ROOM_TTL_MS);

    if (written) {
      await publishRoomUpdate(roomId, newRaw);
      return { ok: true, room, noOp: false };
    }

    // Jittered backoff that grows with attempt count (§7.4)
    const base = 5 + attempt * 8;
    const jitter = Math.floor(Math.random() * (10 + attempt * 5));
    await sleep(base + jitter);
  }

  const err = new Error('Optimistic concurrency retries exhausted');
  err.code = 'CONTENTION';
  throw err;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function mintParticipantId() {
  return randomUUID();
}

/** Normalize and validate a display name per §4 create/join rules. */
export function validateName(name) {
  if (name === undefined || name === null || typeof name !== 'string') {
    return { ok: false, error: 'name is required' };
  }
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'name is required' };
  }
  return { ok: true, value: trimmed.slice(0, 40) };
}

export function requireParticipantId(body) {
  if (
    !body ||
    body.participantId === undefined ||
    body.participantId === null ||
    body.participantId === ''
  ) {
    return { ok: false, error: 'participantId is required' };
  }
  return { ok: true, value: body.participantId };
}
