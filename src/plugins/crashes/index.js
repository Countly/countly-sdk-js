/**
 * Crashes plugin (guide § Crash Reporting).
 *
 * Wire format: /i?crash={ _name, _error, _type, _nonfatal, _app_version,
 * _logs, _custom, _ob, ... }, sent through the request queue.
 *
 * Gates:
 *   - consent bucket: 'crashes'
 *   - SBS gate: 'tracking' (global)
 *   - SBS gate: 'crt' (all crash recording), 'acr' (automatic capture)
 *
 * Crash filter: `crashFilter` (config or plugin option) receives a CrashData
 * object, may change it in place and returns true to drop the crash. The
 * legacy `crash_filter_callback` keeps the web SDK contract (a falsy return
 * drops, a returned object replaces the crash) through an adapter. The
 * "_ob" metric marks the fields the filter changed.
 *
 * Breadcrumbs are kept in memory, cut to maxValueSize, at most
 * maxBreadcrumbCount (the oldest removed first), sent with the next crash as
 * `_logs` and cleared once that crash is processed.
 *
 * @param {{ crashFilter?: (crash: object) => boolean }} [opts]
 */
import { getGlobal } from '../../core/global.js';
import { safeStringify, sanitizeSegmentation } from '../../core/sanitize.js';
import { limitMap } from '../../core/limits.js';
import { sdkAddListener, sdkRemoveListener } from '../../core/zone-free.js';

const MAX_STACK_CHARS = 20000;

/** Bits of the "_ob" metric, by CrashData field. */
const OB_BITS = /* @__PURE__ */ Object.freeze({
  description: 64, name: 32, stackTrace: 16, crashSegmentation: 8, breadcrumbs: 4, crashMetrics: 2, fatal: 1,
});

const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const VALID = /* @__PURE__ */ Object.freeze({
  description: (v) => typeof v === 'string',
  name: (v) => typeof v === 'string',
  stackTrace: (v) => typeof v === 'string',
  breadcrumbs: (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'),
  crashMetrics: isPlainObject,
  crashSegmentation: isPlainObject,
  fatal: (v) => typeof v === 'boolean',
});

/** Wire keys the SDK sets itself; every other "_" key of a crash is a metric. */
const NON_METRIC_KEYS = new Set(['_error', '_name', '_type', '_nonfatal', '_logs', '_custom', '_ob', '_javascript', '_not_os_specific']);

export function crashes(opts = {}) {
  return {
    name: /** @type {const} */ ('crashes'),
    consentFeatures: ['crashes'],
    install(client, ctx) {
      const breadcrumbs = [];
      let autoHooks = null;
      let developerAuto = false;

      let cachedBatteryLevel;
      if (typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function') {
        try {
          Promise.resolve(navigator.getBattery())
            .then((bat) => {
              if (!bat) return;
              if (typeof bat.level === 'number') cachedBatteryLevel = bat.level;
              sdkAddListener(bat, 'levelchange', () => {
                if (typeof bat.level === 'number') cachedBatteryLevel = bat.level;
              });
            })
            .catch(() => { /* best-effort: no battery info */ });
        } catch { /* ignore */ }
      }

      let openglProbed = false;
      let openglValue;
      const probeOpenGL = () => {
        if (openglProbed) return openglValue;
        openglProbed = true;
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
          return openglValue;
        }
        try {
          const canvas = document.createElement('canvas');
          const gl = canvas.getContext('experimental-webgl') || canvas.getContext('webgl');
          if (gl && typeof gl.getParameter === 'function') {
            openglValue = gl.getParameter(gl.VERSION);
          }
        } catch (ex) {
          ctx.logger.debug?.('crashes: experimental-webgl probe failed', ex);
        }
        return openglValue;
      };

      const limits = () => ({
        maxKeyLength:            ctx.behaviorSettings.get('lkl'),
        maxValueSize:            ctx.behaviorSettings.get('lvs'),
        maxSegmentationValues:   ctx.behaviorSettings.get('lsv'),
        maxBreadcrumbCount:      ctx.behaviorSettings.get('lbc'),
        maxStackTraceLines:      ctx.behaviorSettings.get('ltlpt'),
        maxStackTraceLineLength: ctx.behaviorSettings.get('ltl'),
      });

      const cfg = client.config;
      const crashFilter = typeof opts.crashFilter === 'function'
        ? opts.crashFilter
        : (typeof cfg.crashFilter === 'function' ? cfg.crashFilter : null);
      const legacyCrashFilter = typeof cfg.legacyCrashFilter === 'function' ? cfg.legacyCrashFilter : null;
      let globalSegments = sanitizeSegmentation(cfg.customCrashSegmentation, ctx.logger, 'customCrashSegmentation', cfg.webSdkRules === true) ?? null;

      const requestCtx = {
        deviceId:     () => client.deviceId,
        serverLimits: limits,
      };

      const usage = (method) => ctx.health?.usage('crashes', method);
      const code = (c) => ctx.health?.code(c, 'crashes');
      const gated = () => {
        if (!ctx.consent.has('crashes')) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        if (ctx.behaviorSettings.get('crt') === false) return true;
        return false;
      };

      /**
       * Put the "Name: message" line before a stack that lacks it, as
       * Firefox and Safari give it, made of the name and message the error
       * has; an error-like object with neither keeps its stack as given, so
       * the server takes the stack's first line as the crash title. A stack
       * that starts with the line stays as it is, and in the npm client also
       * one that starts with the message alone.
       * @param {{ name?: string, message?: string }} err
       * @param {string} stack
       * @returns {string}
       */
      const withHeader = (err, stack) => {
        const message = typeof err.message === 'string' ? err.message : '';
        const name = typeof err.name === 'string' ? err.name : '';
        const header = name && message ? `${name}: ${message}` : (name || message);
        if (!header || stack.indexOf(header) === 0) return stack;
        if (cfg.webSdkRules !== true && message && stack.indexOf(message) === 0) return stack;
        return `${header}\n${stack}`;
      };

      const stackToString = (err) => {
        if (err && typeof err === 'object') {
          if (typeof err.stack === 'string') return withHeader(err, err.stack);
          let s = '';
          if (typeof err.name === 'string') s += `${err.name}:`;
          if (typeof err.message === 'string') s += `${err.message}\n`;
          if (typeof err.fileName !== 'undefined') s += `in ${err.fileName}\n`;
          if (typeof err.lineNumber !== 'undefined') s += `on ${err.lineNumber}`;
          if (typeof err.columnNumber !== 'undefined') s += `:${err.columnNumber}`;
          return s || String(err);
        }
        return String(err);
      };

      /**
       * At most maxStackTraceLines lines, each at most maxStackTraceLineLength
       * characters, and at most 20,000 characters in total; a cut is logged
       * as a warning.
       */
      const limitStack = (stack, l) => {
        if (typeof stack !== 'string') return stack;
        const all = stack.split('\n');
        let cut = all.length > l.maxStackTraceLines;
        const lines = all.slice(0, l.maxStackTraceLines).map((line) => {
          if (line.length <= l.maxStackTraceLineLength) return line;
          cut = true;
          return line.slice(0, l.maxStackTraceLineLength);
        });
        let out = lines.join('\n');
        if (out.length > MAX_STACK_CHARS) {
          out = out.slice(0, MAX_STACK_CHARS);
          cut = true;
        }
        if (cut) {
          ctx.logger.warn(`recordError, the stack trace is over its limits (${l.maxStackTraceLines} lines of ${l.maxStackTraceLineLength} characters, ${MAX_STACK_CHARS} characters in total) and is cut`);
          code('w205');
        }
        return out;
      };

      /**
       * The crash title (the error's message) cut to maxStackTraceLineLength
       * characters, with a warning when it was cut.
       */
      const limitTitle = (title, l) => {
        if (typeof title !== 'string' || title.length <= l.maxStackTraceLineLength) return title;
        ctx.logger.warn(`recordError, the crash title is longer than ${l.maxStackTraceLineLength} characters and is cut`);
        code('w205');
        return title.slice(0, l.maxStackTraceLineLength);
      };

      const limitBreadcrumbs = (list, l) => list
        .map((b) => (b.length > l.maxValueSize ? b.slice(0, l.maxValueSize) : b))
        .slice(-l.maxBreadcrumbCount);

      const limitSegmentation = (seg, l) => limitMap(sanitizeSegmentation(seg, ctx.logger, 'crashSegmentation', cfg.webSdkRules === true) || {}, l, ctx.logger, 'recordError');

      const cleanMetrics = (metrics) => {
        const out = {};
        for (const [k, v] of Object.entries(metrics || {})) {
          if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
        }
        return out;
      };

      const getAppVersion = () => {
        if (client.has?.('metrics')) {
          const snap = client.metrics?.snapshot?.();
          if (snap && snap.appVersion !== undefined) return snap.appVersion;
        }
        return client.config.appVersion;
      };

      const collectMetrics = () => {
        const m = {};
        const appVer = getAppVersion();
        if (appVer !== undefined) m._app_version = appVer;
        m._run = Math.floor((Date.now() - ctx.startedAt) / 1000);
        let resolution;
        if (client.has?.('metrics')) resolution = client.metrics?.snapshot?.().resolution;
        if (resolution === undefined && typeof screen !== 'undefined' && screen.width && screen.height) {
          resolution = `${screen.width}x${screen.height}`;
        }
        if (resolution !== undefined) m._resolution = resolution;
        if (typeof navigator !== 'undefined' && typeof navigator.onLine !== 'undefined') m._online = !!navigator.onLine;
        if (typeof document !== 'undefined' && typeof document.visibilityState === 'string') {
          m._background = document.visibilityState === 'hidden';
        }
        let view;
        if (client.has?.('views')) view = client.views?.getViewName?.();
        if (view === undefined || view === null) {
          if (typeof client.config?.getViewName === 'function') view = client.config.getViewName();
          else if (typeof window !== 'undefined' && window.location) view = window.location.pathname;
        }
        if (view !== undefined && view !== null) m._view = view;
        const cvid = ctx.eventMetadata?.currentView?.();
        if (typeof cvid === 'string' && cvid) m._cvid = cvid;
        if (typeof cachedBatteryLevel === 'number') m._bat = Math.floor(cachedBatteryLevel * 100);
        const opengl = probeOpenGL();
        if (opengl) m._opengl = opengl;
        return m;
      };

      /**
       * A CrashData object over `state`: one accessor per field, whose setter
       * ignores null and values of the wrong type.
       */
      const crashDataOf = (state) => {
        const data = {};
        for (const field of Object.keys(VALID)) {
          Object.defineProperty(data, field, {
            enumerable: true,
            get: () => state[field],
            set: (v) => {
              if (VALID[field](v)) state[field] = v;
              else ctx.logger.warn(`crashFilter, ignored an invalid value for the crash field:[${field}]`);
            },
          });
        }
        return data;
      };

      const toWire = (state) => {
        const crash = {
          _error: state.stackTrace,
          ...(state.description || cfg.webSdkRules !== true ? { _name: state.description } : {}),
          _nonfatal: !state.fatal,
          _javascript: true,
          _not_os_specific: true,
          ...state.crashMetrics,
        };
        if (state.name) crash._type = state.name;
        if (state.breadcrumbs.length) crash._logs = state.breadcrumbs.join('\n');
        if (Object.keys(state.crashSegmentation).length) crash._custom = state.crashSegmentation;
        return crash;
      };

      /**
       * Run the legacy web callback: a returned object replaces the crash
       * fields, so that a field it does not have is not sent. Anything else
       * drops the crash, also `true`, as in the filters of the other Countly
       * SDKs.
       * @returns {boolean} true to drop
       */
      const runLegacyFilter = (data, state) => {
        const result = legacyCrashFilter(toWire(state));
        if (!result || typeof result !== 'object') return true;
        if (isPlainObject(result)) {
          if ('_name' in result) data.description = result._name;
          if ('_error' in result) data.stackTrace = result._error;
          if ('_type' in result) data.name = result._type;
          if ('_nonfatal' in result) data.fatal = result._nonfatal === false;
          data.breadcrumbs = typeof result._logs === 'string' && result._logs ? result._logs.split('\n') : [];
          data.crashSegmentation = isPlainObject(result._custom) ? result._custom : {};
          if (!('_type' in result)) state.name = undefined;
          if (!('_name' in result)) state.description = '';
          if (!('_error' in result)) state.stackTrace = '';
          const metrics = {};
          for (const [k, v] of Object.entries(result)) {
            if (k.charAt(0) === '_' && !NON_METRIC_KEYS.has(k)) metrics[k] = v;
          }
          data.crashMetrics = metrics;
        }
        return false;
      };

      /**
       * Record a crash: build the CrashData, apply the limits, run the filter,
       * compute "_ob", apply the limits again and queue the report.
       * @param {Error|any} error
       * @param {Record<string, any>} [segments]
       * @param {{ nonfatal?: boolean, automatic?: boolean }} [reportOpts] - automatic: an error
       *   the SDK caught by itself, counted as "record:a" by the health check
       */
      const report = (error, segments, reportOpts = {}) => {
        usage(reportOpts.automatic === true ? 'record:a' : 'record');
        if (error === null || error === undefined) {
          ctx.logger.warn('recordError, the error to record is missing; the call is ignored');
          code('w700');
          return;
        }
        const errMsg = (error && typeof error === 'object' && typeof error.message === 'string') ? error.message : String(error);
        ctx.logger.info(`recordError, recording error:[${errMsg}], fatal:[${reportOpts.nonfatal !== true}]`);
        if (gated()) {
          if (!ctx.consent.has('crashes')) ctx.logger.verbose('recordError, consent not given for crashes; not recording');
          else if (ctx.behaviorSettings.get('tracking') === false) {
            ctx.logger.warn('recordError, the server turned tracking off; the error is not recorded');
            code('w505');
          } else ctx.logger.debug('recordError, crash tracking is disabled by the server config; not recording');
          return;
        }
        const l = limits();
        const callSegments = sanitizeSegmentation(segments, ctx.logger, 'recordError', cfg.webSdkRules === true) ?? {};
        // countly-sdk-js names only an error that has a message, and the server groups the crashes by the name
        const unnamed = cfg.webSdkRules === true && !(typeof error === 'object' && typeof error.message === 'string');
        const state = {
          description: unnamed ? '' : limitTitle(errMsg, l),
          name: error && typeof error === 'object' && typeof error.name === 'string' ? error.name : undefined,
          stackTrace: limitStack(stackToString(error), l),
          breadcrumbs: limitBreadcrumbs(breadcrumbs.slice(), l),
          crashMetrics: collectMetrics(),
          crashSegmentation: limitSegmentation({ ...(globalSegments || {}), ...callSegments }, l),
          fatal: reportOpts.nonfatal !== true,
        };
        breadcrumbs.length = 0;
        const before = {};
        for (const field of Object.keys(OB_BITS)) before[field] = safeStringify(state[field]);
        const data = crashDataOf(state);
        try {
          let drop = false;
          if (legacyCrashFilter) drop = runLegacyFilter(data, state);
          if (!drop && crashFilter) drop = crashFilter(data) === true;
          if (drop) {
            ctx.logger.debug('recordError, the crash filter dropped the crash');
            return;
          }
        } catch (e) {
          ctx.logger.error('recordError, the crash filter threw an error; the crash is dropped', e);
          return;
        }
        let ob = 0;
        for (const [field, bit] of Object.entries(OB_BITS)) {
          if (safeStringify(state[field]) !== before[field]) ob |= bit;
        }
        state.description = limitTitle(state.description, l);
        state.stackTrace = limitStack(state.stackTrace, l);
        state.breadcrumbs = limitBreadcrumbs(state.breadcrumbs, l);
        state.crashSegmentation = limitSegmentation(state.crashSegmentation, l);
        state.crashMetrics = cleanMetrics(state.crashMetrics);
        const crash = { ...toWire(state), _ob: ob };
        ctx.queue.push(ctx.request.build({ crash }, requestCtx, { isCrash: true }));
      };

      const attachAutoHooks = () => {
        if (autoHooks) return;
        const g = getGlobal();
        if (typeof g.window === 'undefined' || typeof g.window.addEventListener !== 'function') {
          ctx.logger.warn('crashes.enableCrashReporting: no global handler API available (edge/worker runtime); skipping');
          return;
        }
        const win = g.window;
        /**
         * An error event without an error object as countly-sdk-js reports it.
         * @param {any} event
         * @returns {string} the message and the place
         */
        const webSdkErrorText = (event) => {
          const { message, filename, lineno, colno } = event || {};
          return `${message || 'Unknown error'}\n${filename ? `at ${filename}` : ''}${lineno ? `:${lineno}` : ''}${colno ? `:${colno}` : ''}\n`;
        };
        const onError = (event) => {
          let err = event && event.error;
          if (cfg.webSdkRules === true) {
            try { report(err || webSdkErrorText(event), undefined, { nonfatal: false, automatic: true }); }
            catch (e) { ctx.logger.error('crashes auto-report failed', e); }
            return;
          }
          if (!err) {
            const message = String(event?.message ?? 'Unknown error');
            const place = event && typeof event.filename === 'string' && event.filename
              ? `\n    at ${event.filename}:${event.lineno ?? 0}:${event.colno ?? 0}`
              : '';
            err = { name: 'Error', message, stack: `${message}${place}` };
          }
          const segs = {};
          if (event && typeof event.filename === 'string') segs.source = event.filename;
          if (event && typeof event.lineno === 'number') segs.line = event.lineno;
          if (event && typeof event.colno === 'number') segs.col = event.colno;
          try { report(err, segs, { nonfatal: false, automatic: true }); }
          catch (e) { ctx.logger.error('crashes auto-report failed', e); }
        };
        /**
         * A rejection with the text of countly-sdk-js: the server groups the
         * crashes by it.
         * @param {any} reason
         * @returns {{ name: string, message: string, stack: string }} what is reported instead of the reason
         */
        const webSdkRejection = (reason) => {
          let text;
          try { text = reason?.stack ? stackToString(reason) : String(reason); }
          catch { text = 'unknown'; }
          const message = `Unhandled rejection (reason: ${text}).`;
          return { name: 'Error', message, stack: `Error: ${message}` };
        };
        const onUnhandled = (event) => {
          const reason = event?.reason;
          let err = reason;
          if (cfg.webSdkRules === true) {
            err = webSdkRejection(reason);
          } else if (!(reason instanceof Error)) {
            let text;
            try { text = typeof reason === 'string' ? reason : JSON.stringify(reason); }
            catch { text = String(reason); }
            const message = `Unhandled rejection (reason: ${text}).`;
            err = { name: 'Error', message, stack: message };
          }
          try { report(err, undefined, { nonfatal: false, automatic: true }); }
          catch (e) { ctx.logger.error('crashes auto-report failed', e); }
        };
        sdkAddListener(win, 'error', onError);
        sdkAddListener(win, 'unhandledrejection', onUnhandled);
        autoHooks = { win, onError, onUnhandled };
      };

      const detachAutoHooks = () => {
        if (!autoHooks) return;
        sdkRemoveListener(autoHooks.win, 'error', autoHooks.onError);
        sdkRemoveListener(autoHooks.win, 'unhandledrejection', autoHooks.onUnhandled);
        autoHooks = null;
      };

      /**
       * Attach or detach the automatic handlers: the server's "acr" decides
       * while the settings contain it, the developer's call otherwise.
       */
      const syncAutoHooks = () => {
        const on = ctx.behaviorSettings.has?.('acr') ? ctx.behaviorSettings.get('acr') === true : developerAuto;
        if (on) attachAutoHooks();
        else detachAutoHooks();
      };

      ctx.onBehaviorSettingsChanged((payload) => {
        const changed = payload?.changed ?? payload;
        if (changed && 'acr' in changed) syncAutoHooks();
      });
      ctx.onConsentChanged(() => {
        if (!ctx.consent.has('crashes')) breadcrumbs.length = 0;
      });
      ctx.onDestroy(() => {
        detachAutoHooks();
        globalSegments = null;
      });
      ctx.onHalt(() => {
        detachAutoHooks();
        developerAuto = false;
        globalSegments = null;
        breadcrumbs.length = 0;
      });
      syncAutoHooks();

      return {
        report,

        /**
         * Record a handled (non-fatal) error.
         * @param {Error|any} error
         * @param {Record<string, any>} [segments]
         */
        recordHandledException(error, segments) { report(error, segments, { nonfatal: true }); },

        /**
         * Record an unhandled (fatal) error, for example one caught by a
         * framework's global error hook.
         * @param {Error|any} error
         * @param {Record<string, any>} [segments]
         */
        recordUnhandledException(error, segments) { report(error, segments, { nonfatal: false }); },

        /**
         * Capture uncaught errors and unhandled promise rejections. The
         * optional segmentation becomes the global crash segmentation, added
         * to every crash. The server's "acr" overrides this choice while the
         * settings contain it.
         * @param {Record<string, any>} [segments]
         */
        enableCrashReporting(segments) {
          if (developerAuto) {
            ctx.logger.warn('crashes.enableCrashReporting: already enabled');
            return;
          }
          if (segments !== undefined) {
            globalSegments = sanitizeSegmentation(segments, ctx.logger, 'enableCrashReporting', cfg.webSdkRules === true) ?? null;
          }
          developerAuto = true;
          syncAutoHooks();
        },

        /** Stop capturing uncaught errors, unless the server's "acr" keeps it on. */
        disableCrashReporting() {
          developerAuto = false;
          syncAutoHooks();
        },

        /**
         * Append a breadcrumb; the oldest entry is dropped when the buffer
         * would exceed maxBreadcrumbCount.
         * @param {string} text
         */
        addBreadcrumb(text) {
          usage('log');
          ctx.logger.info(`addLog, adding crash breadcrumb:[${text}]`);
          if (gated()) return;
          if (typeof text !== 'string' || !text.length) {
            ctx.logger.warn('addLog, a breadcrumb must be a non-empty string; ignored');
            code('w700');
            return;
          }
          const l = limits();
          if (text.length > l.maxValueSize) {
            ctx.logger.warn(`addLog, breadcrumb cut to:[${l.maxValueSize}] characters`);
            code('w202');
          }
          breadcrumbs.push(text.length > l.maxValueSize ? text.slice(0, l.maxValueSize) : text);
          while (breadcrumbs.length > l.maxBreadcrumbCount) breadcrumbs.shift();
        },

        /** Remove the breadcrumbs recorded so far. */
        clearCrashBreadcrumbs() {
          usage('clear');
          ctx.logger.info('clearCrashBreadcrumbs, clearing the crash breadcrumbs');
          breadcrumbs.length = 0;
        },

        /** @internal exposed for inspection in tests */
        _breadcrumbs() { return breadcrumbs.slice(); },
      };
    },
  };
}
