import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { fakeTransport } from '../../../../src/testing/fake-transport.js';
import { events } from '../../../../src/plugins/events/index.js';
import { content } from '../../../../src/plugins/browser/content/index.js';

const GEO = { l: { x: 1, y: 2, w: 300, h: 100 }, p: { x: 3, y: 4, w: 100, h: 300 } };
const ok = () => ({ status: 200, body: { html: 'https://test.count.ly/c?cid=7', geo: GEO } }); // displays → pauses timer
const fail = () => ({ status: 500, body: '' });                                                 // no display → timer stays armed
const isContentReq = (r) => /\/o\/sdk\/content/.test(r.url);

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('content plugin — SBS control', () => {
  it('refreshContentZone re-enters by default (rcz unset → true)', async () => {
    const transport = fakeTransport({ responses: Array.from({ length: 4 }, fail) }); // fail → no iframe, no display

    const client = createTestClient({ transport }).use(events()).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);          // clear the 4s init gate → fetch #1 (displays, pauses timer)
    const before = transport.sent.filter(isContentReq).length;
    client.content.refreshContentZone();              // forces exit + re-enter after 1000ms → fetch #2
    await vi.advanceTimersByTimeAsync(1001);
    expect(transport.sent.filter(isContentReq).length).toBeGreaterThan(before);
  });

  it('refreshContentZone is a no-op when rcz=false', async () => {
    const transport = fakeTransport({ responses: Array.from({ length: 4 }, fail) }); // fail → no iframe, no display

    const client = createTestClient({ transport, behaviorSettings: { c: { rcz: false } } }).use(events()).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    const before = transport.sent.filter(isContentReq).length;
    client.content.refreshContentZone();              // gated → no exit, no re-enter
    await vi.advanceTimersByTimeAsync(5001);
    expect(transport.sent.filter(isContentReq).length).toBe(before);
  });

  it('uses the server czi (>14) for the refresh interval (not the 30s config default)', async () => {
    const transport = fakeTransport({ responses: Array.from({ length: 6 }, fail) }); // fail → timer never pauses
    const client = createTestClient({ transport, behaviorSettings: { c: { czi: 20 } } }).use(events()).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);          // gate cleared → fetch #1; interval armed at 20s
    const after1 = transport.sent.filter(isContentReq).length;
    await vi.advanceTimersByTimeAsync(19000);         // +19s (<20s): no tick yet (today's 30s default also wouldn't)
    expect(transport.sent.filter(isContentReq).length).toBe(after1);
    await vi.advanceTimersByTimeAsync(2000);          // crosses the 20s mark → fetch #2 (a 30s default would NOT fire)
    expect(transport.sent.filter(isContentReq).length).toBeGreaterThan(after1);
  });

  it('auto-enters the content zone at init when ecz is set', async () => {
    const transport = fakeTransport({ responses: [ok(), ok()] });
    const client = createTestClient({ transport, behaviorSettings: { c: { ecz: true } } }).use(events()).use(content());
    await client.ready;                               // ready chain runs the init-time ecz enter (client.ready is public)
    await vi.advanceTimersByTimeAsync(4001);          // 4s gate → content fetch + iframe
    expect(transport.sent.some(isContentReq)).toBe(true);
    expect(document.getElementById('cly-content-iframe')).not.toBeNull();
  });
});

// The content plugin bypassed consent entirely —
// with requireConsent on and no grant, the SBS ecz auto-enter still fired a
// device_id-stamped /o/sdk/content request. Content must be gated on the
// 'content' consent bucket (which already exists in CONSENT_FEATURES).
describe('content plugin — consent gating', () => {
  it('does NOT auto-enter/send when requireConsent is on and content consent is not granted', async () => {
    const transport = fakeTransport({ responses: [ok(), ok()] });
    const client = createTestClient({ transport, requireConsent: true, behaviorSettings: { c: { ecz: true } } })
      .use(events()).use(content());
    await client.ready;
    await vi.advanceTimersByTimeAsync(4001);
    expect(transport.sent.some(isContentReq)).toBe(false);
    expect(document.getElementById('cly-content-iframe')).toBeNull();
  });

  it('DOES auto-enter/send when content consent is granted at init', async () => {
    const transport = fakeTransport({ responses: [ok(), ok()] });
    const client = createTestClient({ transport, requireConsent: true, consent: ['content'], behaviorSettings: { c: { ecz: true } } })
      .use(events()).use(content());
    await client.ready;
    await vi.advanceTimersByTimeAsync(4001);
    expect(transport.sent.some(isContentReq)).toBe(true);
  });

  it('exits the content zone (stops periodic sends) when content consent is revoked', async () => {
    const transport = fakeTransport({ responses: Array.from({ length: 8 }, fail) }); // fail → timer keeps ticking
    const client = createTestClient({ transport, requireConsent: true, consent: ['content'], behaviorSettings: { c: { ecz: true, czi: 20 } } })
      .use(events()).use(content());
    await client.ready;
    await vi.advanceTimersByTimeAsync(4001);          // enter → fetch #1, interval armed at 20s
    client.removeConsent('content');                  // revoke → must exit + stop timer
    const after = transport.sent.filter(isContentReq).length;
    await vi.advanceTimersByTimeAsync(60000);         // 3 intervals would elapse
    expect(transport.sent.filter(isContentReq).length).toBe(after);
  });
});
