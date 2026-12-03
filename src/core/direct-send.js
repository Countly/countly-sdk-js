import { applySalt } from './request-builder.js';
import { chooseMethod } from './payload-encode.js';
import { TEMPORARY_ID_VALUE } from './constants.js';

/**
 * The one door every non-queued server call goes through (remote config, A/B
 * enrolment, feedback widgets, rating widgets, content zones). It applies the
 * same gates in the same order for all of them, then salts the payload,
 * chooses GET or POST, composes the URL from the live server url and hands the
 * request to the transport.
 *
 * Gate order: ignore-visitor, opt-out, consent, offline, temporary-id, tracking.
 * The server `tracking` switch is opt-in per caller (`requireTracking`): in the
 * legacy SDK it stopped data collection but never the read endpoints, and the
 * behaviour-settings parity specs count on that.
 *
 * @param {Object} deps
 * @param {Record<string, any>} deps.cfg - the client's LIVE config object (url / forcePost / offlineMode / salt are read at send time)
 * @param {() => import('./types.js').Transport} deps.transport
 * @param {ReturnType<typeof import('./tracking-gate.js').createTrackingGate>} deps.tracking
 * @param {{ has: (feature: string) => boolean }} deps.consent
 * @param {{ get: (key: string) => any }} deps.behaviorSettings
 * @param {() => string} deps.deviceId
 * @param {() => number} [deps.queueLength] - requests waiting in the queue, sent as rr
 * @param {() => boolean} [deps.isHalted] - true while the SDK is halted; nothing is sent
 * @param {{ debug?: Function }} [deps.logger]
 */
export function createDirectSender({ cfg, transport, tracking, consent, behaviorSettings, deviceId, deviceIdTypeNumeric, queueLength, isHalted, logger, whenMayProceed }) {
  /**
   * The base request parameters of an immediate request (guide § Making
   * Requests): app_key, device_id, t, the time of the call, the SDK name and
   * version, av and, in a browser, metrics with only _ua. rr and the checksum
   * are added when the request is sent.
   * @returns {Record<string, any>}
   */
  const base = () => {
    const now = new Date();
    const out = {
      app_key: cfg.appKey,
      device_id: deviceId(),
      timestamp: now.getTime(),
      hour: now.getHours(),
      dow: now.getDay(),
      tz: -now.getTimezoneOffset(),
      sdk_name: cfg.sdkName,
      sdk_version: cfg.sdkVersion,
    };
    if (cfg.appVersion !== undefined) out.av = cfg.appVersion;
    const t = typeof deviceIdTypeNumeric === 'function' ? deviceIdTypeNumeric() : undefined;
    if (t !== undefined) out.t = t;
    if (typeof cfg.ua === 'string' && cfg.ua) out.metrics = { _ua: cfg.ua };
    return out;
  };

  /**
   * Decide whether a direct send may go out.
   * @param {{ consentFeature?: string, allowOffline?: boolean, requireTracking?: boolean }} [spec]
   * @returns {null | 'halted' | 'ignore-visitor' | 'opt-out' | 'consent' | 'offline' | 'temporary-id' | 'tracking'}
   */
  const gate = ({ consentFeature, allowOffline = false, requireTracking = false } = {}) => {
    if (typeof isHalted === 'function' && isHalted()) return 'halted';
    if (tracking.isIgnoredVisitor()) return 'ignore-visitor';
    if (tracking.isOptedOut()) return 'opt-out';
    if (consentFeature && !consent.has(consentFeature)) return 'consent';
    if (!allowOffline) {
      if (cfg.offlineMode === true) return 'offline';
      if (deviceId() === TEMPORARY_ID_VALUE) return 'temporary-id';
    }
    if (requireTracking && behaviorSettings.get('tracking') === false) return 'tracking';
    return null;
  };

  /**
   * Gate, salt, pick the method, compose the url and send.
   * @param {{ path: string, payload: Record<string, any>, functionName?: string, signal?: AbortSignal,
   *           consentFeature?: string, allowOffline?: boolean, requireTracking?: boolean }} spec
   * @returns {Promise<import('./types.js').TransportResult | { blocked: string }>}
   */
  const send = async ({ path, payload, functionName, signal, ...gateSpec }) => {
    const reason = gate(gateSpec);
    if (reason) {
      logger?.debug?.(`${functionName || 'directSend'}, blocked by ${reason} gate`);
      return { blocked: reason };
    }
    // a request for a device ID the server has not seen creates that user: it waits for the merge into it, and for another tab's change
    const wait = typeof whenMayProceed === 'function'
      ? whenMayProceed(payload && payload.device_id !== undefined ? payload.device_id : deviceId())
      : null;
    if (wait) await wait;
    const withRr = (typeof queueLength === 'function' && payload.rr === undefined) ? { ...payload, rr: queueLength() } : payload;
    const { payload: salted, wire } = await applySalt(withRr, cfg);
    return transport().send({
      url: `${cfg.url}${path}`,
      method: chooseMethod(),
      payload: salted,
      functionName,
      timeoutMs: cfg.requestTimeoutMs,
      ...(wire !== undefined ? { wire } : {}),
      ...(signal ? { signal } : {}),
    });
  };

  return { gate, send, base };
}
