import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('crashes plugin', () => {
  it('report(Error) emits POST /i with crash: { _name, _error, _nonfatal: false }', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    const err = new Error('boom');
    client.crashes.report(err);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://test.count.ly/i');
    expect(sent[0].method).toBe('POST');
    expect(sent[0].payload.crash).toBeDefined();
    expect(sent[0].payload.crash._name).toBe('boom');
    expect(typeof sent[0].payload.crash._error).toBe('string');
    expect(sent[0].payload.crash._error.length).toBeGreaterThan(0);
    expect(sent[0].payload.crash._nonfatal).toBe(false);
  });

  it('skips report() when crashes consent has been removed', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['crashes'] }).use(crashes()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    await client.removeConsent('crashes');
    client.crashes.report(new Error('boom'));
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('skips report() when SBS gate crt=false', async () => {
    const client = createTestClient({ behaviorSettings: { c: { crt: false } } }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('crashFilter edits made in place on the crash data are sent', async () => {
    const client = createTestClient().use(crashes({ crashFilter: (crash) => {
      crash.description = 'redacted';
      crash.stackTrace = 'redacted-stack';
      crash.crashSegmentation = { tier: 'enterprise' };
      return false;
    } }));
    await client.flush();
    client.crashes.report(new Error('sensitive: secret=42'));
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash).toMatchObject({
      _name: 'redacted', _error: 'redacted-stack', _custom: { tier: 'enterprise' }, _ob: 64 + 16 + 8,
    });
  });

  it('crashFilter from config (cfg.crashFilter) drops the crash when it returns true', async () => {
    const client = createTestClient({ crashFilter: () => true }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('secret'));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent.filter(r => r.payload.crash)).toHaveLength(0);
  });

  it('crashFilter from config edits the crash data in place', async () => {
    const client = createTestClient({ crashFilter: (crash) => { crash.description = 'redacted'; return false; } }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('sensitive: secret=42'));
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash._name).toBe('redacted');
  });

  it('opts.crashFilter takes precedence over cfg.crashFilter', async () => {
    const client = createTestClient({ crashFilter: () => true })
      .use(crashes({ crashFilter: () => false }));
    await client.flush();
    client.crashes.report(new Error('keep me'));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent.filter(r => r.payload.crash)).toHaveLength(1);
  });

  // I15: crash _app_version should reflect a live metrics.override({ appVersion })
  // rather than the frozen client.config.appVersion captured at init.
  it('reads _app_version from metrics.snapshot() after override', async () => {
    const client = createTestClient({ appVersion: '1.0' })
      .use(metrics({ appVersion: '1.0' }))
      .use(crashes());
    await client.flush();
    client.metrics.override({ appVersion: '2.0' });
    client.crashes.report(new Error('boom'));
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash._app_version).toBe('2.0');
  });

  // Report(error, segments, { nonfatal: true }) ships
  // _nonfatal: true. Default still false to preserve prior behavior.
  it('report(err, {}, { nonfatal: true }) ships _nonfatal: true', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('handled'), {}, { nonfatal: true });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash._nonfatal).toBe(true);
  });

  it('report(err) defaults to _nonfatal: false', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('unhandled'));
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.crash._nonfatal).toBe(false);
  });

  it('report(err, {}, { nonfatal: "truthy" }) does NOT flip nonfatal (strict ===)', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('x'), {}, { nonfatal: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.crash._nonfatal).toBe(false);
  });

  // F3: auto-hooked crash reporting. In happy-dom we get window/document, so
  // enableCrashReporting installs the browser handlers. Dispatching the
  // ErrorEvent on window should produce a crash request.
  it('enableCrashReporting hooks window error → reports a crash', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.enableCrashReporting();

    const err = new Error('auto-boom');
    window.dispatchEvent(new ErrorEvent('error', {
      error: err,
      message: 'auto-boom',
      filename: 'app.js',
      lineno: 42,
      colno: 7,
    }));
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const crash = sent.find(r => r.payload.crash);
    expect(crash).toBeDefined();
    expect(crash.payload.crash._name).toBe('auto-boom');
    expect(crash.payload.crash._custom).toMatchObject({ source: 'app.js', line: 42, col: 7 });
    expect(crash.payload.crash._nonfatal).toBe(false);

    client.crashes.disableCrashReporting();
  });

  it('disableCrashReporting removes the window listeners', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.enableCrashReporting();
    client.crashes.disableCrashReporting();

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('post-disable'), message: 'post' }));
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent().filter(r => r.payload.crash)).toHaveLength(0);
  });

  it('unhandledrejection emits a crash with the reason', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.enableCrashReporting();

    window.dispatchEvent(new Event('unhandledrejection'));
    // The actual PromiseRejectionEvent isn't constructible in happy-dom
    // directly across versions; we synthesize a near-equivalent via a custom
    // dispatch including `reason` (handler reads event.reason).
    // Use defineProperty on a fresh Event to mimic the field.
    const ev = new Event('unhandledrejection');
    Object.defineProperty(ev, 'reason', { value: new Error('rejected!'), enumerable: true });
    window.dispatchEvent(ev);
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const crash = sent.find(r => r.payload.crash && r.payload.crash._name === 'rejected!');
    expect(crash).toBeDefined();
    client.crashes.disableCrashReporting();
  });

  it('enableCrashReporting without a window warns and attaches no process handlers', async () => {
    const realWindow = globalThis.window;
    const uncaughtBefore = process.listeners('uncaughtException').length;
    const rejectionBefore = process.listeners('unhandledRejection').length;
    const logs = [];
    Object.defineProperty(globalThis, 'window', { value: undefined, configurable: true });
    try {
      const client = createTestClient({ logger: (message, level) => logs.push({ level, message }) }).use(crashes());
      await client.flush();
      client.crashes.enableCrashReporting();
      expect(logs).toContainEqual({
        level: 'warn',
        message: 'crashes.enableCrashReporting: no global handler API available (edge/worker runtime); skipping',
      });
      expect(process.listeners('uncaughtException')).toHaveLength(uncaughtBefore);
      expect(process.listeners('unhandledRejection')).toHaveLength(rejectionBefore);
      client.crashes.disableCrashReporting();
    } finally {
      Object.defineProperty(globalThis, 'window', { value: realWindow, configurable: true });
    }
  });

  it('breadcrumbs are attached as _logs and cleared after report()', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.addBreadcrumb('a');
    client.crashes.addBreadcrumb('b');
    client.crashes.report(new Error('boom'));
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash._logs).toContain('a');
    expect(sent[0].payload.crash._logs).toContain('b');
    // Next report should not carry the previous breadcrumbs.
    client.crashes.report(new Error('boom2'));
    await client.flush();
    const sent2 = inspectRequests(client.config.transport).sent;
    expect(sent2).toHaveLength(2);
    expect(sent2[1].payload.crash._logs).toBeUndefined();
  });
});

describe('crashes: stacktrace truncation gating (ltlpt/ltl)', () => {
  it('keeps at most ltlpt lines even when the stack is short in characters', async () => {
    const client = createTestClient({ behaviorSettings: { c: { ltl: 200, ltlpt: 3 } } }).use(crashes());
    await client.flush();
    const stack = ['l1', 'l2', 'l3', 'l4', 'l5'].join('\n');
    client.crashes.report({ message: 'boom', stack });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.crash._error).toBe('boom\nl1\nl2');
  });

  it('trims to ltlpt lines and ltl chars/line when total length > ltl*ltlpt', async () => {
    // ltl=10, ltlpt=2 → product 20. Four 30-char lines → total >> 20 → gate fires.
    const client = createTestClient({ behaviorSettings: { c: { ltl: 10, ltlpt: 2 } } }).use(crashes());
    await client.flush();
    const longLine = 'x'.repeat(30);
    const stack = [longLine, longLine, longLine, longLine].join('\n');
    client.crashes.report({ message: 'boom', stack });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const lines = sent[0].payload.crash._error.split('\n');
    expect(lines).toHaveLength(2);                              // capped to ltlpt
    expect(lines.every(l => l.length <= 10)).toBe(true);       // capped to ltl
  });
});

describe('crash payload carries no OS fields, like the web SDK', () => {
  it('omits _os/_os_version even when metricOverride supplies them', async () => {
    const client = createTestClient({ metricOverride: { _os: 'Linux', _os_version: '6.1.0' } })
      .use(metrics()).use(crashes());
    await client.flush();
    expect(client.metrics.snapshot().custom).toMatchObject({ _os: 'Linux', _os_version: '6.1.0' });
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = inspectRequests(client.config.transport).sent.find(r => r.payload.crash).payload.crash;
    expect(crash._name).toBe('boom');
    expect(crash._not_os_specific).toBe(true);
    expect(crash).not.toHaveProperty('_os');
    expect(crash).not.toHaveProperty('_os_version');
  });

  it('omits _os/_os_version even when metrics({ os }) knows them', async () => {
    const client = createTestClient().use(metrics({ os: 'macOS', osVersion: '23.5.0' })).use(crashes());
    await client.flush();
    expect(client.metrics.snapshot()).toMatchObject({ os: 'macOS', osVersion: '23.5.0' });
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = inspectRequests(client.config.transport).sent.find(r => r.payload.crash).payload.crash;
    expect(crash._name).toBe('boom');
    expect(crash._not_os_specific).toBe(true);
    expect(crash).not.toHaveProperty('_os');
    expect(crash).not.toHaveProperty('_os_version');
  });
});
