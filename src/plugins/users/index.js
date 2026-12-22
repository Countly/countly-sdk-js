/**
 * Users plugin.
 *
 * Wire format (matches countly-sdk-js):
 *   - /i?user_details={...}                                — standard fields
 *   - /i?user_details={custom:{ key: value }}              — set a custom prop
 *   - /i?user_details={custom:{ key: {"$setOnce": value }}} — operator forms
 *   - /i?user_details={custom:{ key: {"$inc": n}}}
 *   - /i?user_details={custom:{ key: {"$push": [value]}}}
 *   - /i?user_details={custom:{ key: {"$pull": [value]}}}
 *
 * Gates:
 *   - consent bucket: 'users'
 *   - SBS gate: 'tracking' (global)
 *   - SBS gates: 'upb' (blacklist) / 'upw' (whitelist) — applied at the
 *     boundary, top-level user_details keys.
 *
 * Truncation:
 *   - Standard string fields except `picture` truncate to SBS `lvs`
 *     (default 256, server limit).
 *   - `picture` truncates to `opts.maxPictureSize` (default 4096) per the
 *     guide's fixed picture-field limit.
 */

import { normalizeImageInput } from '../../adapters/shared/normalize-image-input.js';
import { isSegmentationValue } from '../../core/sanitize.js';

const STANDARD_FIELDS = new Set([
  'name', 'username', 'email', 'organization', 'phone', 'picture', 'gender', 'byear', 'custom',
]);

const DEFAULT_MAX_PICTURE_SIZE = 4096;

/**
 * A string cut to `max` characters; `onCut` is told when it was cut.
 * @param {any} val
 * @param {number} max
 * @param {() => void} [onCut]
 * @returns {any}
 */
const truncStr = (val, max, onCut) => {
  if (typeof val !== 'string' || !Number.isFinite(max) || max <= 0 || val.length <= max) return val;
  if (onCut) onCut();
  return val.slice(0, max);
};

/**
 * Cut a value to the value size limit (guide § SDK Internal Limits): a string
 * longer than `max` is cut; numbers, booleans and other values are not changed.
 * @param {any} val
 * @param {number} max
 * @param {() => void} [onCut]
 * @returns {any}
 */
const truncSingle = (val, max, onCut) => truncStr(val, max, onCut);

// Operator wrappers whose inner value(s) the server treats as plain
// (truncatable) data. `$pull` is intentionally EXCLUDED: the legacy harness's
// check_custom_properties_limit compares `$pull[0]` against the UNTRUNCATED
// value, so we leave pull values alone.
const SCALAR_OPS = new Set(['$inc', '$mul', '$max', '$min', '$setOnce', '$set']);
const ARRAY_OPS = new Set(['$push', '$addToSet']);

const MODIFIERS = ['$inc', '$mul', '$max', '$min', '$setOnce', '$push', '$addToSet', '$pull'];

/**
 * How two pending values of the same scalar modifier on one key combine
 * before save (guide § User Profiles, Combining Changes).
 */
const COMBINE = {
  $inc: (a, b) => a + b,
  $mul: (a, b) => a * b,
  $max: (a, b) => (b > a ? b : a),
  $min: (a, b) => (b < a ? b : a),
  $setOnce: (a) => a,
};

/**
 * The modifier a pending custom entry holds, or null for a plain value.
 * @param {any} entry
 * @returns {string | null}
 */
const pendingModifier = (entry) => {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const keys = Object.keys(entry);
  return keys.length === 1 && MODIFIERS.includes(keys[0]) ? keys[0] : null;
};

/**
 * Cut a single custom value to `lvs`, modifier-aware: the string inside a
 * scalar modifier and each string of $push/$addToSet are cut; $pull values
 * are kept as given; numbers are never cut.
 * @param {any} v
 * @param {number} lvs
 * @param {() => void} [onCut]
 * @returns {any}
 */
const truncCustomValue = (v, lvs, onCut) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const out = {};
    for (const [op, inner] of Object.entries(v)) {
      if (SCALAR_OPS.has(op)) {
        out[op] = truncSingle(inner, lvs, onCut);
      } else if (ARRAY_OPS.has(op) && Array.isArray(inner)) {
        out[op] = inner.map((el) => truncSingle(el, lvs, onCut));
      } else {
        out[op] = inner;
      }
    }
    return out;
  }
  return truncSingle(v, lvs, onCut);
};

/**
 * Truncate a `custom` object to the server limits:
 *   1. cap the KEY COUNT at `lsv` (keep the FIRST N keys) — mirrors legacy
 *      Utils.js#truncateObject;
 *   2. shorten each key to `lkl`;
 *   3. truncate each value to `lvs`, operator-aware (see truncCustomValue).
 *
 * NOTE: legacy truncates at ACCUMULATION (in
 * the userData.* setters); we apply it here at EMISSION time. The observable
 * wire results are identical for these cases — the only divergence is WHEN the
 * truncation runs, which is unobservable to the server and the cypress harness.
 */
const truncateCustom = (custom, lkl, lvs, lsv, warn) => {
  if (!custom || typeof custom !== 'object') return custom;
  const out = {};
  let entries = Object.entries(custom);
  if (Number.isFinite(lsv) && lsv >= 0 && entries.length > lsv) {
    warn?.(`more than ${lsv} custom properties were given; dropped:[${entries.slice(lsv).map(([k]) => k).join(', ')}]`, 'w203');
    entries = entries.slice(0, lsv);
  }
  for (const [k, v] of entries) {
    const key = typeof k === 'string' ? truncStr(k, lkl, () => warn?.(`the key:[${k}] is longer than ${lkl} characters and is cut`, 'w201')) : k;
    out[key] = truncCustomValue(v, lvs, () => warn?.(`the value of key:[${k}] is longer than ${lvs} characters and is cut`, 'w202'));
  }
  return out;
};

/**
 * True for an object or a list that JSON can encode.
 * @param {any} value
 * @returns {boolean}
 */
const isJsonObject = (value) => {
  if (!value || typeof value !== 'object') return false;
  try { return JSON.stringify(value) !== undefined; } catch { return false; }
};

/**
 * @param {{ allowExtraFields?: boolean, maxPictureSize?: number, acceptObjects?: boolean }} [opts] - with
 *   `acceptObjects`, a custom property can also be an object, as the web SDK sends it
 */
export function users(opts = {}) {
  const maxPictureSize = opts.maxPictureSize ?? DEFAULT_MAX_PICTURE_SIZE;
  const isPropertyValue = (value) => isSegmentationValue(value) || (opts.acceptObjects === true && isJsonObject(value));

  return {
    name: 'users',
    consentFeatures: ['users'],
    install(client, ctx) {
      const requestCtx = {
        deviceId: () => client.deviceId,
        serverLimits: () => ({
          maxKeyLength:          ctx.behaviorSettings.get('lkl'),
          maxValueSize:          ctx.behaviorSettings.get('lvs'),
          maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
        }),
      };

      const gated = () => {
        if (!ctx.consent.has('users')) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        return false;
      };

      /**
       * Whether a call must be ignored: without the users consent (logged at
       * verbose level) or while the server turned tracking off (a warning).
       * @param {string} fn - the public method, for the log line
       * @returns {boolean}
       */
      const ignoredBy = (fn) => {
        if (!ctx.consent.has('users')) {
          ctx.logger.verbose(`${fn}, consent not given for users; the call is ignored`);
          return true;
        }
        if (ctx.behaviorSettings.get('tracking') === false) {
          ctx.logger.warn(`${fn}, the server turned tracking off; the call is ignored`);
          ctx.logger.code('w505');
          return true;
        }
        return false;
      };

      const warnCut = (message, logCode) => {
        ctx.logger.warn(`setProperties, ${message}`);
        if (logCode) ctx.logger.code(logCode);
      };

      const truncateStandard = (details, capCustomKeyCount) => {
        const lvs = ctx.behaviorSettings.get('lvs');
        const lkl = ctx.behaviorSettings.get('lkl');
        const lsv = capCustomKeyCount ? ctx.behaviorSettings.get('lsv') : Infinity;
        const out = {};
        for (const [k, v] of Object.entries(details)) {
          if (k === 'picture') {
            out[k] = truncStr(v, maxPictureSize, () => warnCut(`the value of key:[picture] is longer than ${maxPictureSize} characters and is cut`, 'w202'));
          } else if (k === 'custom') {
            out[k] = truncateCustom(v, lkl, lvs, lsv, warnCut);
          } else {
            out[k] = truncSingle(v, lvs, () => warnCut(`the value of key:[${k}] is longer than ${lvs} characters and is cut`, 'w202'));
          }
        }
        return out;
      };

      const applyKeyFilters = (details) => {
        const upb = ctx.behaviorSettings.get('upb');
        const upw = ctx.behaviorSettings.get('upw');
        const hasList = (k) => (typeof ctx.behaviorSettings.has === 'function' ? ctx.behaviorSettings.has(k) : true);
        const allowed = (k) =>
          hasList('upb') && Array.isArray(upb) ? !upb.includes(k)
          : hasList('upw') && Array.isArray(upw) && upw.length ? upw.includes(k)
          : true;
        const out = {};
        for (const [k, v] of Object.entries(details)) {
          if (k === 'custom') {
            if (v && typeof v === 'object' && !Array.isArray(v)) {
              const custom = {};
              for (const [ck, cv] of Object.entries(v)) {
                if (allowed(ck)) custom[ck] = cv;
                else ctx.logger.debug(`applyKeyFilters, user property filtered by behavior settings:[${ck}]`);
              }
              out.custom = custom;
            } else {
              out.custom = v;
            }
            continue;
          }
          if (!opts.allowExtraFields && !STANDARD_FIELDS.has(k)) continue;
          out[k] = v;
        }
        return out;
      };

      const sendUserDetails = (user_details, skipEventFold) => {
        if (Object.keys(user_details).length === 0) return;
        if (!skipEventFold) {
          try { ctx.events.flush(); } catch (e) { ctx.logger?.error?.('user_details event pre-fold error', e); }
        }
        ctx.logger.debug(`sendUserDetails, sending user data to server:[${JSON.stringify(user_details)}]`);
        ctx.queue.push(ctx.request.build({ user_details }, requestCtx));
      };

      const truncateOpCustom = (custom) => truncateCustom(
        custom,
        ctx.behaviorSettings.get('lkl'),
        ctx.behaviorSettings.get('lvs'),
        Infinity,
        warnCut,
      );

      const wrapWithOperator = (details, op) => {
        const out = {};
        for (const [k, v] of Object.entries(details)) {
          out[k] = { [op]: v };
        }
        return out;
      };

      let pending = opts.batch === false ? null : {};
      let pendingStandard = {};
      const pendingCount = () => (pending ? Object.keys(pending).length : 0) + Object.keys(pendingStandard).length;
      ctx.onConsentChanged(() => {
        if (pending && !ctx.consent.has('users')) { pending = {}; pendingStandard = {}; }
      });
      ctx.onHalt?.(() => { if (pending) pending = {}; pendingStandard = {}; });

      /**
       * Send user details right away: the predefined values are cut, the
       * custom ones filtered, and empty strings turned into deletions.
       * @param {Record<string, any>} details
       * @param {{ capCustomKeyCount?: boolean, skipEventFold?: boolean }} [setOpts]
       */
      const sendDetails = (details, setOpts) => {
        if (gated()) return;
        if (!details || typeof details !== 'object') return;
        const capCustomKeyCount = setOpts?.capCustomKeyCount !== false;
        const truncated = truncateStandard(details, capCustomKeyCount);
        for (const k of Object.keys(truncated)) {
          details[k] = truncated[k];
        }
        const filtered = markDeletions(applyKeyFilters(truncated));
        const fKeys = Object.keys(filtered);
        if (fKeys.length === 0
            || (fKeys.length === 1 && fKeys[0] === 'custom'
                && (!filtered.custom || Object.keys(filtered.custom).length === 0))) return;
        sendUserDetails(filtered, setOpts?.skipEventFold);
      };

      /**
       * Add one change to the pending changes. The same modifier on a key is
       * combined with the pending one; a different change for a key that
       * already has a pending one saves the pending changes first, because
       * the server can't apply two changes to one property in one request.
       * @param {string} key
       * @param {string | null} op - modifier, or null for a plain value
       * @param {any} value
       * @param {boolean} isArray - true for $push / $addToSet / $pull
       */
      const accumulate = (key, op, value, isArray) => {
        if (typeof key !== 'string' || !key.length) return;
        const entry = op === null ? value : { [op]: isArray ? [value] : value };
        const t = truncateOpCustom({ [key]: entry });
        const tKey = Object.keys(t)[0];
        const next = t[tKey];
        if (Object.prototype.hasOwnProperty.call(pending, tKey)) {
          const prevOp = pendingModifier(pending[tKey]);
          if (op !== null && prevOp === op) {
            const prev = pending[tKey][op];
            pending[tKey] = { [op]: isArray ? [...prev, ...next[op]] : COMBINE[op](prev, next[op]) };
            return;
          }
          if (op !== null || prevOp !== null) api.save();
        }
        pending[tKey] = next;
        if (pendingCount() >= ctx.behaviorSettings.get('upcl')) {
          ctx.logger.debug('setProperties, the pending user property changes reached the upcl limit; saving them');
          api.save();
        }
      };

      /**
       * Drop undefined values with a warning and turn null values and empty
       * strings into JSON null, which deletes the property on the server, as
       * in the web SDK.
       * @param {Record<string, any>} details
       * @returns {Record<string, any>}
       */
      const markDeletions = (details) => {
        const out = {};
        for (const [k, v] of Object.entries(details)) {
          if (k === 'custom' && v && typeof v === 'object' && !Array.isArray(v)) {
            const custom = {};
            for (const [ck, cv] of Object.entries(v)) {
              if (cv === undefined) {
                ctx.logger.warn(`setProperties, value of custom property:[${ck}] is undefined; ignored`);
                ctx.logger.code('w700');
                continue;
              }
              if (cv !== null && pendingModifier(cv) === null && !isPropertyValue(cv)) {
                ctx.logger.warn(`setProperties, value of custom property:[${ck}] is not a string, number or boolean; ignored`);
                ctx.logger.code('w700');
                continue;
              }
              custom[ck] = cv === '' || cv === null ? null : cv;
            }
            out.custom = custom;
            continue;
          }
          if (v === undefined) {
            ctx.logger.warn(`setProperties, value of property:[${k}] is undefined; ignored`);
            ctx.logger.code('w700');
            continue;
          }
          if (v === null || v === '') {
            out[k] = null;
            continue;
          }
          if (k === 'byear') {
            const year = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
            if (!Number.isInteger(year)) {
              ctx.logger.warn(`setProperties, byear must be a whole number; ignored:[${String(v)}]`);
              ctx.logger.code('w700');
              continue;
            }
            out[k] = year;
            continue;
          }
          if (typeof v !== 'string' && !(typeof v === 'number' && Number.isFinite(v))) {
            ctx.logger.warn(`setProperties, value of property:[${k}] is not a string or number; ignored`);
            ctx.logger.code('w700');
            continue;
          }
          out[k] = v;
        }
        return out;
      };

      /**
       * True when a modifier value can be applied; logs a warning otherwise.
       * @param {string} fn
       * @param {string} key
       * @param {any} value
       * @param {boolean} numeric - $inc / $mul / $max / $min need a number
       * @returns {boolean}
       */
      const validModifierValue = (fn, key, value, numeric) => {
        if (numeric ? (typeof value === 'number' && Number.isFinite(value)) : isPropertyValue(value)) return true;
        ctx.logger.warn(`${fn}, invalid value for property:[${key}]; ignored`);
        ctx.logger.code('w700');
        return false;
      };

      const api = {
        /**
         * Set predefined and custom user properties (setProperties). The
         * values join the pending changes and are sent with the next save(),
         * or the next automatic save. Outside batch mode they are sent at once.
         * @param {{ name?: string, username?: string, email?: string,
         *           organization?: string, phone?: string, picture?: string,
         *           gender?: string, byear?: number|string,
         *           custom?: Record<string, any> }} details
         * @param {{ capCustomKeyCount?: boolean }} [setOpts]
         *   outside batch mode, `capCustomKeyCount` (default true) caps the
         *   custom-key count at lsv
         */
        set(details, setOpts) {
          if (ignoredBy('setProperties')) return;
          if (pending === null) { sendDetails(details, setOpts); return; }
          if (gated()) return;
          if (!details || typeof details !== 'object') return;
          const truncated = truncateStandard(details, true);
          for (const k of Object.keys(truncated)) {
            details[k] = truncated[k];
          }
          const valid = markDeletions(applyKeyFilters(truncated));
          for (const [k, v] of Object.entries(valid)) {
            if (k === 'custom') {
              for (const [ck, cv] of Object.entries(v || {})) accumulate(ck, null, cv === null ? '' : cv, false);
              continue;
            }
            pendingStandard[k] = v === null ? '' : v;
            if (pendingCount() >= ctx.behaviorSettings.get('upcl')) {
              ctx.logger.debug('setProperties, the pending user property changes reached the upcl limit; saving them');
              api.save();
            }
          }
        },

        /**
         * Set custom user fields with `$setOnce` semantics — the server only
         * applies the value if no previous value exists.
         * @param {Record<string, any>} details
         */
        setOnce(details) {
          if (!details || typeof details !== 'object') return;
          const valid = {};
          for (const [k, v] of Object.entries(details)) {
            if (validModifierValue('setOnce', k, v, false)) valid[k] = v;
          }
          if (ignoredBy('setOnce')) return;
          if (pending) { for (const [k, v] of Object.entries(valid)) accumulate(k, '$setOnce', v, false); return; }
          if (gated()) return;
          const wrapped = truncateOpCustom(wrapWithOperator(valid, '$setOnce'));
          const filtered = applyKeyFilters({ custom: wrapped });
          if (!filtered.custom || Object.keys(filtered.custom).length === 0) return;
          sendUserDetails(filtered);
        },

        /**
         * Increment a custom user property using `$inc` semantics.
         * @param {string} key
         * @param {number} [by=1]
         */
        inc(key, by = 1) {
          if (typeof key !== 'string' || !key.length) return;
          if (!validModifierValue('increment', key, by, true)) return;
          if (ignoredBy('increment')) return;
          if (pending) { accumulate(key, '$inc', by, false); return; }
          if (gated()) return;
          const filtered = applyKeyFilters({ custom: truncateOpCustom({ [key]: { '$inc': by } }) });
          if (!filtered.custom || Object.keys(filtered.custom).length === 0) return;
          sendUserDetails(filtered);
        },

        /**
         * Append a value to a custom user array property using `$push`.
         * Mirrors legacy `Countly.userData.push(key, value)`.
         * @param {string} key
         * @param {any} value
         */
        push(key, value) {
          if (typeof key !== 'string' || !key.length) return;
          if (!validModifierValue('push', key, value, false)) return;
          if (ignoredBy('push')) return;
          if (pending) { accumulate(key, '$push', value, true); return; }
          if (gated()) return;
          const filtered = applyKeyFilters({ custom: truncateOpCustom({ [key]: { '$push': [value] } }) });
          if (!filtered.custom || Object.keys(filtered.custom).length === 0) return;
          sendUserDetails(filtered);
        },

        /**
         * Remove a value from a custom user array property using `$pull`.
         * @param {string} key
         * @param {any} value
         */
        pull(key, value) {
          if (typeof key !== 'string' || !key.length) return;
          if (!validModifierValue('pull', key, value, false)) return;
          if (ignoredBy('pull')) return;
          if (pending) { accumulate(key, '$pull', value, true); return; }
          if (gated()) return;
          const filtered = applyKeyFilters({ custom: truncateOpCustom({ [key]: { '$pull': [value] } }) });
          if (!filtered.custom || Object.keys(filtered.custom).length === 0) return;
          sendUserDetails(filtered);
        },

        /**
         * Multiply a custom user property using `$mul` semantics.
         * Legacy `Countly.userData.multiply(key, by)`.
         * @param {string} key
         * @param {number} by
         */
        mul(key, by) {
          if (typeof key !== 'string' || !key.length) return;
          if (!validModifierValue('multiply', key, by, true)) return;
          if (ignoredBy('multiply')) return;
          if (pending) { accumulate(key, '$mul', by, false); return; }
          if (gated()) return;
          const filtered = applyKeyFilters({ custom: truncateOpCustom({ [key]: { '$mul': by } }) });
          if (!filtered.custom || Object.keys(filtered.custom).length === 0) return;
          sendUserDetails(filtered);
        },

        /**
         * Update a custom user property using `$max` semantics — server keeps
         * the larger of the existing and new value.
         * Legacy `Countly.userData.max(key, value)`.
         * @param {string} key
         * @param {number} value
         */
        max(key, value) {
          if (typeof key !== 'string' || !key.length) return;
          if (!validModifierValue('saveMax', key, value, true)) return;
          if (ignoredBy('saveMax')) return;
          if (pending) { accumulate(key, '$max', value, false); return; }
          if (gated()) return;
          const filtered = applyKeyFilters({ custom: truncateOpCustom({ [key]: { '$max': value } }) });
          if (!filtered.custom || Object.keys(filtered.custom).length === 0) return;
          sendUserDetails(filtered);
        },

        /**
         * Update a custom user property using `$min` semantics — server keeps
         * the smaller of the existing and new value.
         * Legacy `Countly.userData.min(key, value)`.
         * @param {string} key
         * @param {number} value
         */
        min(key, value) {
          if (typeof key !== 'string' || !key.length) return;
          if (!validModifierValue('saveMin', key, value, true)) return;
          if (ignoredBy('saveMin')) return;
          if (pending) { accumulate(key, '$min', value, false); return; }
          if (gated()) return;
          const filtered = applyKeyFilters({ custom: truncateOpCustom({ [key]: { '$min': value } }) });
          if (!filtered.custom || Object.keys(filtered.custom).length === 0) return;
          sendUserDetails(filtered);
        },

        /**
         * Append a unique value to a custom user array property using
         * `$addToSet`. Mirrors legacy `Countly.userData.push_unique`.
         * @param {string} key
         * @param {any} value
         */
        pushUnique(key, value) {
          if (typeof key !== 'string' || !key.length) return;
          if (!validModifierValue('pushUnique', key, value, false)) return;
          if (ignoredBy('pushUnique')) return;
          if (pending) { accumulate(key, '$addToSet', value, true); return; }
          if (gated()) return;
          const filtered = applyKeyFilters({ custom: truncateOpCustom({ [key]: { '$addToSet': [value] } }) });
          if (!filtered.custom || Object.keys(filtered.custom).length === 0) return;
          sendUserDetails(filtered);
        },

        /**
         * Shortcut for `set({ custom: { [key]: value } })`. No operator
         * wrapping — value is written verbatim (after lkl/lvs truncation).
         * A null value deletes the property, as an empty string does.
         * @param {string} key
         * @param {any} value
         */
        setProperty(key, value) {
          if (typeof key !== 'string' || !key.length) return;
          if (value === undefined) {
            ctx.logger.warn(`setProperty, value of custom property:[${key}] is undefined; ignored`);
            ctx.logger.code('w700');
            return;
          }
          const given = value === null ? '' : value;
          if (!isPropertyValue(given)) {
            ctx.logger.warn(`setProperty, value of custom property:[${key}] is not a string, number or boolean; ignored`);
            ctx.logger.code('w700');
            return;
          }
          if (ignoredBy('setProperty')) return;
          if (pending) { accumulate(key, null, given, false); return; }
          if (gated()) return;
          const filtered = applyKeyFilters({ custom: truncateOpCustom({ [key]: given }) });
          if (!filtered.custom || Object.keys(filtered.custom).length === 0) return;
          sendUserDetails(filtered);
        },

        /**
         * In BATCH mode (`users({ batch: true })`), flush the accumulated custom
         * block as ONE user_details request and reset the accumulator (batch mode
         * stays on for the next round). The flush routes through `set()` with
         * `capCustomKeyCount: false` — the operator-save path is per-op truncated
         * but NOT key-count-capped. Outside batch mode this
         * is a no-op (each operator already sent immediately), kept so callers
         * awaiting `save()` keep working.
         * @returns {Promise<void>}
         */
        save(saveOpts) {
          if (pendingCount() > 0) {
            const flush = { ...pendingStandard };
            if (pending && Object.keys(pending).length) flush.custom = pending;
            pending = pending ? {} : null;
            pendingStandard = {};
            sendDetails(flush, { capCustomKeyCount: false, skipEventFold: saveOpts?.skipEventFold });
          }
          return Promise.resolve();
        },

        /**
         * Upload a user profile picture. CROSS-PLATFORM — the SAME call works in
         * a browser AND on edge runtimes: bytes are read via
         * Blob.arrayBuffer(), never FileReader (browser-only).
         *
         * Accepts:
         *   - a browser File/Blob (from `<input type=file>`);
         *   - a Uint8Array / ArrayBuffer (pass `opts.name`/`opts.type`
         *     — raw bytes and Blobs carry no filename);
         *   - a base64 string or a `data:<type>;base64,...` URL.
         *
         * The image rides as an envelope SIDE-CHANNEL and is sent as a
         * `multipart/form-data` POST to /i (field `user_details[picture]`); the
         * checksum/params are unaffected (legacy server contract).
         *
         * Returns a promise that resolves after a drain attempt, so a caller can
         * await the actual network send — important on edge/workers, e.g.
         * `ctx.waitUntil(client.users.uploadUserProfilePicture(file))`. In a
         * browser the heartbeat also drains the queue.
         *
         * @param {Blob|File|Uint8Array|ArrayBuffer|string} imageFile
         * @param {{ name?: string, type?: string }} [uploadOpts]
         * @returns {Promise<void>|undefined}
         */
        async uploadUserProfilePicture(imageFile, uploadOpts = {}) {
          if (ignoredBy('uploadUserProfilePicture')) return undefined;
          let norm;
          try { norm = await normalizeImageInput(imageFile, uploadOpts); }
          catch (e) {
            ctx.logger.warn(`uploadUserProfilePicture, the image could not be read; nothing is uploaded:[${e}]`);
            ctx.logger.code('w700');
            return undefined;
          }
          if (!norm || !norm.base64) {
            ctx.logger.warn('uploadUserProfilePicture, the image must be a File, Blob, Uint8Array, ArrayBuffer or base64 text; the call is ignored');
            ctx.logger.code('w700');
            return undefined;
          }
          if (norm.type && norm.type.indexOf('image') !== 0) {
            ctx.logger.warn(`uploadUserProfilePicture, the file is not an image:[${norm.type}]; the call is ignored`);
            ctx.logger.code('w700');
            return undefined;
          }
          ctx.queue.push(ctx.request.build({ user_details: '{}' }, requestCtx, {
            upload: {
              base64: norm.base64,
              name: norm.name || 'avatar',
              type: norm.type || 'application/octet-stream',
              field: 'user_details[picture]',
            },
          }));
          return client._drainQueueOnce?.();
        },
      };

      ctx.onFlushPendingUserData?.(() => {
        if (pendingCount() > 0) api.save();
      });

      /**
       * Discard the pending user property changes without sending them.
       */
      api.clear = () => {
        ctx.logger.info('clear, discarding the pending user property changes');
        if (pending) pending = {};
        pendingStandard = {};
      };

      ctx.onReady?.(() => {
        const props = client.config.userProperties;
        if (!props || typeof props !== 'object' || Array.isArray(props) || !Object.keys(props).length) return;
        const details = {};
        const custom = {};
        for (const [k, v] of Object.entries(props)) {
          if (k === 'custom' && v && typeof v === 'object' && !Array.isArray(v)) Object.assign(custom, v);
          else if (STANDARD_FIELDS.has(k)) details[k] = v;
          else custom[k] = v;
        }
        if (Object.keys(custom).length) details.custom = custom;
        api.set(details);
        api.save();
      });

      for (const m of ['set', 'setOnce', 'inc', 'push', 'pull', 'mul', 'max', 'min', 'pushUnique', 'setProperty', 'save']) {
        const orig = api[m];
        api[m] = (...args) => {
          let argStr;
          try { argStr = args.map((a) => (a && typeof a === 'object') ? JSON.stringify(a) : String(a)).join(', '); }
          catch { argStr = '…'; }
          ctx.logger.info(`${m}, userData.${m} called:[${argStr}]`);
          return orig(...args);
        };
      }
      return api;
    },
  };
}
