import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createLegacyInstance, LEGACY_INSTANCE_METHOD_NAMES } from '../../../src/legacy/instance.js';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { optOut } from '../../../src/legacy/opt-out.js';
import { events } from '../../../src/plugins/events/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { apm } from '../../../src/plugins/apm/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const buildClient = (init) => createTestClient(init).use(optOut()).use(events());
const shim = (opts) => { const C = wireLegacyShim(opts); C.noHeartBeat = true; return C; };
const buildFull = (init) => createTestClient(init)
  .use(events()).use(users()).use(sessions()).use(crashes()).use(apm()).use(remoteConfig()).use(feedback());

describe('legacy instance facade leaves the core client untouched', () => {
  it('returns a prototype view: legacy methods are own properties, core members are inherited', () => {
    const Countly = shim({ buildClient });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    const core = inst.client;
    expect(Object.getPrototypeOf(inst)).toBe(core);
    expect(Object.prototype.hasOwnProperty.call(inst, 'add_event')).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(inst, 'userData')).toBe(true);
    expect(inst.config.appKey).toBe('K');
    expect(inst.events).toBe(core.events);
    Countly.halt();
  });

  it('writes nothing onto the core client', () => {
    const Countly = shim({ buildClient });
    const before = buildClient({ appKey: 'X' });
    const baseline = new Set(Object.getOwnPropertyNames(before));
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, ignore_referrers: ['spam.example'] });
    const extra = Object.getOwnPropertyNames(inst.client).filter(n => !baseline.has(n));
    expect(extra).toEqual([]);
    expect(inst.config.ignoreReferrers).toEqual(['spam.example']);
    Countly.halt();
  });

  it('exposes exactly the documented legacy method names as own functions', () => {
    const client = createTestClient().use(events());
    const inst = createLegacyInstance(client, { drainQueue: () => {}, remoteConfig: { get: () => false, set() {} } });
    // enumerable ones: onStorageChange is there only for the storage listener of an earlier release on the page
    const own = Object.keys(inst).filter(n => typeof inst[n] === 'function').sort();
    expect(own).toEqual([...LEGACY_INSTANCE_METHOD_NAMES].sort());
  });
});

describe('generated global surface', () => {
  it('has a global delegate for every legacy instance method, safe before init', () => {
    const Countly = shim({ buildClient });
    for (const name of LEGACY_INSTANCE_METHOD_NAMES) {
      expect(typeof Countly[name], name).toBe('function');
      expect(() => Countly[name](), name).not.toThrow();
    }
    expect(Countly.check_consent('events')).toBe(false);
    expect(Countly.check_any_consent()).toBe(false);
    expect(Countly.cancel_event('x')).toBe(false);
    expect(Countly.get_device_id_type()).toBeUndefined();
    expect(Countly.ignore_visitor).toBe(false);
  });

  it('routes global calls to the default instance', async () => {
    const Countly = shim({ buildClient: buildFull });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await inst.ready;
    const spy = vi.spyOn(inst.crashes, 'report');
    Countly.recordError(new Error('boom'), true, { a: 1 });
    expect(spy).toHaveBeenCalledWith(expect.any(Error), { a: 1 }, { nonfatal: true });
    Countly.halt();
  });
});

describe('opt-out through the legacy surface', () => {
  it('opt_out stops events, flips ignore_visitor, opt_in restores', async () => {
    const Countly = shim({ buildClient });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await inst.ready;
    expect(Countly.ignore_visitor).toBe(false);
    Countly.opt_out();
    expect(Countly.ignore_visitor).toBe(true);
    expect(inst.ignore_visitor).toBe(true);
    Countly.add_event({ key: 'dropped' });
    expect(inst.snapshotQueues().eq).toHaveLength(0);
    Countly.opt_in();
    expect(Countly.ignore_visitor).toBe(false);
    Countly.add_event({ key: 'kept' });
    expect(inst.snapshotQueues().eq.map(e => e.key)).toEqual(['kept']);
    Countly.halt();
  });

  it('init({ ignore_visitor: true }) starts opted out and opt_in lifts it', async () => {
    const Countly = shim({ buildClient });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true, ignore_visitor: true });
    await inst.ready;
    expect(Countly.ignore_visitor).toBe(true);
    Countly.add_event({ key: 'dropped' });
    expect(inst.snapshotQueues().eq).toHaveLength(0);
    Countly.opt_in();
    Countly.add_event({ key: 'kept' });
    expect(inst.snapshotQueues().eq).toHaveLength(1);
    Countly.halt();
  });
});

describe('restored legacy signatures', () => {
  it('fetch_remote_config(keys, omit_keys, callback) forwards the filters and calls back (false, configs)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const Countly = shim({ buildClient: (init) => buildFull({ ...init, transport }) });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await inst.ready;
    const fetchSpy = vi.spyOn(inst.client.remoteConfig, 'fetch');
    const cb = vi.fn();
    Countly.fetch_remote_config(['a'], ['b'], cb);
    expect(fetchSpy).toHaveBeenCalledWith({ keys: ['a'], omit_keys: ['b'] }, expect.any(Function));
    await vi.advanceTimersByTimeAsync(10);
    expect(cb).toHaveBeenCalledWith(false, { a: 1 });
    Countly.halt();
  });

  it('fetch_remote_config accepts the callback in any legacy position', async () => {
    const Countly = shim({ buildClient: buildFull });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await inst.ready;
    const fetchSpy = vi.spyOn(inst.client.remoteConfig, 'fetch').mockImplementation((args, onDone) => { onDone('Success', null, true, {}); return Promise.resolve({}); });
    const cb1 = vi.fn(); const cb2 = vi.fn();
    Countly.fetch_remote_config(cb1);
    Countly.fetch_remote_config(['k'], cb2);
    expect(fetchSpy).toHaveBeenNthCalledWith(1, {}, expect.any(Function));
    expect(fetchSpy).toHaveBeenNthCalledWith(2, { keys: ['k'] }, expect.any(Function));
    await vi.advanceTimersByTimeAsync(10);
    expect(cb1).toHaveBeenCalledWith(false, {});
    expect(cb2).toHaveBeenCalledWith(false, {});
    Countly.halt();
  });

  it('fetch_remote_config reports a failed fetch as (err, currentConfigs)', async () => {
    const Countly = shim({ buildClient: buildFull });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, require_consent: true });
    await inst.ready;
    const cb = vi.fn();
    Countly.fetch_remote_config(cb);
    await vi.advanceTimersByTimeAsync(10);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(cb.mock.calls[0][1]).toEqual({});
    Countly.halt();
  });

  it('begin_session(noHeartBeat, force) maps onto sessions.begin options', async () => {
    const Countly = shim({ buildClient: buildFull });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await inst.ready;
    const spy = vi.spyOn(inst.sessions, 'begin');
    Countly.begin_session();
    Countly.begin_session(true, true);
    expect(spy).toHaveBeenNthCalledWith(1, { force: false, autoExtend: true });
    expect(spy).toHaveBeenNthCalledWith(2, { force: true, autoExtend: false });
    Countly.halt();
  });

  it('recordError(err, nonfatal, segments) and log_error share one crash path', async () => {
    const Countly = shim({ buildClient: buildFull });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await inst.ready;
    const spy = vi.spyOn(inst.crashes, 'report');
    const err = new Error('x');
    inst.recordError(err);
    inst.recordError(err, 1, { s: 1 });
    inst.log_error(err, { s: 2 });
    expect(spy).toHaveBeenNthCalledWith(1, err, undefined, { nonfatal: false });
    expect(spy).toHaveBeenNthCalledWith(2, err, { s: 1 }, { nonfatal: true });
    expect(spy).toHaveBeenNthCalledWith(3, err, { s: 2 }, { nonfatal: true });
    Countly.halt();
  });

  it('report_trace hands the legacy trace to apm.recordTrace untouched', async () => {
    const Countly = shim({ buildClient: buildFull });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await inst.ready;
    const spy = vi.spyOn(inst.apm, 'recordTrace');
    const trace = { type: 'network', name: 'n', stz: 1, etz: 2, apm_metrics: { a: 1 }, apm_attr: { b: 2 } };
    Countly.report_trace(trace);
    expect(spy).toHaveBeenCalledWith(trace);
    Countly.halt();
  });
});

describe('Countly.q legacy item forms', () => {
  it('invokes bare function items on replay and on later drains', () => {
    const Countly = shim({ buildClient });
    const fn1 = vi.fn(); const fn2 = vi.fn();
    Countly.q.push(fn1);
    Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    expect(fn1).toHaveBeenCalledTimes(1);
    Countly.q.push(fn2);
    Countly._internals.processAsyncQueue();
    expect(fn2).toHaveBeenCalledTimes(1);
    Countly.halt();
  });

  it('dispatches the feedback. prefix to the feedback plugin, with and without an app key', async () => {
    const Countly = shim({ buildClient: buildFull });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await inst.ready;
    const spy = vi.spyOn(inst.feedback, 'showNPS').mockImplementation(() => {});
    Countly.q.push(['feedback.showNPS', 'first']);
    Countly.q.push(['K', 'feedback.showNPS', 'second']);
    Countly._internals.processAsyncQueue();
    expect(spy).toHaveBeenNthCalledWith(1, 'first');
    expect(spy).toHaveBeenNthCalledWith(2, 'second');
    Countly.halt();
  });
});

describe('Countly.onload', () => {
  it('is an array before init, fires once with the instance, then resets', async () => {
    const Countly = shim({ buildClient });
    expect(Array.isArray(Countly.onload)).toBe(true);
    const cb = vi.fn();
    Countly.onload.push(cb);
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await inst.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(inst);
    expect(Countly.onload).toEqual([]);
    Countly.halt();
  });
});

describe('remote_config flag reaches the entry through build hooks', () => {
  it('passes hooks that read the live remote_config value of the instance', () => {
    let hooks;
    const Countly = shim({ buildClient: (init, h) => { hooks = h; return buildClient(init); } });
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    expect(hooks.remoteConfigEnabled()).toBe(false);
    expect(hooks.remoteConfigCallback()).toBeNull();
    const cb = function rc() {};
    inst.remote_config = cb;
    expect(hooks.remoteConfigEnabled()).toBe(true);
    expect(hooks.remoteConfigCallback()).toBe(cb);
    expect('remote_config' in inst.config).toBe(false);
    Countly.halt();
  });
});
