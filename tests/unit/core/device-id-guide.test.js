import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

const OK = { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
const routed = (answers = {}) => {
  const sent = [];
  const held = [];
  return {
    sent,
    held,
    async send(req) {
      sent.push(structuredClone(req));
      if (req.payload && req.payload.method === 'rc' && answers.holdRc) {
        return new Promise((resolve) => held.push(resolve));
      }
      if (req.payload && req.payload.method === 'rc') return { ok: true, status: 200, body: JSON.stringify(answers.rc ?? { a: 1 }), durationMs: 0 };
      if (req.payload && req.payload.method === 'sc') return { ok: true, status: 200, body: JSON.stringify({ v: 2, t: 1, c: {} }), durationMs: 0 };
      return OK;
    },
    destroy() {},
  };
};
const kindOf = (r) => {
  if (r.payload.method === 'sc') return 'sbs';
  if (r.payload.method === 'rc') return 'rc';
  if (r.payload.old_device_id !== undefined) return 'merge';
  return null;
};
const order = (transport) => transport.sent.map(kindOf).filter(Boolean);
const settle = () => vi.advanceTimersByTimeAsync(10);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

describe('setID (guide § Device ID Management)', () => {
  it('changes without merge while the current ID came from the page URL', async () => {
    const client = createTestClient({ testMode: true, initialDeviceState: { id: 'from-url', type: 'url-provided' } });
    await client.ready;
    client.setID('signed-in');
    expect(client.snapshotQueues().rq.filter((r) => r.payload.old_device_id !== undefined)).toEqual([]);
    expect(client.deviceId).toBe('signed-in');
  });
});

describe('behavior settings and remote config after a device ID change (guide § Device ID Management)', () => {
  it('the behavior settings are fetched after a change without merge', async () => {
    const transport = routed();
    const client = createTestClient({ transport, disableSBSUpdates: false });
    await client.ready;
    await settle();
    client.changeDeviceID('other-user');
    await settle();
    expect(order(transport)).toEqual(['sbs', 'sbs']);
  });

  it('after a merge, the behavior settings and remote config wait until the merge request was sent', async () => {
    const transport = routed();
    const client = createTestClient({ transport, disableSBSUpdates: false, enableRemoteConfigAutomaticTriggers: true }).use(remoteConfig());
    await client.ready;
    await settle();
    client.changeDeviceID('merged-user', { merge: true });
    await vi.advanceTimersByTimeAsync(5_000);
    // the merge request goes out right away, as in countly-sdk-js, and the fetches for the merged user follow it
    expect(order(transport)).toEqual(['sbs', 'rc', 'merge', 'sbs', 'rc']);
    await client.flush();
    await settle();
    expect(order(transport)).toEqual(['sbs', 'rc', 'merge', 'sbs', 'rc']);
  });

  it('remote config values are cleared on a device ID change, also without automatic triggers', async () => {
    const transport = routed({ rc: { a: 1 } });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.ready;
    await client.remoteConfig.fetch();
    expect(client.remoteConfig.get('a')).toBe(1);
    client.changeDeviceID('merged-user', { merge: true });
    expect(client.remoteConfig.get('a')).toBeUndefined();
    await client.remoteConfig.fetch();
    client.changeDeviceID('other-user');
    expect(client.remoteConfig.get('a')).toBeUndefined();
  });

  it('a remote config answer that arrives after the device ID changed is discarded', async () => {
    const transport = routed({ holdRc: true });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.ready;
    const pending = client.remoteConfig.fetch().catch((e) => e);
    await settle();
    client.changeDeviceID('other-user');
    transport.held[0]({ ok: true, status: 200, body: JSON.stringify({ a: 1 }), durationMs: 0 });
    await pending;
    expect(client.remoteConfig.get('a')).toBeUndefined();
  });

  it('the remote config download carries metrics only with the metrics consent', async () => {
    const transport = routed();
    const client = createTestClient({ transport, requireConsent: true, consent: ['remote-config', 'sessions'] }).use(metrics()).use(remoteConfig());
    await client.ready;
    await client.remoteConfig.fetch();
    client.giveConsent('metrics');
    await client.remoteConfig.fetch();
    const rc = transport.sent.filter((r) => r.payload.method === 'rc');
    expect(rc[0].payload.metrics).toBeUndefined();
    expect(rc[1].payload.metrics).toBeDefined();
  });
});

describe('offline mode at runtime (guide § Device ID Management, enableOfflineMode)', () => {
  it('works like a change without merge: views end, events are sent and the session ends under the current ID', async () => {
    const client = createTestClient({ testMode: true, deviceId: 'user-1' }).use(events()).use(metrics()).use(sessions()).use(views());
    await client.ready;
    client.sessions.begin();
    client.views.start('Cart');
    client.events.track({ key: 'tap' });
    client.enableOfflineMode();
    const underOldId = client.snapshotQueues().rq.filter((r) => r.payload.device_id === 'user-1');
    const flat = underOldId.flatMap((r) => [
      ...(r.payload.events || []).map((e) => (e.key === '[CLY]_view' && e.dur !== undefined ? 'view-end' : e.key)),
      ...(r.payload.end_session ? ['end_session'] : []),
    ]);
    expect(flat).toEqual(expect.arrayContaining(['tap', 'view-end', 'end_session']));
  });

  it('disableOfflineMode without an ID returns to the ID from before offline mode, also after a restart', async () => {
    const storage = memoryStorage();
    const first = createTestClient({ testMode: true, storage, deviceId: 'user-1' });
    await first.ready;
    first.enableOfflineMode();
    await settle();
    const second = createTestClient({ testMode: true, storage });
    await second.ready;
    expect(second.deviceIdType).toBe('temporary-id');
    await second.disableOfflineMode();
    expect(second.deviceId).toBe('user-1');
  });
});

describe('legacy device ID type', () => {
  it('get_device_id_type reports a URL-provided ID as 3, and DeviceIdType.URL_PROVIDED is 3', async () => {
    const buildClient = (cfg) => createTestClient({ ...cfg, initialDeviceState: { id: 'from-url', type: 'url-provided' } });
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    expect(Countly.DeviceIdType.URL_PROVIDED).toBe(3);
    expect(Countly.get_device_id_type()).toBe(3);
  });
});
