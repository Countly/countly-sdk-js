import { sanitizeSegmentation, safeStringify } from '../../core/sanitize.js';
import { isInternalEventKey } from '../../core/constants.js';
import { limitKey, limitMap } from '../../core/limits.js';

// Legacy add_event consent switch: each internal
// event key is gated by ITS feature bucket; custom keys by 'events'. The
// internal plugins self-gate their own pushes with the same buckets — this
// closes the public add_event/track path (consents.cy.js).
const INTERNAL_KEY_CONSENT = /* @__PURE__ */ Object.freeze({
  '[CLY]_view':        ['views'],
  '[CLY]_nps':         ['feedback'],
  '[CLY]_survey':      ['feedback'],
  '[CLY]_star_rating': ['star-rating', 'feedback'],
  '[CLY]_orientation': ['users'],
  '[CLY]_action':      ['clicks', 'scrolls'],   // legacy: clicks OR scrolls
  '[CLY]_push_action': ['push'],
  '[CLY]_content_shown':      ['content'],
  '[CLY]_content_interacted': ['content'],
  '[CLY]_llm_interaction':          ['events'],
  '[CLY]_llm_tool_used':            ['events'],
  '[CLY]_llm_tool_usage_parameter': ['events'],
  '[CLY]_llm_interaction_feedback': ['events'],
});

/**
 * @param {{ maxKeyLength?: number, maxValueSize?: number, maxSegmentationValues?: number }} [opts]
 */
export function events(opts = {}) {
  return {
    name: /** @type {const} */ ('events'),
    consentFeatures: ['events'],
    install(client, ctx) {
      const limits = () => ({
        maxKeyLength: opts.maxKeyLength ?? ctx.behaviorSettings.get('lkl'),
        maxValueSize: opts.maxValueSize ?? ctx.behaviorSettings.get('lvs'),
        maxSegmentationValues: opts.maxSegmentationValues ?? ctx.behaviorSettings.get('lsv'),
      });

      const truncKey = (key) => {
        if (typeof key !== 'string') return key;
        if (isInternalEventKey(key)) return key;
        const max = limits().maxKeyLength;
        return key.length > max ? key.slice(0, max) : key;
      };

      const requestCtx = {
        deviceId: () => client.deviceId,
        serverLimits: limits,
        eventMetadata: ctx.eventMetadata,
      };

      const timers = new Map();
      const usage = (method) => ctx.health?.usage('events', method);
      const code = (c) => ctx.health?.code(c, 'events');
      const trackingOff = () => ctx.behaviorSettings.get('tracking') === false;
      const warnTrackingOff = (fn, key) => {
        ctx.logger.warn(`${fn}, the server turned tracking off; the event is not recorded:[${key}]`);
        code('w505');
      };
      ctx.onConsentChanged(() => { if (!ctx.consent.has('events')) timers.clear(); });
      ctx.onDeviceIdChanged(({ merge } = {}) => { if (merge === false) timers.clear(); });
      ctx.onHalt(() => timers.clear());

      const hasConsentForKey = (key) => {
        const buckets = INTERNAL_KEY_CONSENT[key] ?? ['events'];
        return buckets.some(b => ctx.consent.has(b));
      };

      const gated = (key, consentFeature) => {
        if (consentFeature ? !ctx.consent.has(consentFeature) : !hasConsentForKey(key)) return true;
        const isInternal = key in INTERNAL_KEY_CONSENT;
        if (!isInternal && ctx.behaviorSettings.get('cet') === false) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        return false;
      };

      /**
       * A copy of an event with its values checked (guide § Events): a count
       * that is not a whole number of at least 1, a negative duration, a sum
       * that is not a number and a timestamp that is not a positive number are
       * ignored with a warning, so their defaults apply; segmentation values
       * of an unsupported type are removed with a warning.
       * @param {string} fn - the public method, for the log lines
       * @param {Record<string, any>} event
       * @returns {Record<string, any>}
       */
      const checkValues = (fn, event) => {
        const ev = { ...event };
        const segmentation = sanitizeSegmentation(event.segmentation, ctx.logger, fn, client.config?.webSdkRules === true);
        if (segmentation === undefined) delete ev.segmentation;
        else ev.segmentation = segmentation;
        if (ev.count !== undefined && !(Number.isInteger(ev.count) && ev.count >= 1)) {
          ctx.logger.warn(`${fn}, count must be a whole number of at least 1; 1 is used instead of:[${String(ev.count)}]`);
          code('w750');
          ev.count = 1;
        }
        if (ev.dur !== undefined && !(typeof ev.dur === 'number' && Number.isFinite(ev.dur) && ev.dur >= 0)) {
          ctx.logger.warn(`${fn}, dur must be a number of at least 0; 0 is used instead of:[${String(ev.dur)}]`);
          code('w750');
          delete ev.dur;
        }
        if (ev.sum !== undefined && !(typeof ev.sum === 'number' && Number.isFinite(ev.sum))) {
          ctx.logger.warn(`${fn}, sum must be a number; 0 is used instead of:[${String(ev.sum)}]`);
          code('w700');
          delete ev.sum;
        }
        if (ev.timestamp !== undefined && !(typeof ev.timestamp === 'number' && Number.isFinite(ev.timestamp) && ev.timestamp > 0)) {
          ctx.logger.warn(`${fn}, timestamp must be a positive number of milliseconds; the current time is used instead of:[${String(ev.timestamp)}]`);
          code('w750');
          delete ev.timestamp;
        }
        return ev;
      };

      /**
       * Apply the internal limits to an event, with warnings: its key is cut
       * to the key length, its segmentation to the segmentation limits. An
       * internal event keeps its key, and all of its segmentation when the SDK
       * records it itself (guide § SDK Internal Limits).
       * @param {string} fn - the public method, for the log lines
       * @param {Record<string, any>} event - changed in place
       * @param {boolean} [bySdk] - the SDK records the event itself
       */
      const applyLimits = (fn, event, bySdk) => {
        const isInternal = isInternalEventKey(event.key);
        if (isInternal && bySdk) return;
        const lim = limits();
        if (!isInternal) event.key = limitKey(event.key, lim, ctx.logger, fn, 'event key');
        if (event.segmentation) event.segmentation = limitMap(event.segmentation, lim, ctx.logger, fn);
      };

      return {
        /**
         * Record an event. `trackOpts.consentFeature` is for events the SDK
         * records for one of its features, such as linkClick for link
         * tracking: that feature's consent applies instead of "events".
         * `trackOpts.recordedBySdk` marks other events the SDK records itself,
         * such as content events, which the health check does not count as
         * calls of the app.
         * @param {{ key: string, count?: number, sum?: number, dur?: number, segmentation?: Record<string, any> }} event
         * @param {{ consentFeature?: string, recordedBySdk?: boolean }} [trackOpts]
         */
        track(event, trackOpts) {
          if (trackOpts?.recordedBySdk !== true && trackOpts?.consentFeature === undefined) usage('record');
          if (!event || typeof event.key !== 'string' || event.key.length === 0) {
            ctx.logger.warn('recordEvent, event must have a non-empty string key; ignoring');
            code('w701');
            return;
          }
          const segmentation = sanitizeSegmentation(event.segmentation, ctx.logger, 'recordEvent', client.config?.webSdkRules === true);
          ctx.logger.info(() => `recordEvent, recording event key:[${event.key}], count:[${event.count ?? 1}], sum:[${event.sum ?? ''}], segmentation:[${safeStringify(segmentation ?? {})}]`);
          const consentFeature = typeof trackOpts?.consentFeature === 'string' ? trackOpts.consentFeature : undefined;
          if (gated(event.key, consentFeature)) {
            if (consentFeature ? !ctx.consent.has(consentFeature) : !hasConsentForKey(event.key)) ctx.logger.verbose(`recordEvent, consent not given for event key:[${event.key}]; not recording`);
            else if (trackingOff()) warnTrackingOff('recordEvent', event.key);
            else ctx.logger.debug(`recordEvent, event tracking is disabled by the server config; not recording key:[${event.key}]`);
            return;
          }
          const ev = checkValues('recordEvent', { ...event, segmentation });
          applyLimits('recordEvent', ev, trackOpts?.recordedBySdk === true || consentFeature !== undefined);
          ctx.events.push(ctx.request.formatEvent(ev, requestCtx), { originalKey: event.key });
        },
        flush(maxBatch) { ctx.events.flush(maxBatch); },

        /**
         * Record the start of a timed event. Pairs with endEvent({ key, ... })
         * which emits a `dur` (seconds) on the resulting event. The `initial`
         * snapshot lets the caller front-load count/sum/segmentation at
         * start-time and override / merge at end-time.
         *
         * Calling startEvent(key) a second time before endEvent is IGNORED —
         * the ORIGINAL timer is kept (first-write-wins), matching legacy
         * start_event.
         *
         * @param {string} key
         * @param {{ count?: number, sum?: number, segmentation?: Record<string, any> }} [initial]
         */
        startEvent(key, initial = {}) {
          usage('start');
          ctx.logger.info(`startEvent, starting timed event key:[${key}]`);
          if (typeof key !== 'string' || !key.length) {
            ctx.logger.warn('startEvent, missing key');
            code('w701');
            return;
          }
          if (!hasConsentForKey(key)) {
            ctx.logger.verbose(`startEvent, consent not given for event key:[${key}]; not starting the timed event`);
            return;
          }
          key = truncKey(key);
          if (timers.has(key)) {
            ctx.logger.warn(`startEvent, timer for key:[${key}] already running; ignoring duplicate start`);
            code('w722');
            return;
          }
          timers.set(key, {
            startedAt: ctx.callTime ? ctx.callTime() : Date.now(),
            initial: {
              count: initial.count,
              sum: initial.sum,
              segmentation: initial.segmentation ? { ...initial.segmentation } : undefined,
            },
          });
        },

        /**
         * End a timed event and emit it. `dur` is computed in seconds from
         * the elapsed time since startEvent. Passed `count`/`sum` override
         * the initial values (last write wins); `segmentation` is merged
         * over the initial segmentation, with end-side keys overriding.
         *
         * No-op (with warning) if no matching start exists.
         *
         * @param {{ key: string, count?: number, sum?: number, segmentation?: Record<string, any> }} event
         */
        endEvent(event) {
          usage('end');
          ctx.logger.info(`endEvent, ending timed event key:[${event && event.key}]`);
          if (!event || typeof event.key !== 'string' || !event.key.length) {
            ctx.logger.warn('endEvent, missing key');
            code('w701');
            return;
          }
          const key = truncKey(event.key);
          const timer = timers.get(key);
          if (!timer) {
            ctx.logger.warn(`endEvent, no startEvent for key:[${key}]`);
            code('w720');
            return;
          }
          timers.delete(key);
          if (gated(key)) {
            if (hasConsentForKey(key) && trackingOff()) warnTrackingOff('endEvent', key);
            return;
          }
          const dur = Math.floor((ctx.callTime ? ctx.callTime() : Date.now()) / 1000) - Math.floor(timer.startedAt / 1000);
          const mergedSeg =
            timer.initial.segmentation || event.segmentation
              ? { ...(timer.initial.segmentation || {}), ...(event.segmentation || {}) }
              : undefined;
          const merged = checkValues('endEvent', {
            key,
            count: event.count ?? timer.initial.count ?? 1,
            ...(event.sum !== undefined || timer.initial.sum !== undefined
              ? { sum: event.sum ?? timer.initial.sum }
              : {}),
            dur,
            ...(mergedSeg && { segmentation: mergedSeg }),
          });
          applyLimits('endEvent', merged);
          ctx.events.push(ctx.request.formatEvent(merged, requestCtx));
        },

        /**
         * Cancel a pending timer without emitting an event.
         * @param {string} key
         * @returns {boolean} true if a timer was cancelled.
         */
        cancelEvent(key) {
          usage('cancel');
          ctx.logger.info(`cancelEvent, cancelling timed event key:[${key}]`);
          if (timers.delete(truncKey(key))) return true;
          ctx.logger.warn(`cancelEvent, no timed event is running for key:[${key}]; ignored`);
          code('w721');
          return false;
        },

        /**
         * @internal exposed for testing AND for the legacy shim, whose
         * start_event/end_event wrappers probe timer existence to reproduce
         * legacy web semantics (duplicate-start keeps the original timer,
         * Only a valid end flushes pending user data).
         */
        _hasTimer(key) { return timers.has(truncKey(key)); },
      };
    },
  };
}
