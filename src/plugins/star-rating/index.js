/**
 * Star-rating plugin.
 *
 * A thin convenience layer on top of the feedback plugin. The Countly server
 * treats star ratings as a special widget type ("rating"), so the heavy
 * lifting — fetching widget data, presenting it, reporting results — lives
 * in `feedback`. This plugin only exposes the star-rating-specific surface:
 *
 *   - show(options?)  — delegates to feedback.presentWidget(...)
 *   - hide()          — delegates to feedback.hideWidget()
 *   - recordRating({ widget_id, rating, comment?, contactMe?, email? })
 *       Emits a [CLY]_star_rating event directly. `widget_id` is REQUIRED
 *       (legacy recordRatingWidgetWithID parity).
 *   - presentRatingWidgetWithID(id) — sticker-based single rating widget
 *       (/o/feedback/widget → processWidget).
 *   - initializeRatingWidgets(ids?) / enableRatingWidgets({popups|widgets})
 *       — the multi-widget sticker flow (
 *       /o/feedback/multiple-widgets-by-id with target device/page matching).
 *
 * Gates:
 *   - consent bucket: 'star-rating'
 *   - SBS gate: 'tracking' (global)
 *
 * Requires: ['feedback']. If feedback is not registered, install() still
 * succeeds but every method becomes a logging no-op (per spec section 7.10).
 * The core client logs the missing-requires warning at install time.
 */

import { loadCSS } from '../feedback/dom.js';
import { userAgentDeviceDetection } from '../../adapters/browser/user-agent.js';
import { limitValue } from '../../core/limits.js';
import { sdkAddListener } from '../../core/zone-free.js';
import { sharedWidgetPresentation } from '../../core/widget-presentation.js';

const RATING_PROPS = ['rating', 'comment', 'contactMe', 'email', 'platform', 'app_version'];
/** The outline of the smiley on the sticker of a rating widget. */
const SMILEY = 'M248 8C111 8 0 119 0 256s111 248 248 248 248-111 248-248S385 8 248 8zm0 448c-110.3 0-200-89.7-200-200S137.7 56 248 56s200 89.7 200 200-89.7 200-200 200zm105.6-151.4c-25.9 8.3-64.4 13.1-105.6 13.1s-79.6-4.8-105.6-13.1c-9.9-3.1-19.4 5.4-17.7 15.3 7.9 47.1 71.3 80 123.3 80s115.3-32.9 123.3-80c1.6-9.8-7.7-18.4-17.7-15.3zM168 240c17.7 0 32-14.3 32-32s-14.3-32-32-32-32 14.3-32 32 14.3 32 32 32zm160 0c17.7 0 32-14.3 32-32s-14.3-32-32-32-32 14.3-32 32 14.3 32 32 32z';

/**
 * @param {object} [opts] reserved for future use
 */
export function starRating(opts = {}) {
  void opts;
  return {
    name: /** @type {const} */ ('star-rating'),
    consentFeatures: ['star-rating'],
    requires: ['feedback'],
    install(client, ctx) {
      const presentation = sharedWidgetPresentation(ctx);
      const cfg = client.config;

      const requestCtx = {
        deviceId:  () => client.deviceId,
        serverLimits: () => ({
          maxKeyLength:          ctx.behaviorSettings.get('lkl'),
          maxValueSize:          ctx.behaviorSettings.get('lvs'),
          maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
        }),
      };

      const gated = () => {
        if (!ctx.consent.has('star-rating')) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        return false;
      };

      /**
       * Whether a call must be ignored: without the star-rating consent (logged at
       * verbose level) or while the server turned tracking off (a warning).
       * @param {string} fn - the public method, for the log line
       * @returns {boolean}
       */
      const ignoredBy = (fn) => {
        if (!ctx.consent.has('star-rating')) {
          ctx.logger.verbose(`${fn}, consent not given for star-rating; the call is ignored`);
          return true;
        }
        if (ctx.behaviorSettings.get('tracking') === false) {
          ctx.logger.warn(`${fn}, the server turned tracking off; the call is ignored`);
          ctx.logger.code('w505');
          return true;
        }
        return false;
      };

      /**
       * Whether a rating of the older rating widgets is a whole number from
       * 1 to 5 (guide § Legacy Features, recordRatingWidgetWithID).
       * @param {any} n
       * @returns {boolean}
       */
      const isValidRating = (n) => Number.isInteger(n) && n >= 1 && n <= 5;

      if (!ctx.requiresMet) {
        const noop = () => { ctx.logger.warn("star-rating: 'feedback' plugin not registered; no-op"); };
        const api = { show: noop, hide: noop, recordRating: noop };
        return api;
      }

      const isBrowser = typeof document !== 'undefined' && typeof window !== 'undefined';
      const fbWidgetsKey = () => `countly:${client.storageAppKey ?? client.appKey}:cly_fb_widgets`;
      const webViewsOff = (functionName) => {
        if (client.config.disableWebView !== true) return false;
        ctx.logger.warn(`${functionName}, the SDK web views are turned off (disableWebView); no rating widget is shown`);
        return true;
      };

      const directGet = async (path, payload, functionName) => {
        const result = await ctx.direct.send({ path, payload, functionName, consentFeature: 'star-rating' });
        if (result && result.blocked) {
          ctx.logger.warn(`${functionName} blocked by ${result.blocked} gate`);
          return null;
        }
        if (!(result && result.status >= 200 && result.status < 300)) {
          ctx.logger.debug(`${functionName} request failed status:[${result?.status}]`);
          throw new Error(`star-rating: request failed status=${result?.status}`);
        }
        try { return JSON.parse(result.body); }
        catch (e) { ctx.logger.debug(`${functionName} JSON parse failed:[${e}]`); throw new Error('star-rating: response was not valid JSON'); }
      };

      const processWidget = (currentWidget, hasSticker) => {
        if (!isBrowser) { ctx.logger.warn('processWidget, window object is not available. Not processing widget.'); return; }
        if (document.getElementById('countly-feedback-sticker-' + currentWidget._id)) {
          ctx.logger.error('Widget with same ID exists'); return;
        }
        try {
          const wrapper = document.createElement('div');
          wrapper.className = 'countly-iframe-wrapper';
          wrapper.id = 'countly-iframe-wrapper-' + currentWidget._id;
          const closeIcon = document.createElement('span');
          closeIcon.className = 'countly-feedback-close-icon';
          closeIcon.id = 'countly-feedback-close-icon-' + currentWidget._id;
          closeIcon.innerText = 'x';
          const iframe = document.createElement('iframe');
          iframe.name = 'countly-feedback-iframe';
          iframe.id = 'countly-feedback-iframe';
          const query = [
            ['widget_id', currentWidget._id],
            ['app_key', client.appKey],
            ['device_id', client.deviceId],
            ['sdk_version', cfg.sdkVersion],
          ].map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
          iframe.src = presentation.withTheme(`${client.config.url}/feedback?${query}`);
          document.body.appendChild(wrapper);
          wrapper.appendChild(closeIcon);
          wrapper.appendChild(iframe);
          sdkAddListener(closeIcon, 'click', () => {
            const w = document.getElementById('countly-iframe-wrapper-' + currentWidget._id);
            if (w) w.style.display = 'none';
            const bg = document.getElementById('cfbg');
            if (bg) bg.style.display = 'none';
          });
          if (hasSticker) {
            const svgNS = 'http://www.w3.org/2000/svg';
            const svgIcon = document.createElementNS(svgNS, 'svg');
            svgIcon.id = 'feedback-sticker-svg';
            for (const [name, value] of [['aria-hidden', 'true'], ['data-prefix', 'far'], ['data-icon', 'grin'], ['class', 'svg-inline--fa fa-grin fa-w-16'], ['role', 'img'], ['xmlns', svgNS], ['viewBox', '0 0 496 512']]) svgIcon.setAttribute(name, value);
            const svgPath = document.createElementNS(svgNS, 'path');
            svgPath.id = 'smileyPathInStickerSvg';
            svgPath.setAttribute('fill', 'white');
            svgPath.setAttribute('d', SMILEY);
            const stickerText = document.createElement('span');
            stickerText.innerText = currentWidget.trigger_button_text;
            const sticker = document.createElement('div');
            const fontColor = (currentWidget.trigger_font_color && currentWidget.trigger_font_color.length < 7) ? '#' + currentWidget.trigger_font_color : currentWidget.trigger_font_color;
            sticker.style.color = fontColor;
            svgPath.style.fill = fontColor;
            sticker.style.backgroundColor = (currentWidget.trigger_bg_color && currentWidget.trigger_bg_color.length < 7) ? '#' + currentWidget.trigger_bg_color : currentWidget.trigger_bg_color;
            sticker.className = 'countly-feedback-sticker  ' + currentWidget.trigger_position + '-' + currentWidget.trigger_size;
            sticker.id = 'countly-feedback-sticker-' + currentWidget._id;
            svgIcon.appendChild(svgPath);
            sticker.appendChild(svgIcon);
            sticker.appendChild(stickerText);
            document.body.appendChild(sticker);
            sdkAddListener(sticker, 'click', () => {
              const w = document.getElementById('countly-iframe-wrapper-' + currentWidget._id);
              if (w) w.style.display = 'block';
              const bg = document.getElementById('cfbg');
              if (bg) bg.style.display = 'block';
            });
          } else {
            wrapper.style.display = 'block';
            const bg = document.getElementById('cfbg');
            if (bg) bg.style.display = 'block';
          }
        } catch (e) {
          ctx.logger.error('Somethings went wrong while element injecting process: ' + e);
        }
      };

      const api = {
        /**
         * Present the star-rating widget. Delegates to the feedback plugin.
         * In non-browser environments this is a no-op (logs only).
         *
         * @param {{ widget?: object } | undefined} [options]
         */
        show(options) {
          ctx.logger.info('presentRatingWidget, presenting the rating widget');
          if (gated()) return;
          const widget = options?.widget;
          client.feedback.presentWidget(widget);
        },

        /**
         * Tear down a presented widget. Delegates to feedback.hideWidget().
         */
        hide() {
          ctx.logger.info('hideRatingWidget, hiding the rating widget');
          if (gated()) return;
          client.feedback.hideWidget();
        },

        /**
         * Manually record a star-rating event (legacy recordRatingWidgetWithID).
         * Use this when the host app renders its own rating UI
         * instead of using the dashboard widget. The rating must be a whole
         * number from 1 to 5; any other value is ignored with a warning.
         *
         * @param {{ rating: number, comment?: string,
         *           contactMe?: boolean, email?: string,
         *           widget_id?: string }} ratingInfo
         */
        recordRating(ratingInfo) {
          ctx.logger.info(`recordRatingWidgetWithID, recording rating:[${ratingInfo && ratingInfo.rating}], widget_id:[${ratingInfo && ratingInfo.widget_id}]`);
          if (ignoredBy('recordRatingWidgetWithID')) return;
          if (!ratingInfo || typeof ratingInfo !== 'object') {
            ctx.logger.warn('recordRatingWidgetWithID, requires an object argument');
            ctx.logger.code('w700');
            return;
          }
          if (!ratingInfo.widget_id) {
            ctx.logger.warn('recordRatingWidgetWithID, Rating Widget must contain widget_id property');
            ctx.logger.code('w700');
            return;
          }
          if (!isValidRating(ratingInfo.rating)) {
            ctx.logger.warn(`recordRatingWidgetWithID, the rating must be a whole number from 1 to 5; the call is ignored:[${String(ratingInfo.rating)}]`);
            ctx.logger.code('w700');
            return;
          }
          const segmentation = { rating: ratingInfo.rating };
          for (const k of RATING_PROPS) {
            if (k === 'rating') continue;
            if (ratingInfo[k] !== undefined) segmentation[k] = limitValue(ratingInfo[k], requestCtx.serverLimits(), ctx.logger, 'recordRatingWidgetWithID', k);
          }
          if (ratingInfo.widget_id !== undefined) segmentation.widget_id = ratingInfo.widget_id;
          if (!segmentation.platform) segmentation.platform = cfg.platform ?? 'Web';
          if (cfg.appVersion !== undefined && segmentation.app_version === undefined) {
            segmentation.app_version = cfg.appVersion;
          }
          const event = { key: '[CLY]_star_rating', count: 1, segmentation: presentation.withGlobalSegmentation(segmentation) };
          ctx.events.push(ctx.request.formatEvent(event, requestCtx));
        },

        /**
         * Legacy presentRatingWidgetWithID: fetch a single
         * rating widget by id and render it via the sticker flow. Browser-only;
         * STAR_RATING consent; aborts in offline mode.
         * @param {string} id
         */
        presentRatingWidgetWithID(id) {
          if (!isBrowser) { ctx.logger.warn('presentRatingWidgetWithID, window object is not available. Not showing rating widget popup.'); return; }
          ctx.logger.info(`presentRatingWidgetWithID, Showing rating widget popup for the widget with ID: [ ${id} ]`);
          if (webViewsOff('presentRatingWidgetWithID')) return;
          if (!ctx.consent.has('star-rating')) return;
          if (client.config.offlineMode) { ctx.logger.warn('presentRatingWidgetWithID, Cannot show ratingWidget popup in offline mode'); return; }
          directGet('/o/feedback/widget', { ...ctx.direct.base(), widget_id: id }, 'presentRatingWidgetWithID,')
            .then((widget) => { if (widget) processWidget(widget, false); })
            .catch((e) => ctx.logger.error('presentRatingWidgetWithID, ' + e));
        },

        /**
         * Legacy initializeRatingWidgets: fetch the given widget
         * ids, and for each active, device- and page-matched widget render its
         * sticker. When `enableWidgets` is omitted, the ids are read from
         * persistent storage (cly_fb_widgets). Browser-only; STAR_RATING consent.
         * @param {string[]} [enableWidgets]
         */
        initializeRatingWidgets(enableWidgets) {
          if (!isBrowser) { ctx.logger.warn('initializeRatingWidgets, window object is not available. Not initializing rating widgets.'); return; }
          ctx.logger.info(`initializeRatingWidgets, Initializing rating widget with provided widget IDs:[ ${enableWidgets}]`);
          if (webViewsOff('initializeRatingWidgets')) return;
          if (!ctx.consent.has('star-rating')) return;
          const run = (widgetsIds) => {
            const stickers = document.getElementsByClassName('countly-feedback-sticker');
            while (stickers.length > 0) stickers[0].remove();
            directGet('/o/feedback/multiple-widgets-by-id', { ...ctx.direct.base(), widgets: JSON.stringify(widgetsIds) }, 'initializeRatingWidgets,')
              .then((widgets) => {
                if (!Array.isArray(widgets)) return;
                for (let i = 0; i < widgets.length; i++) {
                  if (widgets[i].is_active !== 'true') continue;
                  const currentDevice = userAgentDeviceDetection();
                  if (!widgets[i].target_devices || !widgets[i].target_devices[currentDevice]) continue;
                  if (typeof widgets[i].hide_sticker === 'string') widgets[i].hide_sticker = widgets[i].hide_sticker === 'true';
                  if (widgets[i].target_page === 'all' && !widgets[i].hide_sticker) { processWidget(widgets[i], true); continue; }
                  const pages = widgets[i].target_pages || [];
                  for (let k = 0; k < pages.length; k++) {
                    const isWildcardMatched = pages[k].substr(0, pages[k].length - 1) === window.location.pathname.substr(0, pages[k].length - 1);
                    const isFullPathMatched = pages[k] === window.location.pathname;
                    const isContainAsterisk = pages[k].includes('*');
                    if (((isContainAsterisk && isWildcardMatched) || isFullPathMatched) && !widgets[i].hide_sticker) processWidget(widgets[i], true);
                  }
                }
              })
              .catch((e) => ctx.logger.error('initializeRatingWidgets, ' + e));
          };
          if (enableWidgets) run(enableWidgets);
          else Promise.resolve(ctx.storage.get(fbWidgetsKey())).then((raw) => {
            let ids = raw;
            if (typeof raw === 'string') { try { ids = JSON.parse(raw); } catch { ids = raw; } }
            run(ids);
          });
        },

        /**
         * Legacy enableRatingWidgets: persist the widget ids,
         * load the feedback CSS, inject the #cfbg overlay, and initialize the
         * stickers. Browser-only; STAR_RATING consent; aborts in offline mode.
         * @param {{ popups?: string[], widgets?: string[] }} params
         */
        enableRatingWidgets(params) {
          if (!isBrowser) { ctx.logger.warn('enableRatingWidgets, window object is not available. Not enabling rating widgets.'); return; }
          ctx.logger.info('enableRatingWidgets, Enabling rating widget with params:', params);
          if (webViewsOff('enableRatingWidgets')) return;
          if (!ctx.consent.has('star-rating')) return;
          if (client.config.offlineMode) { ctx.logger.warn('enableRatingWidgets, Cannot enable rating widgets in offline mode'); return; }
          const enableWidgets = params?.popups || params?.widgets;
          Promise.resolve(ctx.storage.set(fbWidgetsKey(), JSON.stringify(enableWidgets))).catch(() => {});
          loadCSS(client.config.url + '/star-rating/stylesheets/countly-feedback-web.css');
          if (enableWidgets && enableWidgets.length > 0) {
            document.body.insertAdjacentHTML('beforeend', '<div id="cfbg"></div>');
            api.initializeRatingWidgets(enableWidgets);
          } else {
            ctx.logger.warn('enableRatingWidgets, You should provide at least one widget id as param. Read documentation for more detail. https://resources.count.ly/plugins/feedback');
            ctx.logger.code('w700');
          }
        },
      };

      return api;
    },
  };
}
