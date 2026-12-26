/**
 * Metrics plugin.
 *
 * Wire format (matches countly-sdk-js):
 *   - /i?metrics={ _os, _os_version, _app_version, _resolution, _locale,
 *                  _carrier, _density, _device, _browser, _browser_version,
 *                  <custom keys ...> }
 *
 * Standard fields are sent under their legacy underscore-prefixed names.
 * Custom keys (declared via opts.custom or override({ custom })) are written
 * as-is, alongside the standard keys.
 *
 * Gates:
 *   - consent bucket: 'metrics'
 *   - SBS gate: 'tracking' (global)
 *
 * @param {{
 *   os?: string, osVersion?: string, device?: string, appVersion?: string,
 *   resolution?: string, locale?: string, carrier?: string,
 *   density?: number|string, deviceType?: string,
 *   browser?: string, browserVersion?: string,
 *   custom?: Record<string, any>,
 * }} [opts]
 */
import { detectBrowserMetrics, inBrowser, normalizeOsName } from './browser-detect.js';
import { isReferrerUsable } from '../../legacy/utm-referrer.js';
// Adapter import is deliberate: the CH helper is pure (navigator-gated, no
// browser-only module imports), so pulling it here keeps a single
// implementation instead of duplicating the grease-brand/Windows-version
// logic inside the plugin. Non-browser envs never call it (guard below).
import { getUserAgentClientHints } from '../../adapters/browser/user-agent.js';
import { storedBrowserDetails } from './stored-details.js';

// PR#49 parity (countly-sdk-js "UA detection improvement"): how long the
// request-queue drain may be held while getHighEntropyValues resolves, on a
// page that finds no details stored by an earlier one.
const CLIENT_HINTS_HOLD_MS = 1000;

const STANDARD_FIELD_MAP = /* @__PURE__ */ Object.freeze({
  os:             '_os',
  osVersion:      '_os_version',
  device:         '_device',
  appVersion:     '_app_version',
  resolution:     '_resolution',
  locale:         '_locale',
  carrier:        '_carrier',
  density:        '_density',
  deviceType:     '_device_type',
  browser:        '_browser',
  browserVersion: '_browser_version',
});

export function metrics(opts = {}) {
  return {
    name: /** @type {const} */ ('metrics'),
    consentFeatures: ['metrics'],
    install(client, ctx) {
      const explicit = {};
      for (const apiKey of Object.keys(STANDARD_FIELD_MAP)) {
        if (opts[apiKey] !== undefined) explicit[apiKey] = opts[apiKey];
      }
      const customDev = { ...(opts.custom ?? {}) };
      const hinted = {};

      /**
       * The usable entries of a metric override map; an empty map, and
       * entries with an empty key or value, are ignored with a warning.
       * @param {string} fn
       * @param {any} map
       * @param {string} label
       * @param {boolean} nullable - null means "not given"
       * @returns {Record<string, any>}
       */
      const readOverride = (fn, map, label, nullable) => {
        if (map === undefined || (nullable && map === null)) return {};
        if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.keys(map).length) {
          ctx.logger.warn(`${fn}, the ${label} is empty or not a map; ignored`);
          return {};
        }
        const out = {};
        for (const [k, v] of Object.entries(map)) {
          if (!k || v === null || v === undefined || v === '') {
            ctx.logger.warn(`${fn}, an entry of the ${label} with an empty key or value is skipped:[${k}]`);
            continue;
          }
          out[k] = v;
        }
        return out;
      };
      const configOverride = readOverride('initialize', client.config?.metricOverride, 'metricOverride', false);

      let clientHintsReady = Promise.resolve(null);
      const uaData = inBrowser() ? /** @type {any} */ (navigator).userAgentData : undefined;
      if (opts.autoCollectBrowserMetrics !== false
          && uaData && typeof uaData.getHighEntropyValues === 'function') {
        const details = storedBrowserDetails(client, ctx);
        const use =
          (hints) => {
            if (hints) {
              const patch = {};
              const apply = (apiKey, value) => {
                if (value === null || value === undefined || value === '') return;
                if (explicit[apiKey] !== undefined) return;
                hinted[apiKey] = value;
                // a value that the app gave under the name of the request stays, as in collect()
                const wireKey = STANDARD_FIELD_MAP[apiKey];
                if (customDev[wireKey] === undefined && configOverride[wireKey] === undefined) patch[wireKey] = value;
              };
              apply('device',         hints.model);
              apply('browser',        hints.browserName);
              apply('browserVersion', hints.browserVersion);
              const os = normalizeOsName(hints.platform);
              if (os) {
                apply('os',        os);
                apply('osVersion', hints.windowsVersion ?? hints.platformVersion);
              }
              if (Object.keys(patch).length > 0 && ctx.consent.has('metrics')) {
                ctx.queue.patchQueuedMetrics?.(patch);
                ctx.logger.debug(`clientHints, applied high-entropy metrics:[${JSON.stringify(patch)}]`);
              }
            }
            return hints;
          };
        const stored = details.read();
        if (stored) use(stored);
        else ctx.queue.hold?.(CLIENT_HINTS_HOLD_MS);
        clientHintsReady = getUserAgentClientHints(uaData)
          .then((hints) => {
            if (hints) details.keep(hints);
            return use(hints);
          })
          .catch(() => null)
          .finally(() => {
            ctx.queue.releaseHold?.();
            client._drainQueueOnce?.();
          });
      }

      /**
       * The metrics as they are now (guide § Device Metrics: collected fresh
       * every time they are built): the browser's values, then the client
       * hints, then the app's values, and the config overrides on top.
       * @returns {{ standard: Record<string, any>, custom: Record<string, any> }}
       */
      const collect = () => {
        const auto = opts.autoCollectBrowserMetrics !== false ? detectBrowserMetrics() : {};
        const standard = {};
        for (const apiKey of Object.keys(STANDARD_FIELD_MAP)) {
          if (auto[apiKey] !== undefined) standard[apiKey] = auto[apiKey];
        }
        Object.assign(standard, hinted, explicit);
        const custom = { ...(auto.custom || {}), ...customDev, ...configOverride };
        if (custom._store === undefined && isReferrerUsable(undefined, client.config?.ignoreReferrers)) {
          custom._store = document.referrer;
        }
        return { standard, custom };
      };

      const requestCtx = {
        deviceId:  () => client.deviceId,
        serverLimits: () => ({
          maxKeyLength:          ctx.behaviorSettings.get('lkl'),
          maxValueSize:          ctx.behaviorSettings.get('lvs'),
          maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
        }),
      };


      /**
       * Whether a call must be ignored: without the metrics consent (logged at
       * verbose level) or while the server turned tracking off (a warning).
       * @param {string} fn - the public method, for the log line
       * @returns {boolean}
       */
      const ignoredBy = (fn) => {
        if (!ctx.consent.has('metrics')) {
          ctx.logger.verbose(`${fn}, consent not given for metrics; the call is ignored`);
          return true;
        }
        if (ctx.behaviorSettings.get('tracking') === false) {
          ctx.logger.warn(`${fn}, the server turned tracking off; the call is ignored`);
          ctx.logger.code('w505');
          return true;
        }
        return false;
      };

      const buildPayload = (callOverride = {}) => {
        const { standard, custom } = collect();
        const out = {};
        for (const [apiKey, wireKey] of Object.entries(STANDARD_FIELD_MAP)) {
          if (standard[apiKey] !== undefined) out[wireKey] = standard[apiKey];
        }
        Object.assign(out, custom, callOverride);
        ctx.logger.debug(`getMetrics, resolved metrics:[${JSON.stringify(out)}]`);
        return out;
      };

      return {
        /**
         * Settles when the async UA Client Hints pass has been applied (or
         * immediately in envs without userAgentData.getHighEntropyValues).
         * Resolves with the normalized hints object or null. Never rejects.
         * @type {Promise<Object|null>}
         */
        clientHintsReady,

        /**
         * Shallow-merge new values into the in-memory state. Standard fields
         * are matched by API name (e.g. `os`, `appVersion`); a `custom` object
         * is merged into the custom namespace.
         * @param {Partial<{ os: string, osVersion: string, device: string, appVersion: string,
         *                   resolution: string, locale: string, carrier: string,
         *                   density: number|string, deviceType: string,
         *                   browser: string, browserVersion: string,
         *                   custom: Record<string, any> }>} patch
         */
        override(patch = {}) {
          if (!patch || typeof patch !== 'object') return;
          for (const apiKey of Object.keys(STANDARD_FIELD_MAP)) {
            if (patch[apiKey] !== undefined) explicit[apiKey] = patch[apiKey];
          }
          if (patch.custom && typeof patch.custom === 'object') {
            Object.assign(customDev, patch.custom);
          }
        },

        /**
         * Send the device metrics without starting a session (recordMetrics):
         * the collected values with the config overrides, then the overrides
         * of this call. Needs the "metrics" consent.
         * @param {Record<string, any>} [metricOverride]
         */
        record(metricOverride) {
          ctx.logger.info('recordMetrics, recording the device metrics');
          if (ignoredBy('recordMetrics')) return;
          const payload = buildPayload(readOverride('recordMetrics', metricOverride, 'metric override of the call', true));
          if (Object.keys(payload).length === 0) return;
          ctx.queue.push(ctx.request.build({ metrics: payload }, requestCtx));
        },

        /**
         * Return a shallow copy of the current standard-field snapshot
         * (API-named keys, not wire keys) plus a `custom` clone. Other
         * plugins (e.g. crashes) read this to pick up live values such as
         * `appVersion` after `override({ appVersion })` is called, since
         * `client.config` itself is frozen at init time.
         *
         * @returns {{ os?: string, osVersion?: string, device?: string, appVersion?: string,
         *             resolution?: string, locale?: string, carrier?: string,
         *             density?: number|string, deviceType?: string,
         *             browser?: string, browserVersion?: string,
         *             custom: Record<string, any> }}
         */
        snapshot() {
          const { standard, custom } = collect();
          return { ...standard, custom };
        },
      };
    },
  };
}
