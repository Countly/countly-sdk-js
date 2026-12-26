import { BusEvent, TEMPORARY_ID_VALUE } from '../../../core/constants.js';
import { sdkSetTimeout, sdkClearTimeout, sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';
import { stripTrailingSlash } from '../../../adapters/shared/url-parts.js';

/** Per-probe deadline in milliseconds. */
export const CT_PROBE_TIMEOUT = 10000;

const CT_MAX_ROWS = 32;
const CT_MAX_BYTES = 8192;
const CT_MAX_DETAIL = 256;

/**
 * The reasons a report row carries in `e`. Each says what was expected and
 * what arrived instead, so one row can be read without the grading rules.
 */
export const CT_DETAIL = /* @__PURE__ */ Object.freeze({
  TIMEOUT: `Expected an answer within ${CT_PROBE_TIMEOUT / 1000}s, but the request never completed.`,
  TRANSPORT: "Expected the server to answer, but no readable answer arrived: the connection failed (DNS, TLS, certificate pinning), or a firewall or proxy blocked the request or answered without Countly's CORS headers.",
  REDIRECTED_HIDDEN: 'Expected a direct answer from Countly, but the request was redirected away; the browser hides the redirect status.',
  OPAQUE: "Reachable, but the answer could not be read: it arrived without Countly's CORS headers, so a firewall or proxy between the device and the server may be removing or rewriting them.",
  NOT_RUN: 'Not run, because the battery deadline elapsed before this row was reached.',
});

/**
 * The rows the test checks, in report order. Tier 1 rows are the routes the
 * SDK calls itself; tier 2 rows are what a web view loads. Rows with several
 * paths hit separate server locations that can be blocked on their own.
 */
export const CT_ROWS = /* @__PURE__ */ Object.freeze([
  { f: 'core', tier: 1, paths: ['/o/ping'], strict2xx: true },
  { f: 'core-write', tier: 1, paths: ['/i'] },
  { f: 'sc', tier: 1, paths: [] },
  { f: 'rc', tier: 1, paths: ['/o/sdk?method=rc'] },
  { f: 'ab', tier: 1, paths: ['/o/sdk?method=ab_fetch_variants'] },
  { f: 'feedback', tier: 1, paths: ['/o/sdk?method=feedback'] },
  { f: 'feedback-widget', tier: 1, paths: ['/o/surveys/nps/widget', '/o/surveys/survey/widget', '/o/feedback/widget'] },
  { f: 'feedback-submit', tier: 1, paths: ['/i/feedback/inputs'] },
  { f: 'content', tier: 1, paths: ['/o/sdk/content'] },
  { f: 'feedback-page', tier: 2, paths: ['/feedback/nps', '/feedback/survey', '/feedback/rating'] },
  { f: 'feedback-assets', tier: 2, paths: ['/surveys/images/ct-probe.png', '/star-rating/images/ct-probe.png'], strict2xx: true },
  { f: 'content-page', tier: 2, paths: ['/_external/content/'] },
]);

/**
 * A probe URL under the configured server URL, keeping its path prefix for
 * reverse-proxied servers.
 * @param {string} baseUrl - the configured server URL
 * @param {string} path - the probe path, starting with a slash
 * @returns {string}
 */
export function buildProbeUrl(baseUrl, path) {
  return stripTrailingSlash(baseUrl) + path;
}

/**
 * The reason for a failing status, in terms of what was expected of it.
 * @param {number} status
 * @param {boolean} [strict2xx] - the row has no legitimate 4xx
 * @returns {string}
 */
function detailForStatus(status, strict2xx) {
  if (status >= 300 && status < 400) return `Expected a direct answer from Countly, but the request was redirected away with HTTP ${status}.`;
  if (status === 403) return `Expected the Countly application to answer, but a proxy rejected the request with HTTP ${status} before it got there.`;
  if (status >= 500) return `Expected the Countly application to answer, but the gateway or an upstream service failed with HTTP ${status}.`;
  if (strict2xx) return `Expected a 2xx from this route, which has no legitimate 4xx, but got HTTP ${status}.`;
  return `Expected the Countly application to answer, but it returned HTTP ${status}.`;
}

/**
 * Grade one probe outcome. The question is whether the Countly application
 * answered, so an application-level rejection counts as reached and a proxy
 * block does not.
 * @param {{ status?: number, rejected?: boolean, timedOut?: boolean, redirected?: boolean, opaque?: boolean }} outcome
 * @param {{ strict2xx?: boolean }} [opts]
 * @returns {{ ok: boolean, st: number, e?: string }}
 */
export function gradeProbe(outcome, opts) {
  const strict2xx = !!(opts && opts.strict2xx);
  if (outcome.rejected) return { ok: false, st: 0, e: outcome.timedOut ? CT_DETAIL.TIMEOUT : CT_DETAIL.TRANSPORT };
  if (outcome.redirected) return { ok: false, st: 0, e: CT_DETAIL.REDIRECTED_HIDDEN };
  // an opaque answer cannot be inspected, so the strict 2xx rule cannot apply to it
  if (outcome.opaque) return { ok: true, st: 0, e: CT_DETAIL.OPAQUE };
  const status = outcome.status;
  if (status >= 200 && status < 300) return { ok: true, st: status };
  if (status >= 400 && status < 500 && status !== 403 && !strict2xx) return { ok: true, st: status };
  return { ok: false, st: status, e: detailForStatus(status, strict2xx) };
}

/**
 * One row from the graded probes of its paths: reached only when all are,
 * with the status and reason of the first failing path, the summed latency
 * and the number of paths. The opaque reason stays when a path was reached
 * only opaquely.
 * @param {Array<{ ok: boolean, st: number, ms: number, e?: string }>} results
 * @returns {{ ok: boolean, st: number, ms: number, n: number, e?: string }}
 */
export function combineRow(results) {
  const failure = results.find((r) => !r.ok);
  const row = { ok: !failure, st: failure ? failure.st : results[0].st, ms: results.reduce((sum, r) => sum + r.ms, 0), n: results.length };
  if (failure) row.e = failure.e;
  else if (results.some((r) => r.e === CT_DETAIL.OPAQUE)) row.e = CT_DETAIL.OPAQUE;
  return row;
}

/**
 * How many requests the battery may send at most: a tier 2 path costs two
 * when its CORS attempt fails and the opaque retry runs.
 * @param {string} tier2 - "cors-first" or "unsupported"
 * @returns {number}
 */
export function attemptedRequests(tier2) {
  return CT_ROWS.reduce((total, row) => {
    if (row.tier !== 2) return total + row.paths.length;
    if (tier2 === 'unsupported') return total;
    return total + row.paths.length * (tier2 === 'cors-first' ? 2 : 1);
  }, 0);
}

/**
 * The deadline for the whole battery, over the requests it may send.
 * @param {number} attempts - the requests the battery may send
 * @returns {number} milliseconds
 */
export function batteryCapMs(attempts) {
  return attempts * CT_PROBE_TIMEOUT + 30000;
}

/**
 * A report row with its fields in the documented order.
 * @param {string} f - the row key
 * @param {Record<string, any>} result
 * @returns {Record<string, any>}
 */
function toReportRow(f, result) {
  const row = { f };
  for (const key of ['ok', 'st', 'ms', 'n', 'e', 'sk']) {
    if (result[key] !== undefined) row[key] = result[key];
  }
  return row;
}

/**
 * Probe one path; a failed tier 2 probe is tried once more opaquely, which
 * tells an unreachable path from one whose CORS headers were removed.
 * @param {object} ctx - the battery context
 * @param {{ tier: number }} row
 * @param {string} path
 * @returns {Promise<object>} the outcome, its ms covering every attempt
 */
function probePath(ctx, row, path) {
  const url = buildProbeUrl(ctx.url, path);
  const mayFallBack = row.tier === 2 && ctx.tier2 === 'cors-first';
  // the SDK calls the tier 1 routes itself, with its headers; a web view loads the tier 2 pages without them
  const headers = row.tier === 1 ? ctx.headers : undefined;
  return ctx.probe(url, { mode: 'cors', headers }).then((first) => {
    if (!first.rejected || !mayFallBack) return first;
    return ctx.probe(url, { mode: 'no-cors' }).then((second) => {
      const merged = { ms: first.ms + second.ms };
      for (const key of ['status', 'rejected', 'timedOut', 'redirected', 'opaque']) {
        if (second[key] !== undefined) merged[key] = second[key];
      }
      return merged;
    });
  });
}

/**
 * Probe the paths of one row in order and fold them into one report row.
 * @param {object} ctx - the battery context
 * @param {{ f: string, paths: string[], strict2xx?: boolean, tier: number }} row
 * @returns {Promise<Record<string, any>>}
 */
function runRow(ctx, row) {
  const graded = [];
  const chain = row.paths.reduce((previous, path) => previous.then(() => probePath(ctx, row, path).then((outcome) => {
    graded.push({ ...gradeProbe(outcome, { strict2xx: row.strict2xx }), ms: outcome.ms });
  })), Promise.resolve());
  return chain.then(() => toReportRow(row.f, row.paths.length > 1 ? combineRow(graded) : graded[0]));
}

/**
 * Run the battery once and build the report. The probes go one after another
 * and carry no identity, so nothing here needs consent.
 * @param {{ url: string, sdkName: string, sdkVersion: string, sc: { status: number, ms: number },
 *   probe: (url: string, opts: object) => Promise<object>, tier2: string,
 *   headers?: Record<string, string>, now?: () => number }} ctx
 * @returns {Promise<{ ts: number, sdk: { name: string, version: string }, results: Array<Record<string, any>> }>}
 */
export function runConnectionTest(ctx) {
  const results = [];
  const now = ctx.now || Date.now;
  const deadline = now() + batteryCapMs(attemptedRequests(ctx.tier2));
  const chain = CT_ROWS.reduce((previous, row) => previous.then(() => {
    if (row.f === 'sc') {
      results.push(toReportRow(row.f, { ...gradeProbe({ status: ctx.sc.status }), ms: ctx.sc.ms }));
      return null;
    }
    if (row.tier === 2 && ctx.tier2 === 'unsupported') {
      results.push({ f: row.f, sk: 'unsupported' });
      return null;
    }
    if (now() >= deadline) {
      results.push({ f: row.f, ok: false, st: 0, e: CT_DETAIL.NOT_RUN });
      return null;
    }
    return runRow(ctx, row).then((result) => { results.push(result); });
  }), Promise.resolve());
  return chain.then(() => ({ ts: Date.now(), sdk: { name: ctx.sdkName, version: ctx.sdkVersion }, results }));
}

/**
 * Bring a report inside the server's limits: at most 32 rows, reasons of at
 * most 256 characters and 8 KB of text. Reasons go first, except the opaque
 * one, which tells how certain a row is; then rows from the end.
 * @param {{ results: Array<Record<string, any>> }} report
 * @returns {object} the same report
 */
export function capReport(report) {
  report.results = report.results.slice(0, CT_MAX_ROWS);
  for (const row of report.results) {
    if (typeof row.e === 'string' && row.e.length > CT_MAX_DETAIL) row.e = row.e.substring(0, CT_MAX_DETAIL);
  }
  if (JSON.stringify(report).length > CT_MAX_BYTES) {
    for (const row of report.results) {
      if (row.e && row.e !== CT_DETAIL.OPAQUE) delete row.e;
    }
  }
  while (report.results.length && JSON.stringify(report).length > CT_MAX_BYTES) report.results.pop();
  return report;
}

/**
 * Send one probe: a bare GET with no app key, device ID or payload, so the
 * server refuses it at its first check. `ct=1` marks it in the server logs,
 * and the cache-buster keeps a cache from answering for the server.
 * @param {string} url - the probe URL
 * @param {{ mode?: string, headers?: Record<string, string> }} [opts] - "cors" (default) with
 *   the given headers, or "no-cors" for the opaque retry
 * @returns {Promise<{ ms: number, status?: number, rejected?: boolean, timedOut?: boolean, redirected?: boolean, opaque?: boolean }>}
 */
export function probeViaFetch(url, opts) {
  const start = Date.now();
  const target = `${url}${url.indexOf('?') === -1 ? '?' : '&'}ct=1&_=${start}`;
  let timedOut = false;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer;
  // without AbortController a hung request cannot be cancelled, so the probe settles on its own deadline
  const deadline = new Promise((resolve) => {
    timer = sdkSetTimeout(() => {
      timedOut = true;
      if (controller) controller.abort();
      resolve({ rejected: true, timedOut: true, ms: Date.now() - start });
    }, CT_PROBE_TIMEOUT);
  });
  const init = { method: 'GET', cache: 'no-store', credentials: 'omit' };
  if (controller) init.signal = controller.signal;
  if (opts && opts.mode === 'no-cors') {
    init.mode = 'no-cors';
  } else {
    init.mode = 'cors';
    init.redirect = 'manual';
    if (opts && opts.headers) init.headers = opts.headers;
  }
  let request;
  try {
    request = fetch(target, init)
      .then((response) => {
        const ms = Date.now() - start;
        if (response.type === 'opaqueredirect') return { redirected: true, ms };
        if (response.type === 'opaque') return { opaque: true, ms };
        return { status: response.status, ms };
      })
      .catch(() => ({ rejected: true, timedOut, ms: Date.now() - start }));
  } catch (e) {
    request = Promise.resolve({ rejected: true, timedOut, ms: Date.now() - start });
  }
  return Promise.race([request, deadline]).then((outcome) => {
    sdkClearTimeout(timer);
    return outcome;
  });
}

const CANCELLED = /* @__PURE__ */ Object.freeze({ cancelled: true });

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
    name: /** @type {const} */ ('connection-test'),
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

      const battery = (token, test) => {
        const base = { url: String(client.config.url), sdkName: client.config.sdkName, sdkVersion: client.config.sdkVersion, sc: { status: 200, ms: test.scMs } };
        if (typeof fetch !== 'function') {
          const results = CT_ROWS.map((row) => (row.f === 'sc'
            ? toReportRow('sc', { ...gradeProbe({ status: 200 }), ms: test.scMs })
            : { f: row.f, sk: 'unsupported' }));
          return Promise.resolve({ ts: Date.now(), sdk: { name: base.sdkName, version: base.sdkVersion }, results });
        }
        const transport = client.config.transport;
        const headers = transport && typeof transport.headers === 'function' ? transport.headers() : undefined;
        return runConnectionTest({
          ...base,
          // the tier 2 routes send no CORS headers, so only a page can reach them, opaquely
          tier2: typeof document !== 'undefined' ? 'cors-first' : 'unsupported',
          headers,
          probe: (url, opts) => (token === runToken ? probeViaFetch(url, opts) : Promise.reject(CANCELLED)),
        });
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
          if (e === CANCELLED) return;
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
