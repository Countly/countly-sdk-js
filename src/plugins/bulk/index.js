import { DeviceIdType, DEVICE_ID_TYPE_TO_NUMERIC } from '../../core/constants.js';
import { sdkSetInterval, sdkClearInterval } from '../../core/zone-free.js';

/**
 * Bulk plugin — server-side / high-throughput batch ingestion ergonomics.
 *
 * Use case: server-side migration scripts, backend services that fan out
 * events for many users from a single SDK instance, etc. Each per-user
 * "batch" stamps a fixed device_id onto every request it produces, as an ID
 * given by the developer (`t: 0`), so the caller does not need to mutate the
 * client's device id between users.
 *
 * Design note (v1 scope):
 *   The canonical Countly wire-level bulk endpoint is POST /i/bulk with a
 *   body of { app_key, requests: [<url-encoded request>, ...] }. This plugin
 *   does NOT use that endpoint. Instead, each batched call (events.track,
 *   users.set, sessions.begin/end) enqueues a standard /i envelope into the
 *   client's request queue with the batch's device_id stamped into the
 *   payload. flush() then triggers a normal client.flush() to drain them.
 *
 *   This is API-ergonomic only — it gives callers a clean batch.events /
 *   batch.users / batch.sessions API without polluting the singleton
 *   client state. It is acceptable for v1 because the receiving server
 *   processes each /i request identically whether they arrive bundled in
 *   /i/bulk or as N separate /i calls. A future iteration may add a true
 *   /i/bulk transport path for network efficiency.
 *
 * Gates:
 *   - consent: none at the plugin level (consentFeatures: []). Sub-batches
 *     intentionally bypass per-feature consent — bulk is for trusted
 *     server-side ingestion where consent has been resolved upstream by
 *     the caller for each user_id being processed.
 *   - SBS: not consulted; same rationale.
 *
 * API:
 *   const batch = client.bulk.batch({ deviceId: 'user-1' });
 *   batch.events.track({ key: 'login' });
 *   batch.users.set({ name: 'X' });
 *   batch.sessions.begin();
 *   batch.sessions.end(45);
 *   await batch.flush();
 *
 *   const auto = client.bulk.autoFlush({ deviceId: 'u', threshold: 100, intervalMs: 5000 });
 *   auto.events.track(...);   // flushes when buffer hits threshold or timer fires
 *   await auto.flush();
 *
 * @param {{ defaultThreshold?: number, defaultIntervalMs?: number }} [opts]
 */
export function bulk(opts = {}) {
  const defaultThreshold  = opts.defaultThreshold  ?? 100;
  const defaultIntervalMs = opts.defaultIntervalMs ?? 5000;

  return {
    name: /** @type {const} */ ('bulk'),
    consentFeatures: [],
    install(client, ctx) {
      ctx.logger.info('bulk, initialized');
      const limits = () => ({
        maxKeyLength:          ctx.behaviorSettings.get('lkl'),
        maxValueSize:          ctx.behaviorSettings.get('lvs'),
        maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
      });

      const makeRequestCtx = (deviceId) => ({
        deviceId:     () => deviceId,
        serverLimits: limits,
      });

      /**
       * Create a buffered batch for a fixed device_id. Each op pushes a
       * standalone /i envelope into the batch buffer; flush() drains the
       * buffer into the client's request queue and awaits client.flush().
       *
       * @param {{ deviceId: string }} params
       */
      const batch = ({ deviceId } = {}) => {
        if (typeof deviceId !== 'string' || !deviceId.length) {
          throw new Error('bulk.batch: { deviceId } is required and must be a non-empty string');
        }
        const buffered = [];
        const reqCtx = makeRequestCtx(deviceId);

        const push = (fields, buildOpts) => {
          buffered.push(ctx.request.build({ t: DEVICE_ID_TYPE_TO_NUMERIC[DeviceIdType.DEVELOPER_SUPPLIED], ...fields }, reqCtx, buildOpts));
        };

        const pushFields = (fields, buildOpts) => push(fields, buildOpts);

        /**
         * Synchronously move the local buffer into the client's request
         * queue, without awaiting a network flush. Used internally by
         * autoFlush() so threshold triggers do not spawn concurrent
         * client.flush() drain loops (which would race the drainOnce
         * pipeline).
         */
        const drainToQueue = () => {
          const drained = buffered.splice(0);
          for (const env of drained) ctx.queue.push(env);
        };

        const api = {
          /** @internal exposed for inspection/testing */
          get buffered() { return buffered; },
          deviceId,

          events: {
            track(event) {
              if (!event || typeof event !== 'object' || typeof event.key !== 'string') return;
              const formatted = ctx.request.formatEvent(event, reqCtx);
              push({ events: [formatted] });
            },
          },

          users: {
            set(details) {
              if (!details || typeof details !== 'object') return;
              if (Object.keys(details).length === 0) return;
              push({ user_details: details });
            },
          },

          sessions: {
            begin(extras) {
              const fields = { begin_session: 1 };
              if (extras && typeof extras === 'object' && extras.metrics) fields.metrics = extras.metrics;
              push(fields);
            },
            update(durationSec) {
              const sec = typeof durationSec === 'number' && durationSec > 0 ? durationSec : 0;
              if (sec <= 0) return;
              push({ session_duration: sec });
            },
            end(durationSec) {
              push({ end_session: 1, session_duration: durationSec ?? 0 });
            },
          },

          request(fields) {
            if (!fields || typeof fields !== 'object') return;
            pushFields(fields);
          },

          crashes: {
            report(err, segs = {}, opts = {}) {
              if (err === null || err === undefined) return;
              const _name = (err && typeof err === 'object' && typeof err.message === 'string')
                ? err.message
                : String(err);
              const _error = (err && typeof err === 'object' && typeof err.stack === 'string')
                ? err.stack
                : '';
              const crash = {
                _name,
                _error,
                _nonfatal:   opts && opts.nonfatal === true,
                _javascript: true,
              };
              if (segs && typeof segs === 'object' && Object.keys(segs).length) {
                crash._custom = segs;
              }
              pushFields({ crash }, { isCrash: true });
            },
          },

          /**
           * Drain this batch's buffer into the client's request queue and
           * await a full client flush (so callers can `await batch.flush()`
           * and be certain the network requests have been attempted).
           */
          async flush() {
            drainToQueue();
            await client.flush();
          },

          /** @internal — drain to queue without awaiting network. */
          _drainToQueue: drainToQueue,
        };

        return api;
      };

      /**
       * Auto-flushing variant of batch(). Flushes when either the buffer
       * threshold is reached or the periodic timer fires.
       *
       * @param {{ deviceId?: string, threshold?: number, intervalMs?: number }} [params]
       */
      const autoFlush = ({ deviceId, threshold = defaultThreshold, intervalMs = defaultIntervalMs } = {}) => {
        const id = deviceId ?? client.deviceId;
        const inner = batch({ deviceId: id });

        const maybeFlush = () => {
          if (inner.buffered.length >= threshold) {
            inner._drainToQueue();
          }
        };

        const wrap = (fn) => (...args) => {
          const r = fn(...args);
          try { maybeFlush(); }
          catch (e) { ctx.logger.warn('bulk auto-flush failed', e); }
          return r;
        };

        const wrapped = {
          deviceId: inner.deviceId,
          get buffered() { return inner.buffered; },
          events:   { track: wrap(inner.events.track.bind(inner.events)) },
          users:    { set:   wrap(inner.users.set.bind(inner.users)) },
          sessions: {
            begin:  wrap(inner.sessions.begin.bind(inner.sessions)),
            update: wrap(inner.sessions.update.bind(inner.sessions)),
            end:    wrap(inner.sessions.end.bind(inner.sessions)),
          },
          flush: () => inner.flush(),
        };

        let timer = null;
        if (intervalMs > 0 && Number.isFinite(intervalMs)) {
          timer = sdkSetInterval(() => { inner._drainToQueue(); }, intervalMs);
          if (timer && typeof timer.unref === 'function') timer.unref();
        }

        const stop = () => { if (timer) { sdkClearInterval(timer); timer = null; } };
        ctx.onDestroy(stop);

        wrapped.stop = stop;
        return wrapped;
      };

      return { batch, autoFlush };
    },
  };
}
