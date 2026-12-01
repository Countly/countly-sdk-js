import { describe, it, expect, vi, afterEach } from 'vitest';
import { createLogger } from '../../../src/core/logger.js';

afterEach(() => vi.restoreAllMocks());

describe('log listener (guide § Logging / Debug Mode, Log Listener)', () => {
  it('receives the message first and then the level, followed by the data, app key and module', () => {
    const listener = vi.fn();
    const logger = createLogger({ appKey: 'K', logLevel: 'verbose', logger: listener }).child('ModuleEvents');
    logger.warn('recordEvent, something', { a: 1 });
    expect(listener).toHaveBeenCalledWith('recordEvent, something', 'warn', { a: 1 }, 'K', 'ModuleEvents');
  });
});

describe('no wasted work (guide § Logging / Debug Mode)', () => {
  it('a message given as a function is not built when nothing wants the line', () => {
    const build = vi.fn(() => 'expensive');
    const logger = createLogger({ appKey: 'K', logLevel: 'verbose' });
    logger.info(build);
    expect(build).not.toHaveBeenCalled();
  });

  it('a message given as a function is built once for the listener, the console and gathering', () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const build = vi.fn(() => 'expensive');
    const listener = vi.fn();
    const gathered = [];
    const logger = createLogger({
      appKey: 'K', logLevel: 'verbose', logger: listener, enableConsoleLogging: true,
      gather: (level, message, moduleTag, line) => gathered.push([level, message, line]),
      gatherWants: () => true,
    });
    logger.info(build);
    expect(build).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toBe('expensive');
    expect(gathered[0][1]).toBe('expensive');
    expect(console.info).toHaveBeenCalledWith('[Info] [Countly] expensive');
  });

  it('data is not turned into text when only the listener wants the line', () => {
    const toJSON = vi.fn(() => ({}));
    const logger = createLogger({ appKey: 'K', logLevel: 'verbose', logger: () => {}, gather: () => {}, gatherWants: () => false });
    logger.debug('message', { toJSON });
    expect(toJSON).not.toHaveBeenCalled();
  });

  it('warnings and errors are counted for the health check even when nothing wants them', () => {
    const healthCheck = { recordError: vi.fn(), recordWarning: vi.fn() };
    const build = vi.fn(() => 'x');
    const logger = createLogger({ appKey: 'K', logLevel: 'error', healthCheck });
    logger.warn(build);
    logger.error(build);
    expect(healthCheck.recordWarning).toHaveBeenCalledTimes(1);
    expect(healthCheck.recordError).toHaveBeenCalledTimes(1);
    expect(build).not.toHaveBeenCalled();
  });
});
