import { describe, it, expect, vi, afterEach } from 'vitest';
import { wireLegacyShim, CONFIG_FIELD_MAP } from '../../../src/legacy/shim.js';
import { LEGACY_CONFIG_KEYS } from '../../../src/legacy/legacy-config.js';
import { addPreInitFunctions, PRE_INIT_CALL_LIMIT } from '../../../src/legacy/pre-init.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

const CONFIG = { app_key: 'K', url: 'https://t.example', test_mode: true, test_mode_eq: true };
let running = [];
const shim = (opts = {}) => {
  const Countly = wireLegacyShim({ buildClient: (init) => createTestClient(init).use(events()), ...opts });
  Countly.noHeartBeat = true;
  running.push(Countly);
  return Countly;
};
afterEach(() => {
  running.forEach((Countly) => Countly.halt());
  running = [];
  delete globalThis.Countly;
});

describe('a call made before init to a function that gives a promise', () => {
  it('gives a promise that settles with what the call gives once it runs', async () => {
    const Countly = shim();
    const settled = vi.fn();
    const enabled = Countly.enable_push_notifications({ push_vapid_public_key: 'k' });
    const disabled = Countly.disable_push_notifications();
    enabled.then(settled);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    Countly.init(CONFIG);
    // this client has no web push, which is what these results say
    expect(await enabled).toEqual({ subscribed: false, reason: 'unsupported' });
    expect(await disabled).toEqual({ unsubscribed: false, reason: 'unsupported' });
  });

  it('gives a promise of a failed result when the call does not run', async () => {
    const onServer = shim({ keepsCalls: false });
    expect(await onServer.enable_push_notifications()).toMatchObject({ subscribed: false, reason: 'error', error: expect.stringContaining('not initialized') });
    const Countly = shim();
    for (let i = 0; i < PRE_INIT_CALL_LIMIT; i++) Countly.add_event({ key: 'e' });
    expect(await Countly.disable_push_notifications()).toMatchObject({ unsubscribed: false, reason: 'error', error: expect.stringContaining('1000') });
  });

  it('gives a promise on the object of the loader too', async () => {
    const page = {};
    addPreInitFunctions(page, true);
    const enabled = page.enable_push_notifications('now');
    expect(page.add_event({ key: 'a' })).toBe(undefined);
    page.enable_push_notifications = vi.fn(async (when) => ({ subscribed: true, when }));
    page.q.forEach((call) => call());
    expect(await enabled).toEqual({ subscribed: true, when: 'now' });
    const server = {};
    addPreInitFunctions(server, false);
    expect(await server.disable_push_notifications()).toMatchObject({ unsubscribed: false, reason: 'error' });
  });
});

describe('the settings an async snippet gives on the Countly object', () => {
  it('can be every option init takes', () => {
    expect(Object.keys(CONFIG_FIELD_MAP).filter((option) => LEGACY_CONFIG_KEYS.indexOf(option) === -1)).toEqual([]);
  });

  it('reach the SDK, also the newer ones and the ones that are functions', () => {
    const handler = () => true;
    let init;
    globalThis.Countly = {
      ...CONFIG, q: [], location: '1,2', request_drop_age_hours: 5, request_timeout_duration: 9, max_value_size_picture: 77,
      user_properties: { name: 'a' }, content_url_handler: handler, global_content_callback: handler, disable_web_view: true,
    };
    const Countly = shim({ buildClient: (config) => { init = config; return createTestClient(config).use(events()); } });
    Countly.init();
    expect(init).toMatchObject({
      maxRequestAgeHours: 5, requestTimeoutMs: 9000, userProperties: { name: 'a' },
      contentUrlHandler: handler, globalContentCallback: handler, disableWebView: true, location: { gps: '1,2' },
    });
  });
});

describe('consent calls made before init', () => {
  it.each([
    ['set_consent', ['events', true]], ['add_all_consents', []], ['giveConsent', ['events']], ['add_consent', ['events']],
  ])('%s applies to the calls made before it', async (name, args) => {
    const Countly = shim();
    Countly.add_event({ key: 'early' });
    Countly[name](...args);
    const instance = Countly.init({ ...CONFIG, require_consent: true });
    await instance.ready;
    expect(instance.client.snapshotQueues().eq.map((event) => event.key)).toEqual(['early']);
  });
});
