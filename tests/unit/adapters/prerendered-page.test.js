import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';
import { createClient, sessions, events, views, users, remoteConfig, DeviceIdType } from '../../../src/entries/browser.js';

const APP = 'PRERENDERED_KEY';
const URL_ = 'https://try.count.ly';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let prerendering;
let sent;
let originalFetch;

const open = () => {
  prerendering = false;
  document.dispatchEvent(new Event('prerenderingchange'));
};
const recorded = () => sent.filter((params) => params.events).flatMap((params) => JSON.parse(params.events));
const views_ = () => recorded().filter((e) => e.key === '[CLY]_view' && e.segmentation.visit === 1).map((e) => e.segmentation.name);

beforeEach(() => {
  sent = [];
  prerendering = true;
  Object.defineProperty(document, 'prerendering', { configurable: true, get: () => prerendering });
  originalFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (url, options) => {
    const params = Object.fromEntries(new URLSearchParams(typeof options?.body === 'string' ? options.body : ''));
    sent.push(params);
    const answer = params.method === 'sc' ? { v: 1, t: 1, c: {} } : params.method === 'rc' ? { color: 'red' } : { result: 'Success' };
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  });
  vi.stubGlobal('XMLHttpRequest', undefined);
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  Countly.halt();
  delete document.prerendering;
  vi.unstubAllGlobals();
  globalThis.fetch = originalFetch;
  localStorage.clear();
  sessionStorage.clear();
});

describe('the classic SDK on a page that the browser prepares in advance', () => {
  it('starts nothing until the visitor opens the page, and then as on a normal page', async () => {
    const instance = Countly.init({ app_key: APP, url: URL_ });
    Countly.track_sessions();
    Countly.track_pageview('page');
    instance.add_event({ key: 'from_instance' });
    instance.userData.set('plan', 'gold');
    instance.userData.save();
    await sleep(700);
    expect(sent).toEqual([]);
    expect(Object.keys(Countly.i ?? {})).toEqual([]);
    const openedAt = Date.now();
    open();
    expect(Countly.i[APP]).toBeTypeOf('object');
    await vi.waitFor(() => expect(views_()).toEqual(['page']), { timeout: 3000 });
    expect(sent.filter((params) => params.begin_session)).toHaveLength(1);
    expect(Math.min(...recorded().map((e) => e.timestamp))).toBeGreaterThanOrEqual(openedAt);
    expect(recorded().map((e) => e.key)).toContain('from_instance');
    await vi.waitFor(() => expect(sent.some((params) => (params.user_details ?? '').includes('gold'))).toBe(true), { timeout: 3000 });
    instance.add_event({ key: 'later' });
    await vi.waitFor(() => expect(recorded().map((e) => e.key)).toContain('later'), { timeout: 3000 });
    expect(instance.get_device_id()).toBe(Countly.get_device_id());
  });

  it('has the device ID and the stored remote config at once', () => {
    localStorage.setItem(`${APP}/cly_remote_configs`, JSON.stringify({ color: 'blue' }));
    Countly.init({ app_key: APP, url: URL_ });
    const id = Countly.get_device_id();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Countly.get_device_id_type()).toBe(Countly.DeviceIdType.SDK_GENERATED);
    expect(Countly.get_remote_config('color')).toBe('blue');
    open();
    expect(Countly.get_device_id()).toBe(id);
    expect(Countly.get_device_id_type()).toBe(Countly.DeviceIdType.SDK_GENERATED);
  });

  it('uses the ID the site gives, and the stored one before it', () => {
    Countly.init({ app_key: APP, url: URL_, device_id: 'given' });
    expect(Countly.get_device_id()).toBe('given');
    expect(Countly.get_device_id_type()).toBe(Countly.DeviceIdType.DEVELOPER_SUPPLIED);
    localStorage.setItem(`${APP}/cly_id`, 'stored');
    localStorage.setItem(`${APP}/cly_id_type`, '0');
    expect(Countly.get_device_id()).toBe('stored');
    open();
    expect(Countly.get_device_id()).toBe('stored');
  });

  it('sends the calls of each app to that app, and stops waiting when it is halted', async () => {
    Countly.init({ app_key: APP, url: URL_ });
    const second = Countly.init({ app_key: 'SECOND', url: URL_ });
    second.add_event({ key: 'for_second' });
    Countly.add_event({ key: 'for_first' });
    open();
    const appOf = () => Object.fromEntries(sent.filter((params) => params.events).flatMap((params) => JSON.parse(params.events).map((e) => [e.key, params.app_key])));
    await vi.waitFor(() => expect(appOf()).toMatchObject({ for_first: APP, for_second: 'SECOND' }), { timeout: 3000 });
    Countly.halt();
    prerendering = true;
    sent = [];
    Countly.init({ app_key: APP, url: URL_ });
    Countly.add_event({ key: 'dropped' });
    Countly.halt();
    open();
    await sleep(700);
    expect(sent).toEqual([]);
    expect(Countly.q).toEqual([]);
  });

  it('starts at once with ignore_prefetch turned off', async () => {
    Countly.init({ app_key: APP, url: URL_, ignore_prefetch: false });
    await vi.waitFor(() => expect(sent.some((params) => params.method === 'sc')).toBe(true));
  });
});

describe('a client on a page that the browser prepares in advance', () => {
  const start = (extra) => createClient({ appKey: APP, url: URL_, ...extra }).use(sessions()).use(events()).use(views()).use(users()).use(remoteConfig());

  it('sends and stores nothing until the visitor opens the page, and then what was recorded, with the time of that moment', async () => {
    // a page that is prepared in advance has a copy of the storage of the tab it is prepared in
    sessionStorage.setItem(`countly:${APP}:queue`, JSON.stringify([{ id: 'copy', url: '/i', method: 'POST', payload: { app_key: APP, device_id: 'x', from_open_page: 1 } }]));
    const client = start();
    const fetched = client.remoteConfig.fetch();
    client.events.track({ key: 'early' });
    const viewId = client.views.start('page');
    client.users.set({ name: 'a' });
    expect(viewId).toBeTypeOf('string');
    await sleep(600);
    expect(sent).toEqual([]);
    const stored = JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    expect(stored).not.toContain('early');
    expect(stored).not.toContain('"name":"a"');
    // once it is opened it has the storage of the tab, which the open page has emptied
    sessionStorage.clear();
    const openedAt = Date.now();
    open();
    await vi.waitFor(() => expect(recorded().map((e) => e.key)).toEqual(expect.arrayContaining(['early', '[CLY]_view'])), { timeout: 3000 });
    await fetched;
    expect(client.remoteConfig.getAll()).toEqual({ color: 'red' });
    expect(sent.filter((params) => params.begin_session)).toHaveLength(1);
    expect(sent.some((params) => params.from_open_page)).toBe(false);
    for (const params of sent.filter((p) => !p.method)) expect(Number(params.timestamp)).toBeGreaterThanOrEqual(openedAt);
    for (const event of recorded()) expect(event.timestamp).toBeGreaterThanOrEqual(openedAt);
    await client.destroy();
  });

  it('has the device ID at once and keeps it', async () => {
    const client = start();
    const { deviceId } = client;
    expect(deviceId).toMatch(/^[0-9a-f-]{36}$/);
    open();
    await client.ready;
    expect(client.deviceId).toBe(deviceId);
    expect(client.deviceIdType).toBe(DeviceIdType.SDK_GENERATED);
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(`countly:${APP}:deviceId`)).id).toBe(deviceId));
    await client.destroy();
  });

  it('takes the requests that the open page left unsent', async () => {
    const client = start();
    localStorage.setItem(`countly:${APP}:queue`, JSON.stringify([{ id: 'left', url: '/i', method: 'POST', payload: { app_key: APP, device_id: 'x', left_by_open_page: 1 } }]));
    open();
    await vi.waitFor(() => expect(sent.some((params) => params.left_by_open_page)).toBe(true), { timeout: 3000 });
    await client.destroy();
  });

  it('sends nothing when it is destroyed before the page is opened', async () => {
    const client = start();
    client.events.track({ key: 'early' });
    await client.destroy();
    open();
    await sleep(300);
    expect(sent).toEqual([]);
  });

  it('starts at once with ignorePrefetch turned off', async () => {
    const client = start({ ignorePrefetch: false });
    await vi.waitFor(() => expect(sent.some((params) => params.method === 'sc')).toBe(true));
    await client.destroy();
  });
});
