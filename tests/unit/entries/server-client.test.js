// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as root from '../../../src/entries/browser.js';

const { createClient, DeviceIdType } = root;
const PLUGINS = [
  'sessions', 'events', 'views', 'users', 'crashes', 'remoteConfig', 'abTesting', 'apm', 'feedback', 'starRating', 'attribution', 'utm',
  'location', 'metrics', 'clicks', 'heatmap', 'scrolls', 'forms', 'links', 'spaViews', 'orientation', 'content', 'connectionTest', 'webPush',
];
const config = { appKey: 'SERVER_KEY', url: 'https://try.count.ly' };

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the root import where a server renders the pages', () => {
  it('gives a client with every function that records, sends and stores nothing and starts no timer', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const forbidden = vi.fn(() => { throw new Error('not allowed while a module loads'); });
    vi.stubGlobal('crypto', { randomUUID: forbidden, getRandomValues: forbidden });
    const timers = [vi.spyOn(globalThis, 'setTimeout'), vi.spyOn(globalThis, 'setInterval')];
    const client = createClient(config);
    for (const name of PLUGINS) client.use(root[name]());
    await client.ready;
    client.sessions.begin();
    client.events.track({ key: 'purchase' });
    client.views.track('/home');
    client.users.set({ name: 'a' });
    client.users.save();
    client.crashes.enableCrashReporting();
    client.crashes.report(new Error('x'));
    client.links.track();
    client.forms.track();
    client.content.enterContentZone();
    await client.remoteConfig.fetch().catch(() => {});
    await client.webPush.enable().catch(() => {});
    await client.flush();
    expect(client.snapshotQueues()).toEqual({ eq: [], rq: [] });
    expect(fetch).not.toHaveBeenCalled();
    expect(timers.map((timer) => timer.mock.calls.length)).toEqual([0, 0]);
    expect(forbidden).not.toHaveBeenCalled();
  });

  it('has the device ID of the config, and none without one, so that a rendered link names no visitor', () => {
    const forbidden = vi.fn(() => { throw new Error('not allowed while a module loads'); });
    vi.stubGlobal('crypto', { randomUUID: forbidden, getRandomValues: forbidden });
    for (const options of [{}, { clearStoredID: true }, { offlineMode: true }, { deviceId: '' }]) {
      expect(createClient({ ...config, ...options }).use(root.events()).deviceId, JSON.stringify(options)).toBe('');
    }
    const client = createClient({ ...config, deviceId: 'user-1' });
    expect([client.deviceId, client.deviceIdType]).toEqual(['user-1', DeviceIdType.DEVELOPER_SUPPLIED]);
    expect(createClient({ ...config, deviceId: 42 }).deviceId).toBe('42');
  });

  it('gives a new client for every render, so that none stays in memory', () => {
    expect(createClient(config)).not.toBe(createClient(config));
  });

  it('gives a client that works when the code brings its own transport', async () => {
    const send = vi.fn(async () => ({ ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 }));
    const client = createClient({ ...config, transport: { send }, disableSBSUpdates: true, disableHealthCheck: true, manualSessionControl: true }).use(root.events());
    await client.ready;
    client.events.track({ key: 'purchase' });
    await client.flush();
    expect(send).toHaveBeenCalledTimes(1);
    await client.destroy();
  });
});
