/**
 * Remote-config plugin.
 *
 * Wire format (matches countly-sdk-js / legacy):
 *   GET {url}/o/sdk?method=rc&app_key=...&device_id=...&sdk_name=...
 *   Response body: JSON object { key1: value1, key2: value2, ... }
 *
 * Unlike most plugins, this issues a **direct** request via the transport
 * (NOT through the queue) because the caller awaits the response. Values are
 * kept in memory and mirrored to persistent storage as `{ key: { v, c } }`
 * (c 1: downloaded for the current user, c 0: cached from a previous user),
 * so the readers work synchronously across page loads.
 *
 * SDK Development Guide § Remote Config:
 *   - downloadAllKeys / downloadSpecificKeys / downloadOmittingKeys(…, callback)
 *     report `(requestResult, error, fullValueUpdate, downloadedValues)` to the
 *     given callback, the registered ones and config `remoteConfigGlobalCallback`
 *   - getValue / getValues return RCData `{ value, isCurrentUsersData }`
 *   - config `enableRemoteConfigValueCaching` keeps the values of the previous
 *     user, marked as cached, after a device ID change or a variant enrollment
 *   - `fetch` / `get` / `getAll` keep the plain-value contract of the legacy
 *     fetch_remote_config / get_remote_config
 *
 * On `DEVICE_ID_CHANGED` the values are deleted (or marked as cached). Behind
 * the auto-fetch gate (`opts.autoFetchGate`, default: config
 * `enableRemoteConfigAutomaticTriggers`) a full download follows: after a
 * MERGE change it waits until the merge request was sent; after any other
 * change it starts at once.
 *
 * Gates:
 *   - consent bucket: 'remote-config'
 *   - offline mode / temporary device id: the download does not start and the
 *     callbacks get Error
 */
import { TEMPORARY_ID_VALUE, DEVICE_ID_TYPE_TO_NUMERIC, BusEvent } from '../../core/constants.js';
import { localTimeFields } from '../../core/request-builder.js';


const storageKey = (appKey) => `countly:${appKey}:remote-config`;

/**
 * Results a download callback receives.
 * @type {Readonly<{Success: 'Success', NetworkIssue: 'NetworkIssue', Error: 'Error'}>}
 */
export const RequestResult = /* @__PURE__ */ Object.freeze({ Success: 'Success', NetworkIssue: 'NetworkIssue', Error: 'Error' });

// Wire-key names for the metrics plugin's API-keyed snapshot fields. Mirrored
// from metrics/index.js STANDARD_FIELD_MAP (and sessions/index.js) so the RC
// fetch can convert the snapshot to the legacy `metrics` wire format
// without the metrics plugin exposing its private wire builder.
const METRICS_WIRE_KEY = {
  appVersion: '_app_version', os: '_os', osVersion: '_os_version',
  resolution: '_resolution', locale: '_locale', carrier: '_carrier',
  density: '_density', deviceType: '_device_type',
  browser: '_browser', browserVersion: '_browser_version', device: '_device',
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * @typedef {{ value: any, isCurrentUsersData: boolean }} RCData
 * @typedef {(requestResult: 'Success'|'NetworkIssue'|'Error', error: string|null,
 *   fullValueUpdate: boolean, downloadedValues: Record<string, RCData>) => void} RCDownloadCallback
 * @typedef {{ requestResult: 'Success'|'NetworkIssue'|'Error', error: string|null,
 *   fullValueUpdate: boolean, downloadedValues: Record<string, RCData>}} RCDownloadOutcome
 */

/**
 * @param {object} [opts]
 * @param {(client: object) => boolean} [opts.autoFetchGate] - predicate gating
 *   the change-driven refetch (legacy `if (this.remote_config)`). Default:
 *   config `enableRemoteConfigAutomaticTriggers`. The legacy build wires a live
 *   `client.remote_config`-backed gate so the refetch only fires when remote
 *   config was actually enabled. The values are deleted or cached regardless.
 * @param {RCDownloadCallback} [opts.onAutomaticDownload] - hears the downloads
 *   the SDK starts itself, not the ones the app asks for
 * @param {boolean} [opts.useExplicitRcApi] - only `false` matters: downloads
 *   always use `method=rc`, but enroll in the A/B tests of the values, as the
 *   earlier API that this option asks for did.
 */
export function remoteConfig(opts = {}) {
  return {
    name: /** @type {const} */ ('remote-config'),
    consentFeatures: ['remote-config'],
    install(client, ctx) {
      const cfg = client.config;
      if (opts.useExplicitRcApi === false) {
        ctx.logger.warn('remoteConfig, use_explicit_rc_api:false only enrolls in the A/B tests of the values; remote config is always downloaded with method=rc');
      }
      const triggersEnabled = cfg.enableRemoteConfigAutomaticTriggers === true;
      const valueCaching = cfg.enableRemoteConfigValueCaching === true;
      let initDone = false;
      let destroyed = false;
      /** @type {Record<string, { v: any, c: 0|1 }>} */
      let store = {};
      /** @type {Set<RCDownloadCallback>} */
      const callbacks = new Set();
      if (typeof cfg.remoteConfigGlobalCallback === 'function') callbacks.add(cfg.remoteConfigGlobalCallback);
      else if (cfg.remoteConfigGlobalCallback !== undefined) {
        ctx.logger.warn('remoteConfig, remoteConfigGlobalCallback must be a function; it is ignored');
        ctx.logger.code('w121');
      }

      const storageAppKey = client.storageAppKey ?? cfg.appKey;
      /**
       * Take over the values of the last download; a value downloaded since
       * then stays.
       * @param {string|null} raw - the stored text
       */
      const loadStored = (raw) => {
        if (!raw) return;
        try {
          const parsed = JSON.parse(raw);
          if (!isPlainObject(parsed)) return;
          const loaded = {};
          for (const key of Object.keys(parsed)) {
            const entry = parsed[key];
            if (isPlainObject(entry) && 'v' in entry) loaded[key] = { v: entry.v, c: entry.c === 0 ? 0 : 1 };
          }
          store = { ...loaded, ...store };
        } catch { /* ignore corrupt values */ }
      };
      // a page reads its values right after init, so they load at once where the storage can do that
      if (typeof ctx.storage.getSync === 'function') {
        try { loadStored(ctx.storage.getSync(storageKey(storageAppKey))); } catch { /* the storage can not be read */ }
      } else {
        ctx.storage.get(storageKey(storageAppKey)).then(loadStored).catch(() => { /* ignore */ });
      }

      // another tab of the site downloaded the values or deleted them
      ctx.bus.on(BusEvent.OTHER_TAB_STORED, ({ name, value }) => {
        if (name !== 'remote-config' || client.appKey !== storageAppKey || (value !== null && !isPlainObject(value))) return;
        store = {};
        for (const key of Object.keys(value ?? {})) store[key] = { v: value[key], c: 1 };
      });

      // the values of another app than the init app stay in memory, so that the next init never loads them
      const persist = () => (client.appKey !== storageAppKey
        ? Promise.resolve()
        : ctx.storage.set(storageKey(storageAppKey), JSON.stringify(store))
          .catch((e) => { ctx.logger.error('persist, remote-config persist failed', e); ctx.logger.code('e501'); }));

      const gated = () => ctx.direct.gate({ consentFeature: 'remote-config' });

      /** @returns {RCData} */
      const toRCData = (entry) => ({ value: entry.v, isCurrentUsersData: entry.c === 1 });
      const rcDataOf = (entries) => {
        const out = {};
        for (const key of Object.keys(entries)) out[key] = toRCData(entries[key]);
        return out;
      };
      const plainValues = () => {
        const out = {};
        for (const key of Object.keys(store)) out[key] = store[key].v;
        return out;
      };

      /**
       * The values stopped being the current user's: delete them, or keep
       * them marked as cached with value caching.
       */
      const releaseValues = () => {
        if (valueCaching) {
          for (const key of Object.keys(store)) store[key] = { v: store[key].v, c: 0 };
        } else {
          store = {};
        }
        persist();
      };

      /**
       * The valid keys of a key list: non-empty strings. Every other item is
       * ignored with a warning.
       * @param {string} fn - the public method, for the log lines
       * @param {any} list
       * @returns {string[]}
       */
      const validKeys = (fn, list) => {
        if (!Array.isArray(list)) return [];
        const out = [];
        for (const key of list) {
          if (typeof key === 'string' && key.length) out.push(key);
          else { ctx.logger.warn(`${fn}, ignoring an invalid key:[${String(key)}]`); ctx.logger.code('w700'); }
        }
        return out;
      };

      const callbackOf = (fn, callback) => {
        if (callback === undefined || typeof callback === 'function') return callback;
        ctx.logger.warn(`${fn}, the callback must be a function; it is ignored`);
        return undefined;
      };

      const notify = (outcome, callback) => {
        const targets = callback ? [callback, ...callbacks] : [...callbacks];
        for (const cb of targets) {
          try {
            cb(outcome.requestResult, outcome.error, outcome.fullValueUpdate, outcome.downloadedValues);
          } catch (e) {
            ctx.logger.error(`remoteConfig, a download callback threw an error:[${e}]`);
          }
        }
      };

      const buildParams = (args) => {
        const params = {
          method:      'rc',
          app_key:     client.appKey,
          device_id:   client.deviceId,
          sdk_name:    cfg.sdkName,
          sdk_version: cfg.sdkVersion,
          timestamp:   Date.now(),
          ...localTimeFields(),
        };
        if (cfg.appVersion !== undefined) params.av = cfg.appVersion;
        if (cfg.enrollABonRCDownload === true || opts.useExplicitRcApi === false) params.oi = 1;
        if (ctx.consent.has('metrics')) {
          const snapshot = client.metrics?.snapshot?.() ?? {};
          const metricsPayload = {};
          for (const [apiKey, wireKey] of Object.entries(METRICS_WIRE_KEY)) {
            const v = snapshot[apiKey];
            if (v !== undefined) metricsPayload[wireKey] = v;
          }
          if (snapshot.custom && typeof snapshot.custom === 'object') {
            Object.assign(metricsPayload, snapshot.custom);
          }
          if (metricsPayload._app_version === undefined && cfg.appVersion !== undefined) {
            metricsPayload._app_version = String(cfg.appVersion);
          }
          if (typeof cfg.ua === 'string' && cfg.ua && metricsPayload._ua === undefined) metricsPayload._ua = cfg.ua;
          if (Object.keys(metricsPayload).length > 0) {
            params.metrics = JSON.stringify(metricsPayload);
          }
        } else if (typeof cfg.ua === 'string' && cfg.ua) {
          params.metrics = JSON.stringify({ _ua: cfg.ua });
        }
        const tNumeric = DEVICE_ID_TYPE_TO_NUMERIC[client.deviceIdType];
        if (tNumeric !== undefined) params.t = tNumeric;
        // a request carries one of the two lists, so the keys to leave out are taken off the keys to fetch
        const omit = Array.isArray(args.omit_keys) ? args.omit_keys : [];
        if (Array.isArray(args.keys) && args.keys.length) params.keys = JSON.stringify(args.keys.filter((key) => omit.indexOf(key) === -1));
        else if (omit.length) params.omit_keys = JSON.stringify(omit);
        return params;
      };

      /**
       * Run one download and report it to the callbacks. Never rejects.
       * @param {{ keys?: string[], omit_keys?: string[], signal?: AbortSignal }} args
       * @param {RCDownloadCallback} [callback]
       * @returns {Promise<RCDownloadOutcome>}
       */
      const download = async (args, callback) => {
        const params = buildParams(args);
        const fullValueUpdate = params.keys === undefined && params.omit_keys === undefined;
        const done = (requestResult, error, downloadedValues = {}) => {
          const outcome = { requestResult, error, fullValueUpdate, downloadedValues };
          notify(outcome, callback);
          return outcome;
        };
        if (params.keys === '[]') {
          ctx.logger.warn('fetchRemoteConfig, every key to fetch is also a key to leave out; nothing is fetched');
          return done(RequestResult.Success, null);
        }
        const gate = gated();
        if (gate) {
          ctx.logger.verbose(`fetchRemoteConfig, blocked by ${gate} gate; not fetching`);
          return done(RequestResult.Error, `remote-config: blocked by ${gate} gate`);
        }
        const deviceIdAtStart = client.deviceId;
        const appKeyAtStart = client.appKey;
        let result;
        try {
          result = await ctx.direct.send({
            path: '/o/sdk',
            payload: params,
            functionName: 'fetch_remote_config_explicit',
            consentFeature: 'remote-config',
            ...(args.signal ? { signal: args.signal } : {}),
          });
        } catch (e) {
          ctx.logger.debug(`fetchRemoteConfig, request failed:[${e}]`);
          return done(RequestResult.NetworkIssue, `remote-config: the request failed:[${e}]`);
        }
        if (result && result.blocked) return done(RequestResult.Error, `remote-config: blocked by ${result.blocked} gate`);
        if (result && result.blockedByNetworkingGate) return done(RequestResult.Error, 'remote-config: networking is turned off by the server');
        if (result && result.blockedByTrackingGate) return done(RequestResult.Error, 'remote-config: tracking is blocked for this visitor');
        if (!result || !result.status) {
          ctx.logger.debug(`fetchRemoteConfig, the server could not be reached:[${result && result.error}]`);
          return done(RequestResult.NetworkIssue, `remote-config: the server could not be reached${result && result.error ? `:[${result.error}]` : ''}`);
        }
        if (!(result.status >= 200 && result.status < 300)) {
          ctx.logger.debug(`fetchRemoteConfig, request failed status:[${result.status}]`);
          return done(RequestResult.Error, `remote-config: fetch failed status=${result.status}`);
        }
        let parsed;
        try { parsed = JSON.parse(result.body); }
        catch (e) {
          ctx.logger.debug(`fetchRemoteConfig, had an issue while parsing the response:[${e}]`);
          return done(RequestResult.Error, 'remote-config: response was not valid JSON');
        }
        if (!isPlainObject(parsed)) {
          ctx.logger.debug('fetchRemoteConfig, response was not a JSON object');
          return done(RequestResult.Error, 'remote-config: response was not a JSON object');
        }
        if (client.deviceId !== deviceIdAtStart) {
          ctx.logger.debug('fetchRemoteConfig, the device ID changed during the download; the answer is discarded');
          return done(RequestResult.Error, 'remote-config: the device ID changed during the download');
        }
        if (client.appKey !== appKeyAtStart) {
          ctx.logger.debug('fetchRemoteConfig, the app key changed during the download; the answer is discarded');
          return done(RequestResult.Error, 'remote-config: the app key changed during the download');
        }
        const downloaded = {};
        for (const key of Object.keys(parsed)) downloaded[key] = { v: parsed[key], c: 1 };
        store = fullValueUpdate ? { ...downloaded } : { ...store, ...downloaded };
        persist();
        return done(RequestResult.Success, null, rcDataOf(downloaded));
      };

      const api = {
        /**
         * Download values and resolve with all stored values as a plain map
         * (the legacy fetch_remote_config contract), also when the download
         * did not succeed; it never rejects. The callback, when given, and
         * the registered download callbacks get the result of the download.
         * @param {{ keys?: string[], omit_keys?: string[], signal?: AbortSignal }} [args]
         * @param {RCDownloadCallback} [callback]
         * @returns {Promise<Record<string, any>>}
         */
        async fetch(args = {}, callback) {
          const options = args && typeof args === 'object' ? args : {};
          ctx.logger.info(`fetchRemoteConfig, fetching remote config keys:[${options.keys ?? '(all)'}], omit_keys:[${options.omit_keys ?? '(none)'}]`);
          const outcome = await download(options, callbackOf('fetch', callback));
          if (outcome.requestResult !== RequestResult.Success) ctx.logger.debug(`fetchRemoteConfig, the download did not succeed:[${outcome.error}]`);
          return plainValues();
        },

        /**
         * Download all values. They replace every stored value.
         * @param {RCDownloadCallback} [callback]
         * @returns {Promise<RCDownloadOutcome>} never rejects
         */
        downloadAllKeys(callback) {
          ctx.logger.info('downloadAllKeys, downloading all keys');
          return download({}, callbackOf('downloadAllKeys', callback));
        },

        /**
         * Download only the named keys. Invalid items are ignored with a
         * warning; with no valid key left, all keys are downloaded.
         * @param {string[]} keys
         * @param {RCDownloadCallback} [callback]
         * @returns {Promise<RCDownloadOutcome>} never rejects
         */
        downloadSpecificKeys(keys, callback) {
          ctx.logger.info(`downloadSpecificKeys, downloading specific keys:[${Array.isArray(keys) ? keys.join(', ') : keys}]`);
          const valid = validKeys('downloadSpecificKeys', keys);
          if (!valid.length) ctx.logger.info('downloadSpecificKeys, no valid key given; downloading all keys');
          return download(valid.length ? { keys: valid } : {}, callbackOf('downloadSpecificKeys', callback));
        },

        /**
         * Download all keys except the listed ones. Invalid items are ignored
         * with a warning; with no valid key left, all keys are downloaded.
         * @param {string[]} omit
         * @param {RCDownloadCallback} [callback]
         * @returns {Promise<RCDownloadOutcome>} never rejects
         */
        downloadOmittingKeys(omit, callback) {
          ctx.logger.info(`downloadOmittingKeys, downloading all keys except:[${Array.isArray(omit) ? omit.join(', ') : omit}]`);
          const valid = validKeys('downloadOmittingKeys', omit);
          if (!valid.length) ctx.logger.info('downloadOmittingKeys, no valid key given; downloading all keys');
          return download(valid.length ? { omit_keys: valid } : {}, callbackOf('downloadOmittingKeys', callback));
        },

        /**
         * Add a callback that hears every download, the automatic ones
         * included.
         * @param {RCDownloadCallback} cb
         * @returns {() => void} removes the callback again
         */
        registerDownloadCallback(cb) {
          ctx.logger.info('registerDownloadCallback, registering a remote-config download callback');
          if (typeof cb !== 'function') {
            ctx.logger.warn('registerDownloadCallback, callback must be a function');
            return () => {};
          }
          callbacks.add(cb);
          return () => callbacks.delete(cb);
        },

        /**
         * Remove a callback added with registerDownloadCallback.
         * @param {RCDownloadCallback} cb
         */
        removeDownloadCallback(cb) {
          ctx.logger.info('removeDownloadCallback, removing a remote-config download callback');
          if (!callbacks.delete(cb)) ctx.logger.warn('removeDownloadCallback, the callback was not registered');
        },

        /**
         * The stored value of a key. A key that is not stored gives a null
         * value of the current user.
         * @param {string} key
         * @returns {RCData}
         */
        getValue(key) {
          const entry = typeof key === 'string' ? store[key] : undefined;
          return entry ? toRCData(entry) : { value: null, isCurrentUsersData: true };
        },

        /**
         * All stored values, cached ones included.
         * @returns {Record<string, RCData>}
         */
        getValues() { return rcDataOf(store); },

        /**
         * The plain stored value of a key (legacy get_remote_config).
         * @param {string} key
         * @returns {any} undefined when the key is not stored
         */
        get(key) { return typeof key === 'string' && store[key] ? store[key].v : undefined; },

        /**
         * All stored values as a plain map (legacy get_remote_config).
         * @returns {Record<string, any>}
         */
        getAll() { return plainValues(); },

        /** Delete every stored value, cached ones included. */
        async clear() {
          ctx.logger.info('clearStoredValues, clearing stored remote-config values');
          store = {};
          await ctx.storage.remove(storageKey(storageAppKey));
        },

        /** Delete every stored value, cached ones included. */
        clearAll() { return api.clear(); },
      };

      const shouldAutoFetch = typeof opts.autoFetchGate === 'function' ? opts.autoFetchGate : () => triggersEnabled;
      let fetchesAfterMerge = false;
      const fireAutoFetch = () => { download({}, typeof opts.onAutomaticDownload === 'function' ? opts.onAutomaticDownload : undefined); };
      ctx.onDeviceIdChanged(({ before, after, merge }) => {
        // Init adopting the stored ID over the start-up one keeps the same user.
        if (!initDone && merge === undefined && before !== TEMPORARY_ID_VALUE && after !== TEMPORARY_ID_VALUE) return;
        releaseValues();
        if (client.deviceId === TEMPORARY_ID_VALUE) return;
        if (!shouldAutoFetch(client)) return;
        if (merge === true) fetchesAfterMerge = true;
        else fireAutoFetch();
      });
      ctx.bus.on(BusEvent.MERGE_SENT, () => {
        if (!fetchesAfterMerge) return;
        fetchesAfterMerge = false;
        if (destroyed || client.deviceId === TEMPORARY_ID_VALUE) return;
        fireAutoFetch();
      });
      ctx.onDestroy(() => { destroyed = true; });
      ctx.onHalt(() => { callbacks.clear(); });

      client.ready.then(() => {
        initDone = true;
        if (destroyed || !triggersEnabled) return;
        if (client.deviceId === TEMPORARY_ID_VALUE) return;
        fireAutoFetch();
      }).catch(() => { /* ready chain failure already logged by core */ });

      let hadRcConsent = ctx.consent.has('remote-config');
      ctx.onConsentChanged(() => {
        const nowHas = ctx.consent.has('remote-config');
        const justGranted = nowHas && !hadRcConsent;
        hadRcConsent = nowHas;
        if (destroyed || !shouldAutoFetch(client) || !initDone || !justGranted) return;
        if (client.deviceId === TEMPORARY_ID_VALUE) return;
        fireAutoFetch();
      });

      ctx.bus.on(BusEvent.SERVER_URL_CHANGED, () => {
        if (destroyed || !shouldAutoFetch(client) || !initDone) return;
        if (client.deviceId === TEMPORARY_ID_VALUE) return;
        fireAutoFetch();
      });

      ctx.bus.on(BusEvent.APP_KEY_CHANGED, () => {
        if (destroyed) return;
        releaseValues();
        if (!shouldAutoFetch(client) || !initDone || client.deviceId === TEMPORARY_ID_VALUE) return;
        fireAutoFetch();
      });

      ctx.bus.on(BusEvent.AB_VARIANT_ENROLLED, () => {
        if (destroyed) return;
        releaseValues();
        if (!shouldAutoFetch(client) || client.deviceId === TEMPORARY_ID_VALUE) return;
        fireAutoFetch();
      });

      return api;
    },
  };
}
