/**
 * Health check counters (SDK Development Guide § Health Checks).
 *
 * Wire shape of `snapshot()`:
 *   - el   error-level SDK logs
 *   - wl   warning-level SDK logs
 *   - sc   status code of the last answered failure of a queued request (-1 if none)
 *   - em   its response body as plain text, at most 1000 characters ("" if none)
 *   - bom  backed-off requests
 *   - cbom longest run of backed-off requests in a row
 *   - fu   method usage { area: { method[:a][:d]: count } }, {} if none
 *   - lc   log codes { code: count }, {} if none
 *
 * The counters cover everything since the last delivered health check: a
 * delivered report takes its amounts away (`clearSentValues`), and the rest is
 * kept in storage (`save`) for the next start, which adds it back (`rehydrate`)
 * to what was counted before storage could be read.
 *
 * Stored schema: { LErr, LWar, RStatC, REMsg, BReq, CBReq, MU, LC }.
 *
 * Method usage and the codes a feature area passes follow the consent of the
 * area (`setAreaAllowed`). A count stops growing at 65535 until it is reported.
 *
 * This module never logs at warning or error level: those logs are counted
 * here, so such a log would count itself.
 */

const EM_MAX_LEN = 1000;
const COUNT_CAP = 65535;

const isCount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isStatus = (v) => Number.isInteger(v) && v > 0 && v < 1000;
const clip = (text) => (text.length > EM_MAX_LEN ? text.slice(0, EM_MAX_LEN) : text);
const isName = (v) => typeof v === 'string' && v.length > 0;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const capped = (n) => Math.min(COUNT_CAP, n);

/**
 * @param {{ storage?: import('./types.js').Storage, key?: string, debug?: (msg: string) => void }} [opts]
 *   - storage and key enable `save` and `rehydrate`; debug receives debug-level log lines
 */
export function createHealthCheck(opts = {}) {
  const { storage, key, debug } = opts;
  const persistent = !!storage && typeof key === 'string' && key.length > 0;
  let errorCount = 0;
  let warningCount = 0;
  let lastFailStatus = -1;
  let lastFailBody = '';
  let backoffCount = 0;
  let consecutiveBackoffMax = 0;
  let consecutiveBackoffCurrent = 0;
  /** @type {Record<string, Record<string, number>>} */
  let usage = {};
  /** @type {Record<string, number>} */
  let codes = {};
  /** @type {(area: string) => boolean} */
  let areaAllowed = () => true;

  const log = (msg) => { try { debug?.(msg); } catch { /* a log must not break counting */ } };

  const write = async (value) => {
    if (!persistent) return;
    try { await storage.set(key, value); }
    catch { log('healthCheck, the counters could not be stored'); }
  };

  const allowed = (area) => {
    if (!isName(area)) return true;
    try { return areaAllowed(area) !== false; } catch { return false; }
  };

  const addCode = (code, amount = 1) => {
    codes[code] = capped((codes[code] || 0) + amount);
  };

  const copyUsage = () => {
    const out = {};
    for (const area of Object.keys(usage)) out[area] = { ...usage[area] };
    return out;
  };

  const api = {
    /** Count an error-level SDK log line. */
    recordError() { errorCount++; },
    /** Count a warning-level SDK log line. */
    recordWarning() { warningCount++; },

    /**
     * Record a queued request that the server answered with a failure. A
     * status outside 1 to 999, such as a request that got no answer, is ignored.
     * @param {number} statusCode
     * @param {string} [errorResponse]
     */
    recordFailedRequest(statusCode, errorResponse) {
      if (!isStatus(statusCode)) return;
      lastFailStatus = statusCode;
      lastFailBody = clip(typeof errorResponse === 'string' ? errorResponse : '');
    },

    /**
     * A queued request was backed off: counts it, raises the longest run when
     * needed, and records w320, plus w321 when a run was already going on.
     */
    incrementBackoff() {
      backoffCount++;
      addCode('w320');
      if (consecutiveBackoffCurrent > 0) addCode('w321');
      consecutiveBackoffCurrent++;
      if (consecutiveBackoffCurrent > consecutiveBackoffMax) {
        consecutiveBackoffMax = consecutiveBackoffCurrent;
      }
    },

    /** A queued request was answered in time: the current backoff run ends. */
    resetConsecutiveBackoff() { consecutiveBackoffCurrent = 0; },

    /**
     * Decide which feature areas may be counted, for the consent rule: while
     * consent is required, an area without consent is not counted.
     * @param {(area: string) => boolean} fn
     */
    setAreaAllowed(fn) { if (typeof fn === 'function') areaAllowed = fn; },

    /**
     * Count one call of a method of a feature area (method usage, "fu").
     * @param {string} area - sessions, events, views or crashes
     * @param {string} method - the method name, with ":a" for calls the SDK made itself
     */
    recordUsage(area, method) {
      if (!isName(area) || !isName(method) || !allowed(area)) return;
      const methods = usage[area] || (usage[area] = {});
      methods[method] = capped((methods[method] || 0) + 1);
    },

    /**
     * Count one occurrence of a known problem (log code, "lc").
     * @param {string} code - for example "w720"
     * @param {string} [area] - the feature area whose public method records it;
     *   the code then follows the consent of that area
     */
    recordLogCode(code, area) {
      if (!isName(code) || !allowed(area)) return;
      addCode(code);
    },

    /**
     * @returns {{ el: number, wl: number, sc: number, em: string, bom: number, cbom: number,
     *   fu: Record<string, Record<string, number>>, lc: Record<string, number> }}
     */
    snapshot() {
      return {
        el:   errorCount,
        wl:   warningCount,
        sc:   lastFailStatus,
        em:   lastFailBody,
        bom:  backoffCount,
        cbom: consecutiveBackoffMax,
        fu:   copyUsage(),
        lc:   { ...codes },
      };
    },

    /**
     * Take a delivered report's amounts away from the counters and store the
     * rest. What was counted after the snapshot stays for the next report.
     * @param {{ el: number, wl: number, sc: number, em: string, bom: number, cbom: number,
     *   fu?: Record<string, Record<string, number>>, lc?: Record<string, number> }} sent - the reported snapshot
     * @returns {Promise<void>}
     */
    clearSentValues(sent) {
      errorCount = Math.max(0, errorCount - sent.el);
      warningCount = Math.max(0, warningCount - sent.wl);
      backoffCount = Math.max(0, backoffCount - sent.bom);
      if (lastFailStatus === sent.sc && lastFailBody === sent.em) {
        lastFailStatus = -1;
        lastFailBody = '';
      }
      if (consecutiveBackoffMax === sent.cbom) consecutiveBackoffMax = 0;
      for (const area of Object.keys(sent.fu || {})) {
        const methods = usage[area];
        if (!methods) continue;
        for (const method of Object.keys(sent.fu[area])) {
          const left = (methods[method] || 0) - sent.fu[area][method];
          if (left > 0) methods[method] = left;
          else delete methods[method];
        }
        if (Object.keys(methods).length === 0) delete usage[area];
      }
      for (const code of Object.keys(sent.lc || {})) {
        const left = (codes[code] || 0) - sent.lc[code];
        if (left > 0) codes[code] = left;
        else delete codes[code];
      }
      return api.save();
    },

    /**
     * Add the stored counters to the ones counted so far. A stored entry of
     * the wrong type is skipped; a stored state that is not a JSON object is
     * cleared and counted as e503.
     * @returns {Promise<void>}
     */
    async rehydrate() {
      if (!persistent) return;
      let raw;
      try { raw = await storage.get(key); }
      catch { log('healthCheck, the stored counters could not be read'); return; }
      if (raw === null || raw === undefined || raw === '') return;
      let stored = null;
      try { stored = JSON.parse(raw); } catch { stored = null; }
      if (!isMap(stored)) {
        log('healthCheck, the stored counters were malformed and are cleared');
        addCode('e503');
        await write('');
        return;
      }
      if (isCount(stored.LErr)) errorCount += stored.LErr;
      if (isCount(stored.LWar)) warningCount += stored.LWar;
      if (isCount(stored.BReq)) backoffCount += stored.BReq;
      if (isCount(stored.CBReq)) consecutiveBackoffMax = Math.max(consecutiveBackoffMax, stored.CBReq);
      if (lastFailStatus === -1 && isStatus(stored.RStatC)) {
        lastFailStatus = stored.RStatC;
        lastFailBody = typeof stored.REMsg === 'string' ? clip(stored.REMsg) : '';
      }
      if (isMap(stored.MU)) {
        for (const area of Object.keys(stored.MU)) {
          const storedMethods = stored.MU[area];
          if (!isName(area) || !isMap(storedMethods)) continue;
          for (const method of Object.keys(storedMethods)) {
            const n = storedMethods[method];
            if (!isName(method) || !Number.isInteger(n) || n < 1) continue;
            const methods = usage[area] || (usage[area] = {});
            methods[method] = capped((methods[method] || 0) + n);
          }
        }
      }
      if (isMap(stored.LC)) {
        for (const code of Object.keys(stored.LC)) {
          const n = stored.LC[code];
          if (isName(code) && Number.isInteger(n) && n >= 1) addCode(code, n);
        }
      }
    },

    /**
     * Store the current counters. The backoff run in progress is not stored.
     * @returns {Promise<void>}
     */
    save() {
      return write(JSON.stringify({
        LErr:   errorCount,
        LWar:   warningCount,
        RStatC: lastFailStatus,
        REMsg:  lastFailBody,
        BReq:   backoffCount,
        CBReq:  consecutiveBackoffMax,
        MU:     copyUsage(),
        LC:     { ...codes },
      }));
    },

    /** Set every counter back to its default. */
    reset() {
      errorCount = 0;
      warningCount = 0;
      lastFailStatus = -1;
      lastFailBody = '';
      backoffCount = 0;
      consecutiveBackoffMax = 0;
      consecutiveBackoffCurrent = 0;
      usage = {};
      codes = {};
    },
  };
  return api;
}
