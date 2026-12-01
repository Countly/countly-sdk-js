import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'OLD_COOKIE_KEY';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clearCookies = () => {
  for (const c of document.cookie.split(';')) {
    const name = c.split('=')[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
};
const init = (extra) => Countly.init({
  app_key: APP, url: 'https://try.count.ly', storage: 'cookie', test_mode: true,
  disable_sdk_behavior_settings_updates: true, ...extra,
});

/**
 * Write a cookie the way countly-sdk-js writes one: the key and the value as they are.
 * @param {string} name - cookie name, such as `${APP}/cly_id`
 * @param {string} value - cookie value
 */
const oldCookie = (name, value) => { document.cookie = `${name}=${value}; path=/`; };

/**
 * A value the way countly-sdk-js writes it when a cookie cannot carry it as it is.
 * @param {string} text - the value
 * @returns {string} the cookie value
 */
const oldEncoded = (text) => `~cly~${encodeURIComponent(text)}`;

/**
 * The events of the queued requests and of the event queue.
 * @param {{ eq: object[], rq: object[] }} queues - snapshotQueues() result
 * @returns {object[]} the events
 */
const queuedEvents = ({ eq, rq }) => [
  ...rq.flatMap((r) => (typeof r.payload.events === 'string' ? JSON.parse(r.payload.events) : r.payload.events || [])),
  ...eq,
];

describe('upgrade from countly-sdk-js with storage: "cookie"', () => {
  let originalFetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
    clearCookies();
  });
  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    vi.restoreAllMocks();
    globalThis.fetch = originalFetch;
    localStorage.clear();
    clearCookies();
  });

  it('adopts the requests and events that the old SDK wrote with the ~cly~ prefix', async () => {
    const metrics = JSON.stringify({ _ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
    oldCookie(`${APP}/cly_id`, 'old-device');
    oldCookie(`${APP}/cly_id_type`, '0');
    oldCookie(`${APP}/cly_queue`, oldEncoded(JSON.stringify([
      { app_key: APP, device_id: 'old-device', begin_session: 1, metrics, timestamp: 1700000000000, hour: 10, dow: 2 },
    ])));
    oldCookie(`${APP}/cly_event`, oldEncoded(JSON.stringify([
      { key: 'checkout; step 2', count: 1, timestamp: 1700000000001, hour: 10, dow: 2 },
    ])));
    const inst = init();
    await inst.ready;
    await sleep(150);
    expect(Countly.get_device_id()).toBe('old-device');
    const queues = inst.snapshotQueues();
    expect(queues.rq.find((r) => r.payload.timestamp === 1700000000000)?.payload.metrics).toBe(metrics);
    expect(queuedEvents(queues).map((e) => e.key)).toContain('checkout; step 2');
  });

  it('adopts them under a namespace too', async () => {
    oldCookie(`shop/${APP}/cly_id`, 'old-device');
    oldCookie(`shop/${APP}/cly_event`, oldEncoded(JSON.stringify([
      { key: 'checkout; step 2', count: 1, timestamp: 1700000000001, hour: 10, dow: 2 },
    ])));
    const inst = init({ namespace: 'shop' });
    await inst.ready;
    await sleep(150);
    expect(Countly.get_device_id()).toBe('old-device');
    expect(queuedEvents(inst.snapshotQueues()).map((e) => e.key)).toContain('checkout; step 2');
  });

  it('keeps a device ID that the old SDK wrote with a percent sign as it was', async () => {
    oldCookie(`${APP}/cly_id`, 'user%40example.com');
    oldCookie(`${APP}/cly_id_type`, '0');
    const inst = init();
    await inst.ready;
    expect(Countly.get_device_id()).toBe('user%40example.com');
    expect(Countly.get_device_id_type()).toBe(Countly.DeviceIdType.DEVELOPER_SUPPLIED);
  });

  it('deletes the old device ID cookies at clear_stored_id', async () => {
    oldCookie(`${APP}/cly_id`, 'old-device');
    oldCookie(`${APP}/cly_id_type`, '0');
    const inst = init({ clear_stored_id: true });
    await inst.ready;
    expect(Countly.get_device_id()).not.toBe('old-device');
    expect(document.cookie).not.toContain(`${APP}/cly_id=`);
    expect(document.cookie).not.toContain(`${APP}/cly_id_type=`);
  });

  it('deletes them under a namespace too', async () => {
    oldCookie(`shop/${APP}/cly_id`, 'old-device');
    const inst = init({ namespace: 'shop', clear_stored_id: true });
    await inst.ready;
    expect(document.cookie).not.toContain(`shop/${APP}/cly_id=`);
  });

  it('keeps the percent signs of a value that the old SDK wrote as it is', async () => {
    oldCookie(`${APP}/cly_id`, 'old-device');
    oldCookie(`${APP}/cly_remote_configs`, JSON.stringify({ discount: '100%', banner: 'spring%20sale' }));
    const inst = init();
    await inst.ready;
    expect(Countly.get_remote_config()).toEqual({ discount: '100%', banner: 'spring%20sale' });
  });
});
