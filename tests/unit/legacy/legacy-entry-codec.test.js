import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'CODEC_KEY';
const serialize = (v) => 'enc:' + JSON.stringify(v);
const deserialize = (d) => JSON.parse(String(d).slice(4));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('legacy entry — custom serialize/deserialize reach the SDK storage', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
    sessionStorage.clear();
  });

  const init = (extra = {}) => Countly.init({
    app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true,
    disable_sdk_behavior_settings_updates: true, serialize, deserialize, ...extra,
  });

  it('persists the event buffer through the codec and the device id as it is, under the countly-sdk-js keys', async () => {
    const inst = init();
    await inst.ready;
    Countly.add_event({ key: 'encoded' });
    await sleep(250);
    const rawEvents = sessionStorage.getItem(`${APP}/cly_event`);
    expect(rawEvents.startsWith('enc:')).toBe(true);
    expect(deserialize(rawEvents)).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'encoded' })]));
    const rawId = localStorage.getItem(`${APP}/cly_id`);
    expect(rawId).toBe(Countly.get_device_id());
  });

  it('a later init with the same codec reads the encoded identity and buffer back synchronously', async () => {
    const first = init();
    await first.ready;
    const id = Countly.get_device_id();
    Countly.add_event({ key: 'kept' });
    await sleep(250);
    const stored = Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]);
    const storedInTab = Object.keys(sessionStorage).map((k) => [k, sessionStorage.getItem(k)]);
    Countly.halt();
    await sleep(20);
    for (const [k, v] of stored) localStorage.setItem(k, v);
    for (const [k, v] of storedInTab) sessionStorage.setItem(k, v);
    init();
    expect(Countly.get_device_id()).toBe(id);
    expect(Countly._internals.getLocalQueues().eventQ.map(e => e.key)).toEqual(['kept']);
  });

  it('reads a device ID that countly-sdk-js stored through the same codec', () => {
    localStorage.setItem(`${APP}/cly_id`, serialize('legacy-user'));
    localStorage.setItem(`${APP}/cly_id_type`, serialize(0));
    init();
    expect(Countly.get_device_id()).toBe('legacy-user');
    expect(Countly.get_device_id_type()).toBe(0);
  });

  it('without a codec the storage stays plain JSON', async () => {
    const inst = Countly.init({ app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true, disable_sdk_behavior_settings_updates: true });
    await inst.ready;
    Countly.add_event({ key: 'plain' });
    await sleep(250);
    expect(JSON.parse(sessionStorage.getItem(`${APP}/cly_event`))[0].key).toBe('plain');
  });

  it('uses the storage object of the page for the values of the page too, through the codec', async () => {
    const stored = {};
    const storage = {
      getItem: (key) => (key in stored ? stored[key] : null),
      setItem: (key, value) => { stored[key] = value; },
      removeItem: (key) => { delete stored[key]; },
    };
    const inst = init({ storage });
    await inst.ready;
    Countly._internals.setValueInStorage('cly_test', { a: 1 });
    expect(stored[`${APP}/cly_test`]).toBe(serialize({ a: 1 }));
    expect(Countly._internals.getValueFromStorage('cly_test')).toEqual({ a: 1 });
    expect(stored[`${APP}/cly_id`]).toBe(Countly.get_device_id());
    Countly._internals.removeValueFromStorage('cly_test');
    expect(stored).not.toHaveProperty(`${APP}/cly_test`);
  });
});
