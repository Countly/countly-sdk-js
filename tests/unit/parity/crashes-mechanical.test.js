import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const crashReqs = (client) =>
  inspectRequests(client.config.transport).sent.filter((r) => r.payload && r.payload.crash);

// ── crashFilter falsy return DROPS the crash ──
describe('item 10 — the legacy crash filter contract (crash_filter_callback): a falsy return drops the crash', () => {
  it('crashFilter returning undefined drops the crash (no request sent)', async () => {
    const client = createTestClient({ legacyCrashFilter: () => undefined }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('crashFilter returning null drops the crash', async () => {
    const client = createTestClient({ legacyCrashFilter: () => null }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('crashFilter returning false still drops the crash (unchanged)', async () => {
    const client = createTestClient({ legacyCrashFilter: () => false }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('crashFilter returning a plain object replaces the crash payload (unchanged)', async () => {
    const replacement = { _name: 'redacted', _error: 'x', _nonfatal: false, _javascript: true };
    const client = createTestClient({ legacyCrashFilter: () => replacement }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('sensitive'));
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash).toMatchObject({ _name: 'redacted', _error: 'x', _nonfatal: false, _javascript: true, _ob: 64 + 32 + 16 + 2 });
    expect(sent[0].payload.crash).not.toHaveProperty('_type');
  });

  it('crashFilter returning a truthy non-object (true) keeps the original enriched crash', async () => {
    const client = createTestClient({ legacyCrashFilter: () => true }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('keepme'));
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash._name).toBe('keepme');
  });

  it('crashFilter that mutates in place and returns undefined STILL drops (legacy reversal)', async () => {
    const client = createTestClient({
      legacyCrashFilter: (c) => { c._name = 'mutated'; /* returns undefined */ },
    }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });
});

// ── track_errors(segments) global crash segments ──
describe('item 11 — global crash segments via enableCrashReporting(segments)', () => {
  it('window error auto-report merges global segments with per-event source/line/col', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.enableCrashReporting({ lib: 'auto', tier: 'gold' });

    window.dispatchEvent(new ErrorEvent('error', {
      error: new Error('auto-boom'),
      message: 'auto-boom',
      filename: 'app.js',
      lineno: 42,
      colno: 7,
    }));
    await client.flush();

    const crash = crashReqs(client).find((r) => r.payload.crash._name === 'auto-boom');
    expect(crash).toBeDefined();
    // Global segments AND per-event keys both present in _custom.
    expect(crash.payload.crash._custom).toMatchObject({
      lib: 'auto', tier: 'gold', source: 'app.js', line: 42, col: 7,
    });

    client.crashes.disableCrashReporting();
  });

  it('per-event key wins over a colliding global key (merge order { ...global, ...event })', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.enableCrashReporting({ source: 'global-default' });

    window.dispatchEvent(new ErrorEvent('error', {
      error: new Error('collide'),
      message: 'collide',
      filename: 'event-file.js',
      lineno: 1,
      colno: 1,
    }));
    await client.flush();

    const crash = crashReqs(client).find((r) => r.payload.crash._name === 'collide');
    expect(crash.payload.crash._custom.source).toBe('event-file.js');

    client.crashes.disableCrashReporting();
  });

  it('unhandledrejection auto-report carries global segments as its sole _custom', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.enableCrashReporting({ lib: 'rejtest' });

    const ev = new Event('unhandledrejection');
    Object.defineProperty(ev, 'reason', { value: new Error('rejected!'), enumerable: true });
    window.dispatchEvent(ev);
    await client.flush();

    const crash = crashReqs(client).find((r) => r.payload.crash._name === 'rejected!');
    expect(crash).toBeDefined();
    expect(crash.payload.crash._custom).toEqual({ lib: 'rejtest' });

    client.crashes.disableCrashReporting();
  });

  it('the global segmentation set by enableCrashReporting is replaced by the next one that gives segments', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.enableCrashReporting({ lib: 'first' });
    client.crashes.disableCrashReporting();
    client.crashes.enableCrashReporting({});

    const ev = new Event('unhandledrejection');
    Object.defineProperty(ev, 'reason', { value: new Error('after-clear'), enumerable: true });
    window.dispatchEvent(ev);
    await client.flush();

    const crash = crashReqs(client).find((r) => r.payload.crash._name === 'after-clear');
    expect(crash).toBeDefined();
    expect(crash.payload.crash._custom).toBeUndefined();

    client.crashes.disableCrashReporting();
  });

  it('shim Countly.track_errors(segments) (global facade) forwards segments to auto reports', async () => {
    const buildClient = (init) => createTestClient(init).use(events()).use(crashes());
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    await client.ready;
    await client.flush();

    Countly.track_errors({ lib: 'shim-global' });
    window.dispatchEvent(new ErrorEvent('error', {
      error: new Error('shim-boom'),
      message: 'shim-boom',
      filename: 'f.js',
      lineno: 3,
      colno: 9,
    }));
    await client.flush();

    const crash = crashReqs(client).find((r) => r.payload.crash._name === 'shim-boom');
    expect(crash).toBeDefined();
    expect(crash.payload.crash._custom).toMatchObject({ lib: 'shim-global', source: 'f.js', line: 3, col: 9 });

    Countly.halt();
  });

  it('shim client.track_errors(segments) (instance facade) forwards segments', async () => {
    const buildClient = (init) => createTestClient(init).use(events()).use(crashes());
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    await client.ready;
    await client.flush();

    client.track_errors({ lib: 'shim-instance' });
    window.dispatchEvent(new ErrorEvent('error', {
      error: new Error('inst-boom'),
      message: 'inst-boom',
    }));
    await client.flush();

    const crash = crashReqs(client).find((r) => r.payload.crash._name === 'inst-boom');
    expect(crash).toBeDefined();
    expect(crash.payload.crash._custom).toMatchObject({ lib: 'shim-instance' });

    Countly.halt();
  });
});
