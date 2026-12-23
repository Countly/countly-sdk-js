import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClient, enableTempConsentMode, sessions, events, views, users, crashes, metrics, remoteConfig, location } from '../../../src/entries/browser.js';

const APP = 'TEMP_CONSENT';
let sent;
let client;
let originalFetch;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const start = (extra) => {
  client = createClient({ appKey: APP, url: 'https://try.count.ly', requireConsent: true, enableTempConsentMode, enableRemoteConfigAutomaticTriggers: true, ...extra })
    .use(metrics()).use(sessions()).use(events()).use(views()).use(users()).use(crashes()).use(remoteConfig()).use(location());
  return client;
};
const visit = () => {
  client.views.start('/home');
  client.events.track({ key: 'before_decision' });
  client.users.set({ name: 'Ada' });
  client.users.save();
  client.crashes.recordHandledException(new Error('early'));
};
const keysSent = () => sent.filter((p) => p.events).flatMap((p) => JSON.parse(p.events).map((e) => e.key));
const kinds = () => sent.map((p) => (p.begin_session ? 'begin' : p.events ? 'events' : p.user_details ? 'user' : p.crash ? 'crash' : p.consent ? 'consent' : p.hc ? 'health' : p.method ?? 'other'));
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);

beforeEach(() => {
  sent = [];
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
afterEach(async () => {
  await client.destroy();
  vi.unstubAllGlobals();
  globalThis.fetch = originalFetch;
  localStorage.clear();
  sessionStorage.clear();
});

describe('the temporary consent mode', () => {
  it('records before the decision, but sends nothing and stores only the device ID', async () => {
    start();
    await client.ready;
    const before = stored();
    visit();
    await sleep(700);
    expect(sent).toEqual([]);
    expect(stored()).toBe(before);
    expect(Object.keys(localStorage)).toEqual([`countly:${APP}:deviceId`]);
    expect(client.snapshotQueues().rq.length).toBeGreaterThan(3);
    expect(client.hasConsent('events')).toBe(false);
    expect(client.getConsent()).toEqual([]);
  });

  it('sends all of it once every feature gets consent, with the time it was recorded', async () => {
    start();
    await client.ready;
    const visitedAt = Date.now();
    visit();
    await sleep(600);
    const decidedAt = Date.now();
    client.giveAllConsents?.() ?? client.giveConsent('all');
    expect(client.hasConsent('events')).toBe(true);
    await vi.waitFor(() => expect(kinds()).toEqual(expect.arrayContaining(['begin', 'events', 'user', 'crash', 'sc', 'rc', 'health', 'consent'])), { timeout: 4000 });
    expect(kinds().filter((kind) => ['begin', 'events', 'user', 'crash', 'consent'].includes(kind))[0]).toBe('begin');
    expect(keysSent()).toEqual(expect.arrayContaining(['[CLY]_view', 'before_decision']));
    const event = sent.filter((p) => p.events).flatMap((p) => JSON.parse(p.events)).find((e) => e.key === 'before_decision');
    expect(event.timestamp).toBeGreaterThanOrEqual(visitedAt);
    expect(event.timestamp).toBeLessThan(decidedAt);
    expect(Object.values(JSON.parse(sent.find((p) => p.consent).consent)).every(Boolean)).toBe(true);
    client.events.track({ key: 'after_decision' });
    await vi.waitFor(() => expect(keysSent()).toContain('after_decision'), { timeout: 2000 });
  });

  it('deletes all of it when the consent is refused, and only tells the server the state of the consent', async () => {
    start();
    await client.ready;
    visit();
    await sleep(600);
    client.removeAllConsents?.() ?? client.removeConsent('all');
    client.events.track({ key: 'after_refusal' });
    await sleep(1800);
    expect(kinds().filter((kind) => !['sc', 'health', 'consent'].includes(kind))).toEqual(['other']);
    expect(sent.filter((p) => p.location !== undefined).map((p) => p.location)).toEqual(['']);
    expect(Object.values(JSON.parse(sent.find((p) => p.consent).consent)).some(Boolean)).toBe(false);
    expect(client.snapshotQueues()).toEqual({ eq: [], rq: [] });
    expect(stored()).not.toContain('before_decision');
  });

  it('takes only a decision about all features', async () => {
    const warnings = [];
    start({ logger: (message, level) => { if (level === 'warn') warnings.push(message); } });
    await client.ready;
    client.giveConsent(['events', 'sessions']);
    client.removeConsent('views');
    visit();
    await sleep(600);
    expect(sent).toEqual([]);
    expect(warnings.filter((text) => text.includes('for all features at once'))).toHaveLength(2);
    client.giveConsent(['sessions', 'events', 'views', 'users', 'crashes', 'location', 'star-rating', 'apm', 'feedback', 'remote-config', 'attribution', 'metrics', 'clicks', 'scrolls', 'forms', 'content', 'push']);
    await vi.waitFor(() => expect(keysSent()).toContain('before_decision'), { timeout: 2000 });
  });

  it('sends the requests of an earlier page with consent, also before the decision', async () => {
    localStorage.setItem(`countly:${APP}:queue`, JSON.stringify([{ id: 'left', url: '/i', method: 'POST', enqueuedAt: Date.now(), payload: { app_key: APP, device_id: 'x', from_earlier_page: 1, timestamp: Date.now() } }]));
    start();
    await client.ready;
    visit();
    await vi.waitFor(() => expect(sent.some((p) => p.from_earlier_page)).toBe(true), { timeout: 2000 });
    expect(sent).toHaveLength(1);
  });

  it('sends the events that an earlier page with consent stored, once, whatever the visitor decides', async () => {
    localStorage.setItem(`countly:${APP}:eventQueue`, JSON.stringify([{ key: 'from_earlier_page', count: 1, timestamp: Date.now() }]));
    start();
    await client.ready;
    visit();
    await vi.waitFor(() => expect(keysSent()).toEqual(['from_earlier_page']), { timeout: 2000 });
    client.giveConsent('nothing');
    client.removeConsent('all');
    await client.destroy();
    expect(stored()).not.toContain('from_earlier_page');
    start();
    await client.ready;
    client.giveConsent('all');
    await sleep(700);
    expect(keysSent().filter((key) => key === 'from_earlier_page')).toHaveLength(1);
  });

  it('sends user properties that were not saved yet behind the start of the session', async () => {
    start();
    await client.ready;
    client.users.set({ name: 'Ada' });
    client.giveConsent('all');
    await vi.waitFor(() => expect(sent.some((p) => p.user_details)).toBe(true), { timeout: 3000 });
    expect(kinds().filter((kind) => kind === 'begin' || kind === 'user')).toEqual(['begin', 'user']);
  });

  it('works the same with a storage that the app brings', async () => {
    const values = new Map();
    const storage = {
      async get(key) { return values.has(key) ? values.get(key) : null; },
      async set(key, value) { values.set(key, value); },
      async remove(key) { values.delete(key); },
      async keys() { return [...values.keys()]; },
    };
    start({ storage });
    await client.ready;
    visit();
    await sleep(700);
    expect(sent).toEqual([]);
    expect([...values.keys()]).toEqual([`countly:${APP}:deviceId`]);
    client.giveConsent('all');
    await vi.waitFor(() => expect(keysSent()).toContain('before_decision'), { timeout: 3000 });
    expect([...values.keys()].length).toBeGreaterThan(1);
  });

  it('is ignored with a warning when the option is not the function of the package', async () => {
    const warnings = [];
    start({ enableTempConsentMode: true, logger: (message, level) => { if (level === 'warn') warnings.push(message); } });
    await client.ready;
    client.events.track({ key: 'without_consent' });
    expect(warnings.filter((text) => text.includes('enableTempConsentMode must be the function'))).toHaveLength(1);
    expect(client.snapshotQueues().eq).toEqual([]);
  });

  it('asks again for the next visitor after a device ID change without merge', async () => {
    start({ deviceId: 'first' });
    await client.ready;
    client.events.track({ key: 'undecided_first' });
    client.changeDeviceID('second', { merge: false });
    client.events.track({ key: 'undecided_second' });
    client.giveAllConsents?.() ?? client.giveConsent('all');
    await vi.waitFor(() => expect(keysSent()).toContain('undecided_second'), { timeout: 3000 });
    expect(keysSent()).not.toContain('undecided_first');
    client.events.track({ key: 'accepted_second' });
    client.changeDeviceID('third', { merge: false });
    client.events.track({ key: 'undecided_third' });
    await vi.waitFor(() => expect(keysSent()).toContain('accepted_second'), { timeout: 3000 });
    await sleep(700);
    expect(keysSent()).not.toContain('undecided_third');
    expect(sent.some((p) => p.device_id === 'third')).toBe(false);
  });

  it('keeps a limited number of requests in memory', async () => {
    start({ maxQueueSize: 20 });
    await client.ready;
    for (let i = 0; i < 60; i++) client.addDirectRequest({ n: i });
    const kept = client.snapshotQueues().rq.map((r) => r.payload.n);
    expect(kept).toHaveLength(20);
    expect(kept[19]).toBe(59);
  });

  it('has no effect while consent is not required, and the consent of init decides at once', async () => {
    start({ requireConsent: false });
    await client.ready;
    client.events.track({ key: 'not_required' });
    await vi.waitFor(() => expect(keysSent()).toContain('not_required'), { timeout: 2000 });
    await client.destroy();
    start({ giveAllConsents: true });
    await client.ready;
    client.events.track({ key: 'given_at_init' });
    await vi.waitFor(() => expect(keysSent()).toContain('given_at_init'), { timeout: 2000 });
    expect(client.hasConsent('events')).toBe(true);
  });

  it('does not take the answer that one user gave in advance for the next one', async () => {
    let requiresIt = false;
    const answer = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url, options) => {
      const response = await answer(url, options);
      return String(options?.body).includes('method=sc') ? { ...response, text: async () => JSON.stringify({ v: 1, t: 1, c: { cr: requiresIt } }) } : response;
    });
    // as the drop-in build does, which remembers a consent given while none is required
    start({ requireConsent: false, webSdkRules: true });
    await client.ready;
    client.giveConsent('all');
    requiresIt = true;
    client.changeDeviceID('next_user', { merge: false });
    await vi.waitFor(() => expect(client.hasConsent('events')).toBe(false), { timeout: 3000 });
    client.events.track({ key: 'before_decision' });
    await sleep(700);
    expect(keysSent()).toEqual([]);
    client.giveConsent('all');
    await vi.waitFor(() => expect(keysSent()).toContain('before_decision'), { timeout: 3000 });
  });
});
