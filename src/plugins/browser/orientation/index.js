import { sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';
/**
 * Browser orientation plugin.
 *
 * Tracks device orientation (portrait/landscape) and emits a `[CLY]_orientation`
 * internal event whenever the orientation changes, plus one event on every
 * session begin (SESSION_BEGAN) so the server captures the starting state for
 * each session. (Legacy parity: begin_session() reports orientation; nothing
 * is emitted at install time.)
 *
 * Wire format (event-queue batched; shares /i with the events plugin):
 *   { key: '[CLY]_orientation', count: 1,
 *     segmentation: { mode: 'portrait' | 'landscape' } }
 *
 * Gates:
 *   - consent bucket: 'users'   (SDK Development Guide:
 *                                "orientation change tracking requires 'users' consent")
 *   - SBS gate: 'tracking'      (global)
 *
 * Detection — two listeners:
 *   1. window.addEventListener('orientationchange', ...) for screens that
 *      report the historic Window event.
 *   2. window.matchMedia('(orientation: portrait)').addEventListener('change')
 *      as the modern primary signal; covers desktop viewport resizes.
 *
 * The two paths are deduped via a `lastMode` cache so a single rotation that
 * fires both listeners only emits once.
 *
 * Requires: ['events'].
 *
 * @param {{ target?: Window }} [opts]
 */
export function orientation(opts = {}) {
  return {
    name: /** @type {const} */ ('orientation'),
    requires: ['events'],
    consentFeatures: ['users'],
    install(client, ctx) {
      ctx.logger.info('orientation, orientation tracking initialized');
      const target = opts.target ?? (typeof window !== 'undefined' ? window : null);
      if (!target || typeof target.addEventListener !== 'function') {
        ctx.logger.warn('orientation: no window target available, plugin disabled');
        return {};
      }
      if (client.config?.disableOrientationTracking) {
        ctx.logger.debug?.('orientation: disabled by config (disableOrientationTracking)');
        return {};
      }
      if (!ctx.requiresMet) {
        const noop = () => { ctx.logger.warn("orientation: 'events' plugin not registered; no-op"); };
        return { recordNow: noop };
      }

      const requestCtx = {
        deviceId:  () => client.deviceId,
        serverLimits: () => ({
          maxKeyLength:          ctx.behaviorSettings.get('lkl'),
          maxValueSize:          ctx.behaviorSettings.get('lvs'),
          maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
        }),
        eventMetadata: ctx.eventMetadata,
      };

      const gated = () => {
        if (!ctx.consent.has('users')) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        return false;
      };

      const readMode = () => {
        if (typeof target.matchMedia === 'function') {
          try { return target.matchMedia('(orientation: portrait)').matches ? 'portrait' : 'landscape'; }
          catch { /* fall through */ }
        }
        const w = typeof target.innerWidth  === 'number' ? target.innerWidth  : 0;
        const h = typeof target.innerHeight === 'number' ? target.innerHeight : 0;
        return h >= w ? 'portrait' : 'landscape';
      };

      let lastMode = null;

      const emit = (mode, force = false) => {
        if (gated()) return;
        if (!force && mode === lastMode) return;
        lastMode = mode;
        ctx.events.push(ctx.request.formatEvent(
          { key: '[CLY]_orientation', count: 1, segmentation: { mode } },
          requestCtx,
        ));
      };

      const onChange = () => emit(readMode());

      let mql = null;
      if (typeof target.matchMedia === 'function') {
        try { mql = target.matchMedia('(orientation: portrait)'); } catch { mql = null; }
      }
      if (mql) {
        if (typeof mql.addEventListener === 'function') {
          sdkAddListener(mql, 'change', onChange);
        } else if (typeof mql.addListener === 'function') {
          mql.addListener(onChange);
        }
      }
      sdkAddListener(target, 'orientationchange', onChange);

      ctx.onSessionBegan(() => emit(readMode(), true));

      ctx.onDestroy(() => {
        sdkRemoveListener(target, 'orientationchange', onChange);
        if (mql) {
          if (typeof mql.removeEventListener === 'function') {
            sdkRemoveListener(mql, 'change', onChange);
          } else if (typeof mql.removeListener === 'function') {
            mql.removeListener(onChange);
          }
        }
      });

      return {
        /** Force-record the current orientation. Safe to call anytime. */
        recordNow() { emit(readMode()); },
      };
    },
  };
}
