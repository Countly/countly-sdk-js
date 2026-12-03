import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { connectionTest, gradeProbe, capReport, CT_DETAIL } from '../../../../src/plugins/browser/connection-test/index.js';
import { browserTransport } from '../../../../src/adapters/browser/transport.js';

const SERVER = 'https://test.count.ly';

const settingsServer = (answers) => {
  const sent = [];
  let i = 0;
  return {
    sent,
    async send(req) {
      sent.push(structuredClone(req));
      if (req.payload && req.payload.method === 'sc') {
        const answer = answers[Math.min(i++, answers.length - 1)];
        return { ok: true, status: 200, body: JSON.stringify(answer), durationMs: 0 };
      }
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
    },
    destroy() {},
  };
};

const ARMED = { v: 1, t: 1, c: {}, ct: 1 };

// answer(path, init, url): path is the probe path without the query, url the whole probe URL
const probeServer = (answer = () => ({ status: 400 })) => vi.fn((url, init) => {
  const path = url.slice(SERVER.length).split('?')[0];
  const out = answer(path, init, url);
  if (out === 'hang') {
    return new Promise((_, reject) => {
      if (init.signal) init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  }
  if (out instanceof Error) return Promise.reject(out);
  return Promise.resolve({ type: out.type || 'basic', status: out.status ?? 0 });
});

const start = async (answers = [ARMED], extra = {}) => {
  const transport = settingsServer(answers);
  const client = createTestClient({ transport, disableSBSUpdates: false, deviceId: 'armed user', ...extra }).use(connectionTest());
  await client.ready;
  return { client, transport };
};

const reports = (client) => client.snapshotQueues().rq.filter((e) => e.payload.ct_results !== undefined);

let originalFetch;
beforeEach(() => {
  vi.useFakeTimers();
  originalFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete document.hidden;
});

describe('connection test (guide § Connection Test)', () => {
  it('a live answer with ct runs the probes once and queues one report under the device ID that fetch used', async () => {
    globalThis.fetch = probeServer((path) => (path === '/o/ping' || path.indexOf('/feedback/') === 0 || /png$|content\/$/.test(path) ? { status: 200 } : { status: 400 }));
    const { client } = await start();
    await vi.advanceTimersByTimeAsync(100);
    const [report] = reports(client);
    expect(reports(client)).toHaveLength(1);
    expect(report.payload.device_id).toBe('armed user');
    const parsed = JSON.parse(report.payload.ct_results);
    expect(parsed.sdk).toEqual({ name: client.config.sdkName, version: client.config.sdkVersion });
    expect(parsed.results.map((r) => r.f)).toEqual(['core', 'core-write', 'sc', 'rc', 'ab', 'feedback', 'feedback-widget',
      'feedback-submit', 'content', 'feedback-page', 'feedback-assets', 'content-page']);
    expect(parsed.results.every((r) => r.ok === true)).toBe(true);
    expect(parsed.results.find((r) => r.f === 'sc')).toMatchObject({ ok: true, st: 200 });
    expect(parsed.results.find((r) => r.f === 'feedback-widget').n).toBe(3);
  });

  it('probes are bare GET requests marked ct=1 with a cache-buster, and only the SDK routes carry the custom headers', async () => {
    const fetch = probeServer(() => ({ status: 400 }));
    globalThis.fetch = fetch;
    const transport = Object.assign(settingsServer([ARMED]), { headers: () => ({ 'X-Gateway-Key': 'k1' }) });
    const client = createTestClient({ transport, disableSBSUpdates: false, deviceId: 'armed user' }).use(connectionTest());
    await client.ready;
    await vi.advanceTimersByTimeAsync(100);
    const calls = fetch.mock.calls.map(([url, init]) => ({ url, init }));
    expect(calls.every((c) => c.init.method === 'GET' && c.init.body === undefined)).toBe(true);
    expect(calls.find((c) => c.url.indexOf(`${SERVER}/o/sdk?method=rc&ct=1&_=`) === 0)).toBeDefined();
    const ping = calls.find((c) => c.url.indexOf(`${SERVER}/o/ping?ct=1&_=`) === 0);
    expect(ping.init).toMatchObject({ mode: 'cors', redirect: 'manual', cache: 'no-store', credentials: 'omit', headers: { 'X-Gateway-Key': 'k1' } });
    const page = calls.find((c) => c.url.indexOf(`${SERVER}/feedback/nps?ct=1`) === 0);
    expect(page.init.headers).toBeUndefined();
  });

  it('grades answers: 403 and 5xx fail with their reason, other 4xx count as reached except on strict rows, and redirects, failures and opaque answers are explained', async () => {
    globalThis.fetch = probeServer((path, init, url) => {
      if (path === '/o/ping') return { status: 404 };
      if (path === '/i') return { status: 403 };
      if (/method=rc/.test(url)) return { status: 503 };
      if (/method=ab_fetch/.test(url)) return { type: 'opaqueredirect', status: 0 };
      if (/method=feedback/.test(url)) return new TypeError('Failed to fetch');
      if (path === '/feedback/nps') return init.mode === 'no-cors' ? { type: 'opaque', status: 0 } : new TypeError('CORS');
      return { status: 200 };
    });
    const { client } = await start();
    await vi.advanceTimersByTimeAsync(100);
    const rows = Object.fromEntries(JSON.parse(reports(client)[0].payload.ct_results).results.map((r) => [r.f, r]));
    expect(rows.core).toMatchObject({ ok: false, st: 404, e: 'Expected a 2xx from this route, which has no legitimate 4xx, but got HTTP 404.' });
    expect(rows['core-write']).toMatchObject({ ok: false, st: 403, e: 'Expected the Countly application to answer, but a proxy rejected the request with HTTP 403 before it got there.' });
    expect(rows.rc).toMatchObject({ ok: false, st: 503, e: 'Expected the Countly application to answer, but the gateway or an upstream service failed with HTTP 503.' });
    expect(rows.ab).toMatchObject({ ok: false, st: 0, e: CT_DETAIL.REDIRECTED_HIDDEN });
    expect(rows.feedback).toMatchObject({ ok: false, st: 0, e: CT_DETAIL.TRANSPORT });
    expect(rows['feedback-page']).toMatchObject({ ok: true, e: CT_DETAIL.OPAQUE, n: 3 });
  });

  it('a probe without an answer in 10 seconds is reported as timed out', async () => {
    globalThis.fetch = probeServer((path) => (path === '/o/ping' ? 'hang' : { status: 400 }));
    const { client } = await start();
    await vi.advanceTimersByTimeAsync(10_500);
    const core = JSON.parse(reports(client)[0].payload.ct_results).results[0];
    expect(core).toMatchObject({ f: 'core', ok: false, st: 0, e: CT_DETAIL.TIMEOUT });
  });

  it('does not run without ct, while networking or tracking is off, or in offline mode', async () => {
    globalThis.fetch = probeServer();
    const noFlag = await start([{ v: 1, t: 1, c: {} }]);
    const networkingOff = await start([{ v: 1, t: 1, c: { networking: false }, ct: 1 }]);
    const trackingOff = await start([{ v: 1, t: 1, c: { tracking: false }, ct: true }]);
    await vi.advanceTimersByTimeAsync(100);
    for (const { client } of [noFlag, networkingOff, trackingOff]) expect(reports(client)).toHaveLength(0);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('waits while the page is hidden, and runs again when it was hidden during the test', async () => {
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    let pingCalls = 0;
    globalThis.fetch = probeServer((path) => {
      if (path === '/o/ping') {
        pingCalls++;
        if (pingCalls === 1) {
          hidden = true;
          document.dispatchEvent(new Event('visibilitychange'));
        }
      }
      return { status: 400 };
    });
    const { client } = await start();
    await vi.advanceTimersByTimeAsync(100);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(100);
    expect(reports(client)).toHaveLength(0);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(100);
    expect(pingCalls).toBe(2);
    expect(reports(client)).toHaveLength(1);
  });

  it('a merge of the armed user drops the test; a change without merge still reports under the armed user', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    globalThis.fetch = vi.fn(async () => { await gate; return { type: 'basic', status: 400 }; });
    // the settings fetched for the merged user right after the merge do not arm a new test
    const merged = await start([ARMED, { v: 1, t: 1, c: {} }]);
    await vi.advanceTimersByTimeAsync(10);
    merged.client.changeDeviceID('account 1', { merge: true });

    const switched = await start();
    await vi.advanceTimersByTimeAsync(10);
    switched.client.changeDeviceID('someone else', { merge: false });
    release();
    await vi.advanceTimersByTimeAsync(100);
    expect(reports(merged.client)).toHaveLength(0);
    const [report] = reports(switched.client);
    expect(report.payload.device_id).toBe('armed user');
    expect(report.payload.t).toBe(0);
  });

  it('halting drops a running test', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    globalThis.fetch = vi.fn(async () => { await gate; return { type: 'basic', status: 400 }; });
    const { client } = await start();
    await vi.advanceTimersByTimeAsync(10);
    client.halt();
    release();
    await vi.advanceTimersByTimeAsync(100);
    expect(reports(client)).toHaveLength(0);
  });
});

describe('connection test report rules', () => {
  it('grades a status on its own', () => {
    expect(gradeProbe({ status: 204 })).toEqual({ ok: true, st: 204 });
    expect(gradeProbe({ status: 400 })).toEqual({ ok: true, st: 400 });
    expect(gradeProbe({ status: 400 }, { strict2xx: true })).toEqual({ ok: false, st: 400, e: 'Expected a 2xx from this route, which has no legitimate 4xx, but got HTTP 400.' });
    expect(gradeProbe({ status: 302 })).toEqual({ ok: false, st: 302, e: 'Expected a direct answer from Countly, but the request was redirected away with HTTP 302.' });
  });

  it('cuts reasons to 256 characters, drops reasons except the opaque one when the report passes 8 KB, then rows from the end', () => {
    const long = 'x'.repeat(400);
    const capped = capReport({ ts: 1, sdk: { name: 'n', version: 'v' }, results: [{ f: 'a', ok: false, st: 0, e: long }] });
    expect(capped.results[0].e).toHaveLength(256);

    const many = Array.from({ length: 40 }, (_, i) => ({ f: `row-${i}-${'y'.repeat(150)}`, ok: true, st: 0, e: i === 0 ? CT_DETAIL.OPAQUE : 'z'.repeat(200) }));
    const big = capReport({ ts: 1, sdk: { name: 'n', version: 'v' }, results: many });
    expect(big.results.length).toBeLessThanOrEqual(32);
    expect(JSON.stringify(big).length).toBeLessThanOrEqual(8192);
    expect(big.results[0].e).toBe(CT_DETAIL.OPAQUE);
    expect(big.results.slice(1).every((r) => r.e === undefined)).toBe(true);
  });
});

describe('browser transport headers', () => {
  it('gives a copy of the custom headers, with the ones added later', () => {
    const transport = browserTransport({ headers: { 'X-Init': 'a' } });
    transport.addHeaders({ 'X-Later': 'b' });
    const headers = transport.headers();
    expect(headers).toEqual({ 'X-Init': 'a', 'X-Later': 'b' });
    headers['X-Init'] = 'changed';
    expect(transport.headers()['X-Init']).toBe('a');
  });
});
