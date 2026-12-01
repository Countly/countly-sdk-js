import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

const crashesOf = (client) => client.snapshotQueues().rq.map((e) => e.payload.crash).filter(Boolean);
const build = (extra = {}) => createTestClient({ testMode: true, ...extra }).use(events()).use(views()).use(crashes());
const err = (message = 'boom', name = 'TypeError') => {
  const e = new Error(message);
  e.name = name;
  e.stack = `${name}: ${message}\n    at a (x.js:1:1)\n    at b (x.js:2:2)`;
  return e;
};

describe('crash filter (guide § Crash Filtering)', () => {
  it('returning true drops the crash, returning false sends it', async () => {
    const dropAll = build({ crashFilter: () => true });
    await dropAll.ready;
    dropAll.crashes.recordHandledException(err());
    expect(crashesOf(dropAll)).toEqual([]);

    const keepAll = build({ crashFilter: () => false });
    await keepAll.ready;
    keepAll.crashes.recordHandledException(err());
    expect(crashesOf(keepAll)).toHaveLength(1);
  });

  it('edits made in place are sent, and _ob has one bit per changed field', async () => {
    const client = build({ crashFilter: (crash) => {
      crash.description = 'redacted';
      return false;
    } });
    await client.ready;
    client.crashes.recordHandledException(err('secret token 123'));
    const [crash] = crashesOf(client);
    expect(crash._name).toBe('redacted');
    expect(crash._ob).toBe(64);
  });

  it('_ob is 25 when stack trace, segmentation and the fatal flag change', async () => {
    const client = build({ crashFilter: (crash) => {
      crash.stackTrace = 'scrubbed';
      crash.crashSegmentation.extra = 'x';
      crash.fatal = !crash.fatal;
      return false;
    } });
    await client.ready;
    client.crashes.recordHandledException(err());
    const [crash] = crashesOf(client);
    expect(crash._ob).toBe(25);
    expect(crash._error).toBe('scrubbed');
    expect(crash._nonfatal).toBe(false);
  });

  it('setters ignore null and values of the wrong type', async () => {
    const client = build({ crashFilter: (crash) => {
      crash.description = null;
      crash.breadcrumbs = 'not a list';
      return false;
    } });
    await client.ready;
    client.crashes.recordHandledException(err('kept message'));
    const [crash] = crashesOf(client);
    expect(crash._name).toBe('kept message');
    expect(crash._ob).toBe(0);
  });

  it('a filter that throws drops the crash with an error log', async () => {
    const logs = [];
    const client = build({ crashFilter: () => { throw new Error('filter bug'); }, logger: (m, l) => logs.push([l, m]), logLevel: 'verbose' });
    await client.ready;
    client.crashes.recordHandledException(err());
    expect(crashesOf(client)).toEqual([]);
    expect(logs.some(([l]) => l === 'error')).toBe(true);
  });

  it('limits apply again after the filter, without counting as a developer change', async () => {
    const client = build({ maxValueSize: 10, crashFilter: (crash) => {
      crash.breadcrumbs.push('a breadcrumb far longer than ten characters');
      crash.crashSegmentation.big = 'x'.repeat(50);
      crash.crashSegmentation.obj = { not: 'allowed' };
      return false;
    } });
    await client.ready;
    client.crashes.recordHandledException(err());
    const [crash] = crashesOf(client);
    expect(crash._logs).toBe('a breadcru');
    expect(crash._custom).toEqual({ big: 'xxxxxxxxxx' });
    expect(crash._ob).toBe(12);
  });
});

describe('crash data and limits (guide § Crash Reporting)', () => {
  it('stack traces keep at most maxStackTraceLinesPerThread lines of at most maxStackTraceLineLength characters', async () => {
    const client = build();
    await client.ready;
    const many = new Error('many');
    many.stack = 'Error: many\n' + Array.from({ length: 400 }, (_, i) => `at f${i}`).join('\n');
    client.crashes.recordHandledException(many);
    const long = new Error('long');
    long.stack = 'Error: long ' + 'x'.repeat(5000);
    client.crashes.recordHandledException(long);
    const [a, b] = crashesOf(client);
    expect(a._error.split('\n')).toHaveLength(30);
    expect(b._error).toHaveLength(200);
  });

  it('crash segmentation follows the internal limits: first entries kept, keys and values cut', async () => {
    const client = build({ maxSegmentationValues: 2, maxKeyLength: 3, maxValueSize: 4 });
    await client.ready;
    client.crashes.recordHandledException(err(), { alpha: 'abcdefg', beta: 'b', gamma: 'c' });
    const [crash] = crashesOf(client);
    expect(crash._custom).toEqual({ alp: 'abcd', bet: 'b' });
  });

  it('global crash segmentation is added to handled crashes too, and the call wins', async () => {
    const client = build({ customCrashSegmentation: { build: 'b1', area: 'global' } });
    await client.ready;
    client.crashes.recordHandledException(err(), { area: 'checkout' });
    const [crash] = crashesOf(client);
    expect(crash._custom).toEqual({ build: 'b1', area: 'checkout' });
  });

  it('records _type, _cvid and the fatal flag of each record method', async () => {
    const client = build();
    await client.ready;
    const viewId = client.views.start('Cart');
    client.crashes.recordHandledException(err('m', 'RangeError'));
    client.crashes.recordUnhandledException(err('m2', 'TypeError'));
    const [handled, unhandled] = crashesOf(client);
    expect(handled).toMatchObject({ _type: 'RangeError', _cvid: viewId, _nonfatal: true });
    expect(unhandled).toMatchObject({ _type: 'TypeError', _nonfatal: false });
  });

  it('clearCrashBreadcrumbs empties the trail', async () => {
    const client = build();
    await client.ready;
    client.crashes.addBreadcrumb('one');
    client.crashes.clearCrashBreadcrumbs();
    client.crashes.addBreadcrumb('two');
    client.crashes.recordHandledException(err());
    expect(crashesOf(client)[0]._logs).toBe('two');
  });

  it('removing the crashes consent clears the breadcrumbs', async () => {
    const client = build({ requireConsent: true, consent: ['crashes'] });
    await client.ready;
    client.crashes.addBreadcrumb('before removal');
    client.removeConsent('crashes');
    client.giveConsent('crashes');
    client.crashes.recordHandledException(err());
    expect(crashesOf(client)[0]._logs).toBeUndefined();
  });
});

describe('automatic crash reporting switch acr (guide § SDK Behavior Settings)', () => {
  it('the server acr turns automatic capture on and off', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { acr: true } } }] });
    const client = createTestClient({ transport, testMode: true, disableSBSUpdates: false }).use(events()).use(crashes());
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    window.dispatchEvent(new ErrorEvent('error', { error: err('auto') }));
    expect(crashesOf(client).map((c) => c._name)).toEqual(['auto']);
  });
});

describe('crash stacks show the page, not the SDK (guide § Crash Reporting)', () => {
  const sdkLine = /plugins[\\/]crashes/;

  it('an error event without an error object reports its message and place', async () => {
    const client = build();
    await client.ready;
    client.crashes.enableCrashReporting();
    window.dispatchEvent(new ErrorEvent('error', { message: 'old browser failure', filename: 'https://site.example/app.js', lineno: 12, colno: 34 }));
    const [crash] = crashesOf(client);
    expect(crash._nonfatal).toBe(false);
    expect(crash._error).toContain('old browser failure');
    expect(crash._error).toContain('at https://site.example/app.js:12:34');
    expect(crash._error).not.toMatch(sdkLine);
  });

  it('an unhandled rejection with a reason that is not an error reports the reason', async () => {
    const client = build();
    await client.ready;
    client.crashes.enableCrashReporting();
    const event = new Event('unhandledrejection');
    event.reason = 'payment declined';
    window.dispatchEvent(event);
    const [crash] = crashesOf(client);
    expect(crash._nonfatal).toBe(false);
    expect(crash._error).toContain('Unhandled rejection (reason: payment declined).');
    expect(crash._error).not.toMatch(sdkLine);
  });

  it('a stack without the name and message line, as Firefox and Safari give it, gets that line first', async () => {
    const client = build();
    await client.ready;
    client.crashes.recordHandledException({ name: 'PaymentError', message: 'card declined', stack: 'pay@https://site.example/pay.js:42:7' });
    client.crashes.recordHandledException({ name: 'PaymentError', message: 'card declined', stack: 'PaymentError: card declined\n    at pay (https://site.example/pay.js:42:7)' });
    const [firefox, chrome] = crashesOf(client);
    expect(firefox._error).toBe('PaymentError: card declined\npay@https://site.example/pay.js:42:7');
    expect(chrome._error).toBe('PaymentError: card declined\n    at pay (https://site.example/pay.js:42:7)');
  });

  it('an error-like object adds only the name and message it has, so a bare stack keeps its first line as the crash title', async () => {
    const client = build();
    await client.ready;
    client.crashes.recordHandledException({ error: 'error', stack: 'stack' });
    client.crashes.recordHandledException({ message: 'card declined', stack: 'pay@https://site.example/pay.js:42:7' });
    const [bare, messageOnly] = crashesOf(client);
    expect(bare._error).toBe('stack');
    expect(messageOnly._error).toBe('card declined\npay@https://site.example/pay.js:42:7');
  });
});

describe('legacy crash_filter_callback keeps the web SDK contract', () => {
  it('a falsy return drops the crash and a returned object replaces its fields', async () => {
    const buildClient = (init) => createTestClient(init).use(events()).use(crashes());
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const client = Countly.init({
      app_key: 'K', url: 'https://t', test_mode: true,
      crash_filter_callback: (crash) => (crash._name === 'drop me' ? null : { ...crash, _name: 'renamed' }),
    });
    await client.ready;
    Countly.log_error(err('drop me'));
    Countly.log_error(err('keep me'));
    const sent = crashesOf(client);
    expect(sent.map((c) => c._name)).toEqual(['renamed']);
    expect(sent[0]._ob).toBe(64);
  });
});
