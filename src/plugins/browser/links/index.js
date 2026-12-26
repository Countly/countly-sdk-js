/**
 * Browser links plugin (legacy `track_links`).
 *
 * Records a `linkClick` custom event for clicks that resolve (via
 * Element#closest) to an `<a>` inside the tracked parent:
 *   { key: 'linkClick', segmentation: { href, text, id, view } }
 * `href` is the resolved DOM property (absolute URL — legacy used elem.href),
 * `text` is innerText, `view` = location.pathname (legacy getViewUrl).
 *
 * Gates (legacy parity): the record-time check is the 'clicks' consent
 * bucket (legacy featureEnums.CLICKS); the push routes through
 * client.events.track, which applies the custom-key gates ('events'
 * consent, SBS `cet`/`tracking`, eb/ew filters, in-place truncation)
 * exactly like legacy #add_cly_events.
 *
 * `autoAttach: false` (the legacy build) skips the install-time document
 * listener; tracking starts only when `track(parent)` is called — the
 * legacy opt-in `track_links(parent)` model. Each `track()` call attaches
 * its own listener (legacy attached one per call; not deduped).
 *
 * Requires: ['events'].
 *
 * @param {{ target?: Document | HTMLElement, autoAttach?: boolean }} [opts]
 */
import { getViewUrl } from '../dom-dims.js';
import { sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';

export function links(opts = {}) {
  return {
    name: /** @type {const} */ ('links'),
    requires: ['events'],
    consentFeatures: ['clicks'],
    install(client, ctx) {
      if (!ctx.requiresMet) {
        ctx.logger.warn("trackLinks, 'events' plugin not registered; no-op");
        return {};
      }
      ctx.logger.info('trackLinks, automatic link-click tracking initialized');

      const handler = (event) => {
        try {
          if (!ctx.consent.has('clicks')) return;
          const tgt = event.target;
          const elem = tgt && typeof tgt.closest === 'function' ? tgt.closest('a') : null;
          if (!elem) return;
          client.events.track({
            key: 'linkClick',
            segmentation: {
              href: elem.href,
              text: elem.innerText ?? elem.textContent ?? '',
              id: elem.id,
              view: (typeof client.config?.getViewUrl === 'function' ? client.config.getViewUrl : getViewUrl)(),
            },
          }, { consentFeature: 'clicks' });
        } catch (e) {
          ctx.logger?.error?.('links: failed to record link click', e);
        }
      };

      const attach = (parent) => {
        const target = parent
          ?? opts.target
          ?? (typeof document !== 'undefined' ? document : null);
        if (!target || typeof target.addEventListener !== 'function') {
          ctx.logger.warn('links: no DOM target available; not tracking links');
          return;
        }
        sdkAddListener(target, 'click', handler);
        ctx.onDestroy(() => { sdkRemoveListener(target, 'click', handler); });
      };

      if (opts.autoAttach !== false) attach();

      return {
        /**
         * Attach the link-click listener to `parent` (default document) —
         * the legacy `track_links(parent)` surface.
         * @param {Document | HTMLElement} [parent]
         */
        track(parent) { attach(parent); },
      };
    },
  };
}
