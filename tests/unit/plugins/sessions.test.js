import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests, memoryStorage } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('sessions plugin', () => {
  it('begin() emits /i with begin_session: 1 + base params (with metrics when provided)', async () => {
    const client = createTestClient().use(sessions({ metrics: { _os: 'linux', _app_version: '1.0.0' } }));
    await client.flush();
    client.sessions.begin();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/i',
      method: 'POST',
      payload: expect.objectContaining({
        app_key:       'TEST_KEY',
        device_id:     expect.any(String),
        timestamp:     1716800000000,
        sdk_name:      'countly-sdk-javascript',
        begin_session: 1,
        metrics:       { _os: 'linux', _app_version: '1.0.0' },
      }),
    });
  });

  // A non-merge device-id change ends the active
  // session, but the end_session must be attributed to the OLD identity (built
  // BEFORE the id swap). Legacy ends under the old id, then swaps; the restart
  // begins under the new id.
  it('non-merge changeDeviceID ends the OLD session under the OLD id, restarts under the NEW id (automatic sessions)', async () => {
    const client = createTestClient({ manualSessionControl: false }).use(sessions());
    await client.flush();
    const oldId = client.deviceId;

    client.changeDeviceID('new_id', { merge: false });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const endReq = sent.find(r => r.payload.end_session === 1);
    expect(endReq).toBeDefined();
    expect(endReq.payload.device_id).toBe(oldId);            // ends under OLD id (was: 'new_id')
    const begins = sent.filter(r => r.payload.begin_session === 1);
    expect(begins.at(-1).payload.device_id).toBe('new_id');  // restart under NEW id
  });

  it('end(duration) emits /i with end_session: 1 + supplied duration', async () => {
    const client = createTestClient().use(sessions());
    await client.flush();
    client.sessions.begin();
    client.sessions.end(45);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(2);
    expect(sent[1].payload).toMatchObject({
      end_session:      1,
      session_duration: 45,
    });
  });

  it('skips begin() when sessions consent has been removed', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['sessions'] }).use(sessions()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    await client.removeConsent('sessions');
    client.sessions.begin();
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('skips begin() when SBS gate st=false', async () => {
    const client = createTestClient({ behaviorSettings: { c: { st: false } } }).use(sessions());
    await client.flush();
    client.sessions.begin();
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('subscribes to SBS_CHANGED and restarts heartbeat when `sui` is in the diff', async () => {
    // Direct-bus test: emit SBS_CHANGED on the same bus the plugin listens to.
    // We construct the client and immediately reach in to the bus by importing
    // it through a shared module: we can use client.on/off (which forward to
    // the bus) only for subscription, not emission. So we use a sibling
    // plugin that captures bus.emit during install.
    const capturedFromCtx = {};
    const tapPlugin = {
      name: 'tap',
      install(_client, ctx) {
        capturedFromCtx.bus = ctx.bus;
        return {};
      },
    };

    const intervals = [];
    let nextHandle = 1;
    const setIntervalFn   = (cb, ms) => { const h = nextHandle++; intervals.push({ handle: h, ms, alive: true }); return h; };
    const clearIntervalFn = (h) => { const slot = intervals.find(i => i.handle === h); if (slot) slot.alive = false; };

    const client = createTestClient({ manualSessionControlHybridMode: true }).use(tapPlugin).use(sessions({
      setInterval:    setIntervalFn,
      clearInterval:  clearIntervalFn,
      inactivityMin:  0,
    }));
    await client.flush();
    client.sessions.begin();
    expect(intervals.filter(i => i.alive)).toHaveLength(1);
    const firstHandle = intervals[0].handle;

    // Fire SBS_CHANGED with `sui` in the diff. The plugin should clear the
    // existing timer and start a new one.
    capturedFromCtx.bus.emit('sbs:changed', { changed: { sui: 30 }, before: { sui: 60 } });

    const second = intervals.find(i => i.handle === firstHandle + 1);
    expect(second).toBeDefined();
    expect(intervals.find(i => i.handle === firstHandle).alive).toBe(false);
    expect(second.alive).toBe(true);
  });

  it('does NOT restart the heartbeat when SBS_CHANGED diff does not include `sui`', async () => {
    const capturedFromCtx = {};
    const tapPlugin = {
      name: 'tap',
      install(_client, ctx) { capturedFromCtx.bus = ctx.bus; return {}; },
    };
    const intervals = [];
    let nextHandle = 1;
    const setIntervalFn   = (cb, ms) => { const h = nextHandle++; intervals.push({ handle: h, ms, alive: true }); return h; };
    const clearIntervalFn = (h) => { const slot = intervals.find(i => i.handle === h); if (slot) slot.alive = false; };

    const client = createTestClient({ manualSessionControlHybridMode: true }).use(tapPlugin).use(sessions({
      setInterval:   setIntervalFn,
      clearInterval: clearIntervalFn,
      inactivityMin: 0,
    }));
    await client.flush();
    client.sessions.begin();
    expect(intervals).toHaveLength(1);

    capturedFromCtx.bus.emit('sbs:changed', { changed: { lvs: 500 }, before: { lvs: 200 } });

    expect(intervals).toHaveLength(1);             // no new timer
    expect(intervals[0].alive).toBe(true);
  });

  it('pauses the session time after inactivityMin minutes of inactivity; the session keeps running', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient().use(sessions({ inactivityMin: 1 }));
    await client.flush();
    client.sessions.begin();
    // Advance past the 1-minute inactivity threshold.
    await vi.advanceTimersByTimeAsync(70_000);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent.some(r => r.payload.end_session === 1)).toBe(false);
    expect(client.sessions.isActive()).toBe(true);
  });

  it('recordActivity() resets the inactivity timer so the session does not auto-end early', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient().use(sessions({ inactivityMin: 1 }));
    await client.flush();
    client.sessions.begin();
    // Halfway through the inactivity window, record activity.
    await vi.advanceTimersByTimeAsync(40_000);
    client.sessions.recordActivity();
    // Advance another 40s — 80s total elapsed, only 40s since last activity.
    await vi.advanceTimersByTimeAsync(40_000);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent.some(r => r.payload.end_session === 1)).toBe(false);
    expect(client.sessions.isActive()).toBe(true);
  });
});

describe('sessions cly_session cookie (legacy-web opt-in)', () => {
  it('begin() persists countly:<appKey>:cly_session when sessionCookie is enabled', async () => {
    const storage = memoryStorage();
    const client = createTestClient({ storage }).use(sessions({ sessionCookie: true }));
    await client.ready;
    client.sessions.begin();
    const raw = await storage.get(`countly:${client.appKey}:cly_session`);
    expect(raw).toBeTruthy();
    // Exact value under the suite's frozen clock (freezeTime above):
    // now_s + default sessionCookieTimeout (30 min) — pins the computation, a
    // timeout regression (e.g. 0) would slip past a mere greater-than check.
    expect(Number(raw)).toBe(Math.floor(1716800000000 / 1000) + 30 * 60);
  });

  it('does NOT write cly_session with sessionCookie: false', async () => {
    const storage = memoryStorage();
    const client = createTestClient({ storage }).use(sessions({ sessionCookie: false }));
    await client.ready;
    client.sessions.begin();
    expect(await storage.get(`countly:${client.appKey}:cly_session`)).toBeFalsy();
  });

  it('clearStoredID removes a persisted cly_session at install', async () => {
    const storage = memoryStorage();
    const appKey = 'TEST_KEY';
    await storage.set(`countly:${appKey}:cly_session`, '123');
    const client = createTestClient({ storage, appKey, clearStoredID: true })
      .use(sessions({ sessionCookie: true }));
    await client.ready;
    expect(await storage.get(`countly:${appKey}:cly_session`)).toBeFalsy();
  });
});

describe('sessions plugin — warns when no metrics source', () => {
  // The device-metrics snapshot (_os, _resolution, ...) only rides begin_session
  // when a metrics source is present: the metrics() plugin (via client.metrics)
  // or an explicit opts.metrics. Without one, begin_session ships with only _ua,
  // so we warn each time such a request is actually emitted — nudging callers to
  // add .use(metrics()). Gated/resumed begins send no request and stay silent.
  const NEEDLE = /metrics plugin is not registered/;

  function withWarnCapture(overrides = {}) {
    const warns = [];
    const client = createTestClient({
      logLevel: 'warn',
      logger: (message, level) => { if (level === 'warn') warns.push(message); },
      ...overrides,
    });
    return { client, metricWarns: () => warns.filter((w) => NEEDLE.test(w)) };
  }

  it('warns when sessions() runs without a metrics plugin or opts.metrics', async () => {
    const { client, metricWarns } = withWarnCapture();
    client.use(sessions());
    await client.flush();
    client.sessions.begin();
    const hits = metricWarns();
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/begin_session/);
  });

  it('stays silent when the metrics() plugin is registered', async () => {
    const { client, metricWarns } = withWarnCapture();
    client.use(metrics({ os: 'linux' })).use(sessions());
    await client.flush();
    client.sessions.begin();
    expect(metricWarns()).toHaveLength(0);
  });

  it('stays silent when opts.metrics is supplied directly to sessions()', async () => {
    const { client, metricWarns } = withWarnCapture();
    client.use(sessions({ metrics: { _os: 'linux' } }));
    await client.flush();
    client.sessions.begin();
    expect(metricWarns()).toHaveLength(0);
  });

  it('warns once per emitted begin_session (begin -> end -> begin = 2)', async () => {
    const { client, metricWarns } = withWarnCapture();
    client.use(sessions());
    await client.flush();
    client.sessions.begin();
    client.sessions.end(10);
    client.sessions.begin();
    expect(metricWarns()).toHaveLength(2);
  });

  it('stays silent when begin() is SBS-gated (no begin_session emitted)', async () => {
    const { client, metricWarns } = withWarnCapture({ behaviorSettings: { c: { st: false } } });
    client.use(sessions());
    await client.flush();
    client.sessions.begin();
    expect(metricWarns()).toHaveLength(0);
  });
});
