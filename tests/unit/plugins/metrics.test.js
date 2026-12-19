import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { metrics } from '../../../src/plugins/metrics/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('metrics plugin', () => {
  it('record() with seeded opts emits /i with metrics: { _os, _app_version }', async () => {
    const client = createTestClient().use(metrics({ os: 'CustomOS', appVersion: '1.0' }));
    await client.flush();
    client.metrics.record();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/i',
      payload: expect.objectContaining({
        metrics: expect.objectContaining({
          _os:          'CustomOS',
          _app_version: '1.0',
        }),
      }),
    });
  });

  it('override({ os }) replaces the value before record()', async () => {
    const client = createTestClient().use(metrics({ os: 'CustomOS' }));
    await client.flush();
    client.metrics.override({ os: 'Other' });
    client.metrics.record();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.metrics._os).toBe('Other');
  });

  it('override({ custom }) merges into metrics alongside standard fields', async () => {
    const client = createTestClient().use(metrics({ os: 'CustomOS' }));
    await client.flush();
    client.metrics.override({ custom: { tier: 'enterprise' } });
    client.metrics.record();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.metrics).toMatchObject({
      _os:  'CustomOS',
      tier: 'enterprise',
    });
  });

  it('skips record() when metrics consent has been removed', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['metrics'] }).use(metrics({ os: 'CustomOS' })); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    await client.removeConsent('metrics');
    client.metrics.record();
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  // Auto-collection from navigator/screen
  it('auto-fills _locale, _resolution and _ua from navigator/screen, and leaves _os and _browser to the server', async () => {
    // happy-dom exposes navigator + screen. Override navigator.userAgent for a
    // deterministic browser/OS check.
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
    Object.defineProperty(navigator, 'language', { value: 'en-GB', configurable: true });

    const client = createTestClient().use(metrics());
    await client.flush();
    client.metrics.record();
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const m = sent[0].payload.metrics;
    expect(m).not.toHaveProperty('_os');
    expect(m).not.toHaveProperty('_os_version');
    expect(m).not.toHaveProperty('_browser');
    expect(m).not.toHaveProperty('_browser_version');
    expect(m._locale).toBe('en-GB');
    expect(m._resolution).toMatch(/^\d+x\d+$/);
    expect(m._ua).toBe(ua);
  });

  it('auto-fills _device_type (desktop/mobile) from the UA — legacy parity', async () => {
    const desktopUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    Object.defineProperty(navigator, 'userAgent', { value: desktopUA, configurable: true });
    const c1 = createTestClient().use(metrics());
    await c1.flush(); c1.metrics.record(); await c1.flush();
    expect(inspectRequests(c1.config.transport).sent[0].payload.metrics._device_type).toBe('desktop');

    const mobileUA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
    Object.defineProperty(navigator, 'userAgent', { value: mobileUA, configurable: true });
    const c2 = createTestClient().use(metrics());
    await c2.flush(); c2.metrics.record(); await c2.flush();
    expect(inspectRequests(c2.config.transport).sent[0].payload.metrics._device_type).toBe('mobile');
  });

  it('explicit opts beat auto-detected values', async () => {
    const ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36';
    Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });

    const client = createTestClient().use(metrics({ os: 'CustomOS', browser: 'CustomBrowser' }));
    await client.flush();
    client.metrics.record();
    await client.flush();
    const m = inspectRequests(client.config.transport).sent[0].payload.metrics;
    expect(m._os).toBe('CustomOS');
    expect(m._browser).toBe('CustomBrowser');
  });

  it('autoCollectBrowserMetrics:false disables auto-fill (only explicit opts shipped)', async () => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 Chrome/120.0', configurable: true });

    const client = createTestClient().use(metrics({ os: 'X', autoCollectBrowserMetrics: false }));
    await client.flush();
    client.metrics.record();
    await client.flush();

    const m = inspectRequests(client.config.transport).sent[0].payload.metrics;
    expect(m._os).toBe('X');
    expect(m._browser).toBeUndefined();
    expect(m._ua).toBeUndefined();
  });
});

// `metricOverride` config: a flat wire-keyed object the caller supplies to
// override default device metrics or add new ones. Merged AFTER the formed
// metrics on every retrieval, so caller values WIN on overlap (SDK Development
// Guide setMetricOverride: "append metric overrides after forming metrics").
describe('metricOverride config', () => {
  it('merges cfg.metricOverride into the wire metrics (caller wins on overlap, new keys added)', async () => {
    const client = createTestClient({ metricOverride: { _os: 'CustomOS', _team: 'analytics' } })
      .use(metrics({ os: 'AutoOS' }));   // opts.os → standard _os = 'AutoOS'
    await client.flush();
    client.metrics.record();
    await client.flush();
    const m = inspectRequests(client.config.transport).sent[0].payload.metrics;
    expect(m._os).toBe('CustomOS');     // override beats the standard _os
    expect(m._team).toBe('analytics');  // new key added
  });

  it('applies cfg.metricOverride to begin_session metrics too (every retrieval)', async () => {
    const client = createTestClient({ metricOverride: { _os: 'CustomOS', _app_version: '9.9', _team: 'x' } })
      .use(metrics()).use(sessions());
    await client.flush();
    client.sessions.begin();
    await client.flush();
    const m = inspectRequests(client.config.transport).sent[0].payload.metrics;
    expect(m._os).toBe('CustomOS');
    expect(m._app_version).toBe('9.9');  // override beats the cfg.appVersion-derived value
    expect(m._team).toBe('x');
  });

  it('no metricOverride → auto/opts metrics unaffected', async () => {
    const client = createTestClient().use(metrics({ os: 'AutoOS' }));
    await client.flush();
    client.metrics.record();
    await client.flush();
    const m = inspectRequests(client.config.transport).sent[0].payload.metrics;
    expect(m._os).toBe('AutoOS');
    expect(m._team).toBeUndefined();
  });
});
