import { BusEvent } from '../../core/constants.js';
import { sdkSetTimeout, sdkClearTimeout, sdkSetInterval, sdkClearInterval, sdkAddListener, sdkRemoveListener } from '../../core/zone-free.js';

/**
 * Milliseconds from a clock that only moves forward, so that a change of the
 * device's clock does not change the measured session time (guide § Sessions):
 * the page's performance clock, or the wall clock where there is none.
 * @returns {number}
 */
const monotonicNow = () => (typeof performance !== 'undefined' && performance && typeof performance.now === 'function'
  ? performance.now()
  : Date.now());

/**
 * Sessions plugin (SDK Development Guide § Sessions).
 *
 * Wire format (matches countly-sdk-js):
 *   - begin_session: 1                  - start a session
 *   - session_duration: <seconds>       - extend session (timer update)
 *   - end_session: 1, session_duration  - end the session
 *
 * Modes:
 *   - automatic (config `manualSessionControl: false`, which the browser
 *     entry sets; legacy `track_sessions` through `_startAutomatic`): the
 *     session begins once the client is ready, updates on the timer, and page
 *     activity (mouse, keyboard, scroll, click) is tracked. The app's begin(),
 *     update() and end() are ignored with a warning (w740). A device ID change
 *     without merge ends the session and begins one for the new ID.
 *   - manual (the core client's default): begin(), update() and end() are the
 *     app's calls. A call in the wrong state is ignored with a warning.
 *   - The server setting `ast` overrides the mode, at init and while the page
 *     runs: turning it on begins a session, turning it off ends the automatic
 *     one, after which the app's own calls drive the sessions.
 *
 * Gates:
 *   - consent 'sessions': every call needs it; removing it ends the running
 *     session right away.
 *   - SBS 'tracking' off: nothing new is recorded.
 *   - SBS 'st' off: no session begins and no update is sent; a running
 *     session still ends.
 *   - SBS 'sui': update interval in seconds; a change restarts the timer.
 *
 * Session time (browser rules): counted only while the page is visible and
 * focused, and while the user was active within `opts.inactivityMin` minutes
 * (default 20). Inactivity pauses the count and activity resumes it. Leaving
 * the page (terminal pagehide) sends only the elapsed duration while the
 * session cookie is on, otherwise end_session; a bfcache pagehide only pauses.
 *
 * Session cookie (`opts.sessionCookie`, default on in browsers): the session
 * continues across page loads while the cookie is live (`sessionCookieTimeout`
 * minutes, default 30, renewed by every session request). On the update tick
 * an expired cookie begins a new session. An explicit end clears it, so the
 * next begin sends begin_session.
 *
 * @param {{ inactivityMin?: number, metrics?: Record<string, any>,
 *           sessionCookie?: boolean, sessionCookieTimeout?: number,
 *           setInterval?: Function, clearInterval?: Function,
 *           setTimeout?: Function, clearTimeout?: Function,
 *           windowTarget?: Window, documentTarget?: Document }} [opts]
 */
export function sessions(opts = {}) {
  const sessionCookie = typeof opts.sessionCookie === 'boolean'
    ? opts.sessionCookie
    : (typeof window !== 'undefined' && typeof document !== 'undefined');
  return {
    name: /** @type {const} */ ('sessions'),
    consentFeatures: ['sessions'],
    install(client, ctx) {
      /**
       * A minutes option: a number of at least 0, otherwise its default with a warning.
       * @param {string} name
       * @param {any} value
       * @param {number} fallback
       * @returns {number}
       */
      const minutesOption = (name, value, fallback) => {
        if (value === undefined || value === null) return fallback;
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
        ctx.logger.warn(`sessions, ${name} must be a number of minutes, at least 0; the default [${fallback}] is used instead of:[${String(value)}]`);
        ctx.logger.code('w121');
        return fallback;
      };
      const inactivityMin = minutesOption('inactivityMin', opts.inactivityMin, 20);
      const sessionCookieTimeoutMin = minutesOption('sessionCookieTimeout', opts.sessionCookieTimeout, 30);
      let started = false;
      let lastUpdate = 0;
      let storedDuration = 0;
      let accruing = true;
      let hidden = false;
      let inactive = false;
      let timer = null;
      let inactivityTimer = null;
      let pendingBegin = false;
      let pendingBeginOpts;
      let pendingBeginAuto = false;
      const usage = (method) => ctx.health?.usage('sessions', method);
      const code = (c) => ctx.health?.code(c, 'sessions');
      let forceFreshBegin = false;
      let autoExtend = true;
      let developerAutomatic = client.config?.manualSessionControl === false;
      let automaticSession = false;
      const hybridMode = client.config?.manualSessionControlHybridMode === true;
      const monoNow = typeof opts.now === 'function' ? opts.now : monotonicNow;

      const requestCtx = {
        deviceId: () => client.deviceId,
        serverLimits: () => ({
          maxKeyLength:          ctx.behaviorSettings.get('lkl'),
          maxValueSize:          ctx.behaviorSettings.get('lvs'),
          maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
        }),
      };

      const setIntervalFn   = opts.setInterval   ?? ((cb, ms) => sdkSetInterval(cb, ms));
      const clearIntervalFn = opts.clearInterval ?? ((h) => sdkClearInterval(h));
      const setTimeoutFn    = opts.setTimeout    ?? ((cb, ms) => sdkSetTimeout(cb, ms));
      const clearTimeoutFn  = opts.clearTimeout  ?? ((h) => sdkClearTimeout(h));
      const winTarget = opts.windowTarget ?? (typeof window !== 'undefined' ? window : null);
      const docTarget = opts.documentTarget ?? (typeof document !== 'undefined' ? document : null);

      const consentGated = () => !ctx.consent.has('sessions');
      const trackingOff = () => ctx.behaviorSettings.get('tracking') === false;
      const sbsGated = () => trackingOff() || ctx.behaviorSettings.get('st') === false;
      const gated = () => consentGated() || sbsGated();
      const automatic = () => (ctx.behaviorSettings.has?.('ast')
        ? ctx.behaviorSettings.get('ast') === true
        : developerAutomatic);

      const stopTimer = () => {
        if (timer !== null) { clearIntervalFn(timer); timer = null; }
      };

      const sessionCookieKey = () => `countly:${client.storageAppKey ?? client.appKey}:cly_session`;
      let cookieExpiryEpochSec = Number.isFinite(client.config?.initialSessionExpiry)
        ? client.config.initialSessionExpiry : 0;
      // a stored 0 tells that a view started the visit already while no session has begun since then
      let visitClaimed = client.config?.initialSessionExpiry === 0;
      /**
       * Whether the session of the visit goes on. The other pages and tabs of the site extend or end it too, so the
       * stored end counts where the storage can be read at once.
       * @returns {boolean}
       */
      const cookieLive = () => {
        if (!sessionCookie) return false;
        if (typeof ctx.storage.getSync === 'function') cookieExpiryEpochSec = parseInt(ctx.storage.getSync(sessionCookieKey()), 10) || 0;
        return cookieExpiryEpochSec > Math.floor(Date.now() / 1000);
      };
      const persistSessionCookie = () => {
        if (!sessionCookie) return;
        const expiry = Math.floor(Date.now() / 1000) + sessionCookieTimeoutMin * 60;
        cookieExpiryEpochSec = expiry;
        visitClaimed = false;
        Promise.resolve(ctx.storage.set(sessionCookieKey(), String(expiry)))
          .catch((err) => { ctx.logger.error('cly_session write failed', err); ctx.logger.code('e501'); });
      };
      const clearSessionCookie = () => {
        if (!sessionCookie) return;
        cookieExpiryEpochSec = 0;
        Promise.resolve(ctx.storage.remove(sessionCookieKey()))
          .catch((err) => ctx.logger.warn?.('cly_session clear failed', err));
      };
      if (sessionCookie && client.config.clearStoredID) {
        Promise.resolve(ctx.storage.remove(sessionCookieKey()))
          .catch((err) => ctx.logger.warn?.('cly_session clear failed', err));
      }

      const flooredDiffSec = (now) => Math.floor(now / 1000) - Math.floor(lastUpdate / 1000);
      const elapsedSec = () => storedDuration + (accruing ? flooredDiffSec(monoNow()) : 0);

      const syncAccrual = () => {
        if (!started) return;
        const counting = !hidden && !inactive;
        if (accruing && !counting) {
          storedDuration += flooredDiffSec(monoNow());
          accruing = false;
        } else if (!accruing && counting) {
          accruing = true;
          lastUpdate = monoNow();
        }
      };

      const extendOrRestart = () => {
        if (!sessionCookie) { updateInternal(undefined, true); return; }
        Promise.resolve(ctx.storage.get(sessionCookieKey()))
          .then((raw) => {
            const exp = raw == null ? NaN : parseInt(raw, 10);
            if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
              started = false;
              forceFreshBegin = true;
              beginInternal({ autoExtend }, true);
            } else {
              updateInternal(undefined, true);
            }
          })
          .catch((err) => ctx.logger.warn?.('cly_session read-back failed', err));
      };

      const startTimer = () => {
        stopTimer();
        if (!autoExtend) return;
        timer = setIntervalFn(() => {
          if (!accruing || gated()) return;
          const sui = ctx.behaviorSettings.get('sui');
          const elapsed = Math.floor(monoNow() / 1000) - Math.floor(lastUpdate / 1000);
          if (elapsed <= sui) return;
          if (automatic()) extendOrRestart();
          else updateInternal(undefined, true);
        }, 500);
      };

      const stopInactivityTimer = () => {
        if (inactivityTimer !== null) { clearTimeoutFn(inactivityTimer); inactivityTimer = null; }
      };

      const startInactivityTimer = () => {
        stopInactivityTimer();
        // without a page nobody can be active, and on a server the timer would keep the process running
        if (!winTarget || !Number.isFinite(inactivityMin) || inactivityMin <= 0) return;
        inactivityTimer = setTimeoutFn(() => {
          inactivityTimer = null;
          if (!started) return;
          ctx.logger.info?.(`sessions, no activity for ${inactivityMin} minutes; the session time is paused until the next activity`);
          inactive = true;
          syncAccrual();
        }, inactivityMin * 60_000);
      };

      const ACTIVITY_EVENTS = ['mousemove', 'click', 'keydown', 'scroll'];
      let activityAttached = false;
      let lastActivity = 0;
      const onActivity = () => {
        const now = Date.now();
        if (now - lastActivity < 1000) return;
        lastActivity = now;
        api.recordActivity();
      };
      const attachActivity = () => {
        if (activityAttached || !winTarget || typeof winTarget.addEventListener !== 'function') return;
        for (const t of ACTIVITY_EVENTS) sdkAddListener(winTarget, t, onActivity, { passive: true });
        activityAttached = true;
      };
      const detachActivity = () => {
        if (!activityAttached) return;
        for (const t of ACTIVITY_EVENTS) sdkRemoveListener(winTarget, t, onActivity);
        activityAttached = false;
      };

      const METRICS_WIRE_KEY = {
        appVersion: '_app_version', os: '_os', osVersion: '_os_version',
        resolution: '_resolution', locale: '_locale', carrier: '_carrier',
        density: '_density', deviceType: '_device_type',
        browser: '_browser', browserVersion: '_browser_version', device: '_device',
      };

      /**
       * @param {{ force?: boolean, autoExtend?: boolean }} [beginOpts]
       * @param {boolean} [auto] - the SDK begins the session by itself
       */
      const beginInternal = (beginOpts, auto = false) => {
        const skipResume = forceFreshBegin || beginOpts?.force === true;
        forceFreshBegin = false;
        if (sbsGated()) {
          if (trackingOff()) {
            ctx.logger.warn('beginSession, the server turned tracking off; no session begins');
            code('w505');
          }
          return;
        }
        if (consentGated() || ctx.tracking?.isOptedOut()) { pendingBegin = true; pendingBeginOpts = beginOpts; pendingBeginAuto = auto; return; }
        if (started) return;
        autoExtend = beginOpts?.autoExtend !== false;
        started = true;
        lastUpdate = monoNow();
        storedDuration = 0;
        inactive = false;
        accruing = !hidden;
        if (!skipResume && cookieLive()) {
          ctx.logger.info?.('sessions: live session cookie found; resuming without begin_session');
          persistSessionCookie();
          ctx.bus.emit(BusEvent.SESSION_BEGAN, { resumed: true });
          startTimer();
          startInactivityTimer();
          return;
        }
        const fields = { begin_session: 1 };
        if (!ctx.consent.has('metrics')) {
          ctx.logger.debug('beginSession, no "metrics" consent; begin_session is sent without metrics');
        } else if (opts.metrics || client.metrics) {
          const snapshot = client.metrics?.snapshot?.() ?? {};
          const metricsPayload = {};
          for (const [apiKey, wireKey] of Object.entries(METRICS_WIRE_KEY)) {
            const v = snapshot[apiKey];
            if (v !== undefined) metricsPayload[wireKey] = v;
          }
          if (snapshot.custom && typeof snapshot.custom === 'object') {
            Object.assign(metricsPayload, snapshot.custom);
          }
          if (metricsPayload._app_version === undefined && client.config?.appVersion !== undefined) {
            metricsPayload._app_version = String(client.config.appVersion);
          }
          if (opts.metrics && typeof opts.metrics === 'object') {
            Object.assign(metricsPayload, opts.metrics);
          }
          if (Object.keys(metricsPayload).length > 0) fields.metrics = metricsPayload;
        } else {
          ctx.logger.warn?.('sessions: the metrics plugin is not registered, so begin_session requests will not include device metrics (_os, _os_version, _device, _resolution, ...). Call .use(metrics()) alongside .use(sessions()) for full session reporting.');
        }
        if (client.location?.beginSessionFields) {
          Object.assign(fields, client.location.beginSessionFields());
        }
        if (auto) usage('begin:a');
        ctx.queue.push(ctx.request.build(fields, requestCtx));
        persistSessionCookie();
        ctx.bus.emit(BusEvent.SESSION_BEGAN, { resumed: false });
        startTimer();
        startInactivityTimer();
      };

      /**
       * @param {number} [explicitSec]
       * @param {boolean} [auto] - the SDK sends the update by itself
       */
      const updateInternal = (explicitSec, auto = false) => {
        if (gated() || !started) return;
        const duration = explicitSec ?? elapsedSec();
        if (duration <= 0) return;
        lastUpdate = monoNow();
        storedDuration = 0;
        persistSessionCookie();
        if (auto) usage('update:a');
        ctx.queue.push(ctx.request.build({ session_duration: duration }, requestCtx));
      };

      /**
       * @param {number} [duration] - seconds to report instead of the measured time
       * @param {{ asUpdate?: boolean, ignoreConsent?: boolean }} [endOpts]
       *   - asUpdate sends only the duration and keeps the session cookie (page leave)
       *   - ignoreConsent ends the session when the consent was just removed
       *   - auto: the SDK ends the session by itself
       */
      const endInternal = (duration, endOpts) => {
        pendingBegin = false;
        if (!started) return;
        if (trackingOff()) return;
        if (endOpts?.ignoreConsent !== true && consentGated()) return;
        ctx.bus.emit(BusEvent.SESSION_ENDED);
        ctx.events?.flush?.();
        const sec = duration ?? elapsedSec();
        started = false;
        automaticSession = false;
        storedDuration = 0;
        accruing = true;
        inactive = false;
        stopTimer();
        stopInactivityTimer();
        if (endOpts?.asUpdate === true) {
          persistSessionCookie();
          if (endOpts.auto) usage('update:a');
          ctx.queue.push(ctx.request.build({ session_duration: sec }, requestCtx));
          return;
        }
        clearSessionCookie();
        if (endOpts?.auto) usage('end:a');
        ctx.queue.push(ctx.request.build({ end_session: 1, session_duration: sec }, requestCtx));
      };

      const beginAutomatic = () => {
        if (!automatic() || started) return;
        attachActivity();
        beginInternal(undefined, true);
        automaticSession = started || pendingBegin;
      };

      const stopAutomatic = () => {
        detachActivity();
        if (automaticSession) endInternal(undefined, { auto: true });
        automaticSession = false;
      };

      ctx.onBehaviorSettingsChanged((payload) => {
        const changed = payload?.changed ?? payload;
        if (!changed || typeof changed !== 'object') return;
        if ('sui' in changed && started) startTimer();
        if ('ast' in changed) {
          if (automatic()) beginAutomatic();
          else stopAutomatic();
        }
      });

      ctx.bus.on(BusEvent.OPTED_IN, () => {
        if (!pendingBegin || consentGated()) return;
        pendingBegin = false;
        beginInternal(pendingBeginOpts, pendingBeginAuto);
        if (automatic()) automaticSession = started || pendingBegin;
      });

      let deferredBeginTimer = null;
      ctx.onConsentChanged((payload) => {
        const after = payload?.after;
        if (started && consentGated()) {
          const wasAutomatic = automaticSession;
          endInternal(undefined, { ignoreConsent: true, auto: true });
          if (wasAutomatic && automatic()) {
            pendingBegin = true;
            pendingBeginOpts = undefined;
          }
          return;
        }
        if (pendingBegin && Array.isArray(after) && after.includes('sessions')) {
          pendingBegin = false;
          const replayOpts = pendingBeginOpts;
          const replayAuto = pendingBeginAuto;
          pendingBeginOpts = undefined;
          deferredBeginTimer = setTimeoutFn(() => {
            deferredBeginTimer = null;
            beginInternal(replayOpts, replayAuto);
            if (automatic()) automaticSession = started || pendingBegin;
          }, 0);
        }
      });

      ctx.onReady?.(() => {
        // a page that was prepared in advance goes on with the session that the visitor has when they open it
        if (client.config?.startWhen && typeof ctx.storage.getSync === 'function') {
          cookieExpiryEpochSec = parseInt(ctx.storage.getSync(sessionCookieKey()), 10) || 0;
        }
        beginAutomatic();
      });

      ctx.onDestroy(() => {
        stopTimer();
        stopInactivityTimer();
        detachActivity();
        if (deferredBeginTimer !== null) { clearTimeoutFn(deferredBeginTimer); deferredBeginTimer = null; }
      });

      ctx.onHalt?.(() => {
        stopTimer();
        stopInactivityTimer();
        detachActivity();
        if (deferredBeginTimer !== null) { clearTimeoutFn(deferredBeginTimer); deferredBeginTimer = null; }
      });
      ctx.onResume?.(() => {
        if (started && accruing) { startTimer(); startInactivityTimer(); }
      });

      if (winTarget && typeof winTarget.addEventListener === 'function') {
        const onVisibilityChange = () => {
          hidden = docTarget
            ? (docTarget.hidden === true
              || (typeof docTarget.hasFocus === 'function' && !docTarget.hasFocus()))
            : false;
          syncAccrual();
        };
        // the options of a session of the app that ran when the page was left
        let leftSession = null;
        const onPageShow = (e) => {
          onVisibilityChange();
          if (!e || e.persisted !== true) return;
          // the browser shows the page again without loading it: the session goes on, or a new one begins after it
          // expired, as on a page load; a session of the app is not begun anew for it
          const appSession = leftSession;
          leftSession = null;
          if (automatic()) beginAutomatic();
          else if (appSession && cookieLive()) beginInternal(appSession);
        };
        // also for a page that the browser keeps for the back button, as it may never be shown again
        const onPageHide = () => {
          leftSession = started && !automatic() ? { autoExtend } : null;
          endInternal(undefined, { asUpdate: sessionCookie, auto: true });
          client._persistQueuesNow?.();
        };
        sdkAddListener(winTarget, 'focus', onVisibilityChange);
        sdkAddListener(winTarget, 'blur', onVisibilityChange);
        sdkAddListener(winTarget, 'pageshow', onPageShow);
        sdkAddListener(winTarget, 'pagehide', onPageHide);
        if (docTarget && typeof docTarget.addEventListener === 'function') {
          sdkAddListener(docTarget, 'visibilitychange', onVisibilityChange);
        }
        ctx.onDestroy(() => {
          sdkRemoveListener(winTarget, 'focus', onVisibilityChange);
          sdkRemoveListener(winTarget, 'blur', onVisibilityChange);
          sdkRemoveListener(winTarget, 'pageshow', onPageShow);
          sdkRemoveListener(winTarget, 'pagehide', onPageHide);
          if (docTarget && typeof docTarget.removeEventListener === 'function') {
            sdkRemoveListener(docTarget, 'visibilitychange', onVisibilityChange);
          }
        });
      }

      const api = {
        /**
         * Begin a session (manual mode). `force` skips the live-session-cookie
         * resume and always sends `begin_session` (legacy
         * `begin_session(_, force)`). `autoExtend:false` turns off the
         * periodic `session_duration` update so the caller reports durations
         * itself (legacy `begin_session(noHeartBeat)`); a later plain begin()
         * turns it on again. Ignored with a warning during automatic session
         * tracking and while a session is running.
         * @param {{ force?: boolean, autoExtend?: boolean }} [beginOpts]
         */
        begin(beginOpts) {
          usage('begin');
          if (automatic()) {
            ctx.logger.warn('beginSession, automatic session tracking is on; the call is ignored');
            code('w740');
            return;
          }
          if (started) {
            ctx.logger.warn('beginSession, a session is already running; the call is ignored');
            code('w760');
            return;
          }
          if (consentGated()) {
            ctx.logger.verbose('beginSession, consent not given for sessions; the call is ignored');
            return;
          }
          const extend = beginOpts && beginOpts.autoExtend !== undefined ? beginOpts.autoExtend !== false : hybridMode;
          beginInternal({ ...(beginOpts || {}), autoExtend: extend });
        },
        /**
         * Send the seconds since the last session request (manual mode).
         * `explicitSec` replaces the measured value. Ignored with a warning
         * during automatic session tracking and while no session is running.
         * @param {number} [explicitSec]
         */
        update(explicitSec) {
          usage('update');
          if (automatic()) {
            ctx.logger.warn('updateSession, automatic session tracking is on; the call is ignored');
            code('w740');
            return;
          }
          if (!started) {
            ctx.logger.warn('updateSession, no session is running; the call is ignored');
            code('w760');
            return;
          }
          if (autoExtend) {
            ctx.logger.warn('updateSession, the SDK sends the session updates itself in hybrid mode; the call is ignored');
            code('w740');
            return;
          }
          updateInternal(explicitSec);
        },
        /**
         * End the running session with end_session and clear the session
         * cookie (manual mode). `duration` replaces the measured seconds.
         * Ignored with a warning during automatic session tracking and while
         * no session is running.
         * @param {number} [duration]
         */
        end(duration) {
          usage('end');
          if (automatic()) {
            ctx.logger.warn('endSession, automatic session tracking is on; the call is ignored');
            code('w740');
            return;
          }
          if (!started) {
            pendingBegin = false;
            ctx.logger.warn('endSession, no session is running; the call is ignored');
            code('w760');
            return;
          }
          endInternal(duration);
        },
        /**
         * Count user activity: the session time resumes after inactivity and
         * the inactivity timer restarts. Host adapters call this on user input;
         * automatic session tracking listens to page activity itself.
         */
        recordActivity() {
          if (!started) return;
          if (inactive) {
            inactive = false;
            syncAccrual();
          }
          startInactivityTimer();
        },
        /**
         * Turn on automatic session tracking for the legacy `track_sessions`
         * call: begins a session now unless the server setting `ast` is off.
         */
        _startAutomatic() {
          developerAutomatic = true;
          beginAutomatic();
        },
        /**
         * Whether sessions are tracked automatically: by the developer's
         * choice, unless the server setting `ast` says otherwise.
         * @returns {boolean}
         */
        isAutomatic() { return automatic(); },
        /**
         * Whether a view recorded while no session runs yet starts the visit: the stored session of the visit has
         * expired. Where the page begins the session itself (`webSdkRules`), it can do so later, for example after its
         * consent banner; a 0 is stored then, so that a site that tracks no sessions gets one such view for each visitor
         * and not one for each page.
         * @internal used by the views plugin
         * @returns {boolean}
         */
        _viewStartsVisit() {
          if (started || gated() || cookieLive()) return false;
          if (automatic()) return true;
          if (client.config?.webSdkRules !== true || client.config.sessionsLeftToSite === true || !sessionCookie || visitClaimed) return false;
          visitClaimed = true;
          Promise.resolve(ctx.storage.set(sessionCookieKey(), '0'))
            .catch((err) => ctx.logger.warn?.('cly_session write failed', err));
          return true;
        },
        /** @internal whether the session goes on across page loads */
        _keepsSession() { return sessionCookie; },
        /** @internal exposed for testing/inspection */
        isActive() { return started; },
      };

      ctx.bus.on(BusEvent.END_SESSION_FOR_ID_CHANGE, () => {
        endInternal();
        // also when this page has not continued it yet: the next user must not continue the session of the previous one
        clearSessionCookie();
      });

      let sessionOfPreviousApp = null;
      ctx.bus.on(BusEvent.END_SESSION_FOR_APP_KEY_CHANGE, () => {
        sessionOfPreviousApp = started ? { autoExtend, automatic: automaticSession } : null;
        if (started) endInternal(undefined, { auto: true });
      });
      ctx.bus.on(BusEvent.APP_KEY_CHANGED, () => {
        const previous = sessionOfPreviousApp;
        sessionOfPreviousApp = null;
        if (!previous || started) return;
        beginInternal({ force: true, autoExtend: previous.autoExtend }, true);
        if (previous.automatic) automaticSession = started || pendingBegin;
      });
      ctx.onDeviceIdChanged(({ merge }) => {
        if (merge === false && automatic()) {
          attachActivity();
          beginInternal();
          automaticSession = started || pendingBegin;
        }
      });

      return api;
    },
  };
}
