import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { optOut } from '../../../src/legacy/opt-out.js';
import { events } from '../../../src/plugins/events/index.js';

const buildClient = (init) => createTestClient(init).use(optOut()).use(events());

beforeEach(() => { vi.useFakeTimers(); delete globalThis.Countly; });
afterEach(() => { vi.useRealTimers(); delete globalThis.Countly; });

const shim = (opts = { buildClient }) => { const C = wireLegacyShim(opts); C.noHeartBeat = true; return C; };

describe('async snippet: the page object is reused', () => {
  it('keeps the very object (and its q / onload arrays) the snippet created', () => {
    const q = [['add_event', { key: 'pre' }]];
    const onload = [];
    const pre = { q, onload, app_key: 'SNIP', url: 'https://snip.count.ly' };
    globalThis.Countly = pre;
    const Countly = shim();
    expect(Countly).toBe(pre);
    expect(Countly.q).toBe(q);
    expect(Countly.onload).toBe(onload);
    expect(typeof Countly.init).toBe('function');
  });

  it('creates a fresh object when the page has none or already has a running SDK', () => {
    const fresh = shim();
    expect(fresh).not.toBe(undefined);
    expect(Array.isArray(fresh.q)).toBe(true);
    const running = { init() {}, q: [], i: { K: {} } };
    globalThis.Countly = running;
    const another = shim();
    expect(another).not.toBe(running);
  });

  it('keeps hook overrides the snippet set before the script loaded', () => {
    const custom = () => '#/snippet-route';
    globalThis.Countly = { q: [], app_key: 'SNIP', url: 'https://snip.count.ly', getViewName: custom };
    const Countly = shim();
    expect(Countly.getViewName).toBe(custom);
    expect(typeof Countly.getViewUrl).toBe('function');
  });
});

describe('init() with no object reads the legacy global-style settings', () => {
  it('adopts every documented setting from Countly.<key>', () => {
    const rc = function remoteConfigCb() {};
    globalThis.Countly = {
      q: [], app_key: 'SNIP', url: 'https://snip.count.ly',
      device_id: 'snippet-dev', app_version: '9.8.7', require_consent: true, debug: true,
      metrics: { _os: 'SnippetOS' }, use_session_cookie: false, interval: 77, test_mode: true,
      ignore_referrers: ['spam.example'], remote_config: rc, max_events: 7, disable_location: true,
    };
    const Countly = shim();
    const inst = Countly.init();
    expect(inst.config.appKey).toBe('SNIP');
    expect(inst.config.url).toBe('https://snip.count.ly');
    expect(inst.config.deviceId).toBe('snippet-dev');
    expect(inst.config.appVersion).toBe('9.8.7');
    expect(inst.config.requireConsent).toBe(true);
    expect(inst.config.enableConsoleLogging).toBe(true);
    expect(inst.config.metricOverride).toEqual({ _os: 'SnippetOS' });
    expect(inst.config.useSessionCookie).toBe(false);
    expect(inst.config.heartbeatMs).toBe(77);
    expect(inst.config.testMode).toBe(true);
    expect(inst.config.ignoreReferrers).toEqual(['spam.example']);
    expect(inst.config.maxEventBatchSize).toBe(7);
    expect(inst.config.disableLocation).toBe(true);
    expect(inst.remote_config).toBe(rc);
    Countly.halt();
  });

  it('does not mistake the generated method globals (sdk_name, sdk_version) for settings', () => {
    globalThis.Countly = { q: [], app_key: 'SNIP', url: 'https://snip.count.ly' };
    const Countly = shim();
    expect(typeof Countly.sdk_name).toBe('function');
    const inst = Countly.init();
    expect(typeof inst.config.sdkName).toBe('string');
    expect(typeof inst.config.sdkVersion).toBe('string');
    expect(Countly.sdk_name()).toBe(inst.config.sdkName);
    Countly.halt();
  });

  it('honours settings assigned after the script loaded but before init()', () => {
    globalThis.Countly = { q: [], app_key: 'SNIP', url: 'https://snip.count.ly' };
    const Countly = shim();
    Countly.require_consent = true;
    Countly.device_id = 'late-dev';
    const inst = Countly.init();
    expect(inst.config.requireConsent).toBe(true);
    expect(inst.config.deviceId).toBe('late-dev');
    Countly.halt();
  });

  it('a non-empty init object wins over the globals, except app_key/url which fill in', () => {
    globalThis.Countly = { q: [], app_key: 'SNIP', url: 'https://snip.count.ly', device_id: 'global-dev', require_consent: true };
    const Countly = shim();
    const inst = Countly.init({ device_id: 'object-dev' });
    expect(inst.config.appKey).toBe('SNIP');
    expect(inst.config.deviceId).toBe('object-dev');
    expect(inst.config.requireConsent).toBe(false);
    Countly.halt();
  });

  it('the global ignore_visitor flag starts the instance opted out', async () => {
    globalThis.Countly = { q: [], app_key: 'SNIP', url: 'https://snip.count.ly', ignore_visitor: true, test_mode: true };
    const Countly = shim();
    const inst = Countly.init();
    await inst.ready;
    expect(Countly.ignore_visitor).toBe(true);
    Countly.add_event({ key: 'dropped' });
    expect(inst.snapshotQueues().eq).toHaveLength(0);
    Countly.halt();
  });
});
