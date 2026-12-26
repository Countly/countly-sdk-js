/**
 * Browser scrolls plugin.
 *
 * Tracks the deepest scroll position reached on the current page and emits a
 * `[CLY]_action` event of type 'scroll' once per view: when the next view
 * starts, and when the page is left (pagehide or beforeunload). Mirrors
 * `track_scrolls` from countly-sdk-js.
 *
 * Wire format:
 *   { key: '[CLY]_action', count: 1,
 *     segmentation: { type: 'scroll', y, width, height, view, domain } }
 *
 * `width`/`height` are full-document dims (legacy getDocWidth/getDocHeight),
 * `y` = deepest scrollTop + viewportHeight (legacy getViewportHeight, the min
 * of body/documentElement client+offset heights and window.innerHeight),
 * `view` = location.pathname (or the configured getViewUrl), `domain` =
 * location.hostname (track_domains default true). `view`, `width` and
 * `height` belong to the page that was scrolled: they are kept from when
 * recording started for it, so a single-page app's next route, already shown
 * when the view ends, does not take them over.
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
    name: /** @type {const} */ ('scrolls'),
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
      let page = null;
      /** Whether the scroll depth of the current view is still to be recorded. */
      let open = false;
      let tracking = false;

      /**
       * Start recording for the page shown now, with its address and size, so that its scroll depth is recorded for it
       * also when a single-page app has already moved to the next page when the view ends.
       */
      const openPage = () => {
        open = true;
        maxDepth = 0;
        page = { view: resolveViewUrl(), width: getDocWidth(), height: getDocHeight() };
      };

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
        if (page) {
          page.width = Math.max(page.width, getDocWidth());
          page.height = Math.max(page.height, getDocHeight());
        }
      };

      /**
       * Queue the scroll depth of the page recording started for, with its address and size. While that page is still
       * shown, its current size counts too, as content can load after the last scroll.
       */
      const pushScroll = () => {
        const current = resolveViewUrl();
        const shown = page || { view: current, width: 0, height: 0 };
        const samePage = shown.view === current;
        const segmentation = {
          type: 'scroll',
          y: maxDepth + getViewportHeight(),
          width: samePage ? Math.max(shown.width, getDocWidth()) : shown.width,
          height: samePage ? Math.max(shown.height, getDocHeight()) : shown.height,
          view: shown.view,
          ...(client.config.trackDomains !== false ? { domain: getDomain() } : {}),
        };
        ctx.events.push(ctx.request.formatEvent(
          { key: '[CLY]_action', count: 1, segmentation },
          requestCtx,
        ));
      };

      /**
       * Record the scroll depth of the current view, once.
       * @returns {boolean} whether it was recorded now
       */
      const emit = () => {
        if (!open) return false;
        open = false;
        if (gated()) return false;
        pushScroll();
        return true;
      };

      /** The queues of a page that is left are stored before this listener runs, so what it adds is stored again. */
      const onPageHide = () => { if (emit()) client._persistQueuesNow?.(); };

      const unloadWin = (typeof window !== 'undefined') ? window : target;

      const attach = (parent) => {
        const tnode = parent ?? target;
        if (!tnode || typeof tnode.addEventListener !== 'function') {
          ctx.logger.warn('scrolls: no window target available; not tracking scrolls');
          return;
        }
        tracking = true;
        if (!open) openPage();
        sdkAddListener(tnode, 'scroll', onScroll);
        // an element of the page never hears that the page is left
        const leaving = unloadWin && typeof unloadWin.addEventListener === 'function' ? unloadWin : tnode;
        sdkAddListener(leaving, 'pagehide', onPageHide);
        sdkAddListener(leaving, 'beforeunload', emit);
        ctx.onDestroy(() => {
          sdkRemoveListener(tnode, 'scroll', onScroll);
          sdkRemoveListener(leaving, 'pagehide', onPageHide);
          sdkRemoveListener(leaving, 'beforeunload', emit);
        });
      };

      const onViewEnded = (payload) => { if (payload && payload.transition) emit(); };
      const onViewStarted = () => { if (tracking && !open) openPage(); };
      ctx.bus.on(BusEvent.VIEW_ENDED, onViewEnded);
      ctx.bus.on(BusEvent.VIEW_STARTED, onViewStarted);
      ctx.onDestroy(() => {
        ctx.bus.off(BusEvent.VIEW_ENDED, onViewEnded);
        ctx.bus.off(BusEvent.VIEW_STARTED, onViewStarted);
      });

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
