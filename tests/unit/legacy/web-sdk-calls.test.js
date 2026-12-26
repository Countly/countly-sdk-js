import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'WEB_SDK_CALLS_KEY';
const ANSWERS = {
  rc: { color: 'red' },
  ab_fetch_variants: { color: [{ name: 'red' }, { name: 'blue' }] },
  ab_fetch_experiments: [{ id: 'exp1', name: 'Colors', description: 'which color', currentVariant: 'red', variants: { red: { color: 'red' } } }],
  ab_enroll_variant: { result: 'Success' },
};
const paramsOf = (url, init) => new URLSearchParams(typeof init?.body === 'string' ? init.body : String(url).split('?')[1] || '');

describe('legacy calls of the web SDK on staging (set_consent, set_location, remoteConfig and others)', () => {
  let originalFetch;
  let logs;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url, init) => {
      const answer = ANSWERS[paramsOf(url, init).get('method')] ?? { result: 'Success' };
      return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
    });
    localStorage.clear();
    logs = [];
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const init = (extra = {}) => Countly.init({
    app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true,
    disable_sdk_behavior_settings_updates: true, debug: true,
    log_listener: (message, level) => logs.push([level, message]), ...extra,
  });
  const queued = () => Countly._internals.getLocalQueues().requestQ;
  const warned = (text) => logs.some(([level, message]) => level === 'warning' && message.includes(text));
  const sentWith = (method) => globalThis.fetch.mock.calls.filter(([url, options]) => paramsOf(url, options).get('method') === method);

  it('has every call on the global and on the instance, and none throws without arguments', async () => {
    const inst = init();
    await inst.ready;
    const names = ['clear_crash_breadcrumbs', 'set_consent', 'add_all_consents', 'remove_all_consents', 'check_all_consents',
      'set_location', 'disable_location_tracking', 'add_custom_network_request_headers'];
    const tools = ['exitABTestsForKeys', 'registerDownloadCallback', 'removeDownloadCallback', 'clearAll',
      'testingDownloadVariantInformation', 'testingDownloadExperimentInformation', 'testingEnrollIntoVariant',
      'testingGetAllVariants', 'testingGetVariantsForKey', 'testingGetAllExperimentInfo'];
    for (const name of names) {
      expect(typeof inst[name], name).toBe('function');
      expect(() => Countly[name](), name).not.toThrow();
    }
    for (const name of tools) {
      expect(typeof inst.remoteConfig[name], name).toBe('function');
      expect(() => Countly.remoteConfig[name](), name).not.toThrow();
    }
  });

  it('set_consent gives the consent with true, removes it with false, and ignores another value with a warning', async () => {
    const inst = init({ require_consent: true });
    await inst.ready;
    Countly.set_consent('events', true);
    expect(Countly.check_consent('events')).toBe(true);
    Countly.set_consent('events', 'yes');
    expect(Countly.check_consent('events')).toBe(true);
    expect(warned('set_consent, the consent value must be true or false')).toBe(true);
    Countly.set_consent('events', false);
    expect(Countly.check_consent('events')).toBe(false);
  });

  it('add_all_consents and remove_all_consents give and remove the consent of every feature, and check_all_consents logs it', async () => {
    const inst = init({ require_consent: true });
    await inst.ready;
    Countly.add_all_consents();
    expect(['sessions', 'events', 'crashes', 'remote-config', 'location'].every((f) => Countly.check_consent(f))).toBe(true);
    Countly.check_all_consents();
    expect(logs.some(([, message]) => message.includes('checkAllConsents, consent required:[true]') && message.includes('events:[true]'))).toBe(true);
    Countly.remove_all_consents();
    expect(['sessions', 'events', 'crashes', 'remote-config', 'location'].some((f) => Countly.check_consent(f))).toBe(false);
  });

  it('set_location replaces the location values, and disable_location_tracking sends a location erase request', async () => {
    const inst = init();
    await inst.ready;
    Countly.set_location('DE', 'Berlin', '52.52,13.40', '10.0.0.1');
    Countly.begin_session();
    const located = queued().filter((r) => r.country_code === 'DE');
    expect(located.map((r) => [r.city, r.location, r.ip_address])).toEqual([['Berlin', '52.52,13.40', '10.0.0.1']]);
    Countly.disable_location_tracking();
    expect(queued().filter((r) => r.location === '')).toHaveLength(1);
  });

  it('clear_crash_breadcrumbs removes the breadcrumbs recorded so far', async () => {
    const inst = init();
    await inst.ready;
    Countly.add_log('before the clear');
    Countly.clear_crash_breadcrumbs();
    Countly.add_log('after the clear');
    Countly.log_error(new Error('boom'));
    const crashes = queued().filter((r) => r.crash).map((r) => JSON.parse(r.crash));
    expect(crashes.map((c) => c._logs)).toEqual(['after the clear']);
  });

  it('add_custom_network_request_headers adds the headers to the requests sent afterwards', async () => {
    const inst = init();
    await inst.ready;
    Countly.add_custom_network_request_headers({ 'X-Token': 'rotated' });
    Countly.fetch_remote_config();
    await vi.waitFor(() => expect(sentWith('rc')).toHaveLength(1));
    expect(new Headers(sentWith('rc')[0][1].headers).get('X-Token')).toBe('rotated');
  });

  it('Countly.remoteConfig: a registered callback hears every download, removeDownloadCallback stops it, clearAll deletes the values', async () => {
    const inst = init();
    await inst.ready;
    const heard = vi.fn();
    Countly.remoteConfig.registerDownloadCallback(heard);
    Countly.fetch_remote_config();
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    expect(heard).toHaveBeenCalledWith('Success', null, true, { color: { value: 'red', isCurrentUsersData: true } });
    expect(Countly.get_remote_config()).toEqual({ color: 'red' });
    Countly.remoteConfig.clearAll();
    expect(Countly.get_remote_config()).toEqual({});
    Countly.remoteConfig.removeDownloadCallback(heard);
    Countly.fetch_remote_config();
    await vi.waitFor(() => expect(sentWith('rc')).toHaveLength(2));
    await vi.waitFor(() => expect(Countly.get_remote_config()).toEqual({ color: 'red' }));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('Countly.remoteConfig testing helpers download the variants and the experiments, and enroll into a variant', async () => {
    const inst = init();
    await inst.ready;
    const variantsDone = vi.fn();
    Countly.remoteConfig.testingDownloadVariantInformation(variantsDone);
    await vi.waitFor(() => expect(variantsDone).toHaveBeenCalledWith('Success', null));
    expect(Countly.remoteConfig.testingGetAllVariants()).toEqual({ color: ['red', 'blue'] });
    expect(Countly.remoteConfig.testingGetVariantsForKey('color')).toEqual(['red', 'blue']);
    expect(Countly.remoteConfig.testingGetVariantsForKey('size')).toBe(null);

    const experimentsDone = vi.fn(() => {
      expect(Countly.remoteConfig.testingGetAllExperimentInfo()).toHaveProperty('exp1');
    });
    Countly.remoteConfig.testingDownloadExperimentInformation(experimentsDone);
    await vi.waitFor(() => expect(experimentsDone).toHaveBeenCalledWith('Success', null));
    expect(Countly.remoteConfig.testingGetAllExperimentInfo()).toEqual({
      exp1: { experimentID: 'exp1', experimentName: 'Colors', experimentDescription: 'which color', currentVariant: 'red', variants: { red: { color: 'red' } } },
    });

    const enrolled = vi.fn();
    Countly.remoteConfig.testingEnrollIntoVariant('color', 'blue', enrolled);
    await vi.waitFor(() => expect(enrolled).toHaveBeenCalledWith('Success', null));
    expect(paramsOf(...sentWith('ab_enroll_variant')[0]).get('variant')).toBe('blue');
  });

  it('Countly.remoteConfig.exitABTestsForKeys queues the exit request', async () => {
    const inst = init();
    await inst.ready;
    Countly.remoteConfig.exitABTestsForKeys(['color']);
    expect(queued().filter((r) => r.method === 'ab_opt_out').map((r) => r.keys)).toEqual(['["color"]']);
  });

  it('before init, the calls wait in Countly.q and run at the end of init, and the getters give their values before init', async () => {
    expect(Countly.remoteConfig.testingGetAllVariants()).toBeUndefined();
    expect(Countly.remoteConfig.testingGetVariantsForKey('color')).toBe(null);
    expect(Countly.remoteConfig.testingGetAllExperimentInfo()).toBeUndefined();
    Countly.remoteConfig.exitABTestsForKeys(['early']);
    Countly.add_log('kept before init');
    Countly.clear_crash_breadcrumbs();
    const inst = init();
    await inst.ready;
    expect(queued().filter((r) => r.method === 'ab_opt_out').map((r) => r.keys)).toEqual(['["early"]']);
    Countly.log_error(new Error('boom'));
    const crashes = queued().filter((r) => r.crash).map((r) => JSON.parse(r.crash));
    expect(crashes.map((c) => c._logs || '')).toEqual(['']);
  });

  it('set_id without an ID is ignored with a warning', async () => {
    const inst = init();
    await inst.ready;
    const before = Countly.get_device_id();
    Countly.set_id(null);
    expect(Countly.get_device_id()).toBe(before);
    expect(warned('set_id, the device ID must be a non-empty string')).toBe(true);
  });
});
