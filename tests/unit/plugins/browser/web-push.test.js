import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../../src/testing/index.js';
import { events } from '../../../../src/plugins/events/index.js';
import { webPush } from '../../../../src/plugins/browser/web-push/index.js';
import { enableTempConsentMode } from '../../../../src/plugins/temp-consent/index.js';
import { optOut } from '../../../../src/legacy/opt-out.js';

const keyBytes = Uint8Array.from([4, ...Array.from({ length: 64 }, (_, i) => (i * 7 + 3) % 256)]);
const toBase64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const VAPID = toBase64Url(keyBytes);

const pushEnv = ({ permission = 'granted', existing = null, registered = false } = {}) => {
  const posted = [];
  const listeners = {};
  const scope = new URL('/countly-push/', location.href).href;
  const worker = {
    scriptURL: new URL('/countly_sw.js', location.href).href,
    state: 'activated',
    postMessage: (m) => posted.push(m),
    addEventListener() {},
    removeEventListener() {},
  };
  let subscription = existing;
  const makeSubscription = (endpoint, key) => ({
    endpoint,
    options: { applicationServerKey: key.buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: 'p256', auth: 'auth' } }),
    unsubscribe: vi.fn(async () => { subscription = null; return true; }),
  });
  const pushManager = {
    getSubscription: vi.fn(async () => subscription),
    subscribe: vi.fn(async ({ applicationServerKey }) => {
      subscription = makeSubscription('https://push.example/endpoint-1', applicationServerKey);
      return subscription;
    }),
  };
  const registration = { scope, active: worker, pushManager, update: vi.fn(async () => {}) };
  let isRegistered = registered;
  const serviceWorker = {
    controller: null,
    getRegistration: vi.fn(async () => (isRegistered ? registration : undefined)),
    register: vi.fn(async () => { isRegistered = true; return registration; }),
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
  };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: serviceWorker });
  window.PushManager = function PushManager() {};
  globalThis.Notification = { permission, requestPermission: vi.fn(async () => permission) };
  return {
    posted,
    pushManager,
    serviceWorker,
    makeSubscription,
    subscription: () => subscription,
    listenerCount: () => (listeners.message || []).length,
    deliver: (data) => (listeners.message || []).forEach((fn) => fn({ data, source: worker })),
  };
};

const tokenRequests = (client) => client.snapshotQueues().rq
  .filter((e) => e.payload.token_session !== undefined)
  .map((e) => ({ deviceId: e.payload.device_id, token: e.payload.web_token, provider: e.payload.token_provider }));
const pushActions = (client) => {
  const { rq, eq } = client.snapshotQueues();
  return [...rq.flatMap((e) => e.payload.events || []), ...eq].filter((e) => e.key === '[CLY]_push_action');
};

const build = (extra = {}) => createTestClient({ testMode: true, deviceId: 'visitor', pushVapidPublicKey: VAPID, pushAutoRegister: false, ...extra })
  .use(events()).use(webPush());

const buildUndecided = (storage = memoryStorage()) => {
  const tempConsent = enableTempConsentMode(storage);
  return build({ storage: tempConsent.backend, tempConsent, requireConsent: true });
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete navigator.serviceWorker;
  delete window.PushManager;
  delete globalThis.Notification;
  localStorage.clear();
});

describe('web push (guide § Push Notifications, Browser SDKs)', () => {
  it('enable registers the worker under its own scope, subscribes with the VAPID key and queues the token', async () => {
    const env = pushEnv();
    const client = build();
    await client.ready;
    const result = await client.webPush.enable();
    expect(result).toEqual({ subscribed: true, endpoint: 'https://push.example/endpoint-1' });
    expect(env.serviceWorker.register).toHaveBeenCalledWith('/countly_sw.js', { scope: new URL('/countly-push/', location.href).href });
    expect(Array.from(new Uint8Array(env.pushManager.subscribe.mock.calls[0][0].applicationServerKey))).toEqual(Array.from(keyBytes));
    const [token] = tokenRequests(client);
    expect(token).toMatchObject({ deviceId: 'visitor', provider: 'WEB' });
    expect(JSON.parse(token.token).endpoint).toBe('https://push.example/endpoint-1');
  });

  it('enable reports why it did not subscribe', async () => {
    expect(await build().webPush.enable()).toEqual({ subscribed: false, reason: 'unsupported' });
    pushEnv({ permission: 'denied' });
    expect(await build({ pushVapidPublicKey: undefined }).webPush.enable()).toEqual({ subscribed: false, reason: 'missing_vapid_key' });
    expect(await build({ pushVapidPublicKey: 'not-a-key' }).webPush.enable()).toEqual({ subscribed: false, reason: 'invalid_vapid_key' });
    expect(await build().webPush.enable()).toEqual({ subscribed: false, reason: 'denied' });
    const noConsent = build({ requireConsent: true });
    await noConsent.ready;
    expect(await noConsent.webPush.enable()).toEqual({ subscribed: false, reason: 'no_consent' });
  });

  it('reuses a subscription made with the same key and queues its token once per page', async () => {
    const env = pushEnv({ registered: true });
    const client = build();
    await client.ready;
    await client.webPush.enable();
    await client.webPush.enable();
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(tokenRequests(client)).toHaveLength(1);
  });

  it('disable unsubscribes, clears the token with BLACKLISTED and keeps the opt-out until enable is called', async () => {
    const env = pushEnv();
    const storage = memoryStorage();
    const client = build({ pushAutoRegister: true, storage });
    await client.ready;
    await client.webPush.enable();
    expect(await client.webPush.disable()).toEqual({ unsubscribed: true });
    expect(env.subscription()).toBeNull();
    expect(tokenRequests(client).map((t) => t.token)[1]).toBe('BLACKLISTED');

    const nextPage = build({ pushAutoRegister: true, storage });
    await nextPage.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(1);

    expect((await nextPage.webPush.enable()).subscribed).toBe(true);
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(2);
  });

  it('subscribes silently on load when permission is already granted, and not before', async () => {
    const env = pushEnv({ permission: 'default' });
    const notAsked = build({ pushAutoRegister: true });
    await notAsked.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(env.pushManager.subscribe).not.toHaveBeenCalled();
    expect(globalThis.Notification.requestPermission).not.toHaveBeenCalled();

    globalThis.Notification.permission = 'granted';
    const granted = build({ pushAutoRegister: true });
    await granted.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(tokenRequests(granted)).toHaveLength(1);
  });

  it('withdrawing push consent unsubscribes and clears the token, without counting as an opt-out', async () => {
    const env = pushEnv();
    const client = build({ requireConsent: true, pushAutoRegister: true });
    await client.ready;
    client.giveConsent(['push']);
    await vi.advanceTimersByTimeAsync(10);
    expect(tokenRequests(client)).toHaveLength(1);
    client.removeConsent(['push']);
    await vi.advanceTimersByTimeAsync(10);
    expect(env.subscription()).toBeNull();
    expect(tokenRequests(client)[1].token).toBe('BLACKLISTED');
    client.giveConsent(['push']);
    await vi.advanceTimersByTimeAsync(10);
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(2);
  });

  it.each([['refuses', null, ['BLACKLISTED']], ['accepts', 'https://push.example/endpoint-1', []]])('an undecided visitor who %s the consent decides about the subscription of an earlier visit', async (answer, endpoint, tokens) => {
    const env = pushEnv();
    const storage = memoryStorage();
    const earlier = build({ storage });
    await earlier.ready;
    await earlier.webPush.enable();
    const client = buildUndecided(storage);
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    const before = tokenRequests(client).length;
    expect(env.subscription()?.endpoint).toBe('https://push.example/endpoint-1');
    if (answer === 'refuses') client.removeConsent('all');
    else client.giveConsent('all');
    await vi.advanceTimersByTimeAsync(10);
    expect(env.subscription()?.endpoint ?? null).toBe(endpoint);
    expect(tokenRequests(client).slice(before).map((r) => r.token)).toEqual(tokens);
  });

  it('an undecided visitor without a subscription refuses the consent, and push does nothing', async () => {
    const env = pushEnv();
    const client = buildUndecided();
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    env.serviceWorker.getRegistration.mockClear();
    client.removeConsent('all');
    await vi.advanceTimersByTimeAsync(10);
    expect(env.serviceWorker.getRegistration).not.toHaveBeenCalled();
    expect(tokenRequests(client)).toEqual([]);
  });

  it('records a click the worker hands over once, tells the listener, and acknowledges it', async () => {
    const env = pushEnv({ registered: true });
    const heard = [];
    const client = build({ pushNotificationListener: (e) => heard.push(e) });
    await client.ready;
    await client.webPush.enable();
    const click = { type: 'countly_push_action', aid: 'a1', messageId: 'm1', buttonIndex: 1, buttonTitle: 'Open', url: 'https://site.example/sale', title: 'Sale', ts: Date.now() };
    env.deliver(click);
    env.deliver(click);
    const [action, ...rest] = pushActions(client);
    expect(rest).toHaveLength(0);
    expect(action.segmentation).toEqual({ i: 'm1', b: 1, p: 'w' });
    expect(heard.map((e) => [e.type, e.messageId, e.buttonIndex])).toEqual([['clicked', 'm1', 1]]);
    expect(env.posted.filter((m) => m.type === 'countly_push_ack').map((m) => m.aid)).toEqual(['a1', 'a1']);
    env.deliver({ type: 'countly_push_received', messageId: 'm2', title: 'New' });
    env.deliver({ type: 'countly_push_closed', messageId: 'm2' });
    expect(heard.slice(1).map((e) => e.type)).toEqual(['received', 'closed']);
  });

  it('leaves a click with the worker while push consent is missing', async () => {
    const env = pushEnv({ registered: true });
    const client = build({ requireConsent: true });
    await client.ready;
    env.deliver({ type: 'countly_push_action', aid: 'a1', messageId: 'm1', buttonIndex: 0 });
    expect(pushActions(client)).toHaveLength(0);
    expect(env.posted.some((m) => m.type === 'countly_push_ack')).toBe(false);
  });

  it('a device ID change without merge clears the token under the leaving user and registers the next one', async () => {
    const env = pushEnv();
    const client = build({ pushAutoRegister: true });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    client.changeDeviceID('next user', { merge: false });
    await vi.advanceTimersByTimeAsync(10);
    const tokens = tokenRequests(client);
    expect(tokens.map((t) => [t.deviceId, t.token === 'BLACKLISTED' ? 'cleared' : 'token'])).toEqual([['visitor', 'token'], ['visitor', 'cleared'], ['next user', 'token']]);
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(1);
  });

  it('after a change without merge, the next user waits for their own consent and reuses the subscription', async () => {
    const env = pushEnv();
    const client = build({ requireConsent: true, pushAutoRegister: true });
    await client.ready;
    client.giveConsent(['push']);
    await vi.advanceTimersByTimeAsync(10);
    client.changeDeviceID('next user', { merge: false });
    await vi.advanceTimersByTimeAsync(10);
    expect(tokenRequests(client).map((t) => [t.deviceId, t.token === 'BLACKLISTED' ? 'cleared' : 'token'])).toEqual([['visitor', 'token'], ['visitor', 'cleared']]);
    expect(env.subscription()).not.toBeNull();
    client.giveConsent(['push']);
    await vi.advanceTimersByTimeAsync(10);
    expect(tokenRequests(client).map((t) => t.deviceId)).toEqual(['visitor', 'visitor', 'next user']);
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(1);
  });

  it('takes the token away from the previous user when a page starts with another device ID, as with clear_stored_id', async () => {
    pushEnv();
    const storage = memoryStorage();
    const first = build({ storage, deviceId: 'old user' });
    await first.ready;
    await first.webPush.enable();
    const next = build({ storage, deviceId: 'new user', clearStoredID: true });
    await next.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(tokenRequests(next).filter((t) => t.token === 'BLACKLISTED').map((t) => t.deviceId)).toEqual(['old user']);
  });

  it('opting out unsubscribes and keeps the browser unsubscribed after opting in again', async () => {
    const env = pushEnv();
    const storage = memoryStorage();
    const client = build({ pushAutoRegister: true, storage }).use(optOut());
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    client.optOut();
    await vi.advanceTimersByTimeAsync(10);
    expect(env.subscription()).toBeNull();
    client.optIn();
    const nextPage = build({ pushAutoRegister: true, storage });
    await nextPage.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(1);
  });

  it('listens to the worker from the start, handles what arrives before its records are read, and stops on halt', async () => {
    const env = pushEnv({ registered: true });
    const heard = [];
    const client = build({ pushNotificationListener: (e) => heard.push(e.type) });
    expect(env.listenerCount()).toBe(1);
    env.deliver({ type: 'countly_push_received', messageId: 'm0' });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(heard).toEqual(['received']);
    client.halt();
    expect(env.listenerCount()).toBe(0);
  });

  it('tells the worker what it needs to record a click while no page is open', async () => {
    const env = pushEnv({ registered: true });
    const client = build({ appVersion: '2.1' });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    const ready = env.posted.find((m) => m.type === 'countly_push_ready');
    expect(ready.config).toMatchObject({ url: `${client.config.url}/i`, app_key: client.config.appKey, device_id: 'visitor', t: 0, av: '2.1' });
    expect(ready.owner).toEqual({ device_id: 'visitor', t: 0 });
  });
});

describe('web push token lifecycle (guide § Push Notifications, Token Lifecycle)', () => {
  const summary = (client) => tokenRequests(client).map((t) => [t.deviceId, t.token === 'BLACKLISTED' ? 'cleared' : 'token']);

  it('sends the token again for the current user after the server URL changes', async () => {
    pushEnv();
    const client = build({ pushAutoRegister: true });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    client.changeServerUrl('https://moved.example');
    await vi.advanceTimersByTimeAsync(10);
    expect(summary(client)).toEqual([['visitor', 'token'], ['visitor', 'token']]);
  });

  it('sends nothing after a server URL change when no token was registered', async () => {
    pushEnv({ permission: 'default' });
    const client = build({ pushAutoRegister: true });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    client.changeServerUrl('https://moved.example');
    await vi.advanceTimersByTimeAsync(10);
    expect(summary(client)).toEqual([]);
  });

  it('clears the token once when the permission was taken back since the last page', async () => {
    pushEnv();
    const storage = memoryStorage();
    const first = build({ storage, pushAutoRegister: true });
    await first.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(summary(first)).toEqual([['visitor', 'token']]);

    globalThis.Notification.permission = 'denied';
    const second = build({ storage, pushAutoRegister: true });
    await second.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(summary(second)).toEqual([['visitor', 'cleared']]);

    const third = build({ storage, pushAutoRegister: true });
    await third.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(summary(third)).toEqual([]);
  });

  it('entering offline mode takes the token away from the leaving user, and leaving it registers the next user', async () => {
    pushEnv();
    const client = build({ pushAutoRegister: true });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    client.enableOfflineMode();
    await vi.advanceTimersByTimeAsync(10);
    expect(summary(client)).toEqual([['visitor', 'token'], ['visitor', 'cleared']]);
    await client.disableOfflineMode('logged in');
    await vi.advanceTimersByTimeAsync(10);
    expect(summary(client)).toEqual([['visitor', 'token'], ['visitor', 'cleared'], ['logged in', 'token']]);
  });

  it('a page that starts in offline mode registers the user it leaves offline mode for', async () => {
    pushEnv();
    const storage = memoryStorage();
    const first = build({ storage, pushAutoRegister: true });
    await first.ready;
    await vi.advanceTimersByTimeAsync(10);
    first.enableOfflineMode();
    await vi.advanceTimersByTimeAsync(200);
    const next = build({ storage, pushAutoRegister: true, deviceId: undefined });
    await next.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(next.deviceIdType).toBe('temporary-id');
    await next.disableOfflineMode('logged in');
    await vi.advanceTimersByTimeAsync(10);
    expect(summary(next)).toEqual([['visitor', 'token'], ['visitor', 'cleared'], ['logged in', 'token']]);
  });
});
