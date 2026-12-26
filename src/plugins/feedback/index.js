/**
 * Feedback plugin.
 *
 * Wire format (matches countly-sdk-js):
 *   - POST {url}/o/sdk with method=feedback and the base parameters → list of widgets
 *   - POST {url}/o/surveys/{type}/widget with widget_id and the base parameters → widget data
 *   - /i?events=[{ key: '[CLY]_nps' | '[CLY]_survey' | '[CLY]_star_rating',
 *                  segmentation: { widget_id, ...result } }]
 *
 * The two read endpoints are issued as **direct** transport sends (NOT through
 * the request queue) because the caller awaits the response; they never
 * reject, and an optional callback gets the value and the error text. The
 * write path (`reportFeedback`) goes through the events plugin's batched
 * event queue.
 *
 * `presentWidget` injects a full-page iframe modal in a browser env, pointing
 * at the type-specific `{url}/feedback/{nps|survey|rating}` endpoint with the
 * legacy param set (widget_id, app_key, device_id, sdk_name, platform,
 * app_version, sdk_version, custom JSON blob, origin, widget_v=web); in a
 * non-browser env it logs at info level and no-ops.
 *
 * Gates:
 *   - consent bucket: 'feedback'
 *   - SBS gate: 'tracking' (global)
 *
 * Event keys are mapped from widget.type (SDK Development Guide, Feedback Implementation
 * Logic — Internal event keys for feedback widgets):
 *   nps    -> [CLY]_nps
 *   survey -> [CLY]_survey
 *   rating -> [CLY]_star_rating
 */

import { loadCSS, getResolution } from './dom.js';
import { getDocHeight } from '../browser/dom-dims.js';
import { parseUrlParts, stripTrailingSlash } from '../../adapters/shared/url-parts.js';
import { limitKey, limitValue } from '../../core/limits.js';
import { sdkSetTimeout, sdkClearTimeout, sdkAddListener, sdkRemoveListener } from '../../core/zone-free.js';
import { sharedWidgetPresentation } from '../../core/widget-presentation.js';

const EVENT_KEY_BY_TYPE = {
  nps:    '[CLY]_nps',
  survey: '[CLY]_survey',
  rating: '[CLY]_star_rating',
};

const WIDGET_DATA_PATH_BY_TYPE = {
  nps:    '/o/surveys/nps/widget',
  survey: '/o/surveys/survey/widget',
  rating: '/o/surveys/rating/widget',
};

/** The platform of a site, as the server's widget pages name it. */
const SITE_PLATFORM = 'Web';

/**
 * @param {object} [opts] reserved for future use
 */
export function feedback(opts = {}) {
  void opts;
  return {
    name: /** @type {const} */ ('feedback'),
    consentFeatures: ['feedback'],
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

      const gated = () => ctx.direct.gate({ consentFeature: 'feedback' });

      /**
       * Send an immediate request of the feedback feature and parse its
       * answer. Never throws: a gate, a failed send, a non-2xx status or an
       * answer that is not JSON come back as an error text.
       * @param {string} path
       * @param {Record<string, any>} payload
       * @param {string} functionName
       * @returns {Promise<{ value: any, error: string|null }>}
       */
      const directGet = async (path, payload, functionName) => {
        const fn = functionName || 'getAvailableFeedbackWidgets';
        let result;
        try {
          result = await ctx.direct.send({ path, payload, functionName, consentFeature: 'feedback' });
        } catch (e) {
          ctx.logger.debug(`${fn} request failed:[${e}]`);
          return { value: null, error: `feedback: the request failed:[${e}]` };
        }
        if (result && result.blocked) return { value: null, error: `feedback: blocked by ${result.blocked} gate` };
        if (!(result && result.status >= 200 && result.status < 300)) {
          ctx.logger.debug(`${fn} request failed status:[${result?.status}]`);
          return { value: null, error: `feedback: request failed status=${result?.status}` };
        }
        try { return { value: JSON.parse(result.body), error: null }; }
        catch (e) {
          ctx.logger.debug(`${fn} error while parsing feedback widgets list:[${e}]`);
          return { value: null, error: 'feedback: response was not valid JSON' };
        }
      };

      /**
       * Call a method's callback, when one was given, without letting it
       * break the SDK.
       * @param {string} fn - the public method, for the log line
       * @param {Function|undefined} callback
       * @param {any} value
       * @param {string|null} error
       */
      const answer = (fn, callback, value, error) => {
        if (typeof callback !== 'function') return;
        try { callback(value, error); }
        catch (e) { ctx.logger.error(`${fn}, the callback threw:[${e}]`); }
      };

      /**
       * Log why a gated call was not made: consent at verbose level, like
       * every call without consent, the other gates at debug level.
       * @param {string} fn
       * @param {string} gate
       */
      const logGate = (fn, gate) => {
        if (gate === 'consent') ctx.logger.verbose(`${fn}, consent not given for feedback; the call is ignored`);
        else ctx.logger.debug(`${fn}, blocked by ${gate} gate; the call is ignored`);
      };

      const isBrowser = typeof document !== 'undefined' && typeof window !== 'undefined';

      const normalizeSegmentation = (segmentation) => {
        if (!segmentation || typeof segmentation !== 'object' || Object.keys(segmentation).length === 0) {
          return null;
        }
        return segmentation;
      };

      let currentWrapper = null;
      let currentCallbacks = null;
      let loadTimer = null;
      const LOAD_TIMEOUT_MS = 60000;

      /**
       * Call the onClosed callback of the shown widget, once.
       */
      const notifyClosed = () => {
        const callbacks = currentCallbacks;
        currentCallbacks = null;
        if (callbacks && typeof callbacks.onClosed === 'function') {
          try { callbacks.onClosed(); } catch (e) { ctx.logger.error(`present_feedback_widget, the onClosed callback threw:[${e}]`); }
        }
      };
      let messageListener = null;
      let resizeListener  = null;
      let resizeDebounce  = null;

      const detachListeners = () => {
        if (messageListener) { sdkRemoveListener(window, 'message', messageListener); messageListener = null; }
        if (resizeListener)  { sdkRemoveListener(window, 'resize', resizeListener);  resizeListener = null; }
        if (resizeDebounce)  { sdkClearTimeout(resizeDebounce); resizeDebounce = null; }
      };
      ctx.onHalt(detachListeners);
      ctx.onDestroy(detachListeners);
      ctx.onConsentChanged(() => {
        if (!currentWrapper || ctx.consent.has('feedback')) return;
        teardown();
        notifyClosed();
      });

      const teardown = () => {
        detachListeners();
        if (loadTimer) { sdkClearTimeout(loadTimer); loadTimer = null; }
        if (currentWrapper && currentWrapper.parentNode) currentWrapper.parentNode.removeChild(currentWrapper);
        const csbg = document.getElementById('csbg');
        if (csbg && csbg.parentNode) csbg.parentNode.removeChild(csbg);
        currentWrapper = null;
      };

      const interpretFeedbackWidgetMessage = (messageEvent, wrapper, iframe) => {
        if (!iframe || messageEvent.source !== iframe.contentWindow) return;
        let data = {};
        try {
          if (typeof messageEvent.data === 'object' && messageEvent.data !== null) data = messageEvent.data;
          else data = JSON.parse(messageEvent.data);
        } catch (ex) {
          ctx.logger.error(`interpretFeedbackWidgetMessage, Error while parsing message body ${ex}`);
        }
        const { resize_me, close } = data;
        if (resize_me) {
          if (!resize_me.l || !resize_me.p) {
            ctx.logger.error('interpretFeedbackWidgetMessage, Invalid resize object');
            return;
          }
          const res = getResolution();
          let dim = resize_me.p;
          if (res && res.width >= res.height) dim = resize_me.l;
          wrapper.style.height = dim.h + 'px';
          wrapper.style.width  = dim.w + 'px';
          wrapper.style.top    = dim.y + 'px';
          wrapper.style.left   = dim.x + 'px';
          iframe.style.height  = dim.h + 'px';
          iframe.style.width   = dim.w + 'px';
          iframe.style.top     = dim.y + 'px';
          iframe.style.left    = dim.x + 'px';
          return;
        }
        if (close && (close === true || close === 1)) {
          wrapper.style.display = 'none';
          iframe.style.display = 'none';
          const csbg = document.getElementById('csbg');
          if (csbg) csbg.style.display = 'none';
          ctx.logger.debug('interpretFeedbackWidgetMessage, Closed the widget');
          notifyClosed();
        }
      };

      const present = (presentableFeedback, id, className, feedbackWidgetSegmentation, callbacks) => {
        let finished = false;
        const finish = (error) => {
          if (finished) return;
          finished = true;
          if (callbacks && typeof callbacks.onFinished === 'function') {
            try { callbacks.onFinished(error); } catch (e) { ctx.logger.error(`present_feedback_widget, the onFinished callback threw:[${e}]`); }
          }
        };
        if (!isBrowser) { ctx.logger.warn('present_feedback_widget, window object is not available. Not presenting feedback widget.'); finish('the page has no window'); return; }
        if (client.config.disableWebView === true) {
          ctx.logger.warn('present_feedback_widget, the SDK web views are turned off (disableWebView); the widget is not shown');
          finish('the SDK web views are turned off (disableWebView)');
          return;
        }
        const gate = gated();
        if (gate) {
          ctx.logger.warn(`present_feedback_widget, blocked by ${gate} gate; the widget is not shown`);
          finish(`the widget is not shown: blocked by ${gate}`);
          return;
        }
        if (!presentableFeedback || typeof presentableFeedback !== 'object' || Array.isArray(presentableFeedback)) {
          ctx.logger.warn('present_feedback_widget, Please provide at least one feedback widget object.');
          ctx.logger.code('w700');
          finish('no feedback widget object was given');
          return;
        }
        if (client.content?._isContentShown?.() === true) {
          ctx.logger.warn('present_feedback_widget, content is on screen; the widget is not shown');
          finish('the widget is not shown while content is on screen');
          return;
        }
        feedbackWidgetSegmentation = normalizeSegmentation(feedbackWidgetSegmentation);
        try {
          const serverUrl = client.config.url;
          let url = serverUrl;
          if (presentableFeedback.type === 'nps') url += '/feedback/nps';
          else if (presentableFeedback.type === 'survey') url += '/feedback/survey';
          else if (presentableFeedback.type === 'rating') url += '/feedback/rating';
          else {
            ctx.logger.warn('present_feedback_widget, Feedback widget only accepts nps, rating and survey types.');
            ctx.logger.code('w700');
            finish('the widget type must be nps, survey or rating');
            return;
          }

          const passedOrigin = (typeof window !== 'undefined' && (window.origin || (window.location && window.location.origin))) || '';
          let feedbackWidgetFamily;
          if (presentableFeedback.type === 'rating') {
            feedbackWidgetFamily = 'ratings';
            loadCSS(serverUrl + '/star-rating/stylesheets/countly-feedback-web.css');
          } else {
            loadCSS(serverUrl + '/surveys/stylesheets/countly-surveys.css');
            feedbackWidgetFamily = 'surveys';
          }

          // links of the widget open in a new tab (tc), and the compact layout for small windows is supported (cm)
          const custom = { tc: 1, cm: 1 };
          const widgetSegmentation = presentation.withGlobalSegmentation(feedbackWidgetSegmentation);
          if (Object.keys(widgetSegmentation).length) custom.sg = widgetSegmentation;
          const resInfo = getResolution();
          if (resInfo) { custom.width = resInfo.width; custom.height = resInfo.height; }
          const query = [
            ['widget_id', presentableFeedback._id],
            ['app_key', client.appKey],
            ['device_id', client.deviceId],
            ['sdk_name', cfg.sdkName],
            ['platform', cfg.platform ?? SITE_PLATFORM],
            ['app_version', cfg.appVersion],
            ['sdk_version', cfg.sdkVersion],
            ['custom', JSON.stringify(custom)],
            ['origin', passedOrigin],
          ];
          const providedPath = serverUrl ? stripTrailingSlash(parseUrlParts(serverUrl).pathname) : '';
          if (providedPath) query.push(['provided_url', providedPath]);
          query.push(['widget_v', 'web']);
          url = presentation.withTheme(url + '?' + query.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&'));

          const iframe = document.createElement('iframe');
          iframe.src = url;
          iframe.name = 'countly-' + feedbackWidgetFamily + '-iframe';
          iframe.id = 'countly-' + feedbackWidgetFamily + '-iframe';
          let initiated = false;
          iframe.onload = () => {
            if (loadTimer) { sdkClearTimeout(loadTimer); loadTimer = null; }
            finish(null);
            if (initiated) {
              const w = document.getElementById('countly-' + feedbackWidgetFamily + '-wrapper-' + presentableFeedback._id);
              if (w) w.style.display = 'none';
              const bg = document.getElementById('csbg');
              if (bg) bg.style.display = 'none';
            }
            initiated = true;
          };

          let overlay = document.getElementById('csbg');
          while (overlay) { overlay.remove(); overlay = document.getElementById('csbg'); }
          const oldWrappers = document.getElementsByClassName('countly-' + feedbackWidgetFamily + '-wrapper');
          while (oldWrappers.length > 0) oldWrappers[0].remove();
          detachListeners();

          const wrapper = document.createElement('div');
          const wrapperClass = 'countly-' + feedbackWidgetFamily + '-wrapper';
          wrapper.className = wrapperClass + ' ' + wrapperClass + '--' + presentableFeedback.type;
          wrapper.id = 'countly-' + feedbackWidgetFamily + '-wrapper-' + presentableFeedback._id;
          if (presentableFeedback.type === 'survey' && presentableFeedback.appearance && presentableFeedback.appearance.position) {
            wrapper.className += ' ' + presentableFeedback.appearance.position;
          }

          let element = document.body;
          let found = false;
          if (id) {
            if (document.getElementById(id)) { element = document.getElementById(id); found = true; }
            else {
              ctx.logger.warn('present_feedback_widget, Provided ID not found.');
              ctx.logger.code('w700');
            }
          }
          if (!found && className) {
            if (document.getElementsByClassName(className)[0]) element = document.getElementsByClassName(className)[0];
            else {
              ctx.logger.warn('present_feedback_widget, Provided class not found.');
              ctx.logger.code('w700');
            }
          }

          element.insertAdjacentHTML('beforeend', '<div id="csbg"></div>');
          element.appendChild(wrapper);
          if (presentableFeedback.type === 'rating') {
            const ratingsOverlay = document.createElement('div');
            ratingsOverlay.className = 'countly-ratings-overlay';
            ratingsOverlay.id = 'countly-ratings-overlay-' + presentableFeedback._id;
            wrapper.appendChild(ratingsOverlay);
            sdkAddListener(ratingsOverlay, 'click', () => {
              const w = document.getElementById('countly-ratings-wrapper-' + presentableFeedback._id);
              if (w) w.style.display = 'none';
            });
          }
          wrapper.appendChild(iframe);

          currentWrapper = wrapper;
          currentCallbacks = callbacks || null;
          if (loadTimer) sdkClearTimeout(loadTimer);
          loadTimer = sdkSetTimeout(() => {
            loadTimer = null;
            ctx.logger.error('present_feedback_widget, the widget page did not load within 60 seconds; it is closed');
            currentCallbacks = null;
            teardown();
            finish('the widget page did not load within 60 seconds');
          }, LOAD_TIMEOUT_MS);

          messageListener = (event) => interpretFeedbackWidgetMessage(event, wrapper, iframe);
          sdkAddListener(window, 'message', messageListener);
          resizeListener = () => {
            if (resizeDebounce) sdkClearTimeout(resizeDebounce);
            resizeDebounce = sdkSetTimeout(() => {
              resizeDebounce = null;
              const fi = document.getElementById('countly-' + feedbackWidgetFamily + '-iframe');
              if (!fi || !fi.contentWindow) return;
              fi.contentWindow.postMessage({ type: 'resize', width: window.innerWidth, height: window.innerHeight }, '*');
            }, 200);
          };
          sdkAddListener(window, 'resize', resizeListener);

          const showSurvey = (fb) => {
            const w = document.getElementById('countly-surveys-wrapper-' + fb._id);
            if (w) w.style.display = 'block';
            const bg = document.getElementById('csbg');
            if (bg) bg.style.display = 'block';
          };
          const showRatingForFeedbackWidget = (fb) => {
            const oldStickers = document.getElementsByClassName('countly-feedback-sticker');
            while (oldStickers.length > 0) oldStickers[0].remove();
            const ap = fb.appearance || {};
            if (!ap.hideS) {
              const sticker = document.createElement('div');
              sticker.innerText = ap.text;
              sticker.style.color = (ap.text_color && ap.text_color.length < 7) ? '#' + ap.text_color : ap.text_color;
              sticker.style.backgroundColor = (ap.bg_color && ap.bg_color.length < 7) ? '#' + ap.bg_color : ap.bg_color;
              sticker.className = 'countly-feedback-sticker  ' + ap.position + '-' + ap.size;
              sticker.id = 'countly-feedback-sticker-' + fb._id;
              document.body.appendChild(sticker);
              sdkAddListener(sticker, 'click', () => {
                const w = document.getElementById('countly-ratings-wrapper-' + fb._id);
                if (w) w.style.display = 'flex';
                const bg = document.getElementById('csbg');
                if (bg) bg.style.display = 'block';
              });
            }
            const closeIcon = document.getElementById('countly-feedback-close-icon-' + fb._id);
            if (closeIcon) sdkAddListener(closeIcon, 'click', () => {
              const w = document.getElementById('countly-ratings-wrapper-' + fb._id);
              if (w) w.style.display = 'none';
              const bg = document.getElementById('csbg');
              if (bg) bg.style.display = 'none';
            });
          };

          if (presentableFeedback.type === 'survey') {
            let surveyShown = false;
            const policy = presentableFeedback.showPolicy;
            if (policy === 'afterPageLoad') {
              if (document.readyState === 'complete') { if (!surveyShown) { surveyShown = true; showSurvey(presentableFeedback); } }
              else sdkAddListener(document, 'readystatechange', (e) => { if (e.target.readyState === 'complete' && !surveyShown) { surveyShown = true; showSurvey(presentableFeedback); } });
            } else if (policy === 'afterConstantDelay') {
              sdkSetTimeout(() => { if (!surveyShown) { surveyShown = true; showSurvey(presentableFeedback); } }, 10000);
            } else if (policy === 'onAbandon') {
              const attach = () => sdkAddListener(document, 'mouseleave', () => { if (!surveyShown) { surveyShown = true; showSurvey(presentableFeedback); } });
              if (document.readyState === 'complete') attach();
              else sdkAddListener(document, 'readystatechange', (e) => { if (e.target.readyState === 'complete') attach(); });
            } else if (policy === 'onScrollHalfwayDown') {
              sdkAddListener(window, 'scroll', () => {
                if (surveyShown) return;
                const scrollY = Math.max(window.scrollY, document.body.scrollTop, document.documentElement.scrollTop);
                if (scrollY >= (getDocHeight() / 2)) { surveyShown = true; showSurvey(presentableFeedback); }
              });
            } else if (!surveyShown) { surveyShown = true; showSurvey(presentableFeedback); }
          } else if (presentableFeedback.type === 'nps') {
            wrapper.style.display = 'block';
            document.getElementById('csbg').style.display = 'block';
          } else if (presentableFeedback.type === 'rating') {
            let ratingShown = false;
            if (document.readyState === 'complete') { if (!ratingShown) { ratingShown = true; showRatingForFeedbackWidget(presentableFeedback); } }
            else sdkAddListener(document, 'readystatechange', (e) => { if (e.target.readyState === 'complete' && !ratingShown) { ratingShown = true; showRatingForFeedbackWidget(presentableFeedback); } });
          }
        } catch (e) {
          ctx.logger.error('present_feedback_widget, Something went wrong while presenting the widget: ' + e);
          finish(`the widget could not be shown: ${e}`);
        }
      };

      /**
       * Present a widget of a type chosen from the current widget list: by
       * nameIDorTag (an ID match wins, then a name match, then the first tag
       * match), or the first widget of the type without it. A nameIDorTag
       * that matches nothing shows nothing and reports an error.
       * @param {'nps'|'survey'|'rating'} type
       * @param {string} [nameIDorTag]
       * @param {{ onFinished?: Function, onClosed?: Function }} [callbacks]
       */
      const showWidgetOfType = (type, nameIDorTag, callbacks) => {
        ctx.logger.info(`showWidget, Showing ${type} widget, nameIDorTag:[${nameIDorTag}]`);
        const fail = (message) => {
          ctx.logger.warn(`showWidget, ${message}`);
          if (callbacks && typeof callbacks.onFinished === 'function') {
            try { callbacks.onFinished(message); } catch (e) { ctx.logger.error(`showWidget, the onFinished callback threw:[${e}]`); }
          }
        };
        api.getWidgets(undefined, (list, error) => {
          if (error) { fail(`Error while getting feedback widgets list: ${error}`); return; }
          const ofType = (Array.isArray(list) ? list : []).filter((w) => w.type === type);
          let widget;
          if (typeof nameIDorTag === 'string' && nameIDorTag.length) {
            widget = ofType.find((w) => w._id === nameIDorTag)
              || ofType.find((w) => w.name === nameIDorTag)
              || ofType.find((w) => Array.isArray(w.tg) && w.tg.includes(nameIDorTag));
            if (!widget) { fail(`no ${type} widget matches:[${nameIDorTag}]`); return; }
          } else {
            widget = ofType[0];
          }
          if (!widget) { fail(`No ${type} widget found.`); return; }
          present(widget, null, null, null, callbacks);
        });
      };

      /**
       * presentNPS / presentSurvey / presentRating: a widget object is shown
       * as it is; a nameIDorTag (or nothing) picks the widget from the list.
       */
      const presentOfType = (type, widgetOrNameIDorTag, segmentationOrCallbacks, callbacks) => {
        if (widgetOrNameIDorTag && typeof widgetOrNameIDorTag === 'object') {
          present({ ...widgetOrNameIDorTag, type }, undefined, undefined, segmentationOrCallbacks, callbacks);
          return;
        }
        showWidgetOfType(type, widgetOrNameIDorTag, segmentationOrCallbacks);
      };

      /**
       * The widget list entries the SDK can show: entries without an ID or of
       * another type are dropped with a log; each kept entry also gets the
       * guide's field names (widgetId, tags, widgetVersion).
       * @param {any[]} list
       * @returns {object[]}
       */
      const mapWidgets = (list) => {
        const out = [];
        for (const w of list) {
          if (!w || typeof w !== 'object' || typeof w._id !== 'string' || !w._id.length || !EVENT_KEY_BY_TYPE[w.type]) {
            ctx.logger.debug(`getAvailableFeedbackWidgets, dropping a widget without an ID or with an unknown type:[${JSON.stringify(w)}]`);
            continue;
          }
          out.push({ ...w, widgetId: w._id, tags: Array.isArray(w.tg) ? w.tg : [], widgetVersion: w.wv === undefined ? null : w.wv });
        }
        return out;
      };

      const api = {
        /**
         * Fetch the list of feedback widgets this user may see now (guide
         * getAvailableFeedbackWidgets). Resolves with an array of `{ _id,
         * type, name, widgetId, tags, widgetVersion, ... }` records, and with
         * an empty array when the call could not be made or the answer was
         * not usable; it never rejects. The callback, when given, gets the
         * list and null, or an empty list and the error text.
         *
         * The wire always uses `av` (matching the /i convention) — a legacy
         * `app_version` key in `filters` is accepted for back-compat and
         * mapped onto `av`, overriding the client config's appVersion.
         *
         * @param {{ av?: string, app_version?: string }} [filters]
         * @param {(widgets: Array<object>, error: string|null) => void} [callback]
         * @returns {Promise<Array<object>>}
         */
        async getWidgets(filters = {}, callback) {
          ctx.logger.info('getAvailableFeedbackWidgets, fetching the list of available feedback widgets');
          const cb = typeof filters === 'function' ? filters : callback;
          const options = filters && typeof filters === 'object' ? filters : {};
          const done = (widgets, error) => { answer('getAvailableFeedbackWidgets', cb, widgets, error); return widgets; };
          const gate = gated();
          if (gate) {
            logGate('getAvailableFeedbackWidgets', gate);
            return done([], `feedback: blocked by ${gate} gate`);
          }

          const payload = { ...ctx.direct.base(), method: 'feedback' };
          const av = options.av ?? options.app_version ?? cfg.appVersion;
          if (av !== undefined) payload.av = av;

          const { value, error } = await directGet('/o/sdk', payload, 'get_available_feedback_widgets,');
          if (error) return done([], error);
          if (Array.isArray(value)) return done(mapWidgets(value), null);
          if (value && Array.isArray(value.result)) return done(mapWidgets(value.result), null);
          return done([], null);
        },

        /**
         * Fetch the data required to render a specific widget (questions,
         * options, message, etc.). Resolves with the widget data, or with
         * null when the call could not be made or the answer was not usable;
         * it never rejects. The callback, when given, gets the data and null,
         * or null and the error text.
         *
         * Unlike getWidgets (which keeps the short `/i`-convention `av` key),
         * this getFeedbackWidgetData payload uses the LONG `app_version` key —
         * matching legacy verbatim.
         *
         * @param {{ _id: string, type: 'nps' | 'survey' | 'rating' }} widget
         * @param {(data: object|null, error: string|null) => void} [callback]
         * @returns {Promise<object|null>}
         */
        async getWidgetData(widget, callback) {
          ctx.logger.info(`getFeedbackWidgetData, fetching widget data for widget:[${widget && widget._id}]`);
          const done = (data, error) => { answer('getFeedbackWidgetData', callback, data, error); return data; };
          if (!widget || typeof widget !== 'object' || !widget._id || !widget.type) {
            ctx.logger.warn('getFeedbackWidgetData, the widget must have an _id and a type; the call is ignored');
            ctx.logger.code('w700');
            return done(null, 'feedback: widget must have { _id, type }');
          }
          const path = WIDGET_DATA_PATH_BY_TYPE[widget.type];
          if (!path) {
            ctx.logger.warn(`getFeedbackWidgetData, unknown widget type:[${widget.type}]; the call is ignored`);
            ctx.logger.code('w700');
            return done(null, `feedback: unknown widget type '${widget.type}'`);
          }
          const gate = gated();
          if (gate) {
            logGate('getFeedbackWidgetData', gate);
            return done(null, `feedback: blocked by ${gate} gate`);
          }

          const payload = {
            ...ctx.direct.base(),
            widget_id:   widget._id,
            shown:       1,
            platform:    cfg.platform ?? SITE_PLATFORM,
          };
          if (cfg.appVersion !== undefined) payload.app_version = cfg.appVersion;
          const { value, error } = await directGet(path, payload, 'getFeedbackWidgetData,');
          return done(error ? null : value, error);
        },

        /**
         * Report a widget's result from the app's own UI (legacy
         * reportFeedbackWidgetManually). Records a [CLY]_nps / [CLY]_survey /
         * [CLY]_star_rating event with `widget_id`, `platform`, `app_version`
         * and every entry of the result, and moves the event queue into a
         * request right away. A null or omitted result records the widget as
         * closed. An NPS rating must be a whole number from 0 to 10 and a
         * rating widget's from 1 to 5; otherwise nothing is recorded. Omitted
         * in offline mode.
         *
         * @param {{ _id: string, type: 'nps' | 'survey' | 'rating' }} widget
         * @param {object} [widgetData] - widget data from getWidgetData; only checked against the widget
         * @param {Record<string, any> | null} [result]
         */
        reportFeedback(widget, widgetData, result) {
          ctx.logger.info(`reportFeedbackWidgetManually, reporting feedback for widget:[${widget && widget._id}], type:[${widget && widget.type}]`);
          const gate = gated();
          if (gate === 'consent') {
            ctx.logger.verbose('reportFeedbackWidgetManually, consent not given for feedback; the call is ignored');
            return;
          }
          if (gate) {
            ctx.logger.debug(`reportFeedbackWidgetManually, blocked by ${gate} gate; the call is ignored`);
            return;
          }
          if (!widget || typeof widget !== 'object' || !widget._id || !widget.type) {
            ctx.logger.warn('reportFeedbackWidgetManually, widget must have { _id, type }');
            ctx.logger.code('w700');
            return;
          }
          const key = EVENT_KEY_BY_TYPE[widget.type];
          if (!key) {
            ctx.logger.warn(`reportFeedbackWidgetManually, widget has an unacceptable type:[${widget.type}]`);
            ctx.logger.code('w700');
            return;
          }
          if (widgetData && typeof widgetData === 'object'
              && ((widgetData._id !== undefined && widgetData._id !== widget._id)
                || (widgetData.type !== undefined && widgetData.type !== widget.type))) {
            ctx.logger.warn(`reportFeedbackWidgetManually, widget data does not match the widget:[${widget._id}]`);
          }
          const segmentation = { widget_id: widget._id, platform: cfg.platform ?? SITE_PLATFORM };
          if (cfg.appVersion !== undefined) segmentation.app_version = cfg.appVersion;
          if (result === undefined || result === null) {
            segmentation.closed = 1;
          } else {
            if (typeof result !== 'object' || Array.isArray(result)) {
              ctx.logger.warn('reportFeedbackWidgetManually, result must be an object or null');
              ctx.logger.code('w700');
              return;
            }
            const range = widget.type === 'nps' ? [0, 10] : widget.type === 'rating' ? [1, 5] : null;
            if (range && !(Number.isInteger(result.rating) && result.rating >= range[0] && result.rating <= range[1])) {
              ctx.logger.warn(`reportFeedbackWidgetManually, rating must be a whole number from ${range[0]} to ${range[1]}:[${result.rating}]; not recorded`);
              ctx.logger.code('w700');
              return;
            }
            const lim = requestCtx.serverLimits();
            for (const [k, v] of Object.entries(result)) {
              if (v === null || v === undefined) {
                ctx.logger.warn(`reportFeedbackWidgetManually, dropping the result entry with a null value:[${k}]`);
                continue;
              }
              segmentation[limitKey(k, lim, ctx.logger, 'reportFeedbackWidgetManually')] = limitValue(v, lim, ctx.logger, 'reportFeedbackWidgetManually', k);
            }
          }
          ctx.events.push(ctx.request.formatEvent({ key, count: 1, segmentation: presentation.withGlobalSegmentation(segmentation) }, requestCtx));
        },

        /**
         * Present the widget in a host UI. In a browser env this injects a
         * full-page iframe modal pointing at the type-specific
         * `{url}/feedback/{nps|survey|rating}` endpoint and listens for
         * `postMessage` events from the iframe; non-browser envs log at info
         * level and no-op. An invalid/missing `widget.type` aborts without
         * injecting any DOM.
         *
         * @param {{ _id: string, type: 'nps' | 'survey' | 'rating' }} widget
         * @param {Record<string, any>} [segmentation] optional `custom.sg` blob
         * @param {{ onFinished?: (error: string|null) => void, onClosed?: () => void }} [callbacks]
         *   onFinished(null) once the widget page has loaded, onFinished(error) when
         *   it could not be shown (also after 60 seconds without loading);
         *   onClosed() when the widget is closed
         */
        presentWidget(widget, segmentation, callbacks) {
          ctx.logger.info(`presentFeedbackWidget, presenting widget:[${widget && widget._id}], type:[${widget && widget.type}]`);
          present(widget, undefined, undefined, segmentation, callbacks);
        },

        /**
         * Present an NPS, survey or rating widget. Given a widget object, it
         * is shown like presentWidget(widget, segmentation, callbacks). Given
         * a nameIDorTag, or nothing, the widget is picked from the current
         * list (ID, then name, then tag; never another widget), and the
         * second argument holds the callbacks.
         */
        presentNPS(widgetOrNameIDorTag, segmentationOrCallbacks, callbacks)    { presentOfType('nps', widgetOrNameIDorTag, segmentationOrCallbacks, callbacks); },
        presentSurvey(widgetOrNameIDorTag, segmentationOrCallbacks, callbacks) { presentOfType('survey', widgetOrNameIDorTag, segmentationOrCallbacks, callbacks); },
        presentRating(widgetOrNameIDorTag, segmentationOrCallbacks, callbacks) { presentOfType('rating', widgetOrNameIDorTag, segmentationOrCallbacks, callbacks); },

        /**
         * Whether a presented widget is on the page and not closed. The content
         * zone fetches no content meanwhile.
         * @returns {boolean}
         */
        _isWidgetShown() {
          return !!currentWrapper
            && currentWrapper.isConnected !== false
            && currentWrapper.style.display !== 'none';
        },

        /**
         * Tear down any presented widget. Safe to call when nothing is shown.
         */
        hideWidget() {
          if (!isBrowser) {
            ctx.logger.info('hideWidget, no-op in non-browser env');
            return;
          }
          teardown();
        },

        /**
         * Legacy present_feedback_widget with explicit DOM mount targets
         * (used by the shim's `present_feedback_widget`).
         * @param {object} widget
         * @param {string} [id] DOM element id to mount into
         * @param {string} [className] DOM class to mount into
         * @param {object} [segmentation] optional `custom.sg` blob
         */
        present(widget, id, className, segmentation) { present(widget, id, className, segmentation); },

        /**
         * Legacy feedback.showNPS/showSurvey/showRating: fetch
         * the widget list and present the first widget of the type, or the one
         * matching `nameIDorTag` (name, _id, or tag).
         * @param {string} [nameIDorTag]
         * @param {{ onFinished?: (error: string|null) => void, onClosed?: () => void }} [callbacks]
         */
        showNPS(nameIDorTag, callbacks)    { showWidgetOfType('nps', nameIDorTag, callbacks); },
        /**
         * The same for a survey.
         * @param {string} [nameIDorTag]
         * @param {{ onFinished?: (error: string|null) => void, onClosed?: () => void }} [callbacks]
         */
        showSurvey(nameIDorTag, callbacks) { showWidgetOfType('survey', nameIDorTag, callbacks); },
        /**
         * The same for a rating widget.
         * @param {string} [nameIDorTag]
         * @param {{ onFinished?: (error: string|null) => void, onClosed?: () => void }} [callbacks]
         */
        showRating(nameIDorTag, callbacks) { showWidgetOfType('rating', nameIDorTag, callbacks); },
      };
      return api;
    },
  };
}
