import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { bulk } from '../../../src/plugins/bulk/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('bulk plugin', () => {
  it('batch({deviceId}).events.track + flush stamps batch deviceId on /i', async () => {
    const client = createTestClient().use(bulk());
    await client.flush();
    const batch = client.bulk.batch({ deviceId: 'u1' });
    batch.events.track({ key: 'a' });
    await batch.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/i',
      payload: expect.objectContaining({
        app_key:   'TEST_KEY',
        device_id: 'u1',
        events:    [expect.objectContaining({ key: 'a', count: 1 })],
      }),
    });
    // sanity: not the client's auto-generated device id
    expect(sent[0].payload.device_id).not.toBe(client.deviceId);
  });

  it('multiple ops in one batch -> multiple /i requests, all with batch deviceId', async () => {
    const client = createTestClient().use(bulk());
    await client.flush();
    const batch = client.bulk.batch({ deviceId: 'u-multi' });
    batch.events.track({ key: 'a' });
    batch.events.track({ key: 'b' });
    batch.sessions.begin();
    batch.users.set({ name: 'X' });
    await batch.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(4);
    for (const r of sent) {
      expect(r.url).toBe('https://test.count.ly/i');
      expect(r.payload.device_id).toBe('u-multi');
    }
    // verify each op type is present
    const keys = sent.map(r => Object.keys(r.payload));
    expect(keys.some(k => k.includes('events'))).toBe(true);
    expect(keys.some(k => k.includes('begin_session'))).toBe(true);
    expect(keys.some(k => k.includes('user_details'))).toBe(true);
  });

  it('autoFlush({threshold:2}) flushes automatically after threshold reached', async () => {
    const client = createTestClient().use(bulk());
    await client.flush();
    const auto = client.bulk.autoFlush({ deviceId: 'auto-u', threshold: 2, intervalMs: 100_000 });
    auto.events.track({ key: 'a' });          // 1 — not yet at threshold
    auto.events.track({ key: 'b' });          // 2 — should trigger auto-flush
    // Wait for the auto-flush microtask chain (it calls client.flush() which awaits ready)
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(2);
    for (const r of sent) expect(r.payload.device_id).toBe('auto-u');
    expect(sent.map(r => r.payload.events[0].key)).toEqual(['a', 'b']);
    auto.stop();
  });

  // Batch.request mirrors legacy CountlyBulk.add_request.
  it('batch.request(fields) queues an arbitrary /i envelope with batch deviceId', async () => {
    const client = createTestClient().use(bulk());
    await client.flush();
    const batch = client.bulk.batch({ deviceId: 'u-raw' });
    batch.request({ begin_session: 1, metrics: { _os: 'Linux' } });
    expect(batch.buffered).toHaveLength(1);
    await batch.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/i',
      payload: expect.objectContaining({
        device_id:     'u-raw',
        begin_session: 1,
        metrics:       { _os: 'Linux' },
      }),
    });
  });

  it('batch.request(null|undefined|non-object) is a silent no-op', async () => {
    const client = createTestClient().use(bulk());
    await client.flush();
    const batch = client.bulk.batch({ deviceId: 'u' });
    expect(() => batch.request(null)).not.toThrow();
    expect(() => batch.request(undefined)).not.toThrow();
    expect(() => batch.request('not-an-object')).not.toThrow();
    expect(batch.buffered).toHaveLength(0);
  });

  // Batch.crashes.report mirrors legacy
  // CountlyBulkUser.report_crash.
  it('batch.crashes.report ships a crash with batch deviceId', async () => {
    const client = createTestClient().use(bulk());
    await client.flush();
    const batch = client.bulk.batch({ deviceId: 'u-crash' });
    const err = new Error('bulk boom');
    batch.crashes.report(err);
    await batch.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/i',
      payload: expect.objectContaining({
        device_id: 'u-crash',
        crash:     expect.objectContaining({
          _name:       'bulk boom',
          _javascript: true,
          _nonfatal:   false,
        }),
      }),
    });
    expect(typeof sent[0].payload.crash._error).toBe('string');
  });

  it('batch.crashes.report honours opts.nonfatal:true and segments', async () => {
    const client = createTestClient().use(bulk());
    await client.flush();
    const batch = client.bulk.batch({ deviceId: 'u-crash' });
    batch.crashes.report(new Error('handled'), { ctx: 'unit' }, { nonfatal: true });
    await batch.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.crash._nonfatal).toBe(true);
    expect(sent[0].payload.crash._custom).toEqual({ ctx: 'unit' });
  });

  it('batch.crashes.report no-ops on null/undefined error', async () => {
    const client = createTestClient().use(bulk());
    await client.flush();
    const batch = client.bulk.batch({ deviceId: 'u' });
    batch.crashes.report(null);
    batch.crashes.report(undefined);
    expect(batch.buffered).toHaveLength(0);
  });

  it('batch.users.set emits /i with user_details and batch deviceId', async () => {
    const client = createTestClient().use(bulk());
    await client.flush();
    const batch = client.bulk.batch({ deviceId: 'u1' });
    batch.users.set({ name: 'X' });
    await batch.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/i',
      payload: expect.objectContaining({
        device_id:    'u1',
        user_details: { name: 'X' },
      }),
    });
  });

  it('marks the device ID of a batch as given by the developer, whatever the ID of the client is', async () => {
    const client = createTestClient({ deviceId: undefined }).use(bulk());
    await client.ready;
    const batch = client.bulk.batch({ deviceId: 'user-1' });
    batch.events.track({ key: 'login' });
    batch.request({ custom: 1 });
    await batch.flush();
    const sent = inspectRequests(client.config.transport).sent.filter((request) => request.payload.device_id === 'user-1');
    expect(sent.map((request) => request.payload.t)).toEqual([0, 0]);
  });
});
