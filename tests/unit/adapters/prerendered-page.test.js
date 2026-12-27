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
    expect(Object.keys(localStorage).filter((key) => /cly_(id|session|queue|event)/.test(key)), 'stored before it is opened').toEqual([]);
    expect(Countly.i[APP]).toBe(instance);
    const openedAt = Date.now();
    open();
    expect(Countly.i[APP], 'the instance the page got').toBe(instance);
    await vi.waitFor(() => expect(views_()).toEqual(['page']), { timeout: 3000 });
    expect(sent.filter((params) => params.begin_session)).toHaveLength(1);
    expect(Math.min(...recorded().map((e) => e.timestamp))).toBeGreaterThanOrEqual(openedAt);
    expect(recorded().map((e) => e.key)).toContain('from_instance');
    await vi.waitFor(() => expect(sent.some((params) => (params.user_details ?? '').includes('gold'))).toBe(true), { timeout: 3000 });
    instance.add_event({ key: 'later' });
    await vi.waitFor(() => expect(recorded().map((e) => e.key)).toContain('later'), { timeout: 3000 });
    expect(instance.get_device_id()).toBe(Countly.get_device_id());
  });

  it('has the device ID and the stored remote config', async () => {
    localStorage.setItem(`${APP}/cly_remote_configs`, JSON.stringify({ color: 'blue' }));
    Countly.init({ app_key: APP, url: URL_ });
    const id = Countly.get_device_id();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Countly.get_device_id_type()).toBe(Countly.DeviceIdType.SDK_GENERATED);
    await sleep(20);
    expect(Countly.get_remote_config('color')).toBe('blue');
    open();
    expect(Countly.get_device_id()).toBe(id);
    expect(Countly.get_device_id_type()).toBe(Countly.DeviceIdType.SDK_GENERATED);
  });

  const link = window.location.pathname + '?cly_device_id=from%20link';
  const { SDK_GENERATED, DEVELOPER_SUPPLIED, TEMPORARY_ID, URL_PROVIDED } = Countly.DeviceIdType;
  it.each([
    ['the ID the site gives', { device_id: 'given' }, {}, 'given', DEVELOPER_SUPPLIED],
    ['the stored one before it', { device_id: 'given' }, { cly_id: 'stored', cly_id_type: '0' }, 'stored', DEVELOPER_SUPPLIED],
    ['the ID in its address', { getSearchQuery: () => link.slice(link.indexOf('?')) }, {}, 'from link', URL_PROVIDED],
    ['the temporary ID of offline mode', { offline_mode: true }, {}, '[CLY]_temp_id', TEMPORARY_ID],
    ['one new ID without a storage', { storage: 'none' }, {}, null, SDK_GENERATED],
    ['a new ID with clear_stored_id', { clear_stored_id: true }, { cly_id: 'stored', cly_id_type: '1' }, null, SDK_GENERATED],
  ])('has %s, as once it is opened', (_, options, stored, id, type) => {
    for (const key of Object.keys(stored)) localStorage.setItem(`${APP}/${key}`, stored[key]);
    const instance = Countly.init({ app_key: APP, url: URL_, ...options });
    const before = [Countly.get_device_id(), Countly.get_device_id(), instance.get_device_id(), Countly.get_device_id_type()];
    if (id === null) expect(before[0]).toMatch(/^[0-9a-f-]{36}$/);
    else expect(before[0]).toBe(id);
    expect(before[3]).toBe(type);
    open();
    expect([Countly.get_device_id(), Countly.get_device_id(), instance.get_device_id(), Countly.get_device_id_type()]).toEqual(before);
  });

  it('leaves the requests of the open page alone until the visitor opens it, and takes what is left then', async () => {
    const timestamp = Date.now();
    const left = (key) => JSON.stringify([{ app_key: APP, device_id: 'visitor', t: 0, timestamp, events: JSON.stringify([{ key, count: 1, timestamp }]) }]);
    localStorage.setItem(`${APP}/cly_queue`, left('sent_by_the_open_page'));
    // the location and the user details go into the queue at init
    Countly.init({ app_key: APP, url: URL_, country_code: 'KR', user_properties: { plan: 'gold' } });
    await sleep(50);
    expect(localStorage.getItem(`${APP}/cly_queue`)).toBe(left('sent_by_the_open_page'));
    localStorage.setItem(`${APP}/cly_queue`, left('left_by_the_open_page'));
    open();
    await vi.waitFor(() => expect(recorded().map((e) => e.key)).toContain('left_by_the_open_page'), { timeout: 3000 });
    expect(recorded().map((e) => e.key)).not.toContain('sent_by_the_open_page');
  });

  it('leaves the events of an earlier SDK release where they are until the visitor opens it', async () => {
    const stored = JSON.stringify([{ key: 'of_an_earlier_release', count: 1, timestamp: Date.now() }]);
    localStorage.setItem(`${APP}/cly_event`, stored);
    Countly.init({ app_key: APP, url: URL_ });
    await sleep(50);
    expect(localStorage.getItem(`${APP}/cly_event`)).toBe(stored);
    // the page gets the storage of its tab when it is opened, and loses the copy that it had
    sessionStorage.clear();
    open();
    await vi.waitFor(() => expect(recorded().map((e) => e.key)).toContain('of_an_earlier_release'), { timeout: 3000 });
  });

  it.each(['cly_queue', 'cly_event'])('leaves a stored list that can not be read to the page that is opened, which reports it: %s', async (list) => {
    localStorage.setItem(`${APP}/${list}`, 'not a list');
    Countly.init({ app_key: APP, url: URL_ });
    await sleep(50);
    expect(localStorage.getItem(`${APP}/${list}`)).toBe('not a list');
    open();
    await vi.waitFor(() => expect(sent.some((params) => params.hc)).toBe(true), { timeout: 3000 });
    expect(JSON.parse(sent.find((params) => params.hc).hc).lc).toEqual({ e503: 1 });
  });

  it('has everything that a page reads or calls right after init', () => {
    const instance = Countly.init({ app_key: APP, url: URL_ });
    Countly.init({ app_key: 'SECOND', url: URL_ });
    expect(Countly.check_consent('events'), 'consent while none is required').toBe(true);
    expect(Countly.check_any_consent()).toBe(true);
    const { add_event: kept, userData } = instance;
    Countly.i.SECOND.add_event({ key: 'for_second' });
    open();
    kept({ key: 'with_a_kept_function' });
    userData.set('plan', 'gold');
    // what the instance gets from its client is there too, for example the content zone
    for (const [key, given] of Object.entries(Countly.i)) expect(Object.getPrototypeOf(given), key).toBe(given.client);
    expect(Countly.i[APP]).toBe(instance);
    const waitingEvents = (key) => Countly.i[key].client.snapshotQueues().eq.map((e) => e.key).filter((name) => !name.startsWith('[CLY]'));
    expect([waitingEvents(APP), waitingEvents('SECOND')]).toEqual([['with_a_kept_function'], ['for_second']]);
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

  it('does not start an instance that the site halted while it waited, but starts the others', async () => {
    const first = Countly.init({ app_key: APP, url: URL_ });
    const other = Countly.init({ app_key: 'OTHER', url: URL_ });
    first.halt();
    expect(Countly.i[APP]).toBeUndefined();
    expect(Countly.i.OTHER).toBe(other);
    open();
    await vi.waitFor(() => expect(sent.some((params) => params.app_key === 'OTHER')).toBe(true), { timeout: 3000 });
    expect(sent.filter((params) => params.app_key === APP)).toEqual([]);
    other.halt();
  });

  it('starts at once with ignore_prefetch turned off', async () => {
    Countly.init({ app_key: APP, url: URL_, ignore_prefetch: false });
    await vi.waitFor(() => expect(sent.some((params) => params.method === 'sc')).toBe(true));
  });
});

describe('a client on a page that the browser prepares in advance', () => {
  let client;
  const start = (extra) => createClient({ appKey: APP, url: URL_, ...extra }).use(sessions()).use(events()).use(views()).use(users()).use(remoteConfig());

  afterEach(() => client.destroy());

  it('sends and stores nothing until the visitor opens the page, and then what was recorded, with the time of that moment', async () => {
    // a page that is prepared in advance has a copy of the storage of the tab it is prepared in
    sessionStorage.setItem(`countly:${APP}:queue`, JSON.stringify([{ id: 'copy', url: '/i', method: 'POST', payload: { app_key: APP, device_id: 'x', from_open_page: 1 } }]));
    client = start();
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
    await vi.waitFor(() => expect(sent.filter((params) => params.begin_session)).toHaveLength(1), { timeout: 3000 });
    expect(sent.some((params) => params.from_open_page)).toBe(false);
    for (const params of sent.filter((p) => !p.method)) expect(Number(params.timestamp)).toBeGreaterThanOrEqual(openedAt);
    for (const event of recorded()) expect(event.timestamp).toBeGreaterThanOrEqual(openedAt);
  });

  it('has the device ID at once and keeps it', async () => {
    client = start();
    const { deviceId } = client;
    expect(deviceId).toMatch(/^[0-9a-f-]{36}$/);
    open();
    await client.ready;
    expect(client.deviceId).toBe(deviceId);
    expect(client.deviceIdType).toBe(DeviceIdType.SDK_GENERATED);
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(`countly:${APP}:deviceId`)).id).toBe(deviceId));
  });

  it('loses nothing when it saves a profile, gives consent or signs the visitor in before the page is opened', async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => prerendering });
    client = start({ requireConsent: true });
    client.giveConsent(['sessions', 'events', 'views', 'users']);
    client.events.track({ key: 'early' });
    client.users.set({ name: 'Ada' });
    client.users.save();
    const before = client.deviceId;
    client.changeDeviceID('user-1', { merge: true });
    await sleep(900);
    expect(sent).toEqual([]);
    open();
    await vi.waitFor(() => expect(sent.some((params) => (params.consent ?? '').includes('"events":true'))).toBe(true), { timeout: 4000 });
    expect(sent.filter((params) => params.begin_session)).toHaveLength(1);
    expect(recorded().map((e) => e.key)).toContain('early');
    expect(sent.some((params) => (params.user_details ?? '').includes('Ada'))).toBe(true);
    expect(sent.filter((params) => params.old_device_id).map((params) => [params.old_device_id, params.device_id])).toEqual([[before, 'user-1']]);
    delete document.hidden;
  });

  it('goes on with the session that the open page began in the meantime, and keeps the device ID that it stored', async () => {
    localStorage.setItem(`countly:${APP}:deviceId`, JSON.stringify({ id: 'visitor', type: 'sdk-generated' }));
    client = start();
    localStorage.setItem(`countly:${APP}:cly_session`, String(Math.floor(Date.now() / 1000) + 600));
    localStorage.setItem(`countly:${APP}:deviceId`, JSON.stringify({ id: 'user-1', type: 'developer-supplied' }));
    open();
    await vi.waitFor(() => expect(client.sessions.isActive()).toBe(true), { timeout: 3000 });
    await sleep(700);
    expect(sent.some((params) => params.begin_session)).toBe(false);
    expect(JSON.parse(localStorage.getItem(`countly:${APP}:deviceId`)).id).toBe('user-1');
  });

  it('takes the requests that the open page left unsent', async () => {
    client = start();
    localStorage.setItem(`countly:${APP}:queue`, JSON.stringify([{ id: 'left', url: '/i', method: 'POST', payload: { app_key: APP, device_id: 'x', left_by_open_page: 1 } }]));
    open();
    await vi.waitFor(() => expect(sent.some((params) => params.left_by_open_page)).toBe(true), { timeout: 3000 });
  });

  it('sends nothing when it is destroyed before the page is opened', async () => {
    client = start();
    client.events.track({ key: 'early' });
    await client.destroy();
    open();
    await sleep(300);
    expect(sent).toEqual([]);
  });

  it('starts at once with ignorePrefetch turned off', async () => {
    client = start({ ignorePrefetch: false });
    await vi.waitFor(() => expect(sent.some((params) => params.method === 'sc')).toBe(true));
  });
});
