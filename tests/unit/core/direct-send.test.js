import { describe, it, expect } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { optOut } from '../../../src/legacy/opt-out.js';

const tap = () => ({
  name: 'tap',
  consentFeatures: ['feedback'],
  install(client, ctx) {
    return {
      gate: (spec) => ctx.direct.gate(spec),
      send: (spec) => ctx.direct.send(spec),
      rawSend: (req) => client.config.transport.send(req),
    };
  },
});

const spec = { path: '/o/sdk', payload: { method: 'x' }, functionName: 'tap_send', consentFeature: 'feedback' };

describe('direct-send gate reasons', () => {
  it('is open for a plain client', async () => {
    const client = createTestClient().use(tap());
    await client.ready;
    expect(client.tap.gate(spec)).toBeNull();
  });

  it('reports ignore-visitor, then opt-out, ahead of every other reason', async () => {
    const bot = createTestClient({ ignoreVisitor: true, requireConsent: true }).use(tap());
    await bot.ready;
    expect(bot.tap.gate(spec)).toBe('ignore-visitor');
    const client = createTestClient({ requireConsent: true }).use(optOut()).use(tap());
    await client.ready;
    client.optOut();
    expect(client.tap.gate(spec)).toBe('opt-out');
  });

  it('reports consent when the feature is not granted', async () => {
    const client = createTestClient({ requireConsent: true }).use(tap());
    await client.ready;
    expect(client.tap.gate(spec)).toBe('consent');
    client.giveConsent('feedback');
    expect(client.tap.gate(spec)).toBeNull();
  });

  it('reports offline in temporary-id mode unless allowOffline is set', async () => {
    const client = createTestClient({ offlineMode: true }).use(tap());
    await client.ready;
    expect(client.tap.gate(spec)).toBe('offline');
    expect(client.tap.gate({ ...spec, allowOffline: true })).toBeNull();
  });

  it('reports tracking only when the caller opts into the server tracking switch', async () => {
    const client = createTestClient({ behaviorSettings: { c: { tracking: false } } }).use(tap());
    await client.ready;
    expect(client.tap.gate(spec)).toBeNull();
    expect(client.tap.gate({ ...spec, requireTracking: true })).toBe('tracking');
  });
});

describe('direct-send send()', () => {
  it('composes the live server url, sends POST even with forcePost off and tags the functionName', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, forcePost: false }).use(tap());
    await client.ready;
    client.changeServerUrl('https://moved.count.ly');
    const result = await client.tap.send(spec);
    expect(result.status).toBe(200);
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]).toMatchObject({ url: 'https://moved.count.ly/o/sdk', method: 'POST', functionName: 'tap_send' });
    expect(transport.sent[0].payload.method).toBe('x');
  });

  it('posts when forcePost is on', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, forcePost: true }).use(tap());
    await client.ready;
    await client.tap.send(spec);
    expect(transport.sent[0].method).toBe('POST');
  });

  it('salts the payload and carries the exact wire string when a salt is configured', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, salt: 'pepper', forcePost: false }).use(tap());
    await client.ready;
    await client.tap.send(spec);
    const req = transport.sent[0];
    expect(req.payload.checksum256).toMatch(/^[A-F0-9]{64}$/);
    expect(req.wire.endsWith(`&checksum256=${req.payload.checksum256}`)).toBe(true);
  });

  it('returns { blocked } and never touches the transport when gated', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, requireConsent: true }).use(tap());
    await client.ready;
    const result = await client.tap.send(spec);
    expect(result).toEqual({ blocked: 'consent' });
    expect(transport.sent).toHaveLength(0);
  });
});

describe('transport backstop while tracking is blocked', () => {
  it('refuses a raw transport send with a blocked result', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport }).use(optOut()).use(tap());
    await client.ready;
    client.optOut();
    const result = await client.tap.rawSend({ url: 'https://test.count.ly/o/sdk', method: 'POST', payload: { method: 'x' } });
    expect(result).toMatchObject({ ok: false, status: 0, body: '', durationMs: 0, blockedByTrackingGate: true });
    expect(transport.sent).toHaveLength(0);
  });

  it('skips the health check and the server-config refetch while opted out', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, disableSBSUpdates: false, disableHealthCheck: false }).use(optOut()).use(tap());
    await client.ready;
    const before = inspectRequests(transport).sent.length;
    client.optOut();
    await client.sendHealthCheck();
    client.changeServerUrl('https://moved.count.ly');
    await Promise.resolve();
    expect(inspectRequests(transport).sent).toHaveLength(before);
  });
});
