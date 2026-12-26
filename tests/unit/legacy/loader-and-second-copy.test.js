import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  PRE_INIT_QUEUED_FUNCTIONS, PRE_INIT_VALUES, PRE_INIT_CALL_LIMIT, addPreInitFunctions, isPreInitStandIn,
} from '../../../src/legacy/pre-init.js';
import { LEGACY_INSTANCE_METHOD_NAMES, USER_DATA_OPERATIONS } from '../../../src/legacy/instance.js';
import { LEGACY_HOOK_NAMES } from '../../../src/legacy/legacy-config.js';
import { DEFAULT_CONFIG } from '../../../src/core/constants.js';

const APP = 'LOADER_KEY';
const CONFIG = { app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true, disable_sdk_behavior_settings_updates: true };
const T = 1716800000000;

let originalFetch;
beforeEach(() => {
  originalFetch = globalThis.fetch;
  globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
  localStorage.clear();
  delete window.Countly;
  vi.resetModules();
});
afterEach(async () => {
  try { await window.Countly?.halt?.(); } catch { /* ignore */ }
  globalThis.fetch = originalFetch;
  localStorage.clear();
  delete window.Countly;
  vi.useRealTimers();
});

describe('the functions the loader has before the SDK loads', () => {
  it('cover every legacy function of the SDK', () => {
    const covered = new Set([...PRE_INIT_QUEUED_FUNCTIONS, ...Object.keys(PRE_INIT_VALUES), ...LEGACY_HOOK_NAMES]);
    for (const name of LEGACY_INSTANCE_METHOD_NAMES) expect(covered.has(name), name).toBe(true);
    for (const op of [...USER_DATA_OPERATIONS, 'save']) expect(covered.has(`userData.${op}`), op).toBe(true);
    expect(PRE_INIT_VALUES.sdk_name).toBe(DEFAULT_CONFIG.sdkName);
    expect(PRE_INIT_VALUES.sdk_version).toBe(DEFAULT_CONFIG.sdkVersion);
  });

  it('keep at most 1000 calls, with the time of each call, and ignore the calls where no page runs the SDK', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(T));
    const countly = {};
    addPreInitFunctions(countly, true);
    for (let i = 0; i < PRE_INIT_CALL_LIMIT + 2; i++) countly.add_event({ key: `e${i}` });
    expect(countly.q).toHaveLength(PRE_INIT_CALL_LIMIT);
    expect(countly.clyPreInitCalls).toEqual({ kept: PRE_INIT_CALL_LIMIT, ignored: 2 });
    expect(countly.q[0].clyCalledAt).toBe(T);
    expect(countly.q[0].clyName).toBe('add_event');
    expect(countly.get_device_id()).toBeUndefined();
    expect(countly.check_consent('events')).toBe(false);

    const onServer = {};
    addPreInitFunctions(onServer, false);
    onServer.add_event({ key: 'x' });
    onServer.userData.set('a', 1);
    expect(onServer.q).toEqual([]);
  });

  it('keep the functions that are already there', () => {
    const own = () => 'mine';
    const countly = { add_event: own };
    addPreInitFunctions(countly, true);
    expect(countly.add_event).toBe(own);
    expect(isPreInitStandIn(countly.track_pageview)).toBe(true);
  });
});

describe('countly-sdk-javascript/loader', () => {
  it('has the SDK functions at once, loads the SDK at init, and the SDK then takes the same Countly over and runs the earlier calls in order', async () => {
    const Countly = (await import('../../../src/legacy/loader.js')).default;
    expect(window.Countly).toBe(Countly);
    expect(isPreInitStandIn(Countly.add_event)).toBe(true);
    expect(isPreInitStandIn(Countly.init)).toBe(true);

    const before = Date.now();
    Countly.add_event({ key: 'before_load' });
    Countly.userData.set('plan', 'pro');
    Countly.content.setTheme('dark');
    expect(Countly.q).toHaveLength(3);
    expect(Countly.get_device_id()).toBeUndefined();

    Countly.init(CONFIG);
    await vi.waitFor(() => expect(Countly.i && Countly.i[APP]).toBeDefined(), { timeout: 5000 });
    expect(window.Countly).toBe(Countly);
    expect(isPreInitStandIn(Countly.add_event)).toBe(false);
    expect(isPreInitStandIn(Countly.init)).toBe(false);
    expect(isPreInitStandIn(Countly.content.enterContentZone)).toBe(false);
    expect(isPreInitStandIn(Countly.userData.set)).toBe(false);
    expect(typeof Countly.get_device_id()).toBe('string');

    Countly.add_event({ key: 'after_load' });
    // the pending user property is saved before the next event, after the events recorded so far
    const { requestQ, eventQ } = Countly._internals.getLocalQueues();
    const sentFirst = JSON.parse(requestQ.find((r) => r.events !== undefined).events);
    expect(sentFirst.map((e) => e.key)).toEqual(['before_load']);
    expect(sentFirst[0].timestamp).toBeGreaterThanOrEqual(before);
    expect(requestQ.some((r) => r.user_details !== undefined && JSON.parse(r.user_details).custom.plan === 'pro')).toBe(true);
    expect(eventQ.map((e) => e.key)).toEqual(['after_load']);
    expect(sentFirst[0].timestamp).toBeLessThanOrEqual(eventQ[0].timestamp);
    expect(Countly.q).toHaveLength(0);
  });

  it('imported after the SDK, it is the SDK\'s Countly and replaces none of its functions', async () => {
    const sdk = (await import('../../../src/legacy/index.js')).default;
    const addEvent = sdk.add_event;
    const init = sdk.init;
    const loader = (await import('../../../src/legacy/loader.js')).default;
    expect(loader).toBe(sdk);
    expect(loader.add_event).toBe(addEvent);
    expect(loader.init).toBe(init);
  });
});

describe('a second copy of the SDK on the page', () => {
  it('shares the first copy\'s Countly, and a storage change from another tab is handled once', async () => {
    const first = (await import('../../../src/legacy/index.js')).default;
    expect(window.Countly).toBe(first);
    const instance = first.init(CONFIG);
    await instance.ready;

    vi.resetModules();
    const second = (await import('../../../src/legacy/index.js')).default;
    expect(second).toBe(first);
    expect(window.Countly).toBe(first);
    expect(second.i[APP]).toBe(instance);

    let handled = 0;
    const tabs = instance._tabs;
    const stored = tabs.deviceIdStored;
    tabs.deviceIdStored = (...args) => { handled++; return stored.apply(tabs, args); };
    window.dispatchEvent(new StorageEvent('storage', { key: `${APP}/cly_id`, newValue: 'other_tab_device_id' }));
    expect(handled).toBe(1);
    expect(first.get_device_id()).toBe('other_tab_device_id');
  });
});

describe('an earlier release of the SDK on the page', () => {
  /** What an earlier release leaves on the page, with the functions a page calls. */
  const earlierRelease = () => {
    const countly = { q: [], onload: [], calls: [], app_version: '1.0' };
    countly.init = (config) => {
      countly.i = countly.i || {};
      countly.i[config.app_key] = countly.i[config.app_key] || { app_key: config.app_key };
      return countly.i[config.app_key];
    };
    countly.add_event = (event) => { countly.calls.push(event.key); };
    countly.userData = { set: (key) => { countly.calls.push(key); } };
    // as the script file of a release sets it
    Object.defineProperty(countly, '__esModule', { value: true });
    return countly;
  };

  it('that runs is shared, so that a visit has one instance and one session', async () => {
    const earlier = earlierRelease();
    window.Countly = earlier;
    const instance = earlier.init(CONFIG);
    const { add_event: addEvent, init } = earlier;
    const Countly = (await import('../../../src/legacy/index.js')).default;
    expect(Countly).toBe(earlier);
    expect(window.Countly).toBe(earlier);
    expect(Countly.init).toBe(init);
    expect(Countly.add_event).toBe(addEvent);
    expect(Countly.init(CONFIG)).toBe(instance);
    // a function that only this release has gives no error
    expect(() => { Countly.set_consent('events', true); Countly.remoteConfig.clearAll(); }).not.toThrow();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('gives no error when another tab stores something, for which each release leaves a listener on the page', async () => {
    window.Countly = earlierRelease();
    const errors = [];
    const passOn = (event) => {
      const parts = `${event.key}`.split('/');
      const key = parts.pop();
      const instance = window.Countly.i?.[parts.pop()];
      for (const target of [instance, instance._internals]) {
        try { target.onStorageChange(key, event.newValue); } catch (e) { errors.push(e); }
      }
    };
    window.addEventListener('storage', passOn);
    const Countly = (await import('../../../src/legacy/index.js')).default;
    await Countly.init(CONFIG).ready;
    window.dispatchEvent(new StorageEvent('storage', { key: `${CONFIG.app_key}/cly_event`, newValue: '[]' }));
    window.removeEventListener('storage', passOn);
    expect(errors).toEqual([]);
  });

  it('that was only loaded is replaced, and the calls and settings of the page stay', async () => {
    const earlier = earlierRelease();
    window.Countly = earlier;
    earlier.q.push(['add_event', { key: 'from_page' }]);
    Object.assign(earlier, CONFIG, { app_version: '2.5' });
    const Countly = (await import('../../../src/legacy/index.js')).default;
    expect(Countly).toBe(earlier);
    const instance = Countly.init();
    await instance.ready;
    Countly.add_event({ key: 'later' });
    expect(earlier.calls).toEqual([]);
    expect(Countly._internals.getLocalQueues().eventQ.map((e) => e.key)).toEqual(['from_page', 'later']);
    expect([Countly.app_version, instance.client.config.appVersion]).toEqual(['2.5', '2.5']);
    Countly.userData.set('plan', 'gold');
    expect(earlier.calls).toEqual([]);
  });
});
