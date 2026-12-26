import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { scrolls } from '../../../src/plugins/browser/scrolls/index.js';
import { isResponseValidStrict } from '../../../src/core/request-builder.js';

const APP = 'CLASSIC_DIFFERENCES_KEY';
let sent;
const start = (extra) => Countly.init({
  app_key: APP, url: 'https://try.count.ly', device_id: 'user', enable_orientation_tracking: false,
  fake_request_handler: (request) => {
    sent.push(request);
    return { status: 200, responseText: request.params.method === 'rc' ? '{"color":"red"}' : '{"result":"Success"}' };
  },
  ...extra,
});
const queues = () => Countly._internals.getLocalQueues();

beforeEach(() => { sent = []; localStorage.clear(); sessionStorage.clear(); });
afterEach(() => {
  Object.values(Countly.i ?? {}).forEach((instance) => instance.halt());
  Countly.halt();
  localStorage.clear();
  sessionStorage.clear();
});

describe('a crash_filter_callback that deletes fields', () => {
  it.each([
    ['in the crash it returns', (crash) => { for (const field of ['_custom', '_logs', '_type']) delete crash[field]; return crash; }],
    ['by leaving them out of a new object', ({ _error, _nonfatal, _name }) => ({ _error, _nonfatal, _name })],
  ])('gets the crash sent without them: %s', async (_, crash_filter_callback) => {
    await start({ test_mode: true, crash_filter_callback }).ready;
    Countly.add_log('a breadcrumb with a secret');
    Countly.log_error(new TypeError('failure'), { token: 'secret' });
    const [crash] = queues().requestQ.filter((request) => request.crash).map((request) => JSON.parse(request.crash));
    expect(crash).toMatchObject({ _name: 'failure', _nonfatal: true });
    for (const field of ['_custom', '_logs', '_type']) expect(crash).not.toHaveProperty(field);
    expect(crash._ob & (4 + 8 + 32)).toBe(4 + 8 + 32);
  });
});

describe('a crash_filter_callback that gives back no crash', () => {
  it.each([[true], [false], [null], [undefined], [''], ['text'], [1]])('drops the crash: %s', async (answer) => {
    await start({ test_mode: true, crash_filter_callback: (crash) => (/secret/.test(crash._error) ? answer : crash) }).ready;
    Countly.log_error(new TypeError('a secret'));
    Countly.log_error(new TypeError('another failure'));
    const crashes = queues().requestQ.filter((request) => request.crash).map((request) => JSON.parse(request.crash)._name);
    expect(crashes).toEqual(['another failure']);
  });
});

describe('an error without an error object, and one that is only a text', () => {
  it('has the fields of countly-sdk-web, by which the server groups the crashes', async () => {
    await start({ test_mode: true }).ready;
    Countly.track_errors({ shop: 'a' });
    const file = 'https://site.example/app.js';
    const fire = (fields) => window.dispatchEvent(Object.assign(new Event('error'), { error: null, ...fields }));
    fire({ message: 'Script error.', filename: '', lineno: 0, colno: 0 });
    fire({ message: 'ResizeObserver loop', filename: file, lineno: 0, colno: 0 });
    fire({ message: 'Uncaught Error: x', filename: file, lineno: 12, colno: 34 });
    fire({ message: 'Uncaught payment declined', filename: file, lineno: 3, colno: 4, error: 'payment declined' });
    fire({ message: 'Uncaught TypeError: boom', filename: file, lineno: 1, colno: 2, error: Object.assign(new TypeError('boom'), { stack: `TypeError: boom\n    at f (${file}:1:2)` }) });
    Countly.log_error('checkout failed');
    Countly.log_error({ name: 'E' });
    const crashes = queues().requestQ.filter((request) => request.crash).map((request) => JSON.parse(request.crash));
    const own = { _custom: { shop: 'a' } };
    expect(crashes.map((crash) => Object.fromEntries(['_error', '_name', '_type', '_custom'].filter((field) => field in crash).map((field) => [field, crash[field]])))).toEqual([
      { _error: 'Script error.\n\n', ...own },
      { _error: `ResizeObserver loop\nat ${file}\n`, ...own },
      { _error: `Uncaught Error: x\nat ${file}:12:34\n`, ...own },
      { _error: 'payment declined', ...own },
      { _error: `TypeError: boom\n    at f (${file}:1:2)`, _name: 'boom', _type: 'TypeError', ...own },
      { _error: 'checkout failed', ...own },
      { _error: 'E:', _type: 'E', ...own },
    ]);
  });
});

describe('an unhandled promise rejection', () => {
  it('has the text of countly-sdk-web, by which the server groups the crashes', async () => {
    await start({ test_mode: true }).ready;
    Countly.track_errors();
    const reject = (reason) => {
      const event = new Event('unhandledrejection');
      event.reason = reason;
      window.dispatchEvent(event);
    };
    reject({ name: 'TypeError', message: 'rejected failure', stack: 'TypeError: rejected failure\n    at pay (https://site.example/pay.js:42:7)' });
    reject({ name: 'TypeError', message: 'rejected failure', stack: 'pay@https://site.example/pay.js:42:7' });
    reject('payment declined');
    reject(undefined);
    reject(Symbol('a symbol'));
    reject({ toString() { throw new Error('no text'); } });
    // Firefox gives the errors that it makes itself no stack
    reject(Object.defineProperty(new TypeError('NetworkError when attempting to fetch resource.'), 'stack', { value: '' }));
    reject({ name: 'ApiError', message: 'declined', stack: 'declined\n    at pay (https://site.example/pay.js:42:7)' });
    const crashes = queues().requestQ.filter((request) => request.crash).map((request) => JSON.parse(request.crash));
    expect(crashes.map((crash) => crash._error)).toEqual([
      'Error: Unhandled rejection (reason: TypeError: rejected failure\n    at pay (https://site.example/pay.js:42:7)).',
      'Error: Unhandled rejection (reason: TypeError: rejected failure\npay@https://site.example/pay.js:42:7).',
      'Error: Unhandled rejection (reason: payment declined).',
      'Error: Unhandled rejection (reason: undefined).',
      'Error: Unhandled rejection (reason: Symbol(a symbol)).',
      'Error: Unhandled rejection (reason: unknown).',
      'Error: Unhandled rejection (reason: TypeError: NetworkError when attempting to fetch resource.).',
      'Error: Unhandled rejection (reason: ApiError: declined\ndeclined\n    at pay (https://site.example/pay.js:42:7)).',
    ]);
    expect(crashes[0]._name).toBe('Unhandled rejection (reason: TypeError: rejected failure\n    at pay (https://site.example/pay.js:42:7)).');
    for (const crash of crashes) expect(crash).toMatchObject({ _type: 'Error', _nonfatal: false });
  });
});

describe('calls of a page', () => {
  it('disable_offline_mode brings the earlier device ID back at once, also on the next page', async () => {
    await start().ready;
    Countly.enable_offline_mode();
    expect([Countly.get_device_id(), Countly.get_device_id_type()]).toEqual(['[CLY]_temp_id', Countly.DeviceIdType.TEMPORARY_ID]);
    Countly.halt();
    await start({ device_id: undefined }).ready;
    expect(Countly.get_device_id()).toBe('[CLY]_temp_id');
    Countly.disable_offline_mode();
    expect([Countly.get_device_id(), Countly.get_device_id_type()]).toEqual(['user', Countly.DeviceIdType.DEVELOPER_SUPPLIED]);
  });

  it('enableRatingWidgets and enable_feedback without widget IDs throw nothing into the page and show nothing', async () => {
    await start().ready;
    for (const call of ['enableRatingWidgets', 'enable_feedback']) {
      for (const value of [undefined, null, 'text']) expect(() => Countly[call](value), call).not.toThrow();
    }
    expect(document.getElementById('cfbg')).toBeNull();
  });
});

describe('the remote_config callback of init', () => {
  it('hears the automatic downloads, and not the ones the page asks for', async () => {
    const onDownload = vi.fn();
    const instance = start({ remote_config: onDownload });
    await vi.waitFor(() => expect(onDownload).toHaveBeenCalledTimes(1));
    expect(onDownload.mock.calls[0][1]).toEqual({ color: 'red' });
    const own = vi.fn();
    Countly.fetch_remote_config(own);
    await vi.waitFor(() => expect(own).toHaveBeenCalledTimes(1));
    expect(onDownload).toHaveBeenCalledTimes(1);
    Countly.change_id('next', false);
    await vi.waitFor(() => expect(onDownload).toHaveBeenCalledTimes(2));
    expect(instance.get_remote_config('color')).toBe('red');
  });
});

describe('Countly.halt', () => {
  it('stops only the default instance and keeps the device ID and what waits to be sent for the next init', async () => {
    const first = start({ device_id: undefined, test_mode: true });
    const second = start({ app_key: 'SECOND', test_mode: true });
    await first.ready;
    const id = Countly.get_device_id();
    Countly.add_event({ key: 'waiting' });
    Countly.halt();
    second.add_event({ key: 'still_runs' });
    expect(second.client.snapshotQueues().eq.map((e) => e.key)).toContain('still_runs');
    second.halt();
    start({ device_id: undefined, test_mode: true });
    expect(Countly.get_device_id()).toBe(id);
    expect(queues().eventQ.map((e) => e.key)).toContain('waiting');
  });

  it('keeps the events that wait for the next page, also when this one is left', async () => {
    await start({ test_mode: true, test_mode_eq: true }).ready;
    Countly.add_event({ key: 'waiting' });
    Countly.halt();
    window.dispatchEvent(new Event('beforeunload'));
    window.dispatchEvent(new Event('pagehide'));
    await start({ test_mode: true, test_mode_eq: true }).ready;
    expect(queues().eventQ.map((e) => e.key)).toContain('waiting');
  });
});

describe('an answer of the server', () => {
  it('counts as received also with an empty result', () => {
    expect(isResponseValidStrict(200, '{"result":""}')).toBe(true);
    expect(isResponseValidStrict(200, '{"result":"Success"}')).toBe(true);
    expect(isResponseValidStrict(200, '{}')).toBe(false);
    expect(isResponseValidStrict(200, '[]')).toBe(false);
    expect(isResponseValidStrict(400, '{"result":"x"}')).toBe(false);
  });
});

describe('a feedback widget', () => {
  it('is told that the SDK supports the compact layout, and that it runs on a site', async () => {
    start({ test_mode: true });
    Countly.present_feedback_widget({ _id: '614871419f030e44be07d82f', type: 'nps', name: 'n' });
    const frame = document.querySelector('iframe[id^="countly-surveys"]');
    const params = new URL(frame.src).searchParams;
    expect(params.get('platform')).toBe('Web');
    expect(JSON.parse(params.get('custom'))).toMatchObject({ cm: 1, tc: 1 });
    Countly.reportFeedbackWidgetManually({ _id: 'w', type: 'nps', name: 'n' }, {}, { rating: 3 });
    Countly.recordRatingWidgetWithID({ widget_id: 'r', rating: 3 });
    const recorded = [...queues().requestQ.filter((r) => r.events).flatMap((r) => JSON.parse(r.events)), ...queues().eventQ];
    expect(recorded.map((e) => e.segmentation.platform)).toEqual(['Web', 'Web']);
    document.querySelectorAll('[id^="countly-surveys"], #csbg').forEach((element) => element.remove());
  });
});

describe('remote config keys', () => {
  it('go out as one list when both the keys to fetch and the keys to leave out are given', async () => {
    const requests = [];
    const client = createTestClient({ transport: { send: async (request) => { requests.push(request.payload); return { ok: true, status: 200, body: '{}' }; } } }).use(remoteConfig());
    await client.ready;
    requests.length = 0;
    await client.remoteConfig.fetch({ keys: ['a', 'b'], omit_keys: ['b', 'c'] });
    await client.remoteConfig.fetch({ keys: ['a'], omit_keys: ['a'] });
    expect(requests.filter((p) => p.method === 'rc').map((p) => [p.keys, p.omit_keys])).toEqual([['["a"]', undefined]]);
    await client.destroy();
  });
});

describe('track_scrolls with an element', () => {
  it('records the depth of the page when it is left', async () => {
    const client = createTestClient({ testMode: true, testModeEq: true }).use(events()).use(scrolls({ autoAttach: false }));
    await client.ready;
    const element = document.createElement('div');
    client.scrolls.track(element);
    element.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pagehide'));
    const recorded = client.snapshotQueues();
    expect([...recorded.rq.flatMap((r) => r.payload.events ?? []), ...recorded.eq].filter((e) => e.key === '[CLY]_action')).toHaveLength(1);
    await client.destroy();
  });
});

describe('crash_filter_callback', () => {
  it('sends a crash without the values that JSON cannot hold', async () => {
    const loop = {};
    loop.self = loop;
    const instance = start({ test_mode: true, crash_filter_callback: (crash) => ({ ...crash, _custom: { plan: 'gold', amount: 10n, loop } }) });
    await instance.ready;
    expect(() => Countly.log_error(new Error('broken'))).not.toThrow();
    const [crash] = queues().requestQ.filter((request) => request.crash).map((request) => JSON.parse(request.crash));
    expect(crash._custom).toEqual({ plan: 'gold' });
    expect(crash._ob).toBe(8);
  });
});

describe('Countly.q', () => {
  it('runs a call that the page pushes right after init at once, and not with the next heartbeat', async () => {
    start({ test_mode: true, test_mode_eq: true });
    Countly.q.push(['add_event', { key: 'pushed_after_init' }]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(queues().eventQ.map((event) => event.key)).toContain('pushed_after_init');
  });

  it('keeps its calls for a consent that the page gives a moment after init', async () => {
    Countly.q.push(['add_event', { key: 'before_init' }]);
    start({ test_mode: true, test_mode_eq: true, require_consent: true });
    Countly.q.push(['add_event', { key: 'pushed_after_init' }]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    Countly.add_consent(['events']);
    await vi.waitFor(() => expect(queues().eventQ.map((event) => event.key)).toEqual(['before_init', 'pushed_after_init']), { timeout: 1500 });
  });

  it('runs at once with a consent that the page pushes right after init', async () => {
    start({ test_mode: true, test_mode_eq: true, require_consent: true });
    Countly.q.push(['add_event', { key: 'pushed_after_init' }]);
    Countly.q.push(['add_consent', ['events']]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(queues().eventQ.map((event) => event.key)).toEqual(['pushed_after_init']);
  });
});
