import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { createHealthCheck } from '../../../src/core/health-check.js';
import { createClient as createBrowserClient } from '../../../src/entries/browser.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

const KEY = 'countly:TEST_KEY:healthCheck';
const OK = { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };

const scripted = (answer = () => undefined) => {
  const sent = [];
  return {
    sent,
    async send(req) {
      sent.push(structuredClone(req));
      return answer(req) ?? OK;
    },
    destroy() {},
  };
};
const hcRequests = (transport) => transport.sent.filter((r) => r.payload.hc !== undefined);
const hcOf = (transport) => hcRequests(transport).map((r) => JSON.parse(r.payload.hc));
const settle = () => vi.advanceTimersByTimeAsync(20);
const stored = async (storage) => JSON.parse(await storage.get(KEY));
const start = async (overrides) => {
  const client = createTestClient({ disableHealthCheck: false, ...overrides });
  await client.ready;
  await settle();
  return client;
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

describe('health check counters (guide § Health Checks, counter accumulation)', () => {
  it('a failure without a valid status code keeps the last answered failure', () => {
    const hc = createHealthCheck();
    hc.recordFailedRequest(503, 'Service Unavailable');
    hc.recordFailedRequest(0, '');
    hc.recordFailedRequest(-1, 'x');
    hc.recordFailedRequest(1000, 'x');
    hc.recordFailedRequest(undefined, 'x');
    expect(hc.snapshot()).toMatchObject({ sc: 503, em: 'Service Unavailable' });
  });

  it('clearSentValues takes the reported amounts away and keeps what was counted after the snapshot', () => {
    const hc = createHealthCheck();
    hc.recordError();
    hc.recordError();
    hc.recordWarning();
    hc.incrementBackoff();
    hc.incrementBackoff();
    hc.recordFailedRequest(500, 'boom');
    const snap = hc.snapshot();
    hc.recordError();
    hc.clearSentValues(snap);
    expect(hc.snapshot()).toEqual({ el: 1, wl: 0, sc: -1, em: '', bom: 0, cbom: 0, fu: {}, lc: {} });
  });

  it('clearSentValues keeps a failure and a longer backoff run that came after the snapshot', () => {
    const hc = createHealthCheck();
    hc.incrementBackoff();
    hc.recordFailedRequest(500, 'first');
    const snap = hc.snapshot();
    hc.incrementBackoff();
    hc.recordFailedRequest(502, 'second');
    hc.clearSentValues(snap);
    expect(hc.snapshot()).toEqual({ el: 0, wl: 0, sc: 502, em: 'second', bom: 1, cbom: 2, fu: {}, lc: { w320: 1, w321: 1 } });
  });
});

describe('health check storage (guide § Health Checks, Storage)', () => {
  it('the stored counters are added to what was counted before they were read', async () => {
    const storage = memoryStorage();
    await storage.set(KEY, JSON.stringify({ LErr: 2, LWar: 3, RStatC: 500, REMsg: 'stored', BReq: 4, CBReq: 2 }));
    const hc = createHealthCheck({ storage, key: KEY });
    hc.recordWarning();
    await hc.rehydrate();
    expect(hc.snapshot()).toEqual({ el: 2, wl: 4, sc: 500, em: 'stored', bom: 4, cbom: 2, fu: {}, lc: {} });
  });

  it('a stored entry of the wrong type is skipped', async () => {
    const storage = memoryStorage();
    await storage.set(KEY, JSON.stringify({ LErr: 'two', LWar: 1, RStatC: '500', REMsg: 7 }));
    const hc = createHealthCheck({ storage, key: KEY });
    await hc.rehydrate();
    expect(hc.snapshot()).toEqual({ el: 0, wl: 1, sc: -1, em: '', bom: 0, cbom: 0, fu: {}, lc: {} });
  });

  it('a malformed stored state is cleared', async () => {
    const storage = memoryStorage();
    await storage.set(KEY, '{not json');
    const hc = createHealthCheck({ storage, key: KEY });
    await hc.rehydrate();
    expect(hc.snapshot()).toEqual({ el: 0, wl: 0, sc: -1, em: '', bom: 0, cbom: 0, fu: {}, lc: { e503: 1 } });
    expect(await storage.get(KEY) || '').toBe('');
  });

  it('save writes the documented schema', async () => {
    const storage = memoryStorage();
    const hc = createHealthCheck({ storage, key: KEY });
    hc.recordError();
    hc.recordFailedRequest(404, 'not found');
    hc.incrementBackoff();
    await hc.save();
    expect(await stored(storage)).toEqual({ LErr: 1, LWar: 0, RStatC: 404, REMsg: 'not found', BReq: 1, CBReq: 1, MU: {}, LC: { w320: 1 } });
  });
});

describe('health check request (guide § Health Checks, sendHealthCheck)', () => {
  it('counters saved when the page is left are sent by the next start', async () => {
    const storage = memoryStorage();
    const failing = scripted((req) => (req.payload.events ? { ok: false, status: 500, body: 'Server Error', durationMs: 0 } : undefined));
    const first = (await start({ storage, transport: failing })).use(events());
    first.events.track({ key: 'a' });
    await first.flush();
    first._persistQueuesNow();
    await settle();

    const next = scripted();
    await start({ storage, transport: next });
    expect(hcOf(next)[0]).toMatchObject({ sc: 500, em: 'Server Error' });
  });

  it('a queued request that fails without an answer leaves the recorded failure alone', async () => {
    const storage = memoryStorage();
    let calls = 0;
    const transport = scripted((req) => {
      if (!req.payload.events) return undefined;
      calls++;
      return calls === 1
        ? { ok: false, status: 500, body: 'Server Error', durationMs: 0 }
        : { ok: false, status: 0, body: '', durationMs: 0, error: new Error('offline') };
    });
    const first = (await start({ storage, transport })).use(events());
    first.events.track({ key: 'a' });
    await first.flush();
    await vi.advanceTimersByTimeAsync(61_000);
    await first._drainQueueOnce();
    expect(calls).toBe(2);
    first._persistQueuesNow();
    await settle();
    expect(await stored(storage)).toMatchObject({ RStatC: 500, REMsg: 'Server Error' });
  });

  it('the reported amounts leave the counters only after a 2xx answer with "result"', async () => {
    const storage = memoryStorage();
    await storage.set(KEY, JSON.stringify({ LErr: 3, LWar: 0, RStatC: -1, REMsg: '', BReq: 0, CBReq: 0 }));
    const noResult = scripted((req) => (req.payload.hc !== undefined ? { ok: true, status: 200, body: '{"other":1}', durationMs: 0 } : undefined));
    await start({ storage, transport: noResult });
    expect(hcOf(noResult)[0].el).toBe(3);
    expect((await stored(storage)).LErr).toBe(3);

    const delivered = scripted();
    await start({ storage, transport: delivered });
    expect(hcOf(delivered)[0].el).toBe(3);
    expect((await stored(storage)).LErr).toBe(0);
  });

  it('is sent once per SDK lifecycle, and never when disabled', async () => {
    const transport = scripted();
    const client = await start({ transport });
    await client.sendHealthCheck();
    expect(hcRequests(transport)).toHaveLength(1);

    const off = scripted();
    const disabled = await start({ transport: off, disableHealthCheck: true });
    await disabled.sendHealthCheck();
    expect(hcRequests(off)).toHaveLength(0);
  });

  it('is skipped while the server turned networking off, and the counters wait for the next start', async () => {
    const storage = memoryStorage();
    await storage.set(KEY, JSON.stringify({ LErr: 2, LWar: 0, RStatC: -1, REMsg: '', BReq: 0, CBReq: 0 }));
    const blocked = scripted();
    await start({ storage, transport: blocked, behaviorSettings: { c: { networking: false } } });
    expect(hcRequests(blocked)).toHaveLength(0);

    const next = scripted();
    await start({ storage, transport: next });
    expect(hcOf(next)[0].el).toBe(2);
  });

  it('the tracking switch of the server does not stop it', async () => {
    const transport = scripted();
    await start({ transport, behaviorSettings: { c: { tracking: false } } });
    expect(hcRequests(transport)).toHaveLength(1);
  });

  it('carries _app_version only with the metrics consent, with the overridden value', async () => {
    const metricsOf = (req) => (typeof req.payload.metrics === 'string' ? JSON.parse(req.payload.metrics) : req.payload.metrics);
    const without = scripted();
    await start({ transport: without, appVersion: '1.0', requireConsent: true });
    expect(hcRequests(without)[0].payload.metrics).toBeUndefined();

    const withConsent = scripted();
    const client = createTestClient({ disableHealthCheck: false, transport: withConsent, appVersion: '1.0', requireConsent: true, consent: ['metrics'] }).use(metrics());
    client.metrics.override({ appVersion: '2.0' });
    await client.ready;
    await settle();
    expect(metricsOf(hcRequests(withConsent)[0])).toEqual({ _app_version: '2.0' });
  });

  it('a failed send is not logged as a warning or an error', async () => {
    const logs = [];
    const transport = scripted((req) => {
      if (req.payload.hc !== undefined) throw new Error('down');
      return undefined;
    });
    await start({ transport, logger: (msg, level) => logs.push([level, msg]), logLevel: 'verbose' });
    expect(hcRequests(transport)).toHaveLength(1);
    expect(logs.filter(([level]) => level === 'warn' || level === 'error')).toEqual([]);
  });
});

describe('health check once per visit in browsers (guide § Health Checks, General Information)', () => {
  const live = () => Math.floor(Date.now() / 1000) + 600;

  it('a page load that continues the session sends none, a new session sends it', async () => {
    const continued = scripted();
    const a = createTestClient({ disableHealthCheck: false, transport: continued, healthCheckPerVisit: true, initialSessionExpiry: live() })
      .use(sessions({ sessionCookie: true }));
    a.sessions.begin();
    await a.ready;
    await settle();
    expect(hcRequests(continued)).toHaveLength(0);

    const fresh = scripted();
    const b = createTestClient({ disableHealthCheck: false, transport: fresh, healthCheckPerVisit: true })
      .use(sessions({ sessionCookie: true }));
    b.sessions.begin();
    await b.ready;
    await settle();
    expect(hcRequests(fresh)).toHaveLength(1);
  });

  it('without session tracking it is sent once per page load', async () => {
    const transport = scripted();
    await start({ transport, healthCheckPerVisit: true });
    expect(hcRequests(transport)).toHaveLength(1);
  });

  it('the browser entry sends none on a page load that continues the session', async () => {
    localStorage.setItem('countly:BROWSER_KEY:cly_session', String(live()));
    const transport = scripted();
    const client = createBrowserClient({ appKey: 'BROWSER_KEY', url: 'https://test.count.ly', transport, disableSBSUpdates: true, disableHeartbeat: true })
      .use(sessions({ sessionCookie: true }));
    client.sessions.begin();
    await client.ready;
    await settle();
    expect(hcRequests(transport)).toHaveLength(0);
  });
});

describe('legacy disable_health_check', () => {
  it('turns the health check off', async () => {
    const transport = scripted();
    const buildClient = (init) => createTestClient({ disableHealthCheck: false, transport, ...init });
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const client = Countly.init({ app_key: 'K', url: 'https://t', disable_health_check: true });
    await client.ready;
    await settle();
    expect(hcRequests(transport)).toHaveLength(0);
  });

  it('is read from Countly.disable_health_check when init gets no options (async snippet)', async () => {
    const transport = scripted();
    const buildClient = (init) => createTestClient({ disableHealthCheck: false, transport, ...init });
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    Countly.app_key = 'K';
    Countly.url = 'https://t';
    Countly.disable_health_check = true;
    const client = Countly.init();
    await client.ready;
    await settle();
    expect(hcRequests(transport)).toHaveLength(0);
  });
});
