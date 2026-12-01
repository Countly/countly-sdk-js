import { describe, it, expect, vi } from 'vitest';
import { createLogger } from '../../../src/core/logger.js';

describe('logger — level filtering (logLevel divides both sinks)', () => {
  it('custom sink only receives levels at or below the configured logLevel', () => {
    const sink = vi.fn();
    const logger = createLogger({ appKey: 'K', logLevel: 'warn', logger: sink });
    logger.error('e'); logger.warn('w'); logger.info('i'); logger.debug('d'); logger.verbose('v');
    expect(sink.mock.calls.map(c => c[1])).toEqual(['error', 'warn']);
  });

  it('logLevel:"verbose" admits every level', () => {
    const sink = vi.fn();
    const logger = createLogger({ appKey: 'K', logLevel: 'verbose', logger: sink });
    logger.error('e'); logger.warn('w'); logger.info('i'); logger.debug('d'); logger.verbose('v');
    expect(sink.mock.calls.map(c => c[1])).toEqual(['error', 'warn', 'info', 'debug', 'verbose']);
  });
});

describe('logger — custom sink', () => {
  it('invokes the callback as (message, level, data, appKey)', () => {
    const sink = vi.fn();
    const logger = createLogger({ appKey: 'K', logLevel: 'debug', logger: sink });
    logger.info('hello', { x: 1 });
    expect(sink).toHaveBeenCalledWith('hello', 'info', { x: 1 }, 'K', null);
  });

  it('fires regardless of enableConsoleLogging (custom sink not gated by the console toggle)', () => {
    const sink = vi.fn();
    const logger = createLogger({ appKey: 'K', logLevel: 'warn', logger: sink, enableConsoleLogging: false });
    logger.warn('hi');
    expect(sink).toHaveBeenCalledWith('hi', 'warn', undefined, 'K', null);
  });
});

describe('logger — console sink gated by enableConsoleLogging', () => {
  it('is SILENT by default (enableConsoleLogging defaults false)', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', logLevel: 'warn' });
    logger.warn('hi');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('prints to console[level] when enableConsoleLogging:true, with [LEVEL] tag + appKey', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', logLevel: 'warn', enableConsoleLogging: true });
    logger.warn('hi');
    expect(spy).toHaveBeenCalledWith('[Warning] [Countly] hi');
    spy.mockRestore();
  });

  it('honors logLevel even when console is enabled', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', logLevel: 'warn', enableConsoleLogging: true });
    logger.info('hidden');
    expect(infoSpy).not.toHaveBeenCalled();
    infoSpy.mockRestore();
  });

  it('both console AND custom sink fire when enableConsoleLogging:true with a custom logger', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sink = vi.fn();
    const logger = createLogger({ appKey: 'K', logLevel: 'warn', logger: sink, enableConsoleLogging: true });
    logger.warn('hi');
    expect(warnSpy).toHaveBeenCalledWith('[Warning] [Countly] hi');
    expect(sink).toHaveBeenCalledWith('hi', 'warn', undefined, 'K', null);
    warnSpy.mockRestore();
  });

  it('falls back to console.log when console[level] is absent (verbose)', () => {
    const originalVerbose = console.verbose;
    // eslint-disable-next-line no-undefined
    console.verbose = undefined;
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', logLevel: 'verbose', enableConsoleLogging: true });
    logger.verbose('hello');
    expect(logSpy).toHaveBeenCalledWith('[Verbose] [Countly] hello');
    logSpy.mockRestore();
    if (originalVerbose === undefined) delete console.verbose;
    else console.verbose = originalVerbose;
  });
});

describe('logger — console line format', () => {
  it('stringifies object data into the line as JSON', () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', logLevel: 'info', enableConsoleLogging: true });
    logger.info('event', { userId: 42, action: 'click' });
    expect(spy).toHaveBeenCalledWith('[Info] [Countly] event {"userId":42,"action":"click"}');
    spy.mockRestore();
  });

  it('appends nothing when data is undefined', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', logLevel: 'error', enableConsoleLogging: true });
    logger.error('boom');
    expect(spy).toHaveBeenCalledWith('[Error] [Countly] boom');
    spy.mockRestore();
  });

  it('does not throw on circular data (falls back to String())', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', logLevel: 'warn', enableConsoleLogging: true });
    const circular = {}; circular.self = circular;
    expect(() => logger.warn('round', circular)).not.toThrow();
    spy.mockRestore();
  });
});

describe('logger — SSR / missing console guard', () => {
  it('does not throw when the global console is undefined', () => {
    const originalConsole = globalThis.console;
    // eslint-disable-next-line no-undefined
    globalThis.console = undefined;
    try {
      const logger = createLogger({ appKey: 'K', logLevel: 'warn', enableConsoleLogging: true });
      expect(() => logger.warn('no console here')).not.toThrow();
    } finally {
      globalThis.console = originalConsole;
    }
  });
});

describe('logger — unified [Countly][ModuleX] format', () => {
  const lines = (spy) => spy.mock.calls.map(c => c[0]);

  it('renders title-case level + [Countly] + no module tag for base logger', () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', logLevel: 'verbose', enableConsoleLogging: true });
    logger.info('changeServerUrl, updating url:[https://x]');
    expect(lines(spy).some(l => l === '[Info] [Countly] changeServerUrl, updating url:[https://x]')).toBe(true);
    spy.mockRestore();
  });

  it('child() injects the module tag', () => {
    const spy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', logLevel: 'verbose', enableConsoleLogging: true }).child('ModuleEvents');
    logger.debug('recordEvent, recording key:[Login]');
    expect(lines(spy).some(l => l === '[Debug] [Countly] [ModuleEvents] recordEvent, recording key:[Login]')).toBe(true);
    spy.mockRestore();
  });

  it('non-global instance shows [appKey] after [Countly], before the module tag', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'APP2', logLevel: 'verbose', enableConsoleLogging: true, isGlobal: false })
      .child('ModuleConsent');
    logger.warn('removeConsent, unknown feature:[foo]');
    expect(lines(spy).some(l => l === '[Warning] [Countly] [APP2] [ModuleConsent] removeConsent, unknown feature:[foo]')).toBe(true);
    spy.mockRestore();
  });

  it('explicit instanceId overrides appKey for the instance tag', () => {
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const logger = createLogger({ appKey: 'K', instanceId: 'second', logLevel: 'verbose', enableConsoleLogging: true, isGlobal: false });
    logger.info('ping');
    expect(lines(spy).some(l => l === '[Info] [Countly] [second] ping')).toBe(true);
    spy.mockRestore();
  });

  it('custom logger receives (message, level, data, appKey, moduleTag)', () => {
    const calls = [];
    const logger = createLogger({ appKey: 'K', logLevel: 'verbose', logger: (...a) => calls.push(a) }).child('ModuleViews');
    logger.info('trackView, view:[home]', { x: 1 });
    expect(calls[0]).toEqual(['trackView, view:[home]', 'info', { x: 1 }, 'K', 'ModuleViews']);
  });
});

describe('logger — health-check counters (independent of sinks / filter)', () => {
  it('error ticks recordError and warn ticks recordWarning', () => {
    const healthCheck = { recordError: vi.fn(), recordWarning: vi.fn() };
    const logger = createLogger({ appKey: 'K', logLevel: 'verbose', healthCheck });
    logger.error('e'); logger.warn('w'); logger.info('i');
    expect(healthCheck.recordError).toHaveBeenCalledTimes(1);
    expect(healthCheck.recordWarning).toHaveBeenCalledTimes(1);
  });

  it('ticks BEFORE the level filter — a warn filtered out of the console still ticks', () => {
    const healthCheck = { recordError: vi.fn(), recordWarning: vi.fn() };
    const logger = createLogger({ appKey: 'K', logLevel: 'error', healthCheck, enableConsoleLogging: true });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    logger.warn('filtered');
    expect(warnSpy).not.toHaveBeenCalled();
    expect(healthCheck.recordWarning).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it('ticks regardless of enableConsoleLogging (silent default still counts)', () => {
    const healthCheck = { recordError: vi.fn(), recordWarning: vi.fn() };
    const logger = createLogger({ appKey: 'K', logLevel: 'warn', healthCheck });
    logger.error('e');
    expect(healthCheck.recordError).toHaveBeenCalledTimes(1);
  });
});
