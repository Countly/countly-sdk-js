import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { createClient as createBrowserClient } from '../../../src/entries/browser.js';

const KEY = 'countly:TEST_KEY:queue';
const OK = { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
const scripted = (answers = []) => {
  const sent = [];
  return {
    sent,
    async send(req) { sent.push(structuredClone(req)); return answers.length ? answers.shift() : OK; },
    destroy() {},
  };
};
const list = async (storage) => {
  const raw = await storage.get(KEY);
  return raw ? JSON.parse(raw) : null;
};
const custom = (list) => (list || []).map((env) => env.payload.custom_key);
const envelope = (id, deviceId = 'stored-user') => ({
  id, url: '/i', enqueuedAt: Date.now(),
  payload: { app_key: 'TEST_KEY', device_id: deviceId, custom_key: id, timestamp: Date.now() },
});
const tabClient = (cfg) => createTestClient({ storage: cfg.shared, tabStorage: cfg.tab, deviceId: 'stored-user', ...cfg });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); });

describe('requests of a browser tab (guide § SDK Storage and Requests, Request Queue Storage Format)', () => {
  it('while sending works, a tab keeps its requests in its own storage, not in the shared one', async () => {
    const shared = memoryStorage();
    const tab = memoryStorage();
    const client = tabClient({ shared, tab, testMode: true });
    await client.ready;
    client.addDirectRequest({ custom_key: 'r1' });
    await vi.advanceTimersByTimeAsync(200);
    expect(custom(await list(tab))).toEqual(['r1']);
    expect(custom(await list(shared))).toEqual([]);
  });

  it('requests left in the shared storage are adopted at start and sent, and the shared list is removed', async () => {
    const shared = memoryStorage();
    const tab = memoryStorage();
    await shared.set(KEY, JSON.stringify([envelope('left-1'), envelope('left-2')]));
    const transport = scripted();
    const client = tabClient({ shared, tab, transport });
    await client.ready;
    await client.flush();
    expect(transport.sent.map((r) => r.payload.custom_key).filter(Boolean)).toEqual(['left-1', 'left-2']);
    expect(await list(shared)).toBeNull();
  });

  it('leaving the page moves the tab\'s requests to the shared storage', async () => {
    const shared = memoryStorage();
    const tab = memoryStorage();
    const client = tabClient({ shared, tab, testMode: true });
    await client.ready;
    client.addDirectRequest({ custom_key: 'r1' });
    client._persistQueuesNow();
    await vi.advanceTimersByTimeAsync(10);
    expect(custom(await list(shared))).toEqual(['r1']);
    expect(custom(await list(tab))).toEqual([]);
    expect(client.snapshotQueues().rq).toEqual([]);
  });

  it('two tabs do not overwrite each other\'s requests', async () => {
    const shared = memoryStorage();
    const a = tabClient({ shared, tab: memoryStorage(), testMode: true });
    const b = tabClient({ shared, tab: memoryStorage(), testMode: true });
    await a.ready;
    await b.ready;
    a.addDirectRequest({ custom_key: 'from-a' });
    b.addDirectRequest({ custom_key: 'from-b' });
    await vi.advanceTimersByTimeAsync(200);
    a._persistQueuesNow();
    await vi.advanceTimersByTimeAsync(10);
    b._persistQueuesNow();
    await vi.advanceTimersByTimeAsync(10);
    expect(custom(await list(shared))).toEqual(['from-a', 'from-b']);
  });

  it('after a failed send the requests move to the shared storage, and come back to be sent after the cool-down', async () => {
    const shared = memoryStorage();
    const tab = memoryStorage();
    const transport = scripted([{ ok: false, status: 500, body: 'down', durationMs: 0 }]);
    const client = tabClient({ shared, tab, transport });
    await client.ready;
    client.addDirectRequest({ custom_key: 'r1' });
    await client.flush();
    await vi.advanceTimersByTimeAsync(200);
    expect(custom(await list(shared))).toEqual(['r1']);
    await vi.advanceTimersByTimeAsync(60_000);
    await client._drainQueueOnce();
    expect(transport.sent.map((r) => r.payload.custom_key).filter(Boolean)).toEqual(['r1', 'r1']);
    expect(await list(shared)).toBeNull();
    expect(client.snapshotQueues().rq).toEqual([]);
  });

  it('in offline mode the requests are kept in the shared storage, and leaving offline mode sends them with the new ID', async () => {
    const shared = memoryStorage();
    const tab = memoryStorage();
    const transport = scripted();
    const client = createTestClient({ storage: shared, tabStorage: tab, transport, offlineMode: true });
    await client.ready;
    client.addDirectRequest({ custom_key: 'offline-1' });
    await vi.advanceTimersByTimeAsync(200);
    expect(custom(await list(shared))).toEqual(['offline-1']);
    expect(custom(await list(tab))).toEqual([]);
    await client.disableOfflineMode('new-user');
    // leaving offline mode first collects what the other tabs leave (countly-sdk-js, 500 ms)
    await vi.advanceTimersByTimeAsync(600);
    await client.flush();
    const sent = transport.sent.find((r) => r.payload.custom_key === 'offline-1');
    expect(sent.payload.device_id).toBe('new-user');
  });

  it('a running tab takes over what another tab left, requests under the offline placeholder ID with its own device ID', async () => {
    const shared = memoryStorage();
    const transport = scripted();
    const client = tabClient({ shared, tab: memoryStorage(), transport });
    await client.ready;
    await shared.set(KEY, JSON.stringify([envelope('temp-1', '[CLY]_temp_id'), envelope('real-1')]));
    client._tabs.sharedChanged();
    await vi.advanceTimersByTimeAsync(10);
    await client._drainQueueOnce();
    await client._drainQueueOnce();
    const sent = transport.sent.filter((r) => r.payload.custom_key);
    expect(sent.map((r) => r.payload.custom_key)).toEqual(['temp-1', 'real-1']);
    expect(sent[0].payload.device_id).toBe(client.deviceId);
    expect(await list(shared)).toBeNull();
  });

  it('a tab that starts with a real ID takes placeholder-ID requests over with that ID, as a single tab does', async () => {
    const shared = memoryStorage();
    await shared.set(KEY, JSON.stringify([envelope('temp-1', '[CLY]_temp_id')]));
    const transport = scripted();
    const client = tabClient({ shared, tab: memoryStorage(), transport });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    await client.flush();
    expect(transport.sent.find((r) => r.payload.custom_key === 'temp-1').payload.device_id).toBe('stored-user');
    expect(await list(shared)).toBeNull();
  });
});

describe('the browser entry (guide § SDK Storage and Requests)', () => {
  const start = (cfg = {}) => createBrowserClient({
    appKey: 'K', url: 'https://t.example', testMode: true, disableSBSUpdates: true, disableHealthCheck: true, disableHeartbeat: true, ...cfg,
  });

  it('keeps the requests of the tab in sessionStorage and hands them to localStorage when the page is left', async () => {
    const client = start();
    await client.ready;
    client.addDirectRequest({ custom_key: 'r1' });
    await vi.advanceTimersByTimeAsync(200);
    expect(JSON.parse(sessionStorage.getItem('countly:K:queue')).map((e) => e.payload.custom_key)).toEqual(['r1']);
    expect(JSON.parse(localStorage.getItem('countly:K:queue') || '[]')).toEqual([]);
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(10);
    expect(JSON.parse(localStorage.getItem('countly:K:queue')).map((e) => e.payload.custom_key)).toEqual(['r1']);
    await client.destroy();
  });

  it('uses no tab storage when the data is kept in cookies', async () => {
    const client = start({ storage: 'cookie' });
    await client.ready;
    client.addDirectRequest({ custom_key: 'r1' });
    await vi.advanceTimersByTimeAsync(200);
    expect(sessionStorage.getItem('countly:K:queue')).toBeNull();
    await client.destroy();
  });
});
