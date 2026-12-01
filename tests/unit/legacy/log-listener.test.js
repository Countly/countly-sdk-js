import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const buildClient = (init) => createTestClient(init).use(events());

const start = (extra) => {
  const Countly = wireLegacyShim({ buildClient });
  Countly.noHeartBeat = true;
  Countly.init({ app_key: 'K', url: 'https://t.example', test_mode: true, ...extra });
  return Countly;
};

const testLines = (lines) => lines.filter((l) => l.message.indexOf('log_listener_test') !== -1);

describe('log_listener init option (legacy API)', () => {
  it('receives every log line with its level while debug is off', () => {
    const lines = [];
    const consoleSpies = ['error', 'warn', 'info', 'debug', 'log'].map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const Countly = start({ log_listener: (message, level) => lines.push({ message, level }) });
    expect(lines.some((l) => l.level === 'info' && /^\[Countly\] .*initialize, Countly initialized/.test(l.message))).toBe(true);

    Countly._internals.log('[ERROR] ', 'log_listener_test, error line');
    Countly._internals.log('[WARNING] ', 'log_listener_test, warning line');
    Countly._internals.log('[INFO] ', 'log_listener_test, info line');
    Countly._internals.log('[DEBUG] ', 'log_listener_test, debug line');
    Countly._internals.log('[VERBOSE] ', 'log_listener_test, verbose line');
    expect(testLines(lines)).toEqual([
      { message: '[Countly] log_listener_test, error line', level: 'error' },
      { message: '[Countly] log_listener_test, warning line', level: 'warning' },
      { message: '[Countly] log_listener_test, info line', level: 'info' },
      { message: '[Countly] log_listener_test, debug line', level: 'debug' },
      { message: '[Countly] log_listener_test, verbose line', level: 'verbose' },
    ]);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });

  it('receives the printed line without its level prefix while debug is on', () => {
    const lines = [];
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    for (const m of ['error', 'warn', 'debug', 'log']) vi.spyOn(console, m).mockImplementation(() => {});
    const Countly = start({ debug: true, log_listener: (message, level) => lines.push({ message, level }) });
    Countly._internals.log('[INFO] ', 'log_listener_test, printed line');
    expect(testLines(lines)).toEqual([{ message: '[Countly] log_listener_test, printed line', level: 'info' }]);
    expect(info).toHaveBeenCalledWith('[Info] [Countly] log_listener_test, printed line');
  });

  it('keeps the SDK working when the listener throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let calls = 0;
    const Countly = start({ log_listener: () => { calls++; throw new Error('log_listener_test, listener failure'); } });
    Countly.add_event({ key: 'after_listener_threw' });
    expect(calls).toBeGreaterThan(1);
    expect(Countly._internals.getEventQueue().map((e) => e.key)).toContain('after_listener_threw');
  });

  it('ignores a log listener that is not a function, with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const m of ['error', 'info', 'debug', 'log']) vi.spyOn(console, m).mockImplementation(() => {});
    const Countly = start({ debug: true, log_listener: 'not a function' });
    expect(warn.mock.calls.some(([line]) => /initialize, log_listener must be a function; it is ignored/.test(line))).toBe(true);
    Countly.add_event({ key: 'with_invalid_listener' });
    expect(Countly._internals.getEventQueue().map((e) => e.key)).toContain('with_invalid_listener');
  });

  it('stops receiving log lines after halt', () => {
    const lines = [];
    const Countly = start({ log_listener: (message, level) => lines.push({ message, level }) });
    const instance = Countly.i.K;
    Countly.halt();
    expect(lines.some((l) => l.level === 'warning' && /halt, /.test(l.message))).toBe(true);
    const countAfterHalt = lines.length;
    instance._internals.logger.info('log_listener_test, after halt');
    expect(lines.length).toBe(countAfterHalt);
  });

  it('is read from the Countly object when init gets no options, as the async snippet sets it', () => {
    const lines = [];
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    Countly.app_key = 'K';
    Countly.url = 'https://t.example';
    Countly.test_mode = true;
    Countly.log_listener = (message, level) => lines.push({ message, level });
    Countly.init();
    expect(lines.length).toBeGreaterThan(0);
  });
});
