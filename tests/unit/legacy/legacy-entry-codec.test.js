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
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  const init = (extra = {}) => Countly.init({
    app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true,
    disable_sdk_behavior_settings_updates: true, serialize, deserialize, ...extra,
  });

  it('persists the event buffer and the device id through the codec', async () => {
    const inst = init();
    await inst.ready;
    Countly.add_event({ key: 'encoded' });
    await sleep(250);
    const rawEvents = localStorage.getItem(`countly:${APP}:eventQueue`);
    expect(rawEvents.startsWith('enc:')).toBe(true);
    expect(JSON.parse(deserialize(rawEvents))).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'encoded' })]));
    const rawId = localStorage.getItem(`countly:${APP}:deviceId`);
    expect(rawId.startsWith('enc:')).toBe(true);
    expect(JSON.parse(deserialize(rawId)).id).toBe(Countly.get_device_id());
  });

  it('a later init with the same codec reads the encoded identity and buffer back synchronously', async () => {
    const first = init();
    await first.ready;
    const id = Countly.get_device_id();
    Countly.add_event({ key: 'kept' });
    await sleep(250);
    const stored = Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]);
    Countly.halt();
    await sleep(20);
    for (const [k, v] of stored) localStorage.setItem(k, v);
    init();
    expect(Countly.get_device_id()).toBe(id);
    expect(Countly._internals.getLocalQueues().eventQ.map(e => e.key)).toEqual(['kept']);
  });

  it('migrates a legacy identity that the old SDK stored through the same codec', () => {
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
    expect(JSON.parse(localStorage.getItem(`countly:${APP}:eventQueue`))[0].key).toBe('plain');
  });
});
