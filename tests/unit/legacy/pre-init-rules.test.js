import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { DEFAULT_CONFIG } from '../../../src/core/constants.js';

const T = 1716800000000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(T)); });
afterEach(() => vi.useRealTimers());

const buildClient = (init) => createTestClient(init).use(events()).use(users());
const queuedEvents = (instance) => instance.client.snapshotQueues().eq;
const keys = (instance) => queuedEvents(instance).map((e) => e.key);
const CONFIG = { app_key: 'K', url: 'https://t.example', test_mode: true, test_mode_eq: true };
const fresh = (opts) => {
  const Countly = wireLegacyShim({ buildClient, ...opts });
  Countly.noHeartBeat = true;
  return Countly;
};

describe('calls made before init keep the time of the call', () => {
  it('an event recorded by such a call carries the time of the call, not the time of init', async () => {
    const Countly = fresh();
    Countly.add_event({ key: 'early' });
    vi.advanceTimersByTime(90 * 60 * 1000);
    const instance = Countly.init(CONFIG);
    await instance.ready;
    Countly.add_event({ key: 'late' });
    const [early, late] = queuedEvents(instance);
    expect(early.timestamp).toBe(T);
    expect(early.hour).toBe(new Date(T).getHours());
    expect(late.timestamp).toBeGreaterThanOrEqual(T + 90 * 60 * 1000);
  });

  it('a timed event started and ended before init has the duration between the two calls', async () => {
    const Countly = fresh();
    Countly.start_event('timed');
    vi.advanceTimersByTime(7000);
    Countly.end_event('timed');
    vi.advanceTimersByTime(60000);
    const instance = Countly.init(CONFIG);
    await instance.ready;
    const [timed] = queuedEvents(instance);
    expect(timed.key).toBe('timed');
    expect(timed.dur).toBe(7);
    expect(timed.timestamp).toBe(T + 7000);
  });

  it('a call pushed to Countly.q as an array, as the async loader does, is recorded at the time it runs', async () => {
    const Countly = fresh();
    Countly.q.push(['add_event', { key: 'from_loader' }]);
    vi.advanceTimersByTime(5000);
    const instance = Countly.init(CONFIG);
    await instance.ready;
    expect(queuedEvents(instance)[0].timestamp).toBeGreaterThanOrEqual(T + 5000);
  });
});

describe('at most 1000 calls made before init wait', () => {
  it('ignores the calls after the first 1000 and logs how many were ignored at init', async () => {
    const Countly = fresh();
    for (let i = 0; i < 1003; i++) Countly.add_event({ key: `e${i}` });
    expect(Countly.q).toHaveLength(1000);
    const logs = [];
    const instance = Countly.init({ ...CONFIG, max_events: 5000, logger: (msg, level) => logs.push([level, msg]) });
    await instance.ready;
    expect(logs.some(([l, m]) => l === 'warn' && /3 calls made before init were ignored/.test(m))).toBe(true);
    Countly.halt();
    Countly.add_event({ key: 'after_halt' });
    expect(Countly.q).toHaveLength(1);
  });

  it('where neither a page nor a web worker runs the SDK, a call before init is ignored', () => {
    const Countly = fresh({ keepsCalls: false });
    Countly.add_event({ key: 'on_server' });
    Countly.userData.set('a', 1);
    Countly.content.enterContentZone();
    expect(Countly.q).toEqual([]);
  });
});

describe('the values the functions return before init', () => {
  it('get_device_id, get_device_id_type and get_remote_config return undefined; the checks return false', () => {
    const Countly = fresh();
    expect(Countly.get_device_id()).toBeUndefined();
    expect(Countly.get_device_id_type()).toBeUndefined();
    expect(Countly.get_remote_config()).toBeUndefined();
    expect(Countly.get_remote_config('key')).toBeUndefined();
    expect(Countly.check_consent('events')).toBe(false);
    expect(Countly.check_any_consent()).toBe(false);
    expect(Countly.cancel_event('x')).toBe(false);
    expect(Countly.sdk_name()).toBe(DEFAULT_CONFIG.sdkName);
    expect(Countly.sdk_version()).toBe(DEFAULT_CONFIG.sdkVersion);
    expect(Countly.q).toEqual([]);
  });
});

describe('calls made before init and consent', () => {
  it('get the consent the app gives before init, also when the consent call came after them', async () => {
    const Countly = fresh();
    Countly.add_event({ key: 'early' });
    Countly.add_consent(['events']);
    const instance = Countly.init({ ...CONFIG, require_consent: true });
    await instance.ready;
    expect(keys(instance)).toEqual(['early']);
  });

  it('get the consent the app gives right after init', async () => {
    const Countly = fresh();
    Countly.add_event({ key: 'early' });
    Countly.userData.set('plan', 'pro');
    const instance = Countly.init({ ...CONFIG, require_consent: true });
    expect(keys(instance)).toEqual([]);
    Countly.add_consent(['events', 'users']);
    Countly.add_event({ key: 'late' });
    await instance.ready;
    const { rq, eq } = instance.client.snapshotQueues();
    const requestKinds = rq.map((r) => (r.payload.events ? r.payload.events.map((e) => e.key).join(',') : (r.payload.user_details ? 'user_details' : 'other')));
    expect(requestKinds).toEqual(['early', 'user_details']);
    expect(rq[1].payload.user_details.custom.plan).toBe('pro');
    expect(eq.map((e) => e.key)).toEqual(['late']);
  });

  it('are dropped when they are still without consent at the next processing of Countly.q', async () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.add_event({ key: 'early' });
    const instance = Countly.init({ ...CONFIG, require_consent: true });
    await instance.ready;
    expect(Countly.q).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(600);
    expect(Countly.q).toHaveLength(0);
    Countly.add_consent(['events']);
    expect(keys(instance)).toEqual([]);
    Countly.halt();
  });

  it('the consents init option gives consent for the listed features at init, and the earlier calls get it', async () => {
    const Countly = fresh();
    Countly.add_event({ key: 'early' });
    const instance = Countly.init({ ...CONFIG, require_consent: true, consents: ['events'] });
    await instance.ready;
    await vi.advanceTimersByTimeAsync(0);
    expect(Countly.check_consent('events')).toBe(true);
    expect(Countly.check_consent('users')).toBe(false);
    expect(keys(instance)).toEqual(['early']);
  });

  it('the give_all_consents init option gives consent for every feature at init', async () => {
    const Countly = fresh();
    const instance = Countly.init({ ...CONFIG, require_consent: true, give_all_consents: true });
    await instance.ready;
    for (const feature of Countly.features) expect(Countly.check_consent(feature)).toBe(true);
  });

  it('the consents init option is in force when init returns, so a call made right after init is kept', () => {
    const Countly = fresh();
    const instance = Countly.init({ ...CONFIG, require_consent: true, consents: ['events'] });
    expect(Countly.check_consent('events')).toBe(true);
    Countly.add_event({ key: 'right_after_init' });
    expect(keys(instance)).toEqual(['right_after_init']);
  });

  it('the consent state with the consents of the init option is queued once after init', async () => {
    const Countly = fresh();
    const instance = Countly.init({ ...CONFIG, require_consent: true, consents: ['events'] });
    await instance.ready;
    await vi.advanceTimersByTimeAsync(1500);
    const states = instance.client.snapshotQueues().rq.filter((r) => r.payload.consent !== undefined);
    expect(states).toHaveLength(1);
    expect(JSON.parse(states[0].payload.consent)).toMatchObject({ events: true, users: false });
  });
});

describe('consent of the init config in the core (guide § User Consent)', () => {
  const sbsTransport = (state) => ({
    send(req) {
      const body = req.payload && req.payload.method === 'sc' ? JSON.stringify(state.sbs) : '{"result":"Success"}';
      return Promise.resolve({ ok: true, status: 200, body, durationMs: 1 });
    },
  });

  it('has no effect while consent is not required, and is given once the server starts requiring consent', async () => {
    const state = { sbs: { v: 1, t: 1, c: {} } };
    const client = createTestClient({ transport: sbsTransport(state), disableSBSUpdates: false, consent: ['events'] }).use(events());
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(client.hasConsent('users')).toBe(true);
    state.sbs = { v: 1, t: 2, c: { cr: true } };
    await client._internals.behaviorSettings.fetchNow();
    expect(client.hasConsent('events')).toBe(true);
    expect(client.hasConsent('users')).toBe(false);
    client.removeConsent('events');
    state.sbs = { v: 1, t: 3, c: { cr: true, eqs: 50 } };
    await client._internals.behaviorSettings.fetchNow();
    expect(client.hasConsent('events')).toBe(false);
  });

  it('giveAllConsents gives consent for every feature at init', async () => {
    const client = createTestClient({ requireConsent: true, giveAllConsents: true }).use(events());
    await client.ready;
    expect(client.hasConsent('events')).toBe(true);
    expect(client.hasConsent('crashes')).toBe(true);
  });

  it('is in force when the client is created, before the stored data is read', () => {
    const client = createTestClient({ requireConsent: true, consent: ['events'] }).use(events());
    expect(client.hasConsent('events')).toBe(true);
    expect(client.hasConsent('users')).toBe(false);
  });
});
