import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clientIp } from "../src/lib/client-ip.js";

describe("clientIp (§9)", () => {
  it("takes the first x-forwarded-for entry, trimmed", () => {
    assert.equal(
      clientIp({
        headers: { "x-forwarded-for": " 1.2.3.4 , 5.6.7.8" },
        socket: { remoteAddress: "9.9.9.9" },
      }),
      "1.2.3.4"
    );
  });

  it("ignores later x-forwarded-for hops", () => {
    assert.equal(
      clientIp({
        headers: { "x-forwarded-for": "10.0.0.1, 10.0.0.2, 10.0.0.3" },
      }),
      "10.0.0.1"
    );
  });

  it("falls back to socket remoteAddress when no x-forwarded-for", () => {
    assert.equal(
      clientIp({
        headers: {},
        socket: { remoteAddress: "192.168.1.50" },
      }),
      "192.168.1.50"
    );
  });

  it('falls back to "unknown" when neither is available', () => {
    assert.equal(clientIp({ headers: {} }), "unknown");
    assert.equal(clientIp({}), "unknown");
    assert.equal(clientIp(null), "unknown");
  });

  it("handles array-valued x-forwarded-for header", () => {
    assert.equal(
      clientIp({
        headers: { "x-forwarded-for": ["8.8.8.8, 1.1.1.1"] },
      }),
      "8.8.8.8"
    );
  });
});
