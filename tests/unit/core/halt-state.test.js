import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

const rcTransport = () => ({
  sent: [],
  async send(req) {
    this.sent.push(req);
    if (req.payload && req.payload.method === 'rc') return { ok: true, status: 200, body: '{"a":1}', durationMs: 0 };
    return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
  },
  destroy() {},
});

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); });

describe('halt (guide § Halt: calls after halt are handled like calls before init)', () => {
  it('a call after halt records nothing, with a warning', async () => {
    const lines = [];
    const client = createTestClient({ logger: (message, level) => lines.push([level, message]) }).use(events());
    await client.ready;
    client.halt();
    client.events.track({ key: 'after_halt' });
    client.events.flush();
    expect(client.snapshotQueues().eq).toEqual([]);
    expect(client.snapshotQueues().rq).toEqual([]);
    expect(lines.some(([level, message]) => level === 'warn' && /halted/.test(message))).toBe(true);
  });

  it('a download after halt does not go out', async () => {
    const transport = rcTransport();
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.ready;
    client.halt();
    const outcome = await client.remoteConfig.downloadAllKeys();
    expect(outcome.requestResult).toBe('Error');
    expect(transport.sent.filter((r) => r.payload.method === 'rc')).toEqual([]);
  });
});

describe('halt clears the in-memory state (guide § Halt)', () => {
  it('consent, running views, global segmentations, breadcrumbs, pending profile changes and callbacks are gone after resume', async () => {
    const transport = rcTransport();
    const storage = memoryStorage();
    const client = createTestClient({ requireConsent: true, transport, storage })
      .use(events()).use(views()).use(crashes()).use(users()).use(remoteConfig());
    await client.ready;
    client.giveConsent('all');
    const viewId = client.views.start('Home');
    client.views.setGlobalViewSegmentation({ plan: 'gold' });
    client.crashes.enableCrashReporting({ build: '7' });
    client.crashes.addBreadcrumb('before halt');
    client.users.inc('score');
    const callback = vi.fn();
    client.remoteConfig.registerDownloadCallback(callback);

    client.halt();
    client.resume();

    expect(client.getConsent()).toEqual([]);
    client.giveConsent('all');
    client.views.stopViewWithID(viewId);
    expect(client.snapshotQueues().eq.filter((e) => e.key === '[CLY]_view' && e.dur !== undefined)).toEqual([]);
    client.views.start('Next');
    const start = client.snapshotQueues().eq.find((e) => e.key === '[CLY]_view');
    expect(start.segmentation.plan).toBeUndefined();
    client.crashes.recordHandledException(new Error('after'));
    const crash = client.snapshotQueues().rq.map((r) => r.payload.crash).find(Boolean);
    expect(crash._logs).toBeUndefined();
    expect(crash._custom).toBeUndefined();
    await client.users.save();
    expect(client.snapshotQueues().rq.filter((r) => r.payload.user_details)).toEqual([]);
    await client.remoteConfig.downloadAllKeys();
    expect(callback).not.toHaveBeenCalled();
  });

  it('the health check counters start again from zero', async () => {
    const storage = memoryStorage();
    const client = createTestClient({ storage }).use(events());
    await client.ready;
    client.events.track({ key: 'odd', count: 0.5 });
    client.halt();
    await vi.advanceTimersByTimeAsync(0);
    client.resume();
    client._persistQueuesNow();
    await vi.advanceTimersByTimeAsync(0);
    const stored = JSON.parse(await storage.get('countly:TEST_KEY:healthCheck'));
    expect(stored.LC.w750).toBeUndefined();
  });
});
