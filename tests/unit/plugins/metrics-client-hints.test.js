// PR#49 port (countly-sdk-js "UA detection improvement"): high-entropy UA
// Client Hints feed the metrics snapshot, already-queued begin_session
// requests get their metrics recomputed when hints resolve, and the request
// queue is held (max ~1s) so the first begin_session can ride with
// high-entropy values instead of frozen UA-string ones.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

const CH_VALUES = {
  platform: 'Windows',
  platformVersion: '10.0.0',
  architecture: 'x86',
  bitness: '64',
  model: '',
  uaFullVersion: '151.0.7922.174',
  fullVersionList: [
    { brand: 'Chromium', version: '151.0.7922.174' },
    { brand: 'Google Chrome', version: '151.0.7922.174' },
    { brand: 'Not;A=Brand', version: '99.0.0.0' },
  ],
};

// Install a userAgentData stub whose getHighEntropyValues resolves when the
// test calls `resolve()` (or rejects via `reject()`), so hint timing is
// controlled explicitly.
function stubUserAgentData() {
  let resolve, reject;
  const gate = new Promise((res, rej) => { resolve = res; reject = rej; });
  gate.catch(() => {});   // keep vitest's unhandled-rejection tracker quiet pre-consumption
  const uaData = {
    platform: 'Windows',
    mobile: false,
    brands: [
      { brand: 'Chromium', version: '151' },
      { brand: 'Google Chrome', version: '151' },
      { brand: 'Not;A=Brand', version: '99' },
    ],
    getHighEntropyValues: () => gate,
  };
  Object.defineProperty(navigator, 'userAgentData', { value: uaData, configurable: true });
  return {
    resolve: (values) => resolve({ ...CH_VALUES, ...values }),
    reject: () => reject(new Error('hints denied')),
    restore: () => { delete navigator.userAgentData; },
  };
}

let ch;
beforeEach(() => { ch = stubUserAgentData(); });
afterEach(() => { ch.restore(); vi.useRealTimers(); });

describe('metrics UA Client Hints (PR#49 port)', () => {
  it('applies resolved high-entropy hints to the snapshot (browser, version, os version)', async () => {
    const client = createTestClient().use(metrics());
    ch.resolve();
    await client.metrics.clientHintsReady;
    const snap = client.metrics.snapshot();
    expect(snap.browser).toBe('Google Chrome');
    expect(snap.browserVersion).toBe('151.0.7922.174');
    expect(snap.os).toBe('Windows');
    expect(snap.osVersion).toBe('10');           // platformVersion major < 13 → Windows 10
  });

  it('sends the model of a phone as _device with the session and with remote config, and none where the browser gives none', async () => {
    const client = createTestClient().use(metrics()).use(sessions()).use(remoteConfig());
    await client.ready;
    client.sessions.begin();
    ch.resolve({ platform: 'Android', platformVersion: '15.0.0', model: 'Pixel 9' });
    await client.metrics.clientHintsReady;
    await client.flush();
    await client.remoteConfig.fetch();
    const sent = inspectRequests(client.config.transport).sent.map((r) => r.payload);
    const metricsOf = (payload) => (typeof payload.metrics === 'string' ? JSON.parse(payload.metrics) : payload.metrics);
    expect(metricsOf(sent.find((p) => p.begin_session))).toMatchObject({ _device: 'Pixel 9', _os: 'Android', _os_version: '15.0.0' });
    expect(metricsOf(sent.find((p) => p.method === 'rc'))).toMatchObject({ _device: 'Pixel 9' });
    ch.restore();
    ch = stubUserAgentData();
    const desktop = createTestClient().use(metrics());
    ch.resolve();
    await desktop.metrics.clientHintsReady;
    expect(desktop.metrics.snapshot()).not.toHaveProperty('device');
  });

  it('explicit plugin opts win over resolved hints', async () => {
    const client = createTestClient().use(metrics({ browser: 'MyBrowser' }));
    ch.resolve();
    await client.metrics.clientHintsReady;
    const snap = client.metrics.snapshot();
    expect(snap.browser).toBe('MyBrowser');                 // explicit — untouched
    expect(snap.browserVersion).toBe('151.0.7922.174');     // not explicit — hint applied
  });

  it('leaves the metrics that the app overrides as they are in a waiting session', async () => {
    const metricOverride = { _device: 'Kiosk 7', _os: 'KioskOS', _os_version: '1', _browser: 'KioskBrowser', _browser_version: '2' };
    const client = createTestClient({ metricOverride }).use(metrics()).use(sessions());
    const partly = createTestClient().use(metrics({ custom: { _browser: 'KioskBrowser' } })).use(sessions());
    await Promise.all([client.ready, partly.ready]);
    client.sessions.begin();
    partly.sessions.begin();
    ch.resolve({ platform: 'Android', platformVersion: '15.0.0', model: 'Pixel 9' });
    const begins = [];
    for (const c of [client, partly]) {
      await c.metrics.clientHintsReady;
      await c.flush();
      begins.push(inspectRequests(c.config.transport).sent.map((r) => r.payload).find((p) => p.begin_session).metrics);
    }
    expect(begins[0]).toMatchObject(metricOverride);
    expect(begins[1]).toMatchObject({ _browser: 'KioskBrowser', _device: 'Pixel 9', _os: 'Android' });
  });

  it('recomputes metrics of an already-queued begin_session when hints resolve', async () => {
    const client = createTestClient().use(metrics()).use(sessions());
    await client.ready;
    client.sessions.begin();                    // queued with UA-parsed metrics
    ch.resolve();
    await client.metrics.clientHintsReady;      // patch runs on resolution
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const begin = sent.find((r) => r.payload.begin_session === 1 || r.payload.begin_session === '1');
    expect(begin).toBeDefined();
    expect(begin.payload.metrics).toMatchObject({
      _browser: 'Google Chrome',
      _browser_version: '151.0.7922.174',
      _os: 'Windows',
      _os_version: '10',
    });
  });

  it('holds the heartbeat drain while hints are pending and drains patched after resolve', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient({ disableHeartbeat: false, heartbeatMs: 100 }).use(metrics()).use(sessions());
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(400);     // several heartbeats inside the hold window
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
    ch.resolve();
    await client.metrics.clientHintsReady;
    await vi.advanceTimersByTimeAsync(300);     // hold released → next tick drains
    const sent = inspectRequests(client.config.transport).sent;
    const begin = sent.find((r) => r.payload.begin_session === 1 || r.payload.begin_session === '1');
    expect(begin).toBeDefined();
    expect(begin.payload.metrics._browser).toBe('Google Chrome');
  });

  it('releases the hold after ~1s when hints never resolve (drains UA-parsed metrics)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient({ disableHeartbeat: false, heartbeatMs: 100 }).use(metrics()).use(sessions());
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(900);
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);   // still held
    await vi.advanceTimersByTimeAsync(400);                                  // past the 1s cap
    const sent = inspectRequests(client.config.transport).sent;
    const begin = sent.find((r) => r.payload.begin_session === 1 || r.payload.begin_session === '1');
    expect(begin).toBeDefined();
    expect(begin.payload.metrics._browser).not.toBe('Google Chrome');
  });

  it('rejected hints release the hold and leave UA-parsed metrics intact', async () => {
    const client = createTestClient().use(metrics()).use(sessions());
    await client.ready;
    client.sessions.begin();
    ch.reject();
    expect(client.metrics.clientHintsReady).toBeInstanceOf(Promise);
    await client.metrics.clientHintsReady;      // must settle, not hang/throw
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const begin = sent.find((r) => r.payload.begin_session === 1 || r.payload.begin_session === '1');
    expect(begin).toBeDefined();
    expect(begin.payload.metrics._browser).not.toBe('Google Chrome');
  });
});
