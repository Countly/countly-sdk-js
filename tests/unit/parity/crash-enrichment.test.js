import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';

// Whole-second epoch so the floored `_run` diff is exact.
const T0 = 1716800000000;

beforeEach(() => freezeTime(T0));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const crashOf = (client) => {
  const sent = inspectRequests(client.config.transport).sent;
  const req = sent.find((r) => r.payload.crash);
  return req ? req.payload.crash : undefined;
};

describe('crash payload enrichment', () => {
  it('always stamps _not_os_specific: true and _javascript: true', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    expect(crash._not_os_specific).toBe(true);
    expect(crash._javascript).toBe(true);
  });

  it('_run is integer seconds since client construction', async () => {
    // createTestClient() constructs the client now (T0). Advance the clock so
    // the report sees a non-zero elapsed time; _run = floor((now - start)/1000).
    const client = createTestClient().use(crashes());
    await client.flush();
    vi.setSystemTime(T0 + 7_500); // 7.5 s later
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    expect(crash._run).toBe(7);
  });

  it('_run is 0 when reported in the same second as construction', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    expect(crash._run).toBe(0);
  });

  it('_online reflects navigator.onLine (true in happy-dom)', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    expect(crash._online).toBe(true);
  });

  it('_background is false while the page is visible', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    expect(crash._background).toBe(false);
  });

  it('_background is true while the page is hidden', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      const client = createTestClient().use(crashes());
      await client.flush();
      client.crashes.report(new Error('boom'));
      await client.flush();
      const crash = crashOf(client);
      expect(crash._background).toBe(true);
    } finally {
      delete document.visibilityState;
    }
  });

  it('_resolution from a direct screen probe when metrics plugin is absent', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    // happy-dom screen is 1024x768.
    expect(crash._resolution).toBe('1024x768');
  });

  it('_resolution from metrics.snapshot() when the metrics plugin is registered', async () => {
    const client = createTestClient()
      .use(metrics({ resolution: '375x812' }))
      .use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    expect(crash._resolution).toBe('375x812');
  });

  it('_view falls back to location.pathname when the views plugin is absent', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    // happy-dom default location.pathname is '/'.
    expect(crash._view).toBe('/');
  });

  it('_view is the current view name from the views plugin when registered', async () => {
    const client = createTestClient()
      .use(events())
      .use(views())
      .use(crashes());
    await client.flush();
    client.views.track('/dashboard');
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    expect(crash._view).toBe('/dashboard');
  });

  it('omits _bat and _opengl in happy-dom (no Battery API, getContext unavailable)', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    const crash = crashOf(client);
    // happy-dom: navigator.getBattery is undefined and canvas.getContext throws,
    // so neither field is ever attached (both are best-effort / guarded).
    expect(crash._bat).toBeUndefined();
    expect(crash._opengl).toBeUndefined();
  });

  it('attaches _bat from a stubbed navigator.getBattery() on a subsequent report', async () => {
    // Battery is async best-effort: install fires the probe; the FIRST report
    // may precede resolution. Stub getBattery, then report after the microtask
    // queue drains so the cached level is available.
    const getBattery = vi.fn().mockResolvedValue({ level: 0.42, addEventListener: () => {} });
    Object.defineProperty(navigator, 'getBattery', { value: getBattery, configurable: true });
    try {
      const client = createTestClient().use(crashes());
      await client.flush();
      // Let the battery promise (queued at install) resolve.
      await Promise.resolve();
      await Promise.resolve();
      client.crashes.report(new Error('boom'));
      await client.flush();
      const crash = crashOf(client);
      expect(getBattery).toHaveBeenCalled();
      expect(crash._bat).toBe(42); // Math.floor(0.42 * 100)
    } finally {
      delete navigator.getBattery;
    }
  });

  it('caches the _opengl probe and never throws when getContext fails', async () => {
    // happy-dom canvas.getContext throws — the probe must be caught, cached as
    // a failure, and the canvas created at most once across many reports.
    const createElement = vi.spyOn(document, 'createElement');
    const client = createTestClient().use(crashes());
    await client.flush();
    client.crashes.report(new Error('one'));
    client.crashes.report(new Error('two'));
    client.crashes.report(new Error('three'));
    await client.flush();
    const canvasCalls = createElement.mock.calls.filter((c) => c[0] === 'canvas');
    // Lazy + cached: at most one canvas is ever created despite three reports.
    expect(canvasCalls.length).toBeLessThanOrEqual(1);
    // No crash field leaked, and the report still went out.
    expect(inspectRequests(client.config.transport).sent.filter((r) => r.payload.crash)).toHaveLength(3);
  });

  it('the crash request still carries metrics._ua side-channel (core builder)', async () => {
    // cfg.ua is unset in createTestClient, so the bare client adds no _ua.
    // Passing ua: in config exercises the core request-builder merge that the
    // browser entry relies on (build() injects metrics:{_ua} into the crash
    // envelope at build time — test-mode never reaches stamp()).
    const client = createTestClient({ ua: 'Mozilla/5.0 (probe)' }).use(crashes());
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const req = sent.find((r) => r.payload.crash);
    expect(req.payload.metrics).toBeDefined();
    expect(req.payload.metrics._ua).toBe('Mozilla/5.0 (probe)');
  });

  it('enrichment runs BEFORE crashFilter (the filter sees the enriched crash metrics)', async () => {
    let seen;
    const client = createTestClient().use(crashes({
      crashFilter: (c) => { seen = { ...c.crashMetrics }; return false; },
    }));
    await client.flush();
    client.crashes.report(new Error('boom'));
    await client.flush();
    expect(seen._online).toBe(true);
    expect(seen._view).toBe('/');
    expect(typeof seen._run).toBe('number');
  });
});
