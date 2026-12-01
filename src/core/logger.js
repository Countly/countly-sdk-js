import { logLevelAllows } from './constants.js';

const LEVEL_TAG = {
  error:   '[Error]',
  warn:    '[Warning]',
  info:    '[Info]',
  debug:   '[Debug]',
  verbose: '[Verbose]',
};

/**
 * Stringify the optional `data` for the console line (
 * revision: "logs should stringify before printing"). Objects are JSON-encoded;
 * circular refs fall back to String(data) so the logger never throws. Returns a
 * leading-space-prefixed fragment, or '' when there is no data.
 */
function formatData(data) {
  if (data === undefined) return '';
  if (data !== null && typeof data === 'object') {
    try { return ' ' + JSON.stringify(data); }
    catch { return ' ' + String(data); }
  }
  return ' ' + String(data);
}

/**
 * The text of a log line without its level prefix, as the console and log
 * gathering get it: `[Countly]{ [instanceId]}{ [ModuleX]} message{ data}`.
 * @param {string} text - the message
 * @param {any} data - the optional value logged with the message
 * @param {string|null} [moduleTag] - the module the line comes from
 * @param {string|null} [instanceId] - set while several instances run
 * @returns {string}
 */
export function formatLogLine(text, data, moduleTag, instanceId) {
  return `[Countly]${instanceId ? ` [${instanceId}]` : ''}${moduleTag ? ` [${moduleTag}]` : ''} ${text}${formatData(data)}`;
}

/**
 * @param {{ appKey: string, logLevel: string, logger?: Function,
 *           enableConsoleLogging?: boolean, isGlobal?: boolean | (() => boolean), instanceId?: string,
 *           healthCheck?: { recordError: () => void, recordWarning: () => void, recordLogCode?: (code: string, area?: string) => void },
 *           gather?: (level: string, message: string, moduleTag: string|null, line: string) => void,
 *           gatherWants?: (level: string) => boolean }} cfg
 *   `gather` receives the lines of the levels `gatherWants` accepts (every
 *   line without it), whatever the log level, for log gathering; `line` is
 *   the console line without its level prefix
 *
 * Unified Countly console format, cross-SDK
 * parity with the mobile SDKs:
 *
 *   [Level] [Countly]{ [instanceId]}{ [ModuleX]} message{ data}
 *
 *  - Level tags are title-case full names ([Error] [Warning] [Info] [Debug] [Verbose]).
 *  - `[Countly]` is the always-present detector tag.
 *  - Instance tag: omitted while `isGlobal` (default true; a function is asked
 *    for every line, so the entries can tag the lines while several instances
 *    run); otherwise renders ` [instanceId]` (defaults to appKey) right after
 *    [Countly] so multi-instance logs stay attributable.
 *  - Module tag: injected by `.child(moduleTag)`; the base logger has none.
 *
 * Logging model:
 *  - `logLevel` is the SOLE verbosity divider (error<warn<info<debug<verbose),
 *    applied to BOTH sinks.
 *  - `enableConsoleLogging` (default false) is the single master switch for the
 *    console sink — silent by default (legacy parity). It does NOT gate the
 *    custom `logger` callback.
 *  - `healthCheck` error/warn counters tick BEFORE the level filter and
 *    regardless of either sink.
 *  - Custom logger (the log listener) is called `(message, level, data, appKey,
 *    moduleTag)` with RAW data; `moduleTag` is null for the base logger.
 *  - No wasted work: a message may be given as a function that returns it; it
 *    is called only when the console, the listener or log gathering wants the
 *    line, and data is turned into text only for the console and gathering.
 */
export function createLogger(cfg) {
  const { appKey, logLevel, logger, healthCheck, gather, gatherWants, enableConsoleLogging } = cfg;
  const consoleOn = enableConsoleLogging === true;
  const instanceId = cfg.instanceId ?? appKey;
  const tagged = () => {
    if (typeof cfg.isGlobal !== 'function') return cfg.isGlobal === false;
    try { return cfg.isGlobal() !== true; } catch { return false; }
  };

  const make = (moduleTag) => {
    const dispatch = (level, message, data) => {
      if (healthCheck) {
        if (level === 'error') healthCheck.recordError();
        else if (level === 'warn') healthCheck.recordWarning();
      }
      let toGather = false;
      if (typeof gather === 'function') {
        try { toGather = typeof gatherWants !== 'function' || gatherWants(level) === true; } catch { toGather = false; }
      }
      const levelShown = logLevelAllows(logLevel, level);
      const toListener = !!logger && levelShown;
      const toConsole = consoleOn && levelShown && typeof console !== 'undefined';
      if (!toGather && !toListener && !toConsole) return;
      let text = message;
      if (typeof message === 'function') {
        try { text = message(); } catch { text = '[the log message could not be built]'; }
      }
      const line = (toGather || toConsole) ? formatLogLine(text, data, moduleTag, tagged() ? instanceId : null) : '';
      if (toGather) {
        try {
          gather(level, text, moduleTag ?? null, line);
        } catch { /* gathering must never break logging */ }
      }
      if (toListener) {
        try { logger(text, level, data, appKey, moduleTag ?? null); }
        catch (e) {
          if (typeof console !== 'undefined' && typeof console.error === 'function') {
            console.error('[Countly] the log listener threw an error', e);
          }
        }
      }
      if (toConsole) {
        const fn = console[level] ?? console.log;
        fn(`${LEVEL_TAG[level]} ${line}`);
      }
    };
    return {
      error:   (m, d) => dispatch('error',   m, d),
      warn:    (m, d) => dispatch('warn',    m, d),
      info:    (m, d) => dispatch('info',    m, d),
      debug:   (m, d) => dispatch('debug',   m, d),
      verbose: (m, d) => dispatch('verbose', m, d),
      /**
       * Count a log code (health check "lc") next to the log line of its
       * condition.
       * @param {string} code - for example "w720"
       * @param {string} [area] - the feature area whose public method records it
       */
      code:    (code, area) => { if (healthCheck && typeof healthCheck.recordLogCode === 'function') healthCheck.recordLogCode(code, area); },
      /** Returns a logger that injects `[moduleTag]`, sharing this dispatch. */
      child:   (tag) => make(tag),
    };
  };
  return make(null);
}
