import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

const T = 1716800000000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(T)); });
afterEach(() => { vi.useRealTimers(); });

const withLogs = (cfg = {}) => {
  const logs = [];
  const client = createTestClient({ testMode: true, logger: (msg, level) => logs.push([level, msg]), logLevel: 'verbose', ...cfg });
  return { client, logs };
};
const queued = (client) => client.snapshotQueues().rq.map((env) => env.payload);

/** A transport that answers the behavior settings and remote config requests and records everything. */
const answeringTransport = (answers = {}) => {
  const sent = [];
  return {
    sent,
    send(req) {
      sent.push(req);
      const method = req.payload && req.payload.method;
      const body = answers[method] ? answers[method](req) : '{"result":"Success"}';
      return Promise.resolve({ ok: true, status: 200, body, durationMs: 1 });
    },
  };
};

describe('changeAppKey (guide § Changing the App Key)', () => {
  it('ignores an invalid, placeholder or unchanged app key', async () => {
    const { client, logs } = withLogs();
    await client.ready;
    client.changeAppKey('');
    client.changeAppKey('YOUR_APP_KEY');
    client.changeAppKey(42);
    client.changeAppKey();
    expect(client.appKey).toBe('TEST_KEY');
    expect(logs.filter(([l, m]) => l === 'error' && /changeAppKey/.test(m))).toHaveLength(4);
    client.changeAppKey('TEST_KEY');
    expect(client.appKey).toBe('TEST_KEY');
    expect(logs.filter(([l, m]) => l === 'error' && /changeAppKey/.test(m))).toHaveLength(4);
    expect(queued(client)).toEqual([]);
  });

  it('closes the previous app with its key, begins a session for the new app and keeps the storage on the init key', async () => {
    const storage = memoryStorage();
    const { client } = withLogs({ storage });
    client.use(sessions()).use(events()).use(views()).use(users());
    await client.ready;
    client.sessions.begin();
    client.views.startAutoStoppedView('home');
    client.events.track({ key: 'before_change' });
    client.users.setProperty('plan', 'pro');
    vi.advanceTimersByTime(3000);

    client.changeAppKey('KEY_B');

    expect(client.appKey).toBe('KEY_B');
    expect(client.storageAppKey).toBe('TEST_KEY');
    const requests = queued(client);
    const oldApp = requests.filter((p) => p.app_key === 'TEST_KEY');
    const newApp = requests.filter((p) => p.app_key === 'KEY_B');
    expect(oldApp.some((p) => p.begin_session === 1)).toBe(true);
    const oldEvents = oldApp.flatMap((p) => p.events || []);
    expect(oldEvents.map((e) => e.key)).toContain('before_change');
    expect(oldEvents.some((e) => e.key === '[CLY]_view' && e.segmentation.name === 'home' && e.dur !== undefined)).toBe(true);
    expect(oldApp.some((p) => p.user_details !== undefined)).toBe(true);
    expect(oldApp.some((p) => p.end_session === 1)).toBe(true);
    expect(newApp).toHaveLength(1);
    expect(newApp[0].begin_session).toBe(1);
    expect(requests.indexOf(newApp[0])).toBe(requests.length - 1);

    client.events.track({ key: 'after_change' });
    client.events.flush();
    expect(queued(client).at(-1)).toMatchObject({ app_key: 'KEY_B' });

    await vi.advanceTimersByTimeAsync(1000);
    const keys = await storage.keys('countly:');
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((k) => k.startsWith('countly:TEST_KEY:'))).toBe(true);
  });

  it('begins no session for the new app when none was running', async () => {
    const { client } = withLogs();
    client.use(sessions()).use(events());
    await client.ready;
    client.changeAppKey('KEY_B');
    expect(queued(client)).toEqual([]);
  });

  it('queued requests keep their key; replaceAllAppKeysInQueueWithCurrentAppKey and removeDifferentAppKeysFromQueue decide', async () => {
    const { client } = withLogs();
    client.use(events());
    await client.ready;
    client.events.track({ key: 'for_a' });
    client.events.flush();
    client.changeAppKey('KEY_B');
    client.events.track({ key: 'for_b' });
    client.events.flush();
    expect(queued(client).map((p) => p.app_key)).toEqual(['TEST_KEY', 'KEY_B']);

    client.removeDifferentAppKeysFromQueue();
    expect(queued(client).map((p) => p.app_key)).toEqual(['KEY_B']);

    client.changeAppKey('KEY_C');
    client.replaceAllAppKeysInQueueWithCurrentAppKey();
    expect(queued(client).map((p) => p.app_key)).toEqual(['KEY_C']);
  });

  it('tells the new app the consent state and fetches its behavior settings and remote config', async () => {
    const transport = answeringTransport({
      sc: () => '{"v":1,"t":1,"c":{}}',
      rc: (req) => JSON.stringify({ owner: req.payload.app_key }),
    });
    const { client } = withLogs({ transport, testMode: false, disableSBSUpdates: false, requireConsent: true, enableRemoteConfigAutomaticTriggers: true });
    client.use(events()).use(remoteConfig());
    await client.ready;
    client.giveConsent(['events', 'remote-config']);
    await vi.advanceTimersByTimeAsync(1500);
    expect(client.remoteConfig.getValue('owner').value).toBe('TEST_KEY');
    transport.sent.length = 0;

    client.changeAppKey('KEY_B');
    await vi.advanceTimersByTimeAsync(1500);
    await client.flush();

    const forNewApp = transport.sent.filter((r) => r.payload.app_key === 'KEY_B').map((r) => r.payload);
    expect(forNewApp.some((p) => p.method === 'sc')).toBe(true);
    expect(forNewApp.some((p) => p.method === 'rc')).toBe(true);
    expect(forNewApp.some((p) => p.consent !== undefined)).toBe(true);
    expect(client.remoteConfig.getValue('owner').value).toBe('KEY_B');
  });

  it('drops the remote config values of the previous app when remote config is not downloaded automatically', async () => {
    const transport = answeringTransport({ rc: () => '{"owner":"a"}' });
    const { client } = withLogs({ transport, testMode: false });
    client.use(remoteConfig());
    await client.ready;
    await client.remoteConfig.fetch();
    expect(client.remoteConfig.getValue('owner').value).toBe('a');
    transport.sent.length = 0;
    client.changeAppKey('KEY_B');
    await vi.advanceTimersByTimeAsync(100);
    expect(client.remoteConfig.getValue('owner').value).toBeNull();
    expect(transport.sent.filter((r) => r.payload.method === 'rc')).toHaveLength(0);
  });

  it('ignores the behavior settings and remote config answers for the previous app key that arrive after the change', async () => {
    const pending = [];
    const transport = {
      sent: [],
      send(req) {
        this.sent.push(req);
        return new Promise((resolve) => pending.push({ req, resolve }));
      },
    };
    const { client } = withLogs({ transport, testMode: false, disableSBSUpdates: false, enableRemoteConfigAutomaticTriggers: true });
    client.use(remoteConfig());
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    const forOld = pending.splice(0);
    expect(forOld.some((p) => p.req.payload.method === 'sc')).toBe(true);
    expect(forOld.some((p) => p.req.payload.method === 'rc')).toBe(true);

    client.changeAppKey('KEY_B');
    for (const p of forOld) {
      const method = p.req.payload.method;
      p.resolve({ ok: true, status: 200, durationMs: 1, body: method === 'sc' ? '{"v":1,"t":1,"c":{"eqs":7}}' : '{"owner":"a"}' });
    }
    await vi.advanceTimersByTimeAsync(10);
    expect(client.config.url).toBe('https://test.count.ly');
    expect(client.remoteConfig.getValue('owner').value).toBeNull();
    const { behaviorSettings } = client._internals;
    expect(behaviorSettings.get('eqs')).toBe(100);
  });

  it('keeps the behavior settings and remote config of another app key out of storage', async () => {
    const storage = memoryStorage();
    const transport = answeringTransport({
      sc: (req) => (req.payload.app_key === 'KEY_B' ? '{"v":1,"t":1,"c":{"eqs":7}}' : '{"v":1,"t":1,"c":{"eqs":50}}'),
      rc: (req) => JSON.stringify({ owner: req.payload.app_key }),
    });
    const { client } = withLogs({ storage, transport, testMode: false, disableSBSUpdates: false, enableRemoteConfigAutomaticTriggers: true });
    client.use(remoteConfig());
    await client.ready;
    await vi.advanceTimersByTimeAsync(100);
    client.changeAppKey('KEY_B');
    await vi.advanceTimersByTimeAsync(100);
    expect(client._internals.behaviorSettings.get('eqs')).toBe(7);
    expect(client.remoteConfig.getValue('owner').value).toBe('KEY_B');
    expect(JSON.parse(await storage.get('countly:TEST_KEY:sbs')).rawResponse.c.eqs).toBe(50);
    expect(JSON.parse(await storage.get('countly:TEST_KEY:remote-config')).owner.v).toBe('TEST_KEY');
    expect(await storage.keys('countly:KEY_B:')).toEqual([]);
  });

  it('in offline mode skips the fetches', async () => {
    const transport = answeringTransport({ sc: () => '{"v":1,"t":1,"c":{}}', rc: () => '{}' });
    const { client } = withLogs({ transport, testMode: false, disableSBSUpdates: false, offlineMode: true, enableRemoteConfigAutomaticTriggers: true });
    client.use(remoteConfig());
    await client.ready;
    client.changeAppKey('KEY_B');
    await vi.advanceTimersByTimeAsync(100);
    expect(transport.sent).toHaveLength(0);
    expect(client.appKey).toBe('KEY_B');
  });
});
