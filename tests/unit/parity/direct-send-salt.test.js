import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// Recompute legacy countly-sdk-js prepareParams: sorted
// keys, encodeURIComponent per value (objects JSON-stringified first), joined
// k=v&..., then SHA-256(data + salt) appended UPPERCASE as &checksum256=HEX.
async function legacyWebWire(payload, salt) {
  // eslint-disable-next-line no-unused-vars
  const { checksum256, ...rest } = payload;
  const keys = Object.keys(rest).sort();
  const data = keys
    .map((k) => {
      const v = rest[k];
      const str = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
      return `${k}=${encodeURIComponent(str)}`;
    })
    .join('&');
  const enc = new TextEncoder().encode(data + salt);
  const buf = await globalThis.crypto.subtle.digest('SHA-256', enc);
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `${data}&checksum256=${hex}`;
}

const rcRequests = (client) =>
  inspectRequests(client.config.transport).sent.filter(
    (r) => r.functionName === 'fetch_remote_config_explicit',
  );

// Legacy salts EVERY request via
// #makeNetworkRequest → prepareParams. Direct (non-queued) sends in the rewrite
// carried no checksum256; applySalt() now salts them. force_post:false makes
// the request a GET so the wire string is observable as the query.
describe('direct sends carry checksum256 + exact wire when salt is configured', () => {
  it('remote-config explicit fetch is salted (web form: UPPERCASE checksum + sorted wire)', async () => {
    const client = createTestClient({ salt: 'salt', forcePost: false }).use(remoteConfig());
    await client.ready;
    await client.flush();

    await client.remoteConfig.fetch();

    const sent = rcRequests(client);
    expect(sent).toHaveLength(1);
    const req = sent[0];
    expect(req.payload.method).toBe('rc');
    expect(req.payload.checksum256).toMatch(/^[A-F0-9]{64}$/);
    // The exact hashed string is what got sent on the wire.
    expect(req.wire).toBe(await legacyWebWire(req.payload, 'salt'));
    expect(req.method).toBe('POST');
    expect(req.wire.endsWith(`&checksum256=${req.payload.checksum256}`)).toBe(true);
  });

  it('remote-config explicit fetch carries NO checksum and NO wire when no salt configured (passthrough)', async () => {
    const client = createTestClient({ forcePost: false }).use(remoteConfig());
    await client.ready;
    await client.flush();

    await client.remoteConfig.fetch();

    const sent = rcRequests(client);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).not.toHaveProperty('checksum256');
    expect(sent[0].wire).toBeUndefined();
  });
});
