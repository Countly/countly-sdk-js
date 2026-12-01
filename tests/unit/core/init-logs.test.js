import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClient } from '../../../src/core/client.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';

const baseCfg = (overrides = {}) => ({
  appKey: 'K', url: 'https://t',
  storage: memoryStorage(),
  transport: fakeTransport({ alwaysOk: true }),
  heartbeatMs: 5_000,
  disableSBSUpdates: true,
  disableHealthCheck: true,
  ...overrides,
});

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

describe('client init-state logs (unified [Countly][ModuleConfiguration] format)', () => {
  it('emits the "initialize, <field>:[…]" config dump at INFO with [ModuleConfiguration]', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    createClient(baseCfg({ enableConsoleLogging: true, logLevel: 'info' }));
    const lines = infoSpy.mock.calls.map(c => c[0]);
    expect(lines.some(l => /^\[Info\] \[Countly\] \[ModuleConfiguration\] initialize, app_key:\[K\], url:\[https:\/\/t\]/.test(l))).toBe(true);
    expect(lines.some(l => l.includes('[ModuleConfiguration] initialize, SDK name:['))).toBe(true);
    expect(lines.some(l => l.includes('[ModuleConfiguration] initialize, queue_size set to:[1000] items max'))).toBe(true);
    expect(lines.some(l => l.includes('[ModuleConfiguration] initialize, maxKeyLength set to:[128] characters'))).toBe(true);
    infoSpy.mockRestore();
  });

  it('emits a "Countly initialized" INFO signpost', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    createClient(baseCfg({ enableConsoleLogging: true, logLevel: 'info' }));
    const lines = infoSpy.mock.calls.map(c => c[0]);
    expect(lines.some(l => /^\[Info\] \[Countly\] \[ModuleConfiguration\] initialize, Countly initialized: app_key:\[K\], url:\[https:\/\/t\]/.test(l))).toBe(true);
    infoSpy.mockRestore();
  });

  it('logs ERROR when url is missing', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    createClient(baseCfg({ url: '', enableConsoleLogging: true, logLevel: 'error' }));
    const lines = errSpy.mock.calls.map(c => c[0]);
    expect(lines.some(l => /^\[Error\] \[Countly\] \[ModuleConfiguration\] initialize, the server url must be an absolute http or https url; the SDK does not start/.test(l))).toBe(true);
    errSpy.mockRestore();
  });

  it('is silent at init when enableConsoleLogging is false (default)', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    createClient(baseCfg());
    expect(infoSpy).not.toHaveBeenCalled();
    expect(debugSpy).not.toHaveBeenCalled();
    infoSpy.mockRestore();
    debugSpy.mockRestore();
  });

  it('logs test_mode at WARNING', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    createClient(baseCfg({ enableConsoleLogging: true, logLevel: 'warn', testMode: true }));
    const lines = warnSpy.mock.calls.map(c => c[0]);
    expect(lines.some(l => l.includes("[ModuleConfiguration] initialize, test_mode:[true], request queue won't be processed"))).toBe(true);
    warnSpy.mockRestore();
  });
});
