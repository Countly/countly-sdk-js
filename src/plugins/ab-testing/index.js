/**
 * A/B testing plugin.
 *
 * Wire format (SDK Development Guide § A/B Testing):
 *   - enrollIntoABTestsForKeys → queued request to /o/sdk, method=ab&keys=[...]
 *   - exitABTestsForKeys       → queued request to /i, method=ab_opt_out[&keys=[...]]
 *     (without keys the user leaves every test)
 *   - downloadVariantInformation → immediate request to /o/sdk, method=ab_fetch_variants
 *   - getAllExperimentInfo     → immediate request to /o/sdk, method=ab_fetch_experiments
 *   - enrollIntoVariant        → immediate request to /i, method=ab_enroll_variant
 *                                &key=...&variant=...
 *
 * Enrolling and exiting go through the request queue so that they survive an
 * offline period; the downloads and the variant enrollment are immediate
 * requests whose answer the caller awaits.
 *
 * Every call is omitted in offline mode. Consent bucket is `remote-config`.
 */

import { BusEvent } from '../../core/constants.js';
import { RequestResult } from '../remote-config/index.js';

const isNonEmptyString = (s) => typeof s === 'string' && s.length > 0;

/**
 * @param {object} [opts] reserved for future use
 */
export function abTesting(opts = {}) {
  void opts;
  return {
    name: /** @type {const} */ ('ab-testing'),
    requires: ['remote-config'],
    consentFeatures: ['remote-config'],
    install(client, ctx) {
      if (!ctx.requiresMet) {
        const stub = (m) => () => ctx.logger.warn(`${m}, 'remote-config' plugin is not registered; call ignored.`);
        return {
          enrollIntoABTestsForKeys: stub('enrollIntoABTestsForKeys'),
          exitABTestsForKeys:       stub('exitABTestsForKeys'),
          getAllExperimentInfo:     stub('getAllExperimentInfo'),
          downloadVariantInformation: stub('downloadVariantInformation'),
          getAllVariants:           stub('getAllVariants'),
          getVariantsForKey:        stub('getVariantsForKey'),
          enrollIntoVariant:        stub('enrollIntoVariant'),
          getValueAndEnroll:        stub('getValueAndEnroll'),
          getAllValuesAndEnroll:    stub('getAllValuesAndEnroll'),
        };
      }
      let variants = {};

      const requestCtx = {
        deviceId: () => client.deviceId,
        serverLimits: () => ({
          maxKeyLength:          ctx.behaviorSettings.get('lkl'),
          maxValueSize:          ctx.behaviorSettings.get('lvs'),
          maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
        }),
      };

      const gated = (spec) => ctx.direct.gate({ consentFeature: 'remote-config', ...spec });

      const commonParams = () => ctx.direct.base();

      const validKeys = (fn, keys) => {
        if (!Array.isArray(keys)) return [];
        const out = [];
        for (const k of keys) {
          if (isNonEmptyString(k)) out.push(k);
          else { ctx.logger.warn(`${fn}, ignoring an invalid key:[${k}]`); ctx.logger.code('w700'); }
        }
        return out;
      };

      /**
       * Send an immediate request of the A/B feature and parse its answer.
       * Never throws: a gate, a failed send, a non-2xx status or an answer
       * that is not JSON come back as a result with an error text.
       * @param {string} path
       * @param {Record<string, any>} payload
       * @param {string} functionName
       * @returns {Promise<{ value: any, requestResult: string, error: string|null }>}
       */
      const directRequest = async (path, payload, functionName) => {
        let result;
        try {
          result = await ctx.direct.send({
            path, payload, functionName,
            consentFeature: 'remote-config', requireTracking: true,
          });
        } catch (e) {
          ctx.logger.debug(`${functionName}, the request failed:[${e}]`);
          return { value: null, requestResult: RequestResult.NetworkIssue, error: `ab-testing: the request failed:[${e}]` };
        }
        if (result && result.blocked) {
          ctx.logger.warn(`${functionName}, blocked by ${result.blocked} gate`);
          return { value: null, requestResult: RequestResult.Error, error: `ab-testing: blocked by ${result.blocked} gate` };
        }
        if (!result || !result.status) {
          ctx.logger.debug(`${functionName}, the server could not be reached:[${result && result.error}]`);
          return { value: null, requestResult: RequestResult.NetworkIssue, error: 'ab-testing: the server could not be reached' };
        }
        if (!(result.status >= 200 && result.status < 300)) {
          ctx.logger.debug(`${functionName}, request failed status:[${result.status}]`);
          return { value: null, requestResult: RequestResult.Error, error: `ab-testing: request failed status=${result.status}` };
        }
        try { return { value: JSON.parse(result.body), requestResult: RequestResult.Success, error: null }; }
        catch (e) {
          ctx.logger.debug(`${functionName}, had an issue while parsing the response:[${e}]`);
          return { value: null, requestResult: RequestResult.Error, error: 'ab-testing: response was not valid JSON' };
        }
      };

      /**
       * Call a method's callback, when one was given, with the result of the
       * call (guide RCVariantCallback), without letting it break the SDK.
       * @param {string} fn - the public method, for the log line
       * @param {Function|undefined} callback
       * @param {string} requestResult
       * @param {string|null} error
       */
      const answer = (fn, callback, requestResult, error) => {
        if (typeof callback !== 'function') return;
        try { callback(requestResult, error); }
        catch (e) { ctx.logger.error(`${fn}, the callback threw:[${e}]`); }
      };

      const queueRequest = (fn, path, fields) => {
        const gate = gated();
        if (gate) {
          ctx.logger.warn(`${fn}, blocked by ${gate} gate`);
          return;
        }
        const envelope = ctx.request.build(fields, requestCtx);
        envelope.url = path;
        ctx.queue.push(envelope);
      };

      const api = {
        /**
         * Enroll the current user into the A/B tests of the given keys. The
         * request is queued, so it is sent even after an offline period.
         * @param {string[]} keys
         */
        enrollIntoABTestsForKeys(keys) {
          ctx.logger.info(`enrollIntoABTestsForKeys, enrolling into A/B tests for keys:[${Array.isArray(keys) ? keys.join(', ') : keys}]`);
          const valid = validKeys('enrollIntoABTestsForKeys', keys);
          if (valid.length === 0) {
            ctx.logger.warn('enrollIntoABTestsForKeys, no valid key given; call ignored');
            return;
          }
          queueRequest('enrollIntoABTestsForKeys', '/o/sdk', { method: 'ab', keys: JSON.stringify(valid) });
        },

        /**
         * Remove the user from the A/B tests of the given keys, or from every
         * test when no key or an empty list is given. When keys are given but
         * none of them is valid, the call is ignored with a warning, so that a
         * mistake does not take the user out of every test. The request is
         * queued.
         * @param {string[]} [keys]
         */
        exitABTestsForKeys(keys) {
          const given = keys !== null && keys !== undefined && !(Array.isArray(keys) && keys.length === 0);
          ctx.logger.info(`exitABTestsForKeys, exiting A/B tests for keys:[${given ? String(keys) : 'all'}]`);
          if (given && !Array.isArray(keys)) {
            ctx.logger.warn(`exitABTestsForKeys, no valid key is given, the call is ignored: the keys must be a list of strings:[${String(keys)}]`);
            ctx.logger.code('w700');
            return;
          }
          const valid = validKeys('exitABTestsForKeys', keys);
          if (given && !valid.length) {
            ctx.logger.warn('exitABTestsForKeys, no valid key is given, the call is ignored');
            return;
          }
          const fields = { method: 'ab_opt_out' };
          if (valid.length) fields.keys = JSON.stringify(valid);
          queueRequest('exitABTestsForKeys', '/i', fields);
        },

        /**
         * Download all experiment information from the server. Resolves with
         * the experiments by ID, an empty map when the call could not be made
         * or failed; it never rejects. The callback, when given, gets the
         * result of the call and the error text.
         * @param {(requestResult: 'Success'|'NetworkIssue'|'Error', error: string|null) => void} [callback]
         * @returns {Promise<Map<string, { name?: string, description?: string, currentVariant?: string, variants?: Record<string, any> }>>}
         */
        async getAllExperimentInfo(callback) {
          ctx.logger.info('getAllExperimentInfo, fetching all experiment info');
          const out = new Map();
          const gate = gated({ requireTracking: true });
          if (gate) {
            ctx.logger.debug(`getAllExperimentInfo, blocked by ${gate} gate; the call is ignored`);
            answer('getAllExperimentInfo', callback, RequestResult.Error, `ab-testing: blocked by ${gate} gate`);
            return out;
          }
          const { value, requestResult, error } = await directRequest('/o/sdk', {
            method: 'ab_fetch_experiments',
            ...commonParams(),
          }, 'getAllExperimentInfo');
          if (Array.isArray(value)) {
            for (const exp of value) {
              if (exp && exp.id) out.set(exp.id, exp);
            }
          }
          answer('getAllExperimentInfo', callback, requestResult, error);
          return out;
        },

        /**
         * Download the variants of every running A/B test. The downloaded
         * variant names replace the stored ones. Resolves with the stored
         * variants, unchanged when the call could not be made or failed; it
         * never rejects. The callback, when given, gets the result of the
         * call and the error text (guide RCVariantCallback).
         * @param {(requestResult: 'Success'|'NetworkIssue'|'Error', error: string|null) => void} [callback]
         * @returns {Promise<Record<string, string[]>>} the stored variants
         */
        async downloadVariantInformation(callback) {
          ctx.logger.info('downloadVariantInformation, downloading the variants of all A/B tests');
          const gate = gated({ requireTracking: true });
          if (gate) {
            ctx.logger.debug(`downloadVariantInformation, blocked by ${gate} gate; the call is ignored`);
            answer('downloadVariantInformation', callback, RequestResult.Error, `ab-testing: blocked by ${gate} gate`);
            return api.getAllVariants();
          }
          const { value, requestResult, error } = await directRequest('/o/sdk', {
            method: 'ab_fetch_variants',
            ...commonParams(),
          }, 'downloadVariantInformation');
          if (!error && value && typeof value === 'object' && !Array.isArray(value)) {
            const next = {};
            for (const [key, list] of Object.entries(value)) {
              if (!Array.isArray(list)) continue;
              next[key] = list
                .map((v) => (v && typeof v === 'object' ? v.name : undefined))
                .filter(isNonEmptyString);
            }
            variants = next;
          }
          answer('downloadVariantInformation', callback, requestResult, error);
          return api.getAllVariants();
        },

        /**
         * The variants downloaded with downloadVariantInformation, by key.
         * @returns {Record<string, string[]>}
         */
        getAllVariants() {
          const out = {};
          for (const [k, v] of Object.entries(variants)) out[k] = v.slice();
          return out;
        },

        /**
         * The downloaded variant names of one key, or null when none is known.
         * @param {string} key
         * @returns {string[] | null}
         */
        getVariantsForKey(key) {
          if (!isNonEmptyString(key)) {
            ctx.logger.warn('getVariantsForKey, key must be a non-empty string');
            return null;
          }
          return Array.isArray(variants[key]) ? variants[key].slice() : null;
        },

        /**
         * Put the user into one variant of the test of a key, for testing. On
         * success the stored remote config values no longer match the user's
         * variant, so they are deleted (and downloaded again with automatic
         * triggers). Resolves with true on success and false otherwise; it
         * never rejects. The callback, when given, gets the result of the
         * call and the error text.
         * @param {string} experimentKey  the remote-config key
         * @param {string} variant        the variant name
         * @param {(requestResult: 'Success'|'NetworkIssue'|'Error', error: string|null) => void} [callback]
         * @returns {Promise<boolean>} true when the server answered {"result":"Success"}
         */
        async enrollIntoVariant(experimentKey, variant, callback) {
          ctx.logger.info(`enrollIntoVariant, enrolling into experiment:[${experimentKey}], variant:[${variant}]`);
          const done = (requestResult, error) => { answer('enrollIntoVariant', callback, requestResult, error); return requestResult === RequestResult.Success; };
          if (!isNonEmptyString(experimentKey) || !isNonEmptyString(variant)) {
            ctx.logger.warn('enrollIntoVariant, experimentKey and variant must be non-empty strings; the call is ignored');
            ctx.logger.code('w700');
            return done(RequestResult.Error, 'ab-testing: experimentKey and variant must be non-empty strings');
          }
          const gate = gated({ requireTracking: true });
          if (gate) {
            ctx.logger.debug(`enrollIntoVariant, blocked by ${gate} gate; the call is ignored`);
            return done(RequestResult.Error, `ab-testing: blocked by ${gate} gate`);
          }
          const { value, requestResult, error } = await directRequest('/i', {
            method: 'ab_enroll_variant',
            key:     experimentKey,
            variant,
            ...commonParams(),
          }, 'enrollIntoVariant');
          if (error) return done(requestResult, error);
          if (!value || value.result !== 'Success') {
            ctx.logger.debug(`enrollIntoVariant, enrollment was not successful:[${JSON.stringify(value)}]`);
            return done(RequestResult.Error, 'ab-testing: variant enrollment was not successful');
          }
          ctx.bus.emit(BusEvent.AB_VARIANT_ENROLLED, { key: experimentKey, variant });
          return done(RequestResult.Success, null);
        },

        /**
         * Return the remote-config value of `key`, like remoteConfig.getValue,
         * and, if the key is stored, enroll the user into the A/B tests of
         * that key.
         * @param {string} key
         * @returns {{ value: any, isCurrentUsersData: boolean }} a null value when the key is invalid or not stored
         */
        getValueAndEnroll(key) {
          ctx.logger.info(`getValueAndEnroll, getting value and enrolling for key:[${key}]`);
          const missing = { value: null, isCurrentUsersData: true };
          if (!isNonEmptyString(key)) {
            ctx.logger.warn('getValueAndEnroll, key must be a non-empty string');
            return missing;
          }
          if (client.remoteConfig?.get?.(key) === undefined) return client.remoteConfig?.getValue?.(key) ?? missing;
          api.enrollIntoABTestsForKeys([key]);
          return client.remoteConfig.getValue(key);
        },

        /**
         * Return every stored remote-config value, like
         * remoteConfig.getValues, and enroll the user into the A/B tests of all
         * of their keys. Nothing is enrolled when no value is stored.
         * @returns {Record<string, { value: any, isCurrentUsersData: boolean }>}
         */
        getAllValuesAndEnroll() {
          ctx.logger.info('getAllValuesAndEnroll, getting all values and enrolling for their keys');
          const values = client.remoteConfig?.getValues?.() ?? {};
          const keys = Object.keys(values);
          if (keys.length) api.enrollIntoABTestsForKeys(keys);
          return values;
        },
      };
      return api;
    },
  };
}
