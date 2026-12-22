import { chooseMethod, serializeWire, formFields } from './payload-encode.js';
import { getGlobal } from './global.js';
import { secureRandom21 } from './runtime-uuid.js';
import { DEVICE_ID_TYPE_TO_NUMERIC, isInternalEventKey } from './constants.js';

// Non-enumerable carrier key for the prebuilt wire string (web salt form):
// stamp() attaches it to the returned payload, and the queue / health-check
// lift it onto request.wire for the transport. Exported so those call sites
// (and the direct-send helper in C1b) read the same symbol.
export const WIRE_KEY = '__countly_wire__';

const trunc = (s, n) => (typeof s === 'string' && s.length > n ? s.slice(0, n) : s);

/**
 * A string cut to `n` characters; numbers and other values are not changed
 * (guide § SDK Internal Limits).
 * @param {any} v
 * @param {number} n
 * @returns {any}
 */
const truncValue = (v, n) => ((typeof v === 'string' && v.length > n) ? v.slice(0, n) : v);

const truncSegmentation = (seg, limits) => {
  if (!seg || typeof seg !== 'object') return seg;
  const out = {};
  const keys = Object.keys(seg).slice(0, limits.maxSegmentationValues);
  for (const k of keys) {
    const v = seg[k];
    out[trunc(k, limits.maxKeyLength)] = truncValue(v, limits.maxValueSize);
  }
  return out;
};

// Legacy getMsTimestamp: a module-level counter that
// guarantees strictly-increasing millisecond timestamps. When the wall
// clock has not advanced past the last stamp (same ms, or fake timers
// frozen) we increment instead of repeating, so two requests/events built
// in the same tick get distinct, ordered timestamps. Shared across ALL
// builders + both the request (buildBase) and event (formatEvent) stamps,
// exactly like the single module-level lastMsTs in countly-sdk-js.
let lastMsTs = 0;
const nextMsTimestamp = () => {
  const ts = Date.now();
  lastMsTs = lastMsTs >= ts ? lastMsTs + 1 : ts;
  return lastMsTs;
};

// Derive hour/dow/tz from the record's OWN timestamp so historical /
// bulk backfill lands in the correct buckets. With no argument (the live
// path) the current time is used. A 10-digit value is treated as
// epoch-SECONDS (legacy bulk parity), otherwise as epoch-ms.
export const localTimeFields = (ts) => {
  const d = ts === undefined
    ? new Date()
    : new Date(String(ts).length === 10 ? Number(ts) * 1000 : Number(ts));
  return { hour: d.getHours(), dow: d.getDay(), tz: -d.getTimezoneOffset() };
};

/**
 * The time fields of a record made now: an event, or a request with `tz`.
 * @returns {{ timestamp: number, hour: number, dow: number, tz: number }}
 */
export const timeNow = () => {
  const timestamp = nextMsTimestamp();
  return { timestamp, ...localTimeFields(timestamp) };
};

/**
 * Give events the current time, in their order.
 * @param {Array<Record<string, any>>} events - changed in place
 */
export const restampEvents = (events) => {
  for (const event of events) {
    const { timestamp, hour, dow } = timeNow();
    Object.assign(event, { timestamp, hour, dow });
  }
};

export function createRequestBuilder(cfg, logger) {
  const warn = (msg) => { (logger ?? cfg.logger)?.warn?.(msg); };
  const resolveSaltFormat = () => {
    const sf = cfg.saltFormat ?? 'web';
    return (sf === 'web' || sf === 'json') ? sf : 'web';
  };

  const buildBase = (deviceId) => {
    const base = {
      ...(cfg.appKey !== undefined ? { app_key: cfg.appKey } : {}),
      device_id:   deviceId,
      timestamp:   cfg.testModeTime || nextMsTimestamp(),
      ...localTimeFields(),
      sdk_name:    cfg.sdkName,
      sdk_version: cfg.sdkVersion,
    };
    if (cfg.appVersion !== undefined) base.av = cfg.appVersion;
    return base;
  };

  return {
    /**
     * Build an /i envelope from feature-specific fields. `rr` (request-queue
     * length) is intentionally NOT stamped here — it's read at send time by
     * `stamp()` so the value is current when the request actually leaves
     * the queue, not when it was enqueued.
     *
     * @param {Record<string, any>} fields    feature-specific fields (events, crash, user_details, …)
     * @param {{ deviceId: () => string, serverLimits: () => object }} ctx
     * @param {{ upload?: object }} [buildOpts] - upload carries a multipart side-channel
     * @returns {import('./types.js').Envelope}
     */
    build(fields, ctx, buildOpts = {}) {
      const payload = { ...buildBase(ctx.deviceId()), ...fields };
      if (fields && fields.timestamp !== undefined) {
        const tf = localTimeFields(payload.timestamp);
        if (fields.hour === undefined) payload.hour = tf.hour;
        if (fields.dow === undefined)  payload.dow = tf.dow;
        if (fields.tz === undefined)   payload.tz = tf.tz;
      }
      if (typeof cfg.ua === 'string' && cfg.ua) {
        const existingMetrics = (payload.metrics && typeof payload.metrics === 'object') ? payload.metrics : undefined;
        if (!existingMetrics) {
          payload.metrics = { _ua: cfg.ua };
        } else if (existingMetrics._ua === undefined) {
          payload.metrics = { ...existingMetrics, _ua: cfg.ua };
        }
      }
      const upload = buildOpts.upload;
      const method = chooseMethod();
      return {
        id:         secureRandom21(),
        url:        '/i',
        method,
        payload,
        enqueuedAt: payload.timestamp,
        validator:  'strict',
        ...(upload != null ? { upload } : {}),
      };
    },

    formatEvent(event, ctx) {
      const limits = ctx.serverLimits();
      const eventMetadata = ctx.eventMetadata;
      const isViewEvent = event.key === '[CLY]_view';
      const isInternal = isInternalEventKey(event.key);
      const id = event.id ?? secureRandom21();
      const peid = (isInternal || !eventMetadata) ? undefined : (eventMetadata.lastEvent() ?? '');
      const cvidFromTracker = isViewEvent
        ? undefined
        : (eventMetadata ? (eventMetadata.currentView() ?? '') : undefined);
      const eventTs = event.timestamp ?? (typeof cfg.callTimeMs === 'number' ? cfg.callTimeMs : nextMsTimestamp());
      const { hour, dow } = localTimeFields(eventTs);
      const out = {
        id,
        key:          isInternal ? event.key : trunc(event.key, limits.maxKeyLength),
        count:        event.count || 1,
        ...(event.sum !== undefined && { sum: event.sum }),
        ...(event.dur !== undefined && { dur: event.dur }),
        ...(event.segmentation && { segmentation: isInternal ? event.segmentation : truncSegmentation(event.segmentation, limits) }),
        timestamp:    eventTs,
        hour,
        dow,
        ...(event.pvid !== undefined && { pvid: event.pvid }),
        ...(cvidFromTracker !== undefined && { cvid: cvidFromTracker }),
        ...(peid !== undefined && { peid }),
      };
      if (!isInternal) eventMetadata?.noteEvent(id);
      return out;
    },

    /**
     * Add rr, t (device-id type) and, when a salt is set, checksum256 at send
     * time. The app key was stored with the request when it was built; a
     * stored request without one gets the current app key.
     * `ctx.queueSize` is a function for lazy resolution at stamp time.
     *
     * @param {import('./types.js').Envelope} envelope
     * @param {{ appKey: string, queueSize: () => number, deviceIdType?: string }} ctx
     */
    async stamp(envelope, ctx) {
      const saltFormat = resolveSaltFormat();
      const payload = envelope.payload;
      if (payload && typeof payload === 'object') {
        for (const k of ['rr', 'checksum256']) {
          if (Object.prototype.hasOwnProperty.call(payload, k)) {
            warn(`request stamp: payload had reserved key '${k}'; overriding (plugin bug?)`);
          }
        }
      }
      const out = { ...payload };
      if (out.app_key === undefined) out.app_key = ctx.appKey;
      const rr = ctx.queueSize();
      if (rr !== undefined) out.rr = rr;
      if (out.t === undefined && ctx.deviceIdType !== undefined) {
        const numericT = DEVICE_ID_TYPE_TO_NUMERIC[ctx.deviceIdType];
        if (numericT !== undefined) out.t = numericT;
      }
      if (typeof cfg.ua === 'string' && cfg.ua) {
        const m = (out.metrics && typeof out.metrics === 'object') ? out.metrics : undefined;
        if (!m) {
          out.metrics = { _ua: cfg.ua };
        } else if (m._ua === undefined) {
          out.metrics = { ...m, _ua: cfg.ua };
        }
      }
      if (cfg.salt) {
        if (!hasSubtleDigest()) {
          warn('salt configured but crypto.subtle.digest is unavailable (likely insecure HTTP context); omitting checksum256');
        } else if (envelope.upload) {
          const text = formFields(out).map(([k, v]) => `${k}=${v}`).join('&');
          out.checksum256 = await sha256HexAsync(text + cfg.salt);
        } else if (saltFormat === 'web') {
          const canonical = serializeWire(out, { sorted: true });
          out.checksum256 = await sha256HexAsync(canonical + cfg.salt);
          Object.defineProperty(out, WIRE_KEY, {
            value: `${canonical}&checksum256=${out.checksum256}`,
            enumerable: false,
          });
        } else {
          out.checksum256 = await sha256HexAsync(JSON.stringify(out) + cfg.salt);
        }
      }
      return out;
    },
  };
}

const hasSubtleDigest = () =>
  typeof getGlobal().crypto?.subtle?.digest === 'function' && typeof getGlobal().TextEncoder === 'function';

// SubtleCrypto-based SHA-256 as UPPERCASE hex, the web SDK's checksum256
// format. Callers must check hasSubtleDigest() first.
async function sha256HexAsync(input) {
  const g = getGlobal();
  const enc = new g.TextEncoder().encode(input);
  const buf = await g.crypto.subtle.digest('SHA-256', enc);
  return [...new Uint8Array(buf)].map(b => ('0' + b.toString(16)).slice(-2)).join('').toUpperCase();
}

/**
 * Shared salt helper for DIRECT (non-
 * queued) sends — server_config, remote-config, feedback, A/B, content. Mirrors
 * the salt logic in stamp(): legacy salts EVERY request via
 * #makeNetworkRequest → prepareParams, so direct sends must carry checksum256
 * too. Returns the payload to send plus, for the 'web' form, the EXACT wire
 * string the checksum was computed over (transports prefer request.wire).
 *
 *   - no salt              → passthrough: { payload }.
 *   - SubtleCrypto missing → passthrough (never wedge a salted direct send).
 *                            The insecure-context warning is surfaced once by
 *                            stamp() on the queued /i path (which holds the
 *                            real logger); cfg here is the frozen client.config.
 *   - 'web'                → checksum256 = UPPERCASE sha256(sortedWire + salt);
 *                            wire = sortedWire + '&checksum256=' + HEX.
 *   - 'json'               → checksum256 = UPPERCASE sha256(JSON + salt); no wire.
 *
 * The input payload is NOT mutated — a shallow clone carries the checksum.
 *
 * @param {Record<string, any>} payload
 * @param {{ salt?: string, saltFormat?: string }} cfg
 * @returns {Promise<{ payload: Record<string, any>, wire?: string }>}
 */
export async function applySalt(payload, cfg) {
  if (!cfg || !cfg.salt) return { payload };
  if (!hasSubtleDigest()) return { payload };
  const sf = cfg.saltFormat ?? 'web';
  const saltFormat = (sf === 'web' || sf === 'json') ? sf : 'web';
  const out = { ...payload };
  if (saltFormat === 'web') {
    const canonical = serializeWire(out, { sorted: true });
    out.checksum256 = await sha256HexAsync(canonical + cfg.salt);
    return { payload: out, wire: `${canonical}&checksum256=${out.checksum256}` };
  }
  out.checksum256 = await sha256HexAsync(JSON.stringify(out) + cfg.salt);
  return { payload: out };
}

export function isResponseValidStrict(status, body) {
  if (!(status >= 200 && status < 300)) return false;
  try {
    const parsed = JSON.parse(body);
    if (Object.prototype.toString.call(parsed) !== '[object Object]') return false;
    return !!parsed.result;
  } catch { return false; }
}

export function isResponseValidBroad(status, body) {
  if (!(status >= 200 && status < 300)) return false;
  try {
    const parsed = JSON.parse(body);
    const tag = Object.prototype.toString.call(parsed);
    if (tag === '[object Object]') return true;
    if (Array.isArray(parsed)) return true;
    if (parsed === 'No content block found!') return true;
    return false;
  } catch { return false; }
}
