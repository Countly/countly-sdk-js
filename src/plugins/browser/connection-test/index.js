import { BusEvent, TEMPORARY_ID_VALUE } from '../../../core/constants.js';
import { sdkSetTimeout, sdkClearTimeout, sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';

const PROBE_TIMEOUT_MS = 10000;
const MAX_ROWS = 32;
const MAX_BYTES = 8192;
const MAX_REASON = 256;

/**
 * The rows the test checks, in report order. API rows are POST requests that
 * carry `ct=1` and the method they name; page rows are GET requests for what
 * a web view loads, tried normally and then opaquely ("no-cors").
 */
export const CONNECTION_TEST_ROWS = Object.freeze([
  { f: 'core', paths: ['/o/ping'], strict2xx: true },
  { f: 'core-write', paths: ['/i'] },
  { f: 'sc', paths: [] },
  { f: 'rc', paths: ['/o/sdk'], method: 'rc' },
  { f: 'ab', paths: ['/o/sdk'], method: 'ab_fetch_variants' },
  { f: 'feedback', paths: ['/o/sdk'], method: 'feedback' },
  { f: 'feedback-widget', paths: ['/o/surveys/nps/widget', '/o/surveys/survey/widget', '/o/feedback/widget'] },
  { f: 'feedback-submit', paths: ['/i/feedback/inputs'] },
  { f: 'content', paths: ['/o/sdk/content'] },
  { f: 'feedback-page', page: true, paths: ['/feedback/nps', '/feedback/survey', '/feedback/rating'] },
  { f: 'feedback-assets', page: true, paths: ['/surveys/images/ct-probe.png', '/star-rating/images/ct-probe.png'], strict2xx: true },
  { f: 'content-page', page: true, paths: ['/_external/content/'] },
]);

/**
 * Grade one probe outcome: reached or not, the status, and the reason.
 * @param {{ status?: number, failed?: boolean, timedOut?: boolean, redirected?: boolean, opaque?: boolean }} outcome
 * @param {boolean} [strict2xx] - the row needs a 2xx status
 * @returns {{ ok: boolean, st: number, e?: string }}
 */
export function gradeProbe(outcome, strict2xx) {
  if (outcome.failed) return { ok: false, st: 0, e: outcome.timedOut ? 'timeout' : 'transport error' };
  if (outcome.redirected) return { ok: false, st: outcome.status || 0, e: 'redirected' };
  if (outcome.opaque) return { ok: true, st: 0, e: 'opaque' };
  const st = outcome.status;
  if (st >= 200 && st < 300) return { ok: true, st };
  if (st >= 300 && st < 400) return { ok: false, st, e: 'redirected' };
  if (st >= 400 && st < 500 && st !== 403 && !strict2xx) return { ok: true, st };
  return { ok: false, st, e: `HTTP ${st}` };
}

/**
 * One row from the graded probes of its paths: reached only when all are,
 * with the status and reason of the first failing path (else the first
 * path's status, and "opaque" when one was reached opaquely), the summed
 * latency and the number of paths.
 * @param {Array<{ ok: boolean, st: number, ms: number, e?: string }>} graded
 * @returns {{ ok: boolean, st: number, ms: number, n: number, e?: string }}
 */
function combineRow(graded) {
  const failure = graded.find((g) => !g.ok);
  const row = { ok: !failure, st: failure ? failure.st : graded[0].st, ms: graded.reduce((sum, g) => sum + g.ms, 0), n: graded.length };
  if (failure && failure.e) row.e = failure.e;
  else if (!failure && graded.some((g) => g.e === 'opaque')) row.e = 'opaque';
  return row;
}

/**
 * A report row with its fields in the documented order.
 * @param {string} f
 * @param {Record<string, any>} body
 * @returns {Record<string, any>}
 */
function toRow(f, body) {
  const row = { f };
  for (const key of ['ok', 'st', 'ms', 'n', 'e', 'sk']) {
    if (body[key] !== undefined) row[key] = body[key];
  }
  return row;
}

/**
 * Bring a report inside the server's limits: at most 32 rows, reasons of at
 * most 256 characters and 8 KB of text. Reasons go first, except "opaque",
 * which tells how certain a row is; then rows from the end.
 * @param {{ results: Array<Record<string, any>> }} report
 * @returns {object} the same report
 */
export function capReport(report) {
  report.results = report.results.slice(0, MAX_ROWS);
  for (const row of report.results) {
    if (typeof row.e === 'string' && row.e.length > MAX_REASON) row.e = row.e.slice(0, MAX_REASON);
  }
  if (JSON.stringify(report).length > MAX_BYTES) {
    for (const row of report.results) {
      if (row.e !== undefined && row.e !== 'opaque') delete row.e;
    }
  }
  while (report.results.length && JSON.stringify(report).length > MAX_BYTES) report.results.pop();
  return report;
}

/**
 * Send one probe with fetch: no cache, no cookies, no redirects followed,
 * at most 10 seconds.
 * @param {string} url
 * @param {{ method: string, body?: string, headers?: Record<string, string>, opaque?: boolean }} opts
 * @returns {Promise<{ ms: number, status?: number, failed?: boolean, timedOut?: boolean, redirected?: boolean, opaque?: boolean }>}
 */
async function probe(url, opts) {
  const start = Date.now();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;
  let timer;
  const deadline = new Promise((resolve) => {
    timer = sdkSetTimeout(() => {
      timedOut = true;
      if (controller) controller.abort();
      resolve({ failed: true, timedOut: true });
    }, PROBE_TIMEOUT_MS);
  });
  const init = { method: opts.method, cache: 'no-store', credentials: 'omit' };
  if (controller) init.signal = controller.signal;
  if (opts.opaque) {
    init.mode = 'no-cors';
  } else {
    init.mode = 'cors';
    init.redirect = 'manual';
    const headers = { ...(opts.headers || {}) };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (Object.keys(headers).length) init.headers = headers;
  }
  if (opts.body !== undefined) init.body = opts.body;
  const request = Promise.resolve()
    .then(() => fetch(url, init))
    .then((res) => (res.type === 'opaqueredirect' ? { redirected: true } : res.type === 'opaque' ? { opaque: true } : { status: res.status }))
    .catch(() => ({ failed: true, timedOut }));
  const outcome = await Promise.race([request, deadline]);
  sdkClearTimeout(timer);
  return { ...outcome, ms: Date.now() - start };
}

/**
 * Connection test: when the operator arms it, the server adds `ct` to this
 * user's live behavior settings answer, and the SDK checks once which
 * Countly paths the browser can reach. The report goes through the request
 * queue in `ct_results`, under the device ID and type the delivering fetch
 * used. It needs no consent, and its probes carry no app data.
 *
 * It does not run while the server turns networking or tracking off or in
 * offline mode, waits while the page is hidden and runs again when the page
 * was hidden during the test. A merge of the armed user and halt drop it.
 */
export function connectionTest() {
  return {
    name: 'connection-test',
    install(client, ctx) {
      let armed = null;
      let runToken = 0;
      let visibilityAttached = false;

      const hidden = () => typeof document !== 'undefined' && document.hidden === true;
      const blocked = () => ctx.behaviorSettings.get('networking') === false || ctx.behaviorSettings.get('tracking') === false;

      const drop = (reason) => {
        if (!armed) return;
        ctx.logger.debug(`connection_test, dropped the test: ${reason}`);
        armed = null;
        runToken++;
      };

      const onVisibility = () => {
        if (!armed) return;
        if (hidden()) {
          if (armed.running) {
            ctx.logger.debug('connection_test, the page was hidden during the test; it runs again when the page is visible');
            armed.running = false;
            runToken++;
          }
          return;
        }
        if (!armed.running) run();
      };

      const attachVisibility = () => {
        if (visibilityAttached || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
        visibilityAttached = true;
        sdkAddListener(document, 'visibilitychange', onVisibility);
        ctx.onDestroy(() => sdkRemoveListener(document, 'visibilitychange', onVisibility));
      };

      const battery = async (token, test) => {
        const url = String(client.config.url).replace(/\/+$/, '');
        const headers = client.config.headers && typeof client.config.headers === 'object' ? client.config.headers : undefined;
        const canFetch = typeof fetch === 'function';
        const attempts = CONNECTION_TEST_ROWS.reduce((n, row) => n + row.paths.length * (row.page ? 2 : 1), 0);
        const deadline = Date.now() + attempts * PROBE_TIMEOUT_MS + 30000;
        const results = [];
        for (const row of CONNECTION_TEST_ROWS) {
          if (token !== runToken) return null;
          if (row.f === 'sc') {
            results.push(toRow('sc', { ok: true, st: 200, ms: test.scMs }));
            continue;
          }
          if (!canFetch) {
            results.push({ f: row.f, sk: 'unsupported' });
            continue;
          }
          if (Date.now() >= deadline) {
            results.push(toRow(row.f, { ok: false, st: 0, e: 'not run' }));
            continue;
          }
          const graded = [];
          for (const path of row.paths) {
            let outcome;
            if (row.page) {
              outcome = await probe(`${url}${path}?ct=1&_=${Date.now()}`, { method: 'GET' });
              if (outcome.failed && !outcome.timedOut) {
                const opaque = await probe(`${url}${path}?ct=1&_=${Date.now()}`, { method: 'GET', opaque: true });
                outcome = { ...opaque, ms: outcome.ms + opaque.ms };
              }
            } else {
              outcome = await probe(`${url}${path}`, { method: 'POST', body: row.method ? `ct=1&method=${row.method}` : 'ct=1', headers });
            }
            if (token !== runToken) return null;
            graded.push({ ...gradeProbe(outcome, row.strict2xx), ms: outcome.ms });
          }
          results.push(toRow(row.f, graded.length > 1 ? combineRow(graded) : graded[0]));
        }
        return { ts: Date.now(), sdk: { name: client.config.sdkName, version: client.config.sdkVersion }, results };
      };

      const run = () => {
        const test = armed;
        if (!test || test.running) return;
        if (blocked()) {
          drop('the server settings turn networking or tracking off');
          return;
        }
        if (hidden()) {
          ctx.logger.debug('connection_test, waiting until the page is visible');
          return;
        }
        test.running = true;
        const token = ++runToken;
        ctx.logger.info('connection_test, the server armed a connection test; running the probes');
        battery(token, test).then((report) => {
          if (!report || token !== runToken || armed !== test) return;
          armed = null;
          const payload = { ct_results: JSON.stringify(capReport(report)) };
          if (test.deviceIdType !== undefined) payload.t = test.deviceIdType;
          ctx.queue.push(ctx.request.build(payload, { deviceId: () => test.deviceId, serverLimits: () => ({}) }));
          ctx.logger.info('connection_test, the report is queued');
        }).catch((e) => {
          if (armed === test) armed = null;
          ctx.logger.error(`connection_test, the test failed: ${e}`);
        });
      };

      ctx.bus.on(BusEvent.SBS_ANSWER, ({ answer, deviceId, deviceIdType, ms } = {}) => {
        if (!answer || (answer.ct !== 1 && answer.ct !== true)) return;
        if (armed) {
          ctx.logger.debug('connection_test, a test is already running; this delivery is ignored');
          return;
        }
        if (client.config.offlineMode || deviceId === TEMPORARY_ID_VALUE) return;
        armed = { deviceId, deviceIdType, scMs: typeof ms === 'number' ? ms : 0, running: false };
        attachVisibility();
        run();
      });

      ctx.onDeviceIdChanged(({ before, merge } = {}) => {
        if (merge === true && armed && before === armed.deviceId) drop('the armed user was merged into another one');
      });
      ctx.onHalt(() => drop('the SDK was halted'));
      ctx.onDestroy(() => drop('the SDK was destroyed'));

      return {};
    },
  };
}
