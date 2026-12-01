import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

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

// The web salt form must hash the
// alphabetically-sorted, encodeURIComponent-encoded wire string AND send that
// exact string. force_post:false forces a GET so the query string is the
// observable wire; a space in the event key proves %20 (not +) encoding.
describe('saltFormat web hashes the sorted wire string and sends it verbatim', () => {
  it('default (web) salted request attaches the exact sorted canonical wire string, sent as POST', async () => {
    const client = createTestClient({ salt: 'salt', forcePost: false }).use(events());
    await client.flush();
    client.events.track({ key: 'evt space', segmentation: { city: 'New York' } });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const req = sent[0];

    // checksum256 stays on the payload object (tests_salt asserts payload.checksum256).
    expect(req.payload.checksum256).toMatch(/^[A-F0-9]{64}$/);

    // The wire string is the EXACT legacy-recomputed canonical + trailing checksum.
    expect(req.wire).toBe(await legacyWebWire(req.payload, 'salt'));

    // The body carries that exact wire string (not a URLSearchParams
    // re-encode): a space must be %20, never +.
    expect(req.method).toBe('POST');
    expect(req.wire).toContain('%20');
    expect(req.wire).not.toMatch(/\+/);

    // checksum256 is pinned LAST despite alphabetical sort of every other key.
    expect(req.wire.indexOf('&checksum256=')).toBe(req.wire.length - ('&checksum256='.length + 64));

    // Keys before the checksum are alphabetically sorted.
    const beforeChecksum = req.wire.slice(0, req.wire.indexOf('&checksum256='));
    const keyOrder = beforeChecksum.split('&').map((kv) => kv.split('=')[0]);
    const sortedCopy = [...keyOrder].sort();
    expect(keyOrder).toEqual(sortedCopy);
  });

  it('web salted POST puts the exact wire string in the body (force_post)', async () => {
    const client = createTestClient({ salt: 'salt', forcePost: true }).use(events());
    await client.flush();
    client.events.track({ key: 'evt space' });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe('POST');
    expect(sent[0].wire).toBe(await legacyWebWire(sent[0].payload, 'salt'));
    expect(sent[0].wire).toContain('%20');
  });

  it("saltFormat:'nodejs' is not a supported form: warns and signs with the web form", async () => {
    const logs = [];
    const client = createTestClient({
      salt: 'salt', saltFormat: 'nodejs', forcePost: false,
      logger: (message, level) => logs.push({ level, message }),
    }).use(events());
    await client.flush();
    client.events.track({ key: 'evt space' });
    await client.flush();

    expect(logs).toContainEqual({ level: 'warn', message: "invalid saltFormat:[nodejs]; falling back to 'web'" });
    expect(client.config.saltFormat).toBe('web');
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.checksum256).toMatch(/^[A-F0-9]{64}$/);
    expect(sent[0].wire).toBe(await legacyWebWire(sent[0].payload, 'salt'));
  });

  it('saltFormat:json keeps the JSON canonical (UPPERCASE) and attaches NO wire', async () => {
    const client = createTestClient({ salt: 'salt', saltFormat: 'json', forcePost: false }).use(events());
    await client.flush();
    client.events.track({ key: 'evt' });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.checksum256).toMatch(/^[A-F0-9]{64}$/);
    expect(sent[0].wire).toBeUndefined();
  });

  it('no salt → no checksum256 and no wire', async () => {
    const client = createTestClient({ forcePost: false }).use(events());
    await client.flush();
    client.events.track({ key: 'evt' });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).not.toHaveProperty('checksum256');
    expect(sent[0].wire).toBeUndefined();
  });
});
