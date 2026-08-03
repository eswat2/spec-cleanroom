import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getClientIp } from '../src/utils/ip.js';

describe('Client IP extraction predicate (§9)', () => {
  it('extracts first entry from x-forwarded-for header trimmed', () => {
    const req = {
      headers: {
        'x-forwarded-for': ' 203.0.113.195 , 70.41.3.18, 150.172.238.178 '
      }
    };
    assert.equal(getClientIp(req), '203.0.113.195');
  });

  it('falls back to socket.remoteAddress if x-forwarded-for is missing', () => {
    const req = {
      headers: {},
      socket: { remoteAddress: '192.168.1.50' }
    };
    assert.equal(getClientIp(req), '192.168.1.50');
  });

  it('falls back to connection.remoteAddress if socket is missing', () => {
    const req = {
      headers: {},
      connection: { remoteAddress: '10.0.0.1' }
    };
    assert.equal(getClientIp(req), '10.0.0.1');
  });

  it('falls back to "unknown" if no IP information is available', () => {
    const req = { headers: {} };
    assert.equal(getClientIp(req), 'unknown');
  });
});
