import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';
import { createClient, sessions, events, remoteConfig, crashes } from '../../../src/entries/browser.js';

const APP = 'STORED_DATA_KEY';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let sent;
let settings;
let originalFetch;

/**
 * Answers the requests of the SDK as a server does and keeps them.
 * @param {string} url
 * @param {{ body?: any }} options
 */
const server = async (url, options) => {
  const params = Object.fromEntries(new URLSearchParams(typeof options?.body === 'string' ? options.body : ''));
  sent.push({ url: String(url), params });
  let answer = { result: 'Success' };
  if (params.method === 'sc') answer = { v: 1, t: 1, c: settings };
  if (params.method === 'rc') answer = { color: 'red' };
  return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
};

const recorded = () => sent.filter((r) => r.url.endsWith('/i')).map((r) => r.params);

beforeEach(() => {
  sent = [];
  settings = {};
  originalFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(server);
  vi.stubGlobal('XMLHttpRequest', undefined);
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  Countly.halt();
  vi.unstubAllGlobals();
  globalThis.fetch = originalFetch;
  localStorage.clear();
  sessionStorage.clear();
});

const snapshot = () => [localStorage, sessionStorage].map((storage) => Object.fromEntries(Object.keys(storage).map((key) => [key, storage.getItem(key)])));

/**
 * What a page leaves in the browser, put back after the SDK of that page is
 * halted, which deletes it.
 * @param {() => Promise<void>} visit
 */
async function leavePage(visit) {
  await visit();
  const [local, tab] = snapshot();
  return () => {
    Object.entries(local).forEach(([key, value]) => localStorage.setItem(key, value));
    Object.entries(tab).forEach(([key, value]) => sessionStorage.setItem(key, value));
    sent = [];
  };
}

describe('data stored by an earlier page is in use when init returns', () => {
  it('the drop-in API gives the stored remote config values right after init', async () => {
    const restore = await leavePage(async () => {
      Countly.init({ app_key: APP, url: 'https://try.count.ly', remote_config: true });
      await vi.waitFor(() => expect(Countly.get_remote_config('color')).toBe('red'));
      await sleep(50);
    });
    Countly.halt();
    restore();
    Countly.init({ app_key: APP, url: 'https://try.count.ly', remote_config: true });
    expect(Countly.get_remote_config()).toEqual({ color: 'red' });
    expect(Countly.get_remote_config('color')).toBe('red');
  });

  it('the drop-in API records nothing while the stored settings turn tracking off', async () => {
    settings = { tracking: false };
    const restore = await leavePage(async () => {
      Countly.init({ app_key: APP, url: 'https://try.count.ly' });
      await sleep(300);
    });
    Countly.halt();
    restore();
    Countly.init({ app_key: APP, url: 'https://try.count.ly' });
    Countly.track_sessions();
    Countly.track_pageview();
    Countly.add_event({ key: 'must_not_go' });
    await sleep(700);
    expect(recorded().filter((params) => params.begin_session || params.events)).toEqual([]);
  });

  it('the modular API applies the stored settings to what the page does right after createClient', async () => {
    settings = { tracking: false };
    const start = () => createClient({ appKey: APP, url: 'https://try.count.ly' }).use(sessions()).use(events()).use(remoteConfig()).use(crashes());
    let client;
    const restore = await leavePage(async () => {
      client = start();
      await client.remoteConfig.fetch();
      await sleep(300);
    });
    await client.destroy();
    restore();
    client = start();
    expect(client.remoteConfig.getAll()).toEqual({ color: 'red' });
    client.events.track({ key: 'must_not_go' });
    await sleep(500);
    expect(recorded().filter((params) => params.begin_session || params.events)).toEqual([]);
    await client.destroy();
  });

  it('the stored settings win over the settings given at init, and a stored value that is no answer is ignored', () => {
    const provided = { behavior_settings: { c: { rqs: 5 } } };
    localStorage.setItem(`${APP}/cly_config`, JSON.stringify({ v: 1, t: 1, c: { rqs: 7 } }));
    Countly.init({ app_key: APP, url: 'https://try.count.ly', ...provided });
    expect(Countly.i[APP]._internals.behaviorSettings.get('rqs')).toBe(7);
    Countly.halt();
    localStorage.setItem(`${APP}/cly_config`, '"broken"');
    Countly.init({ app_key: APP, url: 'https://try.count.ly', ...provided });
    expect(Countly.i[APP]._internals.behaviorSettings.get('rqs')).toBe(5);
  });
});
