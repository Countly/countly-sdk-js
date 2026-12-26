/**
 * APM (Application Performance Monitoring) plugin.
 *
 * Wire format (canonical countly-sdk-js `report_trace` shape):
 *   /i?apm={ type, name, stz, etz, apm_metrics: { duration, success?, ... } }
 *
 * Custom traces use `type: 'device'`, network traces use `type: 'network'`.
 * The full v2 surface (per SDK Development Guide § APM):
 *   - recordCustomTrace(...)                  — legacy single-shot, retained for back-compat
 *   - startTrace({ name, type?, payload? })   — opens a custom trace; returns traceId
 *   - endTrace(traceId, { success?, payload? })
 *   - cancelTrace(traceId)
 *   - recordNetworkTrace({ name, statusCode, payloadSize, responsePayloadSize?,
 *                          startedAt, endedAt })
 *   - startNetworkRequest(name, requestId)
 *   - endNetworkRequest(requestId, { statusCode, payloadSize, responsePayloadSize? })
 *
 * Gates:
 *   - consent bucket: 'apm'
 *   - SBS gate: 'tracking' (global)
 */

import { randomUUID } from '../../core/runtime-uuid.js';

const isPositiveInt = (n) => Number.isInteger(n) && n >= 0;

/**
 * @param {object} [opts] reserved for future use
 */
export function apm(opts = {}) {
  void opts;
  return {
    name: /** @type {const} */ ('apm'),
    consentFeatures: ['apm'],
    install(client, ctx) {
      ctx.logger.info('apm, initialized');
      const requestCtx = {
        deviceId:  () => client.deviceId,
        serverLimits: () => ({
          maxKeyLength:          ctx.behaviorSettings.get('lkl'),
          maxValueSize:          ctx.behaviorSettings.get('lvs'),
          maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
        }),
      };

      const gated = () => {
        if (!ctx.consent.has('apm')) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        return false;
      };

      const customTraces = new Map();
      const netRequests = new Map();
      ctx.onConsentChanged(() => {
        if (ctx.consent.has('apm') || !(customTraces.size + netRequests.size)) return;
        ctx.logger.debug(`apm, the consent was removed; cancelled [${customTraces.size}] running traces and [${netRequests.size}] network requests`);
        customTraces.clear();
        netRequests.clear();
      });

      const truncStr = (s, n) =>
        (typeof s === 'string' && s.length > n ? s.slice(0, n) : s);
      const truncMetrics = (metrics, lim) => {
        if (!metrics || typeof metrics !== 'object') return metrics;
        const out = {};
        const keys = Object.keys(metrics).slice(0, lim.maxSegmentationValues);
        for (const k of keys) {
          out[truncStr(k, lim.maxKeyLength)] = truncStr(metrics[k], lim.maxValueSize);
        }
        return out;
      };

      const emitTrace = ({ type, name, stz, etz, apm_metrics, apm_attr }) => {
        const lim = requestCtx.serverLimits();
        const d = new Date(stz);
        const env = ctx.request.build({
          apm: {
            type,
            name: truncStr(name, lim.maxKeyLength),
            stz, etz,
            apm_metrics: truncMetrics(apm_metrics, lim),
            ...(apm_attr !== undefined ? { apm_attr } : {}),
            timestamp: stz,
            hour: d.getHours(),
            dow: d.getDay(),
          },
        }, requestCtx);
        env.payload.timestamp = stz;
        env.payload.hour = d.getHours();
        env.payload.dow = d.getDay();
        env.enqueuedAt = stz;
        ctx.queue.push(env);
      };

      return {
        /**
         * Record a custom performance trace (legacy single-shot surface).
         *
         * `stz` / `etz` default to `Date.now() - durationMs` / `Date.now()`
         * respectively; callers can pass explicit values (e.g. when replaying
         * historical traces). Explicit values must satisfy `stz <= etz`,
         * otherwise the call is logged and dropped.
         *
         * @param {{ name: string,
         *           durationMs: number,
         *           stz?: number,
         *           etz?: number,
         *           success?: boolean,
         *           payload?: Record<string, any> }} trace
         */
        recordCustomTrace(trace) {
          ctx.logger.info(`recordCustomTrace, recording custom trace:[${trace && trace.name}]`);
          if (gated()) return;
          if (!trace || typeof trace !== 'object') return;
          const { name, durationMs, stz: stzIn, etz: etzIn, success, payload = {} } = trace;
          if (typeof name !== 'string' || !name.length) {
            ctx.logger.warn('recordCustomTrace, missing or invalid `name`');
            return;
          }
          if (typeof durationMs !== 'number' || !Number.isFinite(durationMs)) {
            ctx.logger.warn('recordCustomTrace, missing or invalid `durationMs`');
            return;
          }
          const etz = (typeof etzIn === 'number' && Number.isFinite(etzIn)) ? etzIn : Date.now();
          const stz = (typeof stzIn === 'number' && Number.isFinite(stzIn)) ? stzIn : (etz - durationMs);
          if (stz > etz) {
            ctx.logger.warn('recordCustomTrace, stz must be <= etz; dropping trace');
            return;
          }
          emitTrace({
            type: 'device',
            name,
            stz, etz,
            apm_metrics: { duration: durationMs, ...(success !== undefined ? { success } : {}), ...payload },
          });
        },

        /**
         * Record a trace in the legacy `report_trace` shape, verbatim: the
         * caller supplies `type` ('device' | 'network'), `name`, `stz`, `etz`,
         * `apm_metrics` and optionally `apm_attr`. A trace missing any required
         * field is dropped and nothing is added to the metrics.
         * @param {{ type: string, name: string, stz: number, etz: number,
         *           apm_metrics: Record<string, any>, apm_attr?: Record<string, any> }} trace
         */
        recordTrace(trace) {
          ctx.logger.info(`recordTrace, recording trace:[${trace && trace.name}]`);
          if (gated()) return;
          if (!trace || typeof trace !== 'object') return;
          for (const prop of ['type', 'name', 'stz', 'etz', 'apm_metrics']) {
            if (trace[prop] === undefined) {
              ctx.logger.warn(`recordTrace, missing required field:[${prop}]; dropping trace`);
              return;
            }
          }
          emitTrace({
            type: trace.type, name: trace.name, stz: trace.stz, etz: trace.etz,
            apm_metrics: trace.apm_metrics, apm_attr: trace.apm_attr,
          });
        },

        /**
         * Begin a custom trace. Returns a traceId you pass to endTrace/cancelTrace.
         *
         * @param {{ name: string, type?: 'device' | 'network', payload?: Record<string, any> }} args
         * @returns {string | undefined} traceId (undefined if validation failed)
         */
        startTrace(args) {
          ctx.logger.info(`startTrace, starting custom trace:[${args && args.name}]`);
          if (gated()) return undefined;
          if (!args || typeof args !== 'object') {
            ctx.logger.warn('startTrace, argument must be an object');
            return undefined;
          }
          const { name, type = 'device', payload = {} } = args;
          if (typeof name !== 'string' || !name.length) {
            ctx.logger.warn('startTrace, missing or invalid `name`');
            return undefined;
          }
          const traceId = randomUUID();
          customTraces.set(traceId, { name, type, stz: Date.now(), payload });
          return traceId;
        },

        /**
         * Close a previously started trace and emit it.
         *
         * @param {string} traceId
         * @param {{ success?: boolean, payload?: Record<string, any> }} [args]
         */
        endTrace(traceId, args = {}) {
          ctx.logger.info(`endTrace, ending custom trace:[${traceId}]`);
          if (gated()) return;
          const trace = customTraces.get(traceId);
          if (!trace) {
            ctx.logger.warn('endTrace, unknown traceId; ignoring', { traceId });
            return;
          }
          customTraces.delete(traceId);
          const { success, payload = {} } = (args && typeof args === 'object') ? args : {};
          const etz = Date.now();
          const duration = etz - trace.stz;
          emitTrace({
            type: trace.type,
            name: trace.name,
            stz: trace.stz,
            etz,
            apm_metrics: { duration, ...(success !== undefined ? { success } : {}), ...trace.payload, ...payload },
          });
        },

        /**
         * Drop a started trace without emitting it.
         * @param {string} traceId
         */
        cancelTrace(traceId) {
          if (!customTraces.delete(traceId)) {
            ctx.logger.warn('apm.cancelTrace: unknown traceId; ignoring', { traceId });
          }
        },

        /**
         * Record a complete network trace in one shot.
         *
         * @param {{ name: string,
         *           statusCode: number,
         *           payloadSize: number,
         *           responsePayloadSize?: number,
         *           startedAt: number,
         *           endedAt: number }} args
         */
        recordNetworkTrace(args) {
          if (gated()) return;
          if (!args || typeof args !== 'object') return;
          const {
            name, statusCode, payloadSize,
            responsePayloadSize, startedAt, endedAt,
          } = args;
          if (typeof name !== 'string' || !name.length) {
            ctx.logger.warn('apm.recordNetworkTrace: missing or invalid `name`');
            return;
          }
          if (!Number.isInteger(statusCode)) {
            ctx.logger.warn('apm.recordNetworkTrace: `statusCode` must be an integer');
            return;
          }
          if (!isPositiveInt(payloadSize)) {
            ctx.logger.warn('apm.recordNetworkTrace: `payloadSize` must be a non-negative integer');
            return;
          }
          if (responsePayloadSize !== undefined && !isPositiveInt(responsePayloadSize)) {
            ctx.logger.warn('apm.recordNetworkTrace: `responsePayloadSize` must be a non-negative integer');
            return;
          }
          if (typeof startedAt !== 'number' || typeof endedAt !== 'number'
              || !Number.isFinite(startedAt) || !Number.isFinite(endedAt)) {
            ctx.logger.warn('apm.recordNetworkTrace: `startedAt`/`endedAt` must be finite numbers');
            return;
          }
          if (startedAt > endedAt) {
            ctx.logger.warn('apm.recordNetworkTrace: startedAt must be <= endedAt; dropping trace');
            return;
          }
          const apm_metrics = {
            response_time:        endedAt - startedAt,
            response_code:        statusCode,
            request_payload_size: payloadSize,
          };
          if (responsePayloadSize !== undefined) {
            apm_metrics.response_payload_size = responsePayloadSize;
          }
          emitTrace({
            type: 'network',
            name,
            stz: startedAt,
            etz: endedAt,
            apm_metrics,
          });
        },

        /**
         * Begin tracking a network request. Pair with endNetworkRequest.
         *
         * @param {string} name
         * @param {string} requestId
         */
        startNetworkRequest(name, requestId) {
          if (gated()) return;
          if (typeof name !== 'string' || !name.length) {
            ctx.logger.warn('apm.startNetworkRequest: missing or invalid `name`');
            return;
          }
          if (typeof requestId !== 'string' || !requestId.length) {
            ctx.logger.warn('apm.startNetworkRequest: missing or invalid `requestId`');
            return;
          }
          if (netRequests.has(requestId)) {
            ctx.logger.warn('apm.startNetworkRequest: requestId already in flight; overwriting', { requestId });
          }
          netRequests.set(requestId, { name, stz: Date.now() });
        },

        /**
         * Close a tracked network request and emit a network trace.
         *
         * @param {string} requestId
         * @param {{ statusCode: number, payloadSize: number, responsePayloadSize?: number }} args
         */
        endNetworkRequest(requestId, args) {
          if (gated()) return;
          const req = netRequests.get(requestId);
          if (!req) {
            ctx.logger.warn('apm.endNetworkRequest: unknown requestId; ignoring', { requestId });
            return;
          }
          netRequests.delete(requestId);
          if (!args || typeof args !== 'object') {
            ctx.logger.warn('apm.endNetworkRequest: arg must be an object');
            return;
          }
          this.recordNetworkTrace({
            name:                 req.name,
            statusCode:           args.statusCode,
            payloadSize:          args.payloadSize,
            responsePayloadSize:  args.responsePayloadSize,
            startedAt:            req.stz,
            endedAt:              Date.now(),
          });
        },

        /**
         * Reserved for future browser-side automatic navigation-timing
         * collection (currently a no-op).
         */
        recordNavigationTiming() {
        },
      };
    },
  };
}
