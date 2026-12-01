/**
 * Browser scrolls plugin.
 *
 * Tracks the deepest scroll position reached on the current page and emits a
 * single `[CLY]_action` event of type 'scroll' on pagehide (or beforeunload
 * as a fallback). Mirrors `track_scrolls` from countly-sdk-js.
 *
 * Wire format:
 *   { key: '[CLY]_action', count: 1,
 *     segmentation: { type: 'scroll', y, width, height, view, domain } }
 *
 * `width`/`height` are full-document dims (legacy getDocWidth/getDocHeight),
 * `y` = deepest scrollTop + viewportHeight (legacy getViewportHeight, the min
 * of body/documentElement client+offset heights and window.innerHeight),
 * `view` = location.pathname, `domain` = location.hostname (track_domains
 * default true).
 *
 * Gates:
 *   - consent bucket: 'scrolls' (dedicated bucket)
 *   - SBS gate: 'tracking'       (global)
 *
 * Requires: ['events'].
 *
 * @param {{ target?: Window }} [opts]
 */
import { getDocWidth, getDocHeight, getViewportHeight, getViewUrl, getDomain } from '../dom-dims.js';
import { BusEvent } from '../../../core/constants.js';
import { sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';

export function scrolls(opts = {}) {
  return {
    name: 'scrolls',
    requires: ['events'],
    consentFeatures: ['scrolls'],
    install(client, ctx) {
      ctx.logger.info('trackScrolls, automatic scroll tracking initialized');
      const target = opts.target ?? (typeof window !== 'undefined' ? window : null);
      if (!target || typeof target.addEventListener !== 'function') {
        ctx.logger.warn('scrolls: no window target available, plugin disabled');
        return {};
      }
      if (!ctx.requiresMet) {
        ctx.logger.warn("scrolls: 'events' plugin not registered; no-op");
        const noop = () => { ctx.logger.warn("scrolls: 'events' plugin not registered; no-op"); };
        return { flushNow: noop };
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

      const resolveViewUrl = typeof client.config.getViewUrl === 'function'
        ? client.config.getViewUrl
        : getViewUrl;

      const gated = () => {
        if (!ctx.consent.has('scrolls')) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        return false;
      };

      let maxDepth = 0;
      let emitted = false;
      let tracking = false;
      let unloading = false;

      const readScrollTop = () => {
        const doc = typeof document !== 'undefined' ? document : null;
        const winY = typeof target.scrollY === 'number' ? target.scrollY : 0;
        const bodyTop = doc?.body?.scrollTop ?? 0;
        const elTop = doc?.documentElement?.scrollTop ?? 0;
        return Math.max(winY, bodyTop, elTop);
      };

      const onScroll = () => {
        const top = readScrollTop();
        if (top > maxDepth) maxDepth = top;
      };

      const pushScroll = () => {
        const segmentation = {
          type: 'scroll',
          y: maxDepth + getViewportHeight(),
          width: getDocWidth(),
          height: getDocHeight(),
          view: resolveViewUrl(),
          ...(client.config.trackDomains !== false ? { domain: getDomain() } : {}),
        };
        ctx.events.push(ctx.request.formatEvent(
          { key: '[CLY]_action', count: 1, segmentation },
          requestCtx,
        ));
      };

      const emit = () => {
        if (emitted) return;
        if (!tracking) return;
        emitted = true;
        if (gated()) return;
        pushScroll();
      };

      const flushOnViewChange = () => {
        if (unloading) return;
        if (gated()) return;
        pushScroll();
        maxDepth = 0;
      };

      const unloadWin = (typeof window !== 'undefined') ? window : target;
      if (unloadWin && typeof unloadWin.addEventListener === 'function') {
        const markUnloading = () => { unloading = true; };
        sdkAddListener(unloadWin, 'pagehide', markUnloading);
        sdkAddListener(unloadWin, 'beforeunload', markUnloading);
        ctx.onDestroy(() => {
          sdkRemoveListener(unloadWin, 'pagehide', markUnloading);
          sdkRemoveListener(unloadWin, 'beforeunload', markUnloading);
        });
      }

      const attach = (parent) => {
        const tnode = parent ?? target;
        if (!tnode || typeof tnode.addEventListener !== 'function') {
          ctx.logger.warn('scrolls: no window target available; not tracking scrolls');
          return;
        }
        tracking = true;
        sdkAddListener(tnode, 'scroll', onScroll);
        sdkAddListener(tnode, 'pagehide', emit);
        sdkAddListener(tnode, 'beforeunload', emit);
        ctx.onDestroy(() => {
          sdkRemoveListener(tnode, 'scroll', onScroll);
          sdkRemoveListener(tnode, 'pagehide', emit);
          sdkRemoveListener(tnode, 'beforeunload', emit);
        });
      };

      const onViewEnded = (payload) => { if (tracking && payload && payload.transition) flushOnViewChange(); };
      ctx.bus.on(BusEvent.VIEW_ENDED, onViewEnded);
      ctx.onDestroy(() => { ctx.bus.off(BusEvent.VIEW_ENDED, onViewEnded); });

      if (opts.autoAttach !== false) attach();

      return {
        /** @internal — exposed so hosts/tests can flush a final scroll record manually */
        flushNow: emit,
        /**
         * Attach the scroll recorder + unload flush — the legacy
         * `track_scrolls(parent)` opt-in surface.
         * @param {Window | EventTarget} [parent]
         */
        track(parent) { attach(parent); },
      };
    },
  };
}
