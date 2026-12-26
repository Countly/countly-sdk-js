import { sdkSetTimeout, sdkClearTimeout, sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';

const MODES = ['auto', 'history', 'hash'];

/**
 * Browser SPA-views plugin: the automatic view tracker.
 *
 * Records a view for the page the visitor is on and a new one each time a
 * single-page app moves to another page: `history.pushState` and
 * `history.replaceState` calls, the back and forward buttons (`popstate`) and
 * hash changes (`hashchange`). The view of the page before ends with its
 * duration. Installing it turns on automatic view tracking (guide § View
 * Tracking), unless `automatic` is false; the server setting `avt` overrides
 * that choice.
 *
 * A page change is recorded once the code that changed the address has
 * finished, so several changes made in one go, as a redirect makes, record
 * only the page the app ends on.
 *
 * `mode` says how pages are told apart and named:
 *   - 'history': by the page path;
 *   - 'hash': by the route after `#` or `#!`, without the query of the route;
 *   - 'auto' (default): by that route when it starts with `/`, as a hash
 *     router's does, and by the page path otherwise, so a new query string or
 *     a link to an anchor on the page records no view.
 * `nameExtractor` and `urlExtractor`, when given, win over the mode. Pages
 * are told apart by their address. A page whose name matches one of the
 * `exclusions` is not recorded.
 *
 * Gates:
 *   - Inherits view-tracking gates from the `views` plugin
 *     (consent bucket 'views', SBS gates 'vt' + 'tracking').
 *
 * Requires: ['views']. If views is not registered the plugin install no-ops
 * (no monkey-patching, no listeners) and the core client logs the warning.
 *
 * @param {{ nameExtractor?: () => string, urlExtractor?: () => string, target?: Window,
 *           mode?: 'auto' | 'history' | 'hash', exclusions?: Array<string | RegExp>,
 *           includeSearch?: boolean, initialView?: boolean | string, automatic?: boolean }} [opts]
 */
export function spaViews(opts = {}) {
  return {
    name: /** @type {const} */ ('spa-views'),
    requires: ['views'],
    install(client, ctx) {
      const target = opts.target ?? (typeof window !== 'undefined' ? window : null);
      if (!target || !target.history || !target.location) {
        ctx.logger.warn('spa-views: no window/history available, plugin disabled');
        return {};
      }
      if (!ctx.requiresMet) {
        ctx.logger.warn("spa-views: 'views' plugin not registered; no-op");
        const noop = () => { ctx.logger.warn("spa-views: 'views' plugin not registered; no-op"); };
        return { setNameExtractor: noop, trackCurrent: noop };
      }

      let mode = opts.mode === undefined || opts.mode === null ? 'auto' : opts.mode;
      if (MODES.indexOf(mode) === -1) {
        ctx.logger.warn(`spa-views, the mode is "auto", "history" or "hash", not:[${mode}]; "auto" is used`);
        ctx.logger.code('w121');
        mode = 'auto';
      }

      const exclusions = (Array.isArray(opts.exclusions) ? opts.exclusions : [])
        .map((entry) => {
          try {
            return entry instanceof RegExp
              ? new RegExp(entry.source, entry.flags.replace(/[gy]/g, ''))
              : new RegExp(entry);
          } catch (ex) {
            ctx.logger.error(`spa-views, bad exclusion pattern:[${entry}]; it is skipped`, ex);
            return null;
          }
        })
        .filter(Boolean);
      const isExcluded = (name) => exclusions.some((pattern) => pattern.test(name));

      let nameExtractor = typeof opts.nameExtractor === 'function' ? opts.nameExtractor : null;
      const urlExtractor = typeof opts.urlExtractor === 'function' ? opts.urlExtractor : null;

      /**
       * The address and the name of the page the visitor is on.
       * @returns {{ url: string, name: string }}
       */
      const currentPage = () => {
        const location = target.location;
        const hash = location.hash ?? '';
        const prefix = hash.indexOf('#!') === 0 ? '#!' : '#';
        let route = null;
        if (mode === 'hash' || (mode === 'auto' && hash.indexOf(`${prefix}/`) === 0)) {
          route = hash.slice(prefix.length).split('?')[0] || '/';
        }
        const path = (location.pathname ?? '') + (opts.includeSearch ? (location.search ?? '') : '');
        return {
          url: urlExtractor ? urlExtractor() : (route !== null ? (location.pathname ?? '') + prefix + route : path),
          name: nameExtractor ? nameExtractor() : (route !== null ? route : path),
        };
      };

      client.views._registerAutomaticTracker?.();
      if (opts.automatic !== false) client.views._enableAutomatic?.();

      let lastUrl = null;
      let stopped = false;
      let timer = null;

      /**
       * Record the page the visitor is on, unless the open view is already
       * this page's, whether this tracker or a call of the app before
       * automatic view tracking turned on recorded it.
       */
      const track = () => {
        if (stopped) return;
        try {
          if (!client.views.isAutomatic?.()) return;
          const page = currentPage();
          if (typeof page.name !== 'string' || !page.name.length) return;
          const url = typeof page.url === 'string' && page.url.length ? page.url : page.name;
          const openUrl = client.views._openAutoStoppedUrl?.();
          if (url === (openUrl ?? lastUrl)) {
            lastUrl = url;
            return;
          }
          lastUrl = url;
          if (isExcluded(page.name)) {
            ctx.logger.info(`spa-views, the page:[${page.name}] matches an exclusion; it is not recorded`);
            client.views._stopAutomatic?.();
            return;
          }
          client.views._startAutomatic(page.name, url);
        } catch (e) {
          ctx.logger.error('spa-views: the page name or address could not be read', e);
        }
      };

      // routers update the route a name function reads after the address changes, so the page is read a moment later
      const schedule = () => {
        if (stopped || timer !== null) return;
        timer = sdkSetTimeout(() => {
          timer = null;
          track();
        }, 0);
      };

      const history = target.history;
      const origPush    = history.pushState;
      const origReplace = history.replaceState;

      const patchedPush = function (...args) {
        const ret = origPush.apply(this, args);
        schedule();
        return ret;
      };
      patchedPush.__cly = true;
      history.pushState = patchedPush;

      const patchedReplace = function (...args) {
        const ret = origReplace.apply(this, args);
        schedule();
        return ret;
      };
      patchedReplace.__cly = true;
      history.replaceState = patchedReplace;

      sdkAddListener(target, 'popstate', schedule);
      sdkAddListener(target, 'hashchange', schedule);

      if (opts.initialView) {
        const name = typeof opts.initialView === 'string' ? opts.initialView : null;
        if (name && client.views.isAutomatic?.()) client.views._startAutomatic(name);
        else if (!name) track();
      }

      ctx.onBehaviorSettingsChanged((payload) => {
        const changed = payload?.changed ?? payload;
        if (!changed || !('avt' in changed)) return;
        lastUrl = null;
        if (client.views.isAutomatic?.()) track();
      });

      // a page that the browser shows again for the back or the forward button counts as a new visit
      const onPageShow = (event) => {
        if (stopped || !event || event.persisted !== true || !client.views.isAutomatic?.()) return;
        client.views._stopAutomatic?.();
        lastUrl = null;
        track();
      };
      sdkAddListener(target, 'pageshow', onPageShow);

      const stop = () => {
        stopped = true;
        sdkRemoveListener(target, 'pageshow', onPageShow);
        if (timer !== null) { sdkClearTimeout(timer); timer = null; }
        sdkRemoveListener(target, 'popstate', schedule);
        sdkRemoveListener(target, 'hashchange', schedule);
        if (history.pushState    && history.pushState.__cly)    history.pushState    = origPush;
        if (history.replaceState && history.replaceState.__cly) history.replaceState = origReplace;
      };
      ctx.onDestroy(stop);
      ctx.onHalt?.(stop);

      return {
        /**
         * Override the name-extractor used on route changes.
         * @param {() => string} fn
         */
        setNameExtractor(fn) {
          if (typeof fn === 'function') nameExtractor = fn;
        },
        /** Force a view-track for the current URL (e.g. on app boot). */
        trackCurrent: track,
      };
    },
  };
}
