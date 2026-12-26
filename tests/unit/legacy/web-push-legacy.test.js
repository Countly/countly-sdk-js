import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'PUSH_KEY';
const keyBytes = Uint8Array.from([4, ...Array.from({ length: 64 }, (_, i) => (i * 5 + 1) % 256)]);
const VAPID = btoa(String.fromCharCode(...keyBytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const pushEnv = () => {
  const listeners = {};
  let subscription = null;
  const worker = { scriptURL: new URL('/countly_sw.js', location.href).href, state: 'activated', postMessage() {}, addEventListener() {}, removeEventListener() {} };
  const pushManager = {
    getSubscription: vi.fn(async () => subscription),
    subscribe: vi.fn(async () => {
      subscription = {
        endpoint: 'https://push.example/legacy',
        options: { applicationServerKey: keyBytes.buffer },
        toJSON: () => ({ endpoint: 'https://push.example/legacy', keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: vi.fn(async () => { subscription = null; return true; }),
      };
      return subscription;
    }),
  };
  const registration = { scope: new URL('/countly-push/', location.href).href, active: worker, pushManager, update: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      controller: null,
      getRegistration: vi.fn(async () => undefined),
      register: vi.fn(async () => registration),
      addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
      removeEventListener() {},
    },
  });
  window.PushManager = function PushManager() {};
  globalThis.Notification = { permission: 'granted', requestPermission: vi.fn(async () => 'granted') };
  return { deliver: (data) => (listeners.message || []).forEach((fn) => fn({ data, source: worker })) };
};

describe('legacy web push methods and options', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    delete navigator.serviceWorker;
    delete window.PushManager;
    delete globalThis.Notification;
    localStorage.clear();
  });

  const queued = () => Countly._internals.getLocalQueues().requestQ;
  const tokens = () => queued().filter((request) => request.token_session).map((request) => [request.device_id, request.web_token]);
  /** The records of a registration, as an earlier page or countly-sdk-js stored them. */
  const storeRegistration = () => {
    localStorage.setItem(`${APP}/cly_push_endpoint`, 'https://push.example/legacy');
    localStorage.setItem(`${APP}/cly_push_vapid_key`, VAPID);
    localStorage.setItem(`${APP}/cly_push_scope`, 'https://site.example/stored-push/');
  };
  const nextPage = (extra) => Countly.init({
    app_key: APP, url: 'https://try.count.ly', device_id: 'user', test_mode: true, enable_orientation_tracking: false,
    disable_sdk_behavior_settings_updates: true, push_vapid_public_key: VAPID, ...extra,
  });

  it('a later page looks for the registration under the scope it was made with, before the configured one', async () => {
    pushEnv();
    storeRegistration();
    await nextPage({ push_service_worker_scope: '/configured-push/' }).ready;
    await vi.waitFor(() => expect(navigator.serviceWorker.getRegistration).toHaveBeenCalled());
    expect(navigator.serviceWorker.getRegistration.mock.calls[0][0]).toBe('https://site.example/stored-push/');
  });

  it('a later page takes the token away once when the visitor withdrew the notification permission', async () => {
    pushEnv();
    storeRegistration();
    globalThis.Notification.permission = 'denied';
    await nextPage().ready;
    await vi.waitFor(() => expect(tokens()).toEqual([['user', 'BLACKLISTED']]));
    expect(localStorage.getItem(`${APP}/cly_push_endpoint`)).toBeNull();
  });

  it('looks for its worker under the stored scope also when the notification permission is gone, to take the server details back', async () => {
    pushEnv();
    storeRegistration();
    globalThis.Notification.permission = 'denied';
    await nextPage({ push_vapid_public_key: undefined, push_service_worker_scope: '/configured-push/' }).ready;
    await vi.waitFor(() => expect(tokens()).toEqual([['user', 'BLACKLISTED']]));
    expect(navigator.serviceWorker.getRegistration.mock.calls.map(([scope]) => scope)).toEqual(['https://site.example/stored-push/']);
  });

  it('leaves push off when another tab turned it off, and subscribes again once another tab turned it on', async () => {
    pushEnv();
    const instance = nextPage();
    await instance.ready;
    await vi.waitFor(() => expect(tokens()).toHaveLength(1));
    // another tab turns push off: what the tabs share changes, this page is not told
    for (const name of ['endpoint', 'vapid_key', 'scope', 'session_token', 'token_owner']) localStorage.removeItem(`${APP}/cly_push_${name}`);
    localStorage.setItem(`${APP}/cly_push_opt_out`, 'true');
    Countly.change_id('second', false);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(tokens().filter(([id, token]) => id === 'second' && token !== 'BLACKLISTED')).toEqual([]);
    localStorage.removeItem(`${APP}/cly_push_opt_out`);
    Countly.change_id('third', false);
    await vi.waitFor(() => expect(tokens().filter(([id, token]) => id === 'third' && token !== 'BLACKLISTED')).toHaveLength(1));
  });

  it('keeps no merged device IDs once the next page starts afresh with clear_stored_id for someone else', async () => {
    pushEnv();
    globalThis.Notification.permission = 'default';
    localStorage.setItem(`${APP}/cly_push_merged_ids`, '[["visitor","alice@example.com"]]');
    await nextPage({ device_id: 'alice@example.com', clear_stored_id: true }).ready;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(localStorage.getItem(`${APP}/cly_push_merged_ids`)).toBe('[["visitor","alice@example.com"]]');
    await Countly.halt();
    localStorage.setItem(`${APP}/cly_push_merged_ids`, '[["visitor","alice@example.com"]]');
    await nextPage({ device_id: 'someone else', clear_stored_id: true }).ready;
    await vi.waitFor(() => expect(localStorage.getItem(`${APP}/cly_push_merged_ids`)).toBeNull());
  });

  it('enable_push_notifications, record_push_action, the listener options and disable_push_notifications', async () => {
    const env = pushEnv();
    const heard = [];
    const inst = Countly.init({
      app_key: APP, url: 'https://try.count.ly', test_mode: true,
      disable_sdk_behavior_settings_updates: true,
      push_vapid_public_key: VAPID, push_auto_register: false,
      push_notification_listener: (e) => heard.push(e.type),
    });
    await inst.ready;
    expect(await Countly.enable_push_notifications()).toEqual({ subscribed: true, endpoint: 'https://push.example/legacy' });
    expect(queued().some((r) => r.token_provider === 'WEB' && JSON.parse(r.web_token).endpoint === 'https://push.example/legacy')).toBe(true);

    Countly.record_push_action('m1', 2);
    const action = queued().flatMap((r) => (r.events ? JSON.parse(r.events) : [])).find((e) => e.key === '[CLY]_push_action');
    expect(action.segmentation).toEqual({ i: 'm1', b: 2, p: 'w' });

    env.deliver({ type: 'countly_push_received', messageId: 'm2' });
    const others = [];
    Countly.set_push_notification_listener((e) => others.push(e.type));
    env.deliver({ type: 'countly_push_closed', messageId: 'm2' });
    expect([heard, others]).toEqual([['received'], ['closed']]);

    expect(await Countly.disable_push_notifications()).toEqual({ unsubscribed: true });
    expect(queued().filter((r) => r.web_token === 'BLACKLISTED')).toHaveLength(1);
  });
});
