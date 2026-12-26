/**
 * Browser heatmap plugin.
 *
 * The heatmap *visualisation* is server-rendered on the Countly dashboard;
 * the SDK's job is to feed it precise click + scroll-depth coordinates per
 * page.
 *
 * Wire format (event-queue batched, shares /i with the events plugin):
 *   { key: '[CLY]_action', count: 1,
 *     segmentation: { type: 'click' | 'scroll', x?, y, width, height,
 *       view, domain, target? } }
 *
 * Aligned with the `clicks`/`scrolls` plugins and the legacy SDK: click
 * segments carry full-document dims + view/domain (+ optional target),
 * scroll segments carry an absolute px depth as `y` (NOT a percentage).
 *
 * Gates:
 *   - consent bucket: 'clicks' (heatmap data piggy-backs on the existing
 *     clicks bucket; spec hasn't carved out a dedicated 'heatmap' bucket
 *     and forcing one would diverge from the legacy SDK).
 *   - SBS gate: 'tracking' (global)
 *
 * Requires: ['events']. If the events plugin is not registered, install
 * still succeeds but recordClick / recordScroll become warned no-ops.
 *
 * @param {{
 *   enabled?: boolean,
 *   autoCollect?: boolean,
 *   target?: Document | HTMLElement,
 * }} [opts]
 *   - enabled: initial runtime-enabled flag (default: true).
 *   - autoCollect: if true, attach a document-level click listener that
 *     auto-emits heatmap clicks (default: false — callers can invoke
 *     recordClick / recordScroll manually).
 *   - target: DOM target for auto-collect (default: document).
 */
import { getDocWidth, getDocHeight, getViewUrl, getDomain, getPageCoord } from '../dom-dims.js';
import { sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';

export function heatmap(opts = {}) {
  return {
    name: /** @type {const} */ ('heatmap'),
    requires: ['events'],
    consentFeatures: ['clicks', 'scrolls'],
    install(client, ctx) {
      ctx.logger.info('heatmap, heatmap tracking initialized');
      const target = opts.target ?? (typeof document !== 'undefined' ? document : null);
      let enabled = opts.enabled !== false;

      if (!ctx.requiresMet) {
        ctx.logger.warn("heatmap: 'events' plugin not registered; no-op");
        return {
          recordClick:  () => {},
          recordScroll: () => {},
          setEnabled:   (v) => { enabled = !!v; },
        };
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

      const gated = (feature) => {
        if (!enabled) return true;
        if (!ctx.consent.has(feature)) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        return false;
      };

      const emit = (segmentation, feature) => {
        if (gated(feature)) return;
        ctx.events.push(ctx.request.formatEvent(
          {
            key: '[CLY]_action',
            count: 1,
            segmentation: {
              ...segmentation,
              width: getDocWidth(),
              height: getDocHeight(),
              view: resolveViewUrl(),
              ...(client.config.trackDomains !== false ? { domain: getDomain() } : {}),
            },
          },
          requestCtx,
        ));
      };

      const recordClick = (x, y, target) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          ctx.logger.warn('heatmap.recordClick: x/y must be finite numbers');
          return;
        }
        const seg = { type: 'click', x, y };
        if (typeof target === 'string' && target) seg.target = target;
        emit(seg, 'clicks');
      };

      const recordScroll = (y) => {
        if (!Number.isFinite(y)) {
          ctx.logger.warn('heatmap.recordScroll: y (absolute px depth) must be a finite number');
          return;
        }
        emit({ type: 'scroll', y }, 'scrolls');
      };

      if (opts.autoCollect && target && typeof target.addEventListener === 'function') {
        const handler = (event) => {
          getPageCoord(event);
          const x = event.pageX ?? event.clientX ?? 0;
          const y = event.pageY ?? event.clientY ?? 0;
          const tgt = event.target;
          recordClick(x, y, tgt && tgt.tagName ? String(tgt.tagName) : undefined);
        };
        sdkAddListener(target, 'click', handler);
        ctx.onDestroy(() => { sdkRemoveListener(target, 'click', handler); });
      }

      return {
        recordClick,
        recordScroll,
        /**
         * Runtime toggle. Disabling does NOT remove an auto-attached listener
         * (heatmap may be re-enabled later) — it just gates emission.
         * @param {boolean} v
         */
        setEnabled(v) { enabled = !!v; },
        /** @returns {boolean} */
        isEnabled() { return enabled; },
      };
    },
  };
}
