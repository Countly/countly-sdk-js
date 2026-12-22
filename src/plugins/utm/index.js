/**
 * UTM-campaign capture plugin (legacy countly-sdk-js parity, +
 * 875-901 + 977-989).
 *
 * At install the plugin reads a search-query string and collects
 * `utm_<tag>=<value>` params whose tag is enabled in the filter (default: the
 * five standard tags source/medium/campaign/term/content). When AT LEAST ONE
 * enabled tag matches, EVERY enabled tag is recorded to the user's custom
 * properties as ONE `user_details` request — matched tags with their value,
 * unmatched ones as the empty-string "unset" sentinel. No match → no request.
 *
 * The matched ("fresh") tags are exposed as `client.utm.freshTags` so a host
 * (the legacy build's view tracking) can enrich each view's segmentation for
 * the rest of the session.
 *
 * Search-query source resolution: `opts.getSearchQuery` → the client's
 * `getSearchQuery` config → `window.location.search`.
 *
 * Recording goes through the users plugin (`requires: ['users']`):
 * `users.set({ custom })` emits one `user_details` and folds any buffered
 * events ahead of it (legacy ordering).
 *
 * @param {{ tags?: Record<string, boolean>, getSearchQuery?: () => string }} [opts]
 */
import { DEFAULT_UTM_TAGS, parseUTMTags } from '../../legacy/utm-referrer.js';

export function utm(opts = {}) {
  return {
    name: /** @type {const} */ ('utm'),
    requires: ['users'],
    install(client, ctx) {
      ctx.logger.info('utm, initialized');
      const tags = (opts.tags && typeof opts.tags === 'object') ? opts.tags : DEFAULT_UTM_TAGS;
      const getSearchQuery = typeof opts.getSearchQuery === 'function'
        ? opts.getSearchQuery
        : (typeof client.config.getSearchQuery === 'function' ? client.config.getSearchQuery : null);
      const searchQuery = getSearchQuery
        ? getSearchQuery()
        : ((typeof window !== 'undefined' && window.location) ? window.location.search : undefined);

      const { hasUTM, utms } = parseUTMTags(searchQuery, tags);
      const freshTags = {};
      if (hasUTM) {
        const custom = {};
        for (const tag in tags) {
          if (utms[tag]) {
            custom['utm_' + tag] = utms[tag];
            freshTags[tag] = utms[tag];
          } else {
            custom['utm_' + tag] = '';
          }
        }
        if (typeof client.users?.set === 'function') {
          client.users.set({ custom });
          client.users.save?.();
        } else {
          ctx.logger?.warn?.('utm: the users plugin is not registered; UTM tags not recorded. Call .use(users()) before .use(utm()).');
        }
      }

      return { freshTags };
    },
  };
}
