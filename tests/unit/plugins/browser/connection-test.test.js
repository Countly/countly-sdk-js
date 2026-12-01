import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { connectionTest, gradeProbe, capReport } from '../../../../src/plugins/browser/connection-test/index.js';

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

  it('API rows are POST requests carrying only ct=1 and the method they name; page and file rows are GET requests', async () => {
    const fetch = probeServer(() => ({ status: 400 }));
    globalThis.fetch = fetch;
    await start();
    await vi.advanceTimersByTimeAsync(100);
    const calls = fetch.mock.calls.map(([url, init]) => ({ path: url.slice(SERVER.length).split('?')[0], method: init.method, body: init.body, init }));
    const rc = calls.find((c) => c.path === '/o/sdk' && /method=rc/.test(c.body));
    expect(rc.method).toBe('POST');
    expect(rc.body).toBe('ct=1&method=rc');
    expect(calls.find((c) => c.path === '/o/ping')).toMatchObject({ method: 'POST', body: 'ct=1' });
    const page = calls.find((c) => c.path === '/feedback/nps');
    expect(page.method).toBe('GET');
    expect(page.init).toMatchObject({ cache: 'no-store', credentials: 'omit', redirect: 'manual' });
  });

  it('grades answers: 403 and 5xx fail with an HTTP reason, other 4xx count as reached except on strict rows, and redirects, failures and opaque answers are named', async () => {
    globalThis.fetch = probeServer((path, init) => {
      if (path === '/o/ping') return { status: 404 };
      if (path === '/i') return { status: 403 };
      if (path === '/o/sdk' && /rc/.test(init.body)) return { status: 503 };
      if (path === '/o/sdk' && /ab_fetch/.test(init.body)) return { type: 'opaqueredirect', status: 0 };
      if (path === '/o/sdk' && /feedback/.test(init.body)) return new TypeError('Failed to fetch');
      if (path === '/feedback/nps') return init.mode === 'no-cors' ? { type: 'opaque', status: 0 } : new TypeError('CORS');
      return { status: 200 };
    });
    const { client } = await start();
    await vi.advanceTimersByTimeAsync(100);
    const rows = Object.fromEntries(JSON.parse(reports(client)[0].payload.ct_results).results.map((r) => [r.f, r]));
    expect(rows.core).toMatchObject({ ok: false, st: 404, e: 'HTTP 404' });
    expect(rows['core-write']).toMatchObject({ ok: false, st: 403, e: 'HTTP 403' });
    expect(rows.rc).toMatchObject({ ok: false, st: 503, e: 'HTTP 503' });
    expect(rows.ab).toMatchObject({ ok: false, e: 'redirected' });
    expect(rows.feedback).toMatchObject({ ok: false, st: 0, e: 'transport error' });
    expect(rows['feedback-page']).toMatchObject({ ok: true, e: 'opaque', n: 3 });
  });

  it('a probe without an answer in 10 seconds is reported as timeout', async () => {
    globalThis.fetch = probeServer((path) => (path === '/o/ping' ? 'hang' : { status: 400 }));
    const { client } = await start();
    await vi.advanceTimersByTimeAsync(10_500);
    const core = JSON.parse(reports(client)[0].payload.ct_results).results[0];
    expect(core).toMatchObject({ f: 'core', ok: false, st: 0, e: 'timeout' });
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
    const merged = await start();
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
    expect(gradeProbe({ status: 400 }, true)).toEqual({ ok: false, st: 400, e: 'HTTP 400' });
    expect(gradeProbe({ status: 302 })).toEqual({ ok: false, st: 302, e: 'redirected' });
  });

  it('cuts reasons to 256 characters, drops reasons except opaque when the report passes 8 KB, then rows from the end', () => {
    const long = 'x'.repeat(400);
    const capped = capReport({ ts: 1, sdk: { name: 'n', version: 'v' }, results: [{ f: 'a', ok: false, st: 0, e: long }] });
    expect(capped.results[0].e).toHaveLength(256);

    const many = Array.from({ length: 40 }, (_, i) => ({ f: `row-${i}-${'y'.repeat(150)}`, ok: true, st: 0, e: i === 0 ? 'opaque' : 'z'.repeat(200) }));
    const big = capReport({ ts: 1, sdk: { name: 'n', version: 'v' }, results: many });
    expect(big.results.length).toBeLessThanOrEqual(32);
    expect(JSON.stringify(big).length).toBeLessThanOrEqual(8192);
    expect(big.results[0].e).toBe('opaque');
    expect(big.results.slice(1).every((r) => r.e === undefined)).toBe(true);
  });
});
