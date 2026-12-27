import { secureRandom21 } from '../../core/runtime-uuid.js';
import { isReferrerUsable, isExternalReferrer } from '../../legacy/utm-referrer.js';
import { BusEvent } from '../../core/constants.js';
import { sanitizeSegmentation } from '../../core/sanitize.js';
import { limitKey, limitMap } from '../../core/limits.js';
import { sdkAddListener, sdkRemoveListener } from '../../core/zone-free.js';

/** Segmentation keys the SDK sets itself; the app's segmentation can't override them. */
const RESERVED_KEYS = ['name', 'visit', 'start', 'segment', 'bounce', 'exit', 'view', 'domain', 'dur'];

/**
 * Views plugin (guide § View Tracking).
 *
 * Every view is a pair of `[CLY]_view` events with the same event `id`: a
 * start event (`visit: 1`, `start: 1` for the first view of a running
 * session, `view` and `domain` in browsers) and an end event with the
 * duration in seconds. Views are kept by their ID, so several views may share
 * a name.
 *
 * - Auto-stopped views (`startAutoStoppedView`, and `track`): at most one runs;
 *   the next auto-stopped view and the end of the session stop it.
 * - Manual views (`start`): run until stopped by ID or name.
 * - Pausing reports the time so far with an end event; resuming counts again
 *   without a new start event.
 * - Global view segmentation goes on every view event; the call's own
 *   segmentation wins over it, and the SDK's own keys win over both.
 * - Automatic view tracking (the spa-views plugin, or the server setting
 *   `avt`): route changes start auto-stopped views, and the app's own view
 *   calls are ignored with a warning while it is on.
 *
 * Gates: the "views" consent, and the behavior settings `vt` and `tracking`.
 * Removing the consent records the end events of the running views first; a
 * device ID change without merge stops them under the old ID, and automatic
 * view tracking then starts a view for the current route under the new ID.
 *
 * In a page, the time of the running views pauses while the page is hidden,
 * and they end when the page is left.
 *
 * With `webSdkRules` in the config, as in the drop-in build, the time also
 * pauses while the page does not have the focus and the sessions are
 * automatic, and the view that a page records before its session begins is
 * the first one of the session.
 *
 * @param {{ ignoreList?: Array<string|RegExp> }} [opts]
 */
export function views(opts = {}) {
  return {
    name: /** @type {const} */ ('views'),
    consentFeatures: ['views'],
    requires: ['events'],
    install(client, ctx) {
      if (!ctx.requiresMet) {
        const noop = () => { ctx.logger.warn("views: 'events' plugin not registered; no-op"); };
        return {
          track: noop, start: noop, stop: noop, startAutoStoppedView: noop,
          stopViewWithID: noop, stopViewWithName: noop, stopAllViews: noop,
          pauseViewWithID: noop, resumeViewWithID: noop,
          addSegmentationToView: noop, addSegmentationToViewWithID: noop, addSegmentationToViewWithName: noop,
          setGlobalViewSegmentation: noop, updateGlobalViewSegmentation: noop,
          getViewName: () => null, isAutomatic: () => false,
        };
      }

      const webSdkRules = client.config?.webSdkRules === true;
      /** @type {Map<string, { id: string, name: string, pvid: string, startedAt: number, autoStopped: boolean, added: Record<string, any> }>} */
      const running = new Map();
      let currentAutoStoppedId = null;
      let currentViewName = null;
      let lastViewId = null;

      let inSession = false;
      let firstViewPending = false;
      let claimedBeforeSession = false;
      let ready = false;

      let developerAutomatic = false;
      let automaticRoute = null;
      let automaticRouteUrl;
      let automaticRouteOnHold = null;

      const limits = () => ({
        maxKeyLength:          ctx.behaviorSettings.get('lkl'),
        maxValueSize:          ctx.behaviorSettings.get('lvs'),
        maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
      });

      const requestCtx = {
        deviceId: () => client.deviceId,
        serverLimits: limits,
        eventMetadata: ctx.eventMetadata,
      };

      /**
       * The app's segmentation for a view call: values of unsupported types
       * and the SDK's own keys removed with a warning, the limits applied.
       * @param {string} fn
       * @param {any} seg
       * @returns {Record<string, any>}
       */
      const ownSegmentation = (fn, seg) => {
        const clean = sanitizeSegmentation(seg, ctx.logger, fn, client.config.webSdkRules === true) || {};
        const removed = RESERVED_KEYS.filter((k) => k in clean);
        if (removed.length) {
          ctx.logger.warn(`${fn}, the reserved segmentation keys are set by the SDK; removed:[${removed.join(', ')}]`);
          for (const k of removed) delete clean[k];
        }
        return limitMap(clean, limits(), ctx.logger, fn) || {};
      };

      let globalSegmentation = ownSegmentation('setGlobalViewSegmentation', client.config.globalViewSegmentation);

      const gated = () => {
        if (!ctx.consent.has('views')) return true;
        if (ctx.behaviorSettings.get('tracking') === false) return true;
        if (ctx.behaviorSettings.get('vt') === false) return true;
        return ctx.tracking?.isOptedOut() === true;
      };
      const usage = (method) => ctx.health?.usage('views', method);
      const code = (c) => ctx.health?.code(c, 'views');
      const logGateDrop = (fn) => {
        if (!ctx.consent.has('views')) ctx.logger.verbose(`${fn}, consent not given for views; not tracking`);
        else if (ctx.behaviorSettings.get('tracking') === false) {
          ctx.logger.warn(`${fn}, the server turned tracking off; the view is not recorded`);
          code('w505');
        } else if (ctx.tracking?.isOptedOut()) ctx.logger.debug(`${fn}, the visitor opted out; the view is not recorded`);
        else ctx.logger.debug(`${fn}, view tracking is disabled by the server config; not tracking`);
      };

      const ignorePatterns = (Array.isArray(opts.ignoreList) ? opts.ignoreList : [])
        .map((entry) => {
          try {
            return entry instanceof RegExp
              ? new RegExp(entry.source, entry.flags.replace(/[gy]/g, ''))
              : new RegExp(entry);
          } catch (ex) {
            ctx.logger.error(`views, ignoreList bad pattern:[${entry}], skipping`, ex);
            return null;
          }
        })
        .filter(Boolean);
      const isIgnored = (name) => {
        for (let i = 0; i < ignorePatterns.length; i++) {
          if (ignorePatterns[i].test(name)) {
            ctx.logger.info(`views, ignoring view:[${name}] (matched ignoreList)`);
            return true;
          }
        }
        return false;
      };

      let trackerInstalled = false;

      /**
       * Whether automatic view tracking is on: only with an automatic view
       * tracker (spa-views), then the server's `avt` while the settings
       * contain it, otherwise the app's choice.
       * @returns {boolean}
       */
      const automatic = () => trackerInstalled
        && (ctx.behaviorSettings.has?.('avt') ? ctx.behaviorSettings.get('avt') === true : developerAutomatic);

      if (ctx.behaviorSettings.has?.('avt') && ctx.behaviorSettings.get('avt') === true) {
        ctx.onReady?.(() => {
          if (!trackerInstalled) ctx.logger.info('views, the server turned automatic view tracking on, but no automatic view tracker (spaViews) is installed; the app\'s view calls keep working');
        });
      }

      /**
       * Whether this view is the first one of a running session. A view
       * recorded before the session of the page has begun counts as the first
       * view of that session: before the automatic session begins, or, with
       * `webSdkRules`, before the page calls track_sessions.
       * @returns {boolean}
       */
      const takeFirstViewFlag = () => {
        // without a session cookie each page is a session of its own; the web SDK tells the landing page by its referrer
        if (webSdkRules && client.sessions?._keepsSession?.() === false) return isExternalReferrer();
        if (inSession) {
          if (!firstViewPending) return false;
          firstViewPending = false;
          return true;
        }
        if (claimedBeforeSession || (ready && !webSdkRules) || client.sessions?._viewStartsVisit?.() !== true) return false;
        claimedBeforeSession = true;
        return true;
      };

      ctx.onReady?.(() => { ready = true; });
      ctx.onHalt?.(() => {
        running.clear();
        currentAutoStoppedId = null;
        currentViewName = null;
        lastViewId = null;
        globalSegmentation = {};
        inSession = false;
        firstViewPending = false;
      });
      ctx.onSessionBegan?.((info) => {
        inSession = true;
        firstViewPending = !(info && info.resumed === true) && !claimedBeforeSession;
        claimedBeforeSession = false;
      });

      const emitOpen = (name, view) => {
        const segmentation = { ...globalSegmentation, ...view.own };
        segmentation.name = limitKey(name, limits(), ctx.logger, 'startView', 'view name');
        segmentation.visit = 1;
        if (typeof view.url === 'string') {
          segmentation.view = view.url;
          if (typeof window !== 'undefined' && window.location && client.config.trackDomains !== false) segmentation.domain = window.location.hostname;
        } else if (typeof window !== 'undefined' && window.location) {
          segmentation.view = typeof client.config?.getViewUrl === 'function'
            ? client.config.getViewUrl()
            : window.location.pathname;
          if (client.config.trackDomains !== false) segmentation.domain = window.location.hostname;
        } else {
          segmentation.view = 'web_worker';
        }
        const freshUtm = client.utm && client.utm.freshTags;
        if (freshUtm) {
          for (const tag in freshUtm) {
            if (segmentation['utm_' + tag] === undefined) segmentation['utm_' + tag] = freshUtm[tag];
          }
        }
        if (segmentation.referrer === undefined && isReferrerUsable(undefined, client.config && client.config.ignoreReferrers)) {
          segmentation.referrer = document.referrer;
        }
        if (takeFirstViewFlag()) segmentation.start = 1;
        view.url = segmentation.view;
        view.pvid = lastViewId || '';
        lastViewId = view.id;
        currentViewName = name;
        ctx.eventMetadata?.setView(view.id);
        ctx.events.push(ctx.request.formatEvent({ key: '[CLY]_view', id: view.id, count: 1, pvid: view.pvid, segmentation }, requestCtx), { originalViewName: name });
      };

      const emitEnd = (view, dur, extra, isTransition = false) => {
        ctx.bus.emit(BusEvent.VIEW_ENDED, { name: view.name, viewId: view.id, dur, transition: isTransition });
        const segmentation = { ...globalSegmentation, ...view.added, ...(extra || {}) };
        segmentation.name = limitKey(view.name, limits(), null, 'stopView', 'view name');
        ctx.events.push(ctx.request.formatEvent({ key: '[CLY]_view', id: view.id, count: 1, dur, pvid: view.pvid, segmentation }, requestCtx), { originalViewName: view.name });
      };

      /** When the visitor stopped to look at the page, 0 while they look at it: the time of the running views pauses meanwhile. */
      let awaySince = 0;
      const elapsedSec = (view) => (view.startedAt === 0 ? 0 : Math.max(0, Math.round(((awaySince || Date.now()) - view.startedAt) / 1000)));

      /**
       * Pause the time of the running views while the page is not looked at,
       * and go on with it afterwards. No event is recorded for either.
       * @param {boolean} away
       */
      const setAway = (away) => {
        if (away === (awaySince !== 0)) return;
        const now = Date.now();
        if (away) {
          awaySince = now;
          return;
        }
        for (const view of running.values()) {
          if (view.startedAt !== 0) view.startedAt += now - Math.max(awaySince, view.startedAt);
        }
        awaySince = 0;
      };

      /**
       * Stop a running view: record its end event (unless the gates are
       * closed) and forget it.
       */
      const stopView = (view, extra, isTransition = false) => {
        running.delete(view.id);
        if (view.id === currentAutoStoppedId) currentAutoStoppedId = null;
        if (!gated()) emitEnd(view, elapsedSec(view), extra, isTransition);
      };

      const stopAll = (extra) => {
        for (const view of [...running.values()]) stopView(view, extra);
      };

      const startView = (fn, name, segments, autoStopped, fromAutomatic = false, viewUrl = undefined) => {
        if (fromAutomatic) usage('start:a');
        ctx.logger.info(`${fn}, starting view:[${name}]`);
        if (!fromAutomatic && automatic()) {
          ctx.logger.warn(`${fn}, automatic view tracking is on; the call is ignored`);
          code('w740');
          return undefined;
        }
        if (typeof name !== 'string' || !name.length) {
          ctx.logger.warn(`${fn}, the view name must be a non-empty string; the call is ignored`);
          code('w710');
          return undefined;
        }
        if (gated()) { logGateDrop(fn); return undefined; }
        if (isIgnored(name)) return undefined;
        const own = ownSegmentation(fn, segments);
        if (autoStopped && currentAutoStoppedId) {
          const previous = running.get(currentAutoStoppedId);
          if (previous) stopView(previous, undefined, true);
        }
        const view = { id: secureRandom21(), name, own, pvid: '', startedAt: ctx.callTime ? ctx.callTime() : Date.now(), autoStopped, added: {}, ...(typeof viewUrl === 'string' ? { url: viewUrl } : {}) };
        emitOpen(name, view);
        running.set(view.id, view);
        if (autoStopped) currentAutoStoppedId = view.id;
        ctx.bus.emit(BusEvent.VIEW_STARTED, { name, viewId: view.id });
        return view.id;
      };

      /**
       * The last started running view with a name, or undefined.
       * @param {string} name
       */
      const byName = (name) => {
        let found;
        for (const view of running.values()) if (view.name === name) found = view;
        return found;
      };

      const manualGuard = (fn) => {
        if (!automatic()) return false;
        ctx.logger.warn(`${fn}, automatic view tracking is on; the call is ignored`);
        code('w740');
        return true;
      };

      ctx.bus.on(BusEvent.SESSION_ENDED, () => {
        if (currentAutoStoppedId) {
          const view = running.get(currentAutoStoppedId);
          if (view) stopView(view);
        }
        inSession = false;
        firstViewPending = false;
      });

      ctx.onBeforeDeviceIdChange(() => {
        if (automatic() && currentAutoStoppedId) {
          const view = running.get(currentAutoStoppedId);
          automaticRoute = view ? view.name : automaticRoute;
        }
        stopAll();
      });

      ctx.bus.on(BusEvent.APP_KEY_WILL_CHANGE, () => {
        if (automatic() && currentAutoStoppedId) {
          const view = running.get(currentAutoStoppedId);
          automaticRoute = view ? view.name : automaticRoute;
        }
        stopAll();
      });

      ctx.bus.on(BusEvent.APP_KEY_CHANGED, () => {
        if (!automatic() || !automaticRoute) return;
        const route = automaticRoute;
        if (gated()) {
          automaticRouteOnHold = route;
          return;
        }
        startView('startAutomaticView', route, undefined, true, true, automaticRouteUrl);
      });

      ctx.onDeviceIdChanged(({ merge } = {}) => {
        if (merge !== false || !automatic() || !automaticRoute) return;
        const route = automaticRoute;
        if (gated()) {
          automaticRouteOnHold = route;
          return;
        }
        startView('startAutomaticView', route, undefined, true, true, automaticRouteUrl);
      });

      ctx.onConsentWillChange?.(({ after, silent } = {}) => {
        if (silent || !ctx.consent.has('views') || !Array.isArray(after) || after.includes('views')) return;
        stopAll();
      });
      ctx.onConsentChanged(() => {
        if (!ctx.consent.has('views')) {
          running.clear();
          currentAutoStoppedId = null;
          return;
        }
        if (automaticRouteOnHold && automatic() && !gated()) {
          const route = automaticRouteOnHold;
          automaticRouteOnHold = null;
          startView('startAutomaticView', route, undefined, true, true, automaticRouteUrl);
        }
      });

      ctx.onBehaviorSettingsChanged((payload) => {
        const changed = payload?.changed ?? payload;
        if (!changed || !('avt' in changed) || automatic()) return;
        if (currentAutoStoppedId) {
          const view = running.get(currentAutoStoppedId);
          if (view) stopView(view);
        }
      });

      if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        const looksAway = () => document.hidden === true
          || (webSdkRules && client.sessions?.isAutomatic?.() === true && typeof document.hasFocus === 'function' && !document.hasFocus());
        const update = () => setAway(looksAway());
        // also for a page that the browser keeps for the back button, as it may never be shown again
        const onPageHide = () => {
          if (running.size && !gated()) {
            stopAll();
            client._persistQueuesNow?.();
          }
        };
        const listeners = [
          [document, 'visibilitychange', update], [window, 'focus', update], [window, 'blur', update], [window, 'pageshow', update], [window, 'pagehide', onPageHide],
        ];
        for (const [target, type, listener] of listeners) sdkAddListener(target, type, listener);
        ctx.onDestroy(() => {
          for (const [target, type, listener] of listeners) sdkRemoveListener(target, type, listener);
        });
        update();
      }

      const api = {
        /**
         * Start an auto-stopped view (the same as startAutoStoppedView).
         * @param {string} name
         * @param {Record<string, any>} [segments]
         * @returns {string | undefined} the view ID
         */
        track(name, segments) {
          usage('startAuto');
          return startView('trackView', name, segments, true);
        },

        /**
         * Start a manual view, which runs until it is stopped by ID or name.
         * @param {string} name
         * @param {Record<string, any>} [segments]
         * @returns {string | undefined} the view ID
         */
        start(name, segments) {
          usage('start');
          return startView('startView', name, segments, false);
        },

        /**
         * Start an auto-stopped view: the running auto-stopped view is
         * stopped first, and the next one or the end of the session stops it.
         * @param {string} name
         * @param {Record<string, any>} [segments]
         * @returns {string | undefined} the view ID
         */
        startAutoStoppedView(name, segments) {
          usage('startAuto');
          return startView('startAutoStoppedView', name, segments, true);
        },

        /**
         * End the views for a page that track_pageview ignores.
         * @internal
         */
        _leavePage() {
          usage('startAuto');
          if (manualGuard('track_pageview')) return;
          for (const view of [...running.values()]) stopView(view, undefined, true);
        },

        /**
         * Stop the last started view with this name, or every view without a
         * name.
         * @param {string} [name]
         * @param {Record<string, any>} [segments]
         */
        stop(name, segments) {
          if (name === undefined) { api.stopAllViews(segments); return; }
          api.stopViewWithName(name, segments);
        },

        /**
         * Stop the last started view with this name.
         * @param {string} name
         * @param {Record<string, any>} [segments]
         */
        stopViewWithName(name, segments) {
          usage('stop');
          ctx.logger.info(`stopViewWithName, stopping view:[${name}]`);
          if (manualGuard('stopViewWithName')) return;
          const view = byName(name);
          if (!view) { ctx.logger.warn(`stopViewWithName, there is no running view with name:[${name}]; ignored`); code('w730'); return; }
          stopView(view, ownSegmentation('stopViewWithName', segments));
        },

        /**
         * Stop the view with this ID.
         * @param {string} viewId
         * @param {Record<string, any>} [segments]
         */
        stopViewWithID(viewId, segments) {
          usage('stop');
          ctx.logger.info(`stopViewWithID, stopping view with id:[${viewId}]`);
          if (manualGuard('stopViewWithID')) return;
          const view = running.get(viewId);
          if (!view) { ctx.logger.warn(`stopViewWithID, there is no running view with id:[${viewId}]; ignored`); code('w730'); return; }
          stopView(view, ownSegmentation('stopViewWithID', segments));
        },

        /**
         * Stop every running view; the segmentation goes on each end event.
         * @param {Record<string, any>} [segments]
         */
        stopAllViews(segments) {
          usage('stopAll');
          ctx.logger.info('stopAllViews, stopping all running views');
          stopAll(ownSegmentation('stopAllViews', segments));
        },

        /**
         * Pause a running view: its time so far is reported with an end
         * event, and it stays running without counting time.
         * @param {string} viewId
         */
        pauseViewWithID(viewId) {
          usage('pause');
          ctx.logger.info(`pauseViewWithID, pausing view with id:[${viewId}]`);
          if (manualGuard('pauseViewWithID')) return;
          const view = running.get(viewId);
          if (!view) { ctx.logger.warn(`pauseViewWithID, there is no running view with id:[${viewId}]; ignored`); code('w730'); return; }
          if (view.startedAt === 0) { ctx.logger.warn(`pauseViewWithID, the view with id:[${viewId}] is already paused; ignored`); code('w731'); return; }
          if (!gated()) emitEnd(view, elapsedSec(view));
          view.startedAt = 0;
        },

        /**
         * Resume a paused view: it counts time again, without a new start
         * event.
         * @param {string} viewId
         */
        resumeViewWithID(viewId) {
          usage('resume');
          ctx.logger.info(`resumeViewWithID, resuming view with id:[${viewId}]`);
          if (manualGuard('resumeViewWithID')) return;
          const view = running.get(viewId);
          if (!view) { ctx.logger.warn(`resumeViewWithID, there is no running view with id:[${viewId}]; ignored`); code('w730'); return; }
          if (view.startedAt !== 0) { ctx.logger.warn(`resumeViewWithID, the view with id:[${viewId}] is not paused; ignored`); code('w731'); return; }
          view.startedAt = Date.now();
        },

        /**
         * Add segmentation to the end event of the view with this ID.
         * @param {string} viewId
         * @param {Record<string, any>} segments
         */
        addSegmentationToViewWithID(viewId, segments) {
          const view = running.get(viewId);
          if (!view) { ctx.logger.warn(`addSegmentationToViewWithID, there is no running view with id:[${viewId}]; ignored`); code('w730'); return false; }
          Object.assign(view.added, ownSegmentation('addSegmentationToViewWithID', segments));
          return true;
        },

        /**
         * Add segmentation to the end event of the last started view with
         * this name.
         * @param {string} name
         * @param {Record<string, any>} segments
         */
        addSegmentationToViewWithName(name, segments) {
          const view = byName(name);
          if (!view) { ctx.logger.warn(`addSegmentationToViewWithName, there is no running view with name:[${name}]; ignored`); code('w730'); return false; }
          Object.assign(view.added, ownSegmentation('addSegmentationToViewWithName', segments));
          return true;
        },

        /**
         * The same as addSegmentationToViewWithName.
         * @param {string} name
         * @param {Record<string, any>} segments
         * @returns {boolean}
         */
        addSegmentationToView(name, segments) { return api.addSegmentationToViewWithName(name, segments); },

        /**
         * Replace the global view segmentation added to every view event.
         * @param {Record<string, any>|null} segments
         */
        setGlobalViewSegmentation(segments) {
          ctx.logger.info('setGlobalViewSegmentation, setting the global view segmentation');
          globalSegmentation = ownSegmentation('setGlobalViewSegmentation', segments);
        },

        /**
         * Merge new keys into the global view segmentation.
         * @param {Record<string, any>} segments
         */
        updateGlobalViewSegmentation(segments) {
          ctx.logger.info('updateGlobalViewSegmentation, updating the global view segmentation');
          globalSegmentation = ownSegmentation('updateGlobalViewSegmentation', { ...globalSegmentation, ...(segments || {}) });
        },

        /**
         * The name of the most recently started view, or null.
         * @returns {string | null}
         */
        getViewName() { return currentViewName; },

        /**
         * Whether automatic view tracking is on.
         * @returns {boolean}
         */
        isAutomatic() { return automatic(); },

        /**
         * Turn on automatic view tracking for the spa-views plugin.
         * @internal
         */
        _enableAutomatic() { developerAutomatic = true; trackerInstalled = true; },

        /**
         * Tell the views plugin that an automatic view tracker (spa-views) is
         * installed, so the server's `avt` can turn automatic tracking on.
         * @internal
         */
        _registerAutomaticTracker() { trackerInstalled = true; },

        /**
         * Start the view of a route for automatic view tracking.
         * @internal
         * @param {string} name
         * @returns {string | undefined}
         */
        _startAutomatic(name, viewUrl) {
          if (!automatic()) return undefined;
          automaticRoute = name;
          automaticRouteUrl = viewUrl;
          return startView('startAutomaticView', name, undefined, true, true, viewUrl);
        },

        /**
         * End the open view of automatic view tracking without starting
         * another one, for a page that is not recorded.
         * @internal
         */
        _stopAutomatic() {
          if (!automatic()) return;
          automaticRoute = null;
          automaticRouteUrl = undefined;
          if (currentAutoStoppedId) {
            const view = running.get(currentAutoStoppedId);
            if (view) stopView(view);
          }
        },

        /**
         * The address of the open auto-stopped view, whoever started it.
         * @internal
         * @returns {string | undefined}
         */
        _openAutoStoppedUrl() {
          const view = currentAutoStoppedId ? running.get(currentAutoStoppedId) : undefined;
          return view ? view.url : undefined;
        },
      };
      return api;
    },
  };
}
