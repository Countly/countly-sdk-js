import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';
import { createClient } from '../../../src/entries/browser.js';
import { events } from '../../../src/plugins/events/index.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const keysOf = (app) => Object.keys(localStorage).filter((k) => k.includes(app));
const clearCookies = () => {
  for (const c of document.cookie.split(';')) {
    const name = c.split('=')[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
};
/**
 * Makes reading and writing a property throw, as a sandboxed frame does.
 * @param {object} owner
 * @param {string} name
 * @returns {() => void} gives the property back
 */
const denyAccess = (owner, name) => {
  const own = Object.getOwnPropertyDescriptor(owner, name);
  const denied = () => { throw new DOMException('The document is sandboxed', 'SecurityError'); };
  Object.defineProperty(owner, name, { configurable: true, get: denied, set: denied });
  return () => { if (own) Object.defineProperty(owner, name, own); else delete owner[name]; };
};
const init = (extra) => Countly.init({
  url: 'https://try.count.ly', test_mode: true, disable_sdk_behavior_settings_updates: true, ...extra,
});

describe('storage modes (guide § Platform Specifics, Storage Modes)', () => {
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

  it('"none" stores nothing and keeps working in memory', async () => {
    const inst = init({ app_key: 'NONE_KEY', storage: 'none' });
    await inst.ready;
    Countly.add_event({ key: 'kept-in-memory' });
    await sleep(250);
    expect(keysOf('NONE_KEY')).toEqual([]);
    expect(document.cookie).not.toContain('NONE_KEY');
    const { eq, rq } = inst.snapshotQueues();
    expect([...rq.flatMap((r) => r.payload.events || []), ...eq].map((e) => e.key)).toEqual(['kept-in-memory']);
  });

  it('keeps working in memory in a sandboxed frame, where reading cookies and storage throws', async () => {
    const restore = [[document, 'cookie'], [globalThis, 'localStorage'], [globalThis, 'sessionStorage']].map(([owner, name]) => denyAccess(owner, name));
    const inst = init({ app_key: 'SANDBOX_KEY' });
    const modular = createClient({ appKey: 'SANDBOX_MODULAR_KEY', url: 'https://try.count.ly', testMode: true, disableSBSUpdates: true }).use(events());
    await Promise.all([inst.ready, modular.ready]);
    Countly.add_event({ key: 'from-a-frame' });
    modular.events.track({ key: 'from-a-frame' });
    await sleep(250);
    expect(Countly.get_device_id()).toMatch(/^[0-9a-f-]{36}$/);
    for (const client of [inst, modular]) {
      const { eq, rq } = client.snapshotQueues();
      expect([...rq.flatMap((r) => r.payload.events || []), ...eq].map((e) => e.key)).toContain('from-a-frame');
    }
    await modular.destroy();
    restore.forEach((giveBack) => giveBack());
  });

  it('"cookie" keeps the data in cookies and nothing in localStorage', async () => {
    const inst = init({ app_key: 'COOKIE_KEY', storage: 'cookie' });
    await inst.ready;
    await sleep(250);
    expect(keysOf('COOKIE_KEY')).toEqual([]);
    expect(document.cookie).toContain('COOKIE_KEY/cly_id=');
  });

  it('a storage object with getItem, setItem and removeItem receives the data, and init does not throw', async () => {
    const store = {};
    const custom = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = v; },
      removeItem: (k) => { delete store[k]; },
    };
    let inst;
    expect(() => { inst = init({ app_key: 'OBJ_KEY', storage: custom }); }).not.toThrow();
    await inst.ready;
    Countly.add_event({ key: 'into-object' });
    await sleep(250);
    expect(Object.keys(store)).toEqual(expect.arrayContaining(['OBJ_KEY/cly_id', 'OBJ_KEY/cly_event']));
    expect(keysOf('OBJ_KEY')).toEqual([]);
  });

  it('the default mode falls back to cookies when localStorage cannot be written', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    const inst = init({ app_key: 'FALLBACK_KEY' });
    await inst.ready;
    await sleep(250);
    expect(document.cookie).toContain('FALLBACK_KEY/cly_id=');
  });

  it('a stored device id survives a page reload in cookie mode', async () => {
    const first = init({ app_key: 'COOKIE_ID', storage: 'cookie' });
    await first.ready;
    await sleep(150);
    const id = Countly.get_device_id();
    // halt() deletes the stored data, and a page reload keeps it, so the cookies are put back
    const cookies = document.cookie.split('; ').filter(Boolean);
    Countly.halt();
    for (const cookie of cookies) document.cookie = `${cookie}; path=/`;
    const second = init({ app_key: 'COOKIE_ID', storage: 'cookie' });
    await second.ready;
    expect(Countly.get_device_id()).toBe(id);
  });
});

describe('namespace (guide: every key starts with the app key and the namespace)', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { localStorage.clear(); });

  it('two setups with one app key and different namespaces keep separate data', async () => {
    const opts = { appKey: 'NS_KEY', url: 'https://try.count.ly', testMode: true, disableSBSUpdates: true, disableHealthCheck: true, disableHeartbeat: true };
    const a = createClient({ ...opts, namespace: 'site-a' }).use(events());
    const b = createClient({ ...opts, namespace: 'site-b' }).use(events());
    await a.ready; await b.ready;
    await sleep(150);
    expect(a.deviceId).not.toBe(b.deviceId);
    expect(JSON.parse(localStorage.getItem('site-a:countly:NS_KEY:deviceId')).id).toBe(a.deviceId);
    expect(JSON.parse(localStorage.getItem('site-b:countly:NS_KEY:deviceId')).id).toBe(b.deviceId);
    await a.destroy(); await b.destroy();
  });

  it('the modern entry accepts a storage mode too', async () => {
    const problems = [];
    const c = createClient({
      appKey: 'MODERN_NONE', url: 'https://try.count.ly', storage: 'none',
      disableSBSUpdates: true, disableHealthCheck: true, disableHeartbeat: true,
      logger: (msg, level) => { if (level === 'warn' || level === 'error') problems.push(msg); },
    }).use(events());
    await c.ready;
    c.events.track({ key: 'x' });
    await sleep(250);
    expect(keysOf('MODERN_NONE')).toEqual([]);
    expect(c.snapshotQueues().eq.map((e) => e.key)).toEqual(['x']);
    expect(problems).toEqual([]);
    await c.destroy();
  });
});
