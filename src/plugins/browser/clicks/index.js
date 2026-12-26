/**
 * Browser clicks plugin.
 *
 * Auto-attaches a document-level click listener and emits a `[CLY]_action`
 * event for each click. Mirrors `track_clicks` from countly-sdk-js but is
 * always-on (no `parent` argument; the host can wrap if it wants scoping).
 *
 * Wire format (event-queue batched, share /i with the events plugin):
 *   { key: '[CLY]_action', count: 1,
 *     segmentation: { type: 'click', x, y, width, height, view, domain } }
 *
 * `width`/`height` are full-document dims (legacy getDocWidth/getDocHeight),
 * `view` = location.pathname (legacy getViewUrl), `domain` = location.hostname
 * (left out when the config sets trackDomains to false).
 *
 * Gates:
 *   - consent bucket: 'clicks' (dedicated bucket; previously reused 'events')
 *   - SBS gate: 'tracking'       (global)
 *
 * Requires: ['events']. If the events plugin is not registered, install
 * succeeds but the listener never attaches (no-op + warning).
 *
 * @param {{ target?: Document | HTMLElement }} [opts]
 *   Optional click target; defaults to `document`.
 */
import { getDocWidth, getDocHeight, getViewUrl, getDomain, getPageCoord } from '../dom-dims.js';
import { sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';

export function clicks(opts = {}) {
  return {
    name: /** @type {const} */ ('clicks'),
    requires: ['events'],
    consentFeatures: ['clicks'],
    install(client, ctx) {
      ctx.logger.info('trackClicks, automatic click tracking initialized');
      const target = opts.target ?? (typeof document !== 'undefined' ? document : null);
      if (!ctx.requiresMet) {
        ctx.logger.warn("clicks: 'events' plugin not registered; no-op");
        return {};
      }
      const canAutoAttach = !!target && typeof target.addEventListener === 'function';
      if (opts.autoAttach !== false && !canAutoAttach) {
        ctx.logger.warn('clicks: no DOM target available, auto-attach disabled');
      }

      const resolveViewUrl = typeof client.config.getViewUrl === 'function'
        ? client.config.getViewUrl
        : getViewUrl;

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
        if (!ctx.consent.has('clicks')) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        return false;
      };

      const CLICK_COOLDOWN_MS = 1000;
      let lastRecordedAt = -Infinity;
      const trackedNodes = new Set();

      /**
       * Record a click as a [CLY]_action event (guide § Heatmaps, Tracking
       * Clicks). After a recorded click, every click is ignored for 1 second.
       * @param {MouseEvent} event
       */
      const record = (event) => {
        if (gated()) return;
        const now = Date.now();
        if (now - lastRecordedAt < CLICK_COOLDOWN_MS) return;
        getPageCoord(event);
        lastRecordedAt = now;
        const segmentation = {
          type: 'click',
          x: event.pageX ?? event.clientX ?? 0,
          y: event.pageY ?? event.clientY ?? 0,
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

      /**
       * Listen to the clicks of a node once; tracking the same node again adds
       * no second listener.
       * @param {Document | HTMLElement} node
       */
      const listen = (node) => {
        if (trackedNodes.has(node)) {
          ctx.logger.debug('trackClicks, the clicks of this element are already tracked');
          return;
        }
        trackedNodes.add(node);
        sdkAddListener(node, 'click', record);
        ctx.onDestroy(() => {
          sdkRemoveListener(node, 'click', record);
          trackedNodes.delete(node);
        });
      };

      if (opts.autoAttach !== false && canAutoAttach) listen(target);

      const track = (parent) => {
        const tnode = parent ?? opts.target ?? (typeof document !== 'undefined' ? document : null);
        if (!tnode || typeof tnode.addEventListener !== 'function') {
          ctx.logger.warn('clicks: no DOM target available; not tracking clicks');
          return;
        }
        listen(tnode);
      };

      return {
        /**
         * Attach a parent-scoped heatmap click listener — the legacy
         * `track_clicks(parent)` surface (global 1s debounce, no `target`).
         * @param {Document | HTMLElement} [parent]
         */
        track,
      };
    },
  };
}
