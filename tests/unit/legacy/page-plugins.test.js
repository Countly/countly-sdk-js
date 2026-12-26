import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import Entry from '../../../src/legacy/index.js';

const buildClient = (init) => createTestClient(init).use(events());
const config = (extra) => ({ app_key: 'K', url: 'https://t', test_mode: true, ...extra });

/**
 * Adds a call the way countly_boomerang.js adds track_performance: to the
 * prototype of Countly.CountlyClass, or once the SDK is there when the plugin
 * loaded first.
 * @param {any} Countly - the page's Countly object
 * @param {any[]} seen - gets the `this` and the argument of every call
 */
function loadPlugin(Countly, seen) {
  if (typeof Countly.CountlyClass === 'undefined') {
    Countly.onload.push(() => loadPlugin(Countly, seen));
    return;
  }
  Countly.CountlyClass.prototype.track_performance = function (options) { seen.push([this, options]); };
}

beforeEach(() => { vi.useFakeTimers(); delete globalThis.Countly; localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); delete globalThis.Countly; localStorage.clear(); });

const shim = () => { const C = wireLegacyShim({ buildClient }); C.noHeartBeat = true; return C; };

describe('page plugins on the classic API', () => {
  it('a call added to Countly.CountlyClass before init is on the global, on every instance and in Countly.q', () => {
    const Countly = shim();
    const seen = [];
    loadPlugin(Countly, seen);
    Countly.q.push(['track_performance', 'queued']);
    const first = Countly.init(config());
    const second = Countly.init(config({ app_key: 'K2' }));
    Countly.track_performance('global');
    second.track_performance('second');
    Countly.q.push(['K2', 'track_performance', 'queued for the second']);
    Countly._internals.processAsyncQueue();
    expect(seen).toEqual([[first, 'queued'], [Countly, 'global'], [second, 'second'], [second, 'queued for the second']]);
    expect(first instanceof Countly.CountlyClass).toBe(true);
    Countly.halt();
  });

  it('a plugin that loaded before the SDK adds its call from Countly.onload, before the queued calls run', () => {
    globalThis.Countly = { q: [['track_performance', 'queued']], onload: [], ...config() };
    const seen = [];
    loadPlugin(globalThis.Countly, seen);
    const Countly = shim();
    const instance = Countly.init();
    expect(seen).toEqual([[instance, 'queued']]);
    Countly.track_performance('global');
    expect(seen).toHaveLength(2);
    Countly.halt();
  });

  it('a call added after init runs from Countly.q', () => {
    const Countly = shim();
    const instance = Countly.init(config());
    const seen = [];
    loadPlugin(Countly, seen);
    Countly.q.push(['track_performance']);
    Countly._internals.processAsyncQueue();
    expect(seen).toEqual([[instance, undefined]]);
    Countly.halt();
  });

  it('onload callbacks get an instance whose internals log and store under its own app key', () => {
    const Countly = shim();
    const lines = [];
    const plugin = (cly) => {
      expect(cly._internals.store('cly_ecommerce:cart')).toBeUndefined();
      cly._internals.store('cly_ga:page', '/custom');
      cly._internals.log('[INFO]', 'a plugin line');
      cly._internals.log('WARNING', 'a plugin warning');
    };
    const log_listener = (message, level) => lines.push(`${level} ${message}`);
    Countly.init(config({ onload: [plugin], log_listener }));
    Countly.init(config({ app_key: 'K2', onload: [plugin] }));
    expect(localStorage.getItem('K/cly_ga:page')).toBe('/custom');
    expect(localStorage.getItem('K2/cly_ga:page')).toBe('/custom');
    expect(Countly.i.K2._internals.getValueFromStorage('cly_ga:page')).toBe('/custom');
    expect(lines.some((line) => line.startsWith('info ') && line.endsWith('a plugin line'))).toBe(true);
    expect(lines.some((line) => line.startsWith('warning ') && line.endsWith('a plugin warning'))).toBe(true);
    Countly.halt();
  });

  it('the global internals keep to the first instance after a second init', () => {
    const Countly = shim();
    Countly.init(config());
    Countly.init(config({ app_key: 'K2' }));
    Countly._internals.setValueInStorage('cly_token', 'tok');
    expect(localStorage.getItem('K/cly_token')).toBe('tok');
    expect(localStorage.getItem('K2/cly_token')).toBeNull();
    Countly.halt();
  });

  it('gives the global object the calls of a plugin before the onload callbacks run', () => {
    const Countly = shim();
    const seen = [];
    loadPlugin(Countly, seen);
    Countly.init(config({ onload: [() => Countly.track_performance('from a callback')] }));
    expect(seen).toEqual([[Countly, 'from a callback']]);
    Countly.halt();
  });

  it('runs the onload callbacks that come after init with the next heartbeat, each once and before the queued calls', () => {
    const Countly = wireLegacyShim({ buildClient });
    const list = Countly.onload;
    const order = [];
    const instance = Countly.init(config());
    vi.advanceTimersByTime(600);
    list.push((countly) => order.push(['first', countly === instance]), 'no function', () => { throw new Error('plugin bug'); });
    Countly.onload.push(() => order.push(['second']));
    Countly.q.push(() => order.push(['queued']));
    vi.advanceTimersByTime(1100);
    expect(order).toEqual([['first', true], ['second'], ['queued']]);
    Countly.onload = [() => order.push(['new list'])];
    vi.advanceTimersByTime(600);
    expect(order).toHaveLength(4);
    Countly.halt();
    Countly.onload.push(() => order.push(['after halt']));
    vi.advanceTimersByTime(600);
    expect(order).toHaveLength(4);
  });

  it('logs an onload callback that throws, and runs the others', () => {
    const Countly = shim();
    const lines = [];
    const ran = [];
    Countly.init(config({ onload: [() => { throw new Error('plugin bug'); }, () => ran.push(1)], log_listener: (message, level) => lines.push(`${level} ${message}`) }));
    expect(ran).toEqual([1]);
    expect(lines.some((line) => line.startsWith('error ') && line.includes('plugin bug'))).toBe(true);
    Countly.halt();
  });

  it('Countly.i is not there before init and after halt, as pages use it to tell whether the SDK runs', () => {
    const Countly = shim();
    expect(Countly.i).toBeUndefined();
    Countly.init(config());
    expect(Object.keys(Countly.i)).toEqual(['K']);
    Countly.halt();
    expect(Countly.i).toBeUndefined();
  });

  it('Countly.getViewUrl gives the function of the init options, as the heatmap overlay reads it', () => {
    const Countly = shim();
    Countly.init(config({ getViewUrl: () => '/product/:id' }));
    expect(Countly.getViewUrl()).toBe('/product/:id');
    Countly.halt();
  });
});

describe('the data fields of the classic SDK', () => {
  it('are on the instance and on the global object, and follow the calls that change them', async () => {
    const Countly = shim();
    const instance = Countly.init(config({ device_id: 'user-1', app_version: '2.0', city: 'Seoul', url: 'https://t/' }));
    await instance.ready;
    for (const target of [Countly, instance]) {
      expect(target).toMatchObject({
        app_key: 'K', url: 'https://t', device_id: 'user-1', app_version: '2.0', city: 'Seoul', country_code: null, debug: false, namespace: '', ignore_bots: true,
      });
    }
    Countly.change_id('user-2', false);
    Countly.change_server_url('https://other.example');
    for (const target of [Countly, instance]) expect([target.device_id, target.url]).toEqual(['user-2', 'https://other.example']);
    expect(() => { instance.device_id = 'assigned'; }).not.toThrow();
    expect(instance.device_id).toBe('user-2');
    Countly.halt();
  });

  it('show the generated device ID right after init, also for a snippet that gave settings on the global object', () => {
    globalThis.Countly = { q: [], ...config({ app_version: '3.0' }) };
    const Countly = shim();
    expect([Countly.app_key, Countly.device_id]).toEqual(['K', undefined]);
    Countly.init();
    expect(Countly.device_id).toBe(Countly.get_device_id());
    expect(Countly.app_version).toBe('3.0');
    Countly.halt();
    expect([Countly.app_key, Countly.device_id]).toEqual(['K', undefined]);
  });

  it('let the snippet give the settings of a second instance', () => {
    const Countly = shim();
    Countly.init(config({ device_id: 'user-1' }));
    Countly.app_key = 'K2';
    Countly.device_id = 'user-2';
    const second = Countly.init();
    expect([second.app_key, second.device_id]).toEqual(['K2', 'user-2']);
    expect(Countly.i.K.device_id).toBe('user-1');
    Countly.halt();
  });
});

describe('Countly.loadAPMScriptsAsync', () => {
  const requested = () => [...document.querySelectorAll('script[data-cly-apm]')];
  let held;
  beforeEach(() => {
    held = [];
    vi.spyOn(document.head, 'appendChild').mockImplementation((node) => { held.push(node); return node; });
  });
  afterEach(() => { vi.restoreAllMocks(); requested().forEach((el) => el.remove()); });

  it('loads the two performance scripts, then starts the SDK', () => {
    const Countly = shim();
    Countly.loadAPMScriptsAsync = true;
    Countly.customSourceBoomerang = '/own/boomerang.js';
    expect(Countly.init(config())).toBeUndefined();
    expect(held.map((script) => script.getAttribute('src'))).toEqual(['/own/boomerang.js', 'https://cdn.jsdelivr.net/npm/countly-sdk-web@latest/plugin/boomerang/countly_boomerang.js']);
    vi.advanceTimersByTime(200);
    expect(Countly.i).toBeUndefined();
    held.forEach((script) => script.onload());
    vi.advanceTimersByTime(60);
    expect(Object.keys(Countly.i)).toEqual(['K']);
    Countly.halt();
  });

  it('starts the SDK without them after 1.5 seconds', () => {
    const Countly = shim();
    Countly.loadAPMScriptsAsync = true;
    Countly.init(config());
    vi.advanceTimersByTime(1500);
    expect(Object.keys(Countly.i)).toEqual(['K']);
    Countly.halt();
  });
});

describe('the exported Countly', () => {
  it('is its own default, which does not show when Countly is listed', () => {
    expect(Entry.default).toBe(Entry);
    expect(Entry.__esModule).toBe(true);
    expect(Object.keys(Entry)).not.toContain('default');
    expect(Object.keys(Entry)).not.toContain('__esModule');
  });

  it('is shared with a copy on the page whose module mark is fixed', async () => {
    const own = window.Countly;
    vi.resetModules();
    window.Countly = Object.defineProperty({ clySdk: true }, '__esModule', { value: true });
    const shared = (await import('../../../src/legacy/index.js')).default;
    expect(shared).toBe(window.Countly);
    expect(shared.default).toBe(shared);
    window.Countly = own;
  });
});
