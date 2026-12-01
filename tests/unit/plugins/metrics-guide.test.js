import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { normalizeOsName, detectBrowserMetrics } from '../../../src/plugins/metrics/browser-detect.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); delete navigator.userAgentData; });

const metricsRequests = (client) => client.snapshotQueues().rq.filter((e) => e.payload.metrics && !e.payload.begin_session).map((e) => e.payload.metrics);

describe('device metrics (guide § Device Metrics)', () => {
  it('are collected fresh every time they are built', async () => {
    const lang = vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    const client = createTestClient({ testMode: true }).use(metrics());
    await client.ready;
    client.metrics.record();
    lang.mockReturnValue('de-DE');
    client.metrics.record();
    expect(metricsRequests(client).map((m) => m._locale)).toEqual(['en-US', 'de-DE']);
  });

  it('an override of _app_version also changes av on every request', async () => {
    const client = createTestClient({ testMode: true, appVersion: '1.0', metricOverride: { _app_version: '9.9' } })
      .use(metrics({ autoCollectBrowserMetrics: false })).use(sessions({ sessionCookie: false })).use(events());
    await client.ready;
    client.sessions.begin();
    client.events.track({ key: 'e' });
    client.events.flush();
    const [begin, eventsRequest] = client.snapshotQueues().rq;
    expect(begin.payload.metrics._app_version).toBe('9.9');
    expect(begin.payload.av).toBe('9.9');
    expect(eventsRequest.payload.av).toBe('9.9');
  });

  it('an empty override map, and empty keys or values, are ignored with a warning', async () => {
    const logs = [];
    const logger = (msg, level) => logs.push([level, msg]);
    const empty = createTestClient({ testMode: true, logger, metricOverride: {} }).use(metrics({ autoCollectBrowserMetrics: false }));
    await empty.ready;
    expect(logs.filter(([level, msg]) => level === 'warn' && /metricOverride/.test(msg))).toHaveLength(1);

    logs.length = 0;
    const client = createTestClient({ testMode: true, logger, metricOverride: { '': 'x', _carrier: null, _density: '', _store: 'shop' } })
      .use(metrics({ autoCollectBrowserMetrics: false }));
    await client.ready;
    client.metrics.record();
    const [sent] = metricsRequests(client);
    expect(sent).toEqual({ _store: 'shop' });
    expect(logs.filter(([level, msg]) => level === 'warn' && /metricOverride/.test(msg))).toHaveLength(3);
  });

  it('recordMetrics applies the config overrides, then the overrides of the call', async () => {
    const client = createTestClient({ testMode: true, metricOverride: { _carrier: 'Config', _store: 'shop' } })
      .use(metrics({ autoCollectBrowserMetrics: false }));
    await client.ready;
    client.metrics.record({ _carrier: 'Call', _locale: 'fr_FR' });
    expect(metricsRequests(client)).toEqual([{ _carrier: 'Call', _store: 'shop', _locale: 'fr_FR' }]);
  });
});

describe('_os names (guide § Device Metrics: one of the listed names)', () => {
  it('maps browser platform names to the guide names, and leaves out names outside the list', () => {
    expect(['Windows', 'Win32', 'macOS', 'MacIntel', 'Linux', 'Linux x86_64', 'Android', 'iOS', 'iPhone'].map(normalizeOsName))
      .toEqual(['Windows', 'Windows', 'macOS', 'macOS', 'Linux', 'Linux', 'Android', 'iOS', 'iOS']);
    expect(['Chrome OS', 'Chromium OS', 'Unknown', ''].map(normalizeOsName)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('a detected Chrome OS sends no _os and no _os_version, so the server derives them from the user agent', () => {
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { platform: 'Chrome OS', mobile: false } });
    const detected = detectBrowserMetrics();
    expect(detected.os).toBeUndefined();
    expect(detected.osVersion).toBeUndefined();
  });
});
