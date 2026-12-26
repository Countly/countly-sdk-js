import { userAgentDeviceDetection } from '../../../adapters/browser/user-agent.js';
import { parseUrlParts } from '../../../adapters/shared/url-parts.js';
import { DEVICE_ID_TYPE_TO_NUMERIC, BusEvent, TEMPORARY_ID_VALUE, isInternalEventKey } from '../../../core/constants.js';
import { parseQueryString } from '../../../core/payload-encode.js';
import { sdkSetTimeout, sdkClearTimeout, sdkSetInterval, sdkClearInterval, sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';
import { sharedWidgetPresentation } from '../../../core/widget-presentation.js';

/**
 * Schemes a content link may never open: the guide's list, plus the ones the
 * Countly server blocks in content, which run script, load a document that
 * inherits an origin, or reach the local machine or an OS handler.
 */
const DANGEROUS_LINK_SCHEMES = new Set(['file', 'content', 'javascript', 'jar', 'zip', 'intent', 'data',
  'vbscript', 'livescript', 'mocha', 'blob', 'filesystem', 'view-source', 'about', 'ms-msdt', 'search-ms', 'ms-search',
  'smb', 'nfs', 'chrome', 'chrome-extension', 'moz-extension', 'moz-icon', 'resource', 'ftp', 'ws', 'wss']);
/** Schemes that carry a recipient rather than a host, allowed for contact links. */
const CONTACT_LINK_SCHEMES = new Set(['mailto', 'tel', 'sms', 'geo', 'facetime', 'skype']);
const APP_LINK_PATTERN = /^\s*[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const LOAD_LIMIT_MS = 60000;
const DEFAULT_STALL_MS = 1000;
const CONTENT_ID_PATTERN = /^[0-9a-f]{24}$/i;

/**
 * The statuses the global content callback (config `globalContentCallback`)
 * receives: CLOSED when the user closed the content. COMPLETED is part of
 * the guide's contract; content pages do not report a completion yet.
 * @type {Readonly<{COMPLETED: 'COMPLETED', CLOSED: 'CLOSED'}>}
 */
export const ContentStatus = /* @__PURE__ */ Object.freeze({ COMPLETED: 'COMPLETED', CLOSED: 'CLOSED' });

/**
 * Content-zone plugin (legacy countly-sdk-js port).
 *
 * Wire format:
 *   GET {url}/o/sdk/content?method=queue&la=<lang>&resolution=<JSON {l,p}>
 *       &cly_ws=1&cly_origin=<origin>&dt=<device>&<request commons>
 *   → { html: <content url>, geo: { l: {x,y,w,h}, p: {x,y,w,h} } }
 *
 * Flow (legacy #enterContentZoneInternal): entering the zone is gated until 4 s
 * after init (a 4001 ms retry timer re-enters); then one immediate content
 * request plus a periodic timer (setting `czi`, from the server or config `contentZoneTimerInterval`,
 * default 30 s, min 15 s). A response must carry BOTH `html` and
 * `geo` to count; the `html` URL's query params are parsed into a plain
 * object and offered to the `enterContentZone(filter_callback)` filter —
 * an explicit `false` return suppresses the display (content_filter spec).
 * Otherwise the content is rendered as an iframe fixed to the screen (geo.l
 * for landscape, geo.p for portrait) and the zone timer pauses while content
 * is on screen.
 *
 * Iframe → host postMessage protocol (legacy #interpretContentMessage):
 * messages must come from a whitelisted origin (config `content_whitelist`
 * entries + the current server url, trailing slashes stripped) AND
 * from the content iframe's own contentWindow. Actions: `event` (object or
 * array → events.track), `link` (string → config `contentUrlHandler` first,
 * then a new tab unless the scheme is dangerous or not in config
 * `allowedLinkSchemes`), `resize_me` ({l,p} boxes → reposition by
 * orientation), `close === 1` (remove the iframe, after the other actions of
 * the message; a still-open zone fetches again after 2 intervals).
 * The listener attaches when content is displayed and — unlike legacy,
 * which leaked it — detaches on close/halt/destroy.
 *
 * The content page gets the `th` parameter (config `contentTheme`, or the
 * page's color scheme), and events from content get the global content
 * segmentation (config `globalContentSegmentation`); see
 * core/widget-presentation.js, which feedback widgets share.
 *
 * Leaving the zone (exitContentZone, content consent removed, a device ID
 * change without merge, the server turning `ecz` off) also removes the
 * displayed content. Leaving offline mode enters the zone again while `ecz`
 * is on. No content is fetched while a feedback widget is displayed.
 *
 * Content stays hidden until its page has loaded and is closed when that
 * takes 60 seconds; config `contentReloadOnStall` reloads a page that has not
 * appeared within `contentReloadOnStallTimeout` ms (default 1000) instead.
 * Content follows the viewport orientation (geo.l or geo.p) unless config
 * `contentDisableRotation` keeps the portrait layout. Config
 * `globalContentCallback(status, data)` hears when the user closes content,
 * and config `disableWebView` turns the content zone off. Journeys start on
 * the custom events in `jte` and the views named in `jtv`.
 *
 * Browser-only behavior: every method no-ops outside a window context (the
 * legacy bundle also runs in web workers), but install itself is safe
 * anywhere. Timers detach on HALT/DESTROY so a halted cypress instance
 * cannot fire a stray content fetch into the next test (the remote-config
 * plugin documents the same hazard).
 */
/**
 * @param {{ consentGated?: boolean }} [opts] - `consentGated:false` drops the
 *   `content` consent bucket so the zone works without any consent grant, the
 *   way the legacy web SDK behaved; the visitor tracking gate still applies.
 */
export function content(opts = {}) {
  const consentGated = opts.consentGated !== false;
  return {
    name: /** @type {const} */ ('content'),
    consentFeatures: consentGated ? ['content'] : [],
    install(client, ctx) {
      const presentation = sharedWidgetPresentation(ctx);
      const cfg = client.config;
      const isBrowser = () => typeof window !== 'undefined' && typeof document !== 'undefined';
      const IFRAME_ID = 'cly-content-iframe';
      const intervalMs = () => ctx.behaviorSettings.get('czi') * 1000;
      const initAt = Date.now();
      const webViewsOff = () => cfg.disableWebView === true;
      const reloadOnStall = cfg.contentReloadOnStall === true;
      const disableRotation = cfg.contentDisableRotation === true;
      let stallMs = DEFAULT_STALL_MS;
      if (cfg.contentReloadOnStallTimeout !== undefined) {
        if (Number.isInteger(cfg.contentReloadOnStallTimeout) && cfg.contentReloadOnStallTimeout >= 1) {
          stallMs = cfg.contentReloadOnStallTimeout;
        } else {
          ctx.logger.warn(`content, contentReloadOnStallTimeout must be a whole number of milliseconds of at least 1:[${cfg.contentReloadOnStallTimeout}]; ${DEFAULT_STALL_MS} is used`);
          ctx.logger.code('w121');
        }
      }

      const notifyContentCallback = (status, data) => {
        if (typeof cfg.globalContentCallback !== 'function') return;
        try {
          cfg.globalContentCallback(status, data);
        } catch (err) {
          ctx.logger.error(`content, the global content callback threw an error:[${err}]`);
        }
      };

      const stripTrailingSlash = (s) =>
        (typeof s === 'string' && s.charAt(s.length - 1) === '/' ? s.slice(0, -1) : s);
      const contentWhitelist = () => (Array.isArray(cfg.content_whitelist) ? cfg.content_whitelist : [])
        .concat(client.config.url)
        .map(stripTrailingSlash);

      let inContentZone = false;
      let zoneEpoch = 0;
      let leftByApp = false;
      let enterWanted = false;
      let zoneWanted = false;
      let enteredBySdk = false;
      let stopped = false;
      let zoneTimer = null;
      let gateTimer = null;
      let resumeTimer = null;
      let filterCallback = null;
      let currentIframe = null;
      let layout = null;
      let loadTimer = null;
      let stallTimer = null;

      const stopLoadTimers = () => {
        if (loadTimer) { sdkClearTimeout(loadTimer); loadTimer = null; }
        if (stallTimer) { sdkClearTimeout(stallTimer); stallTimer = null; }
      };
      const stopTimers = () => {
        if (zoneTimer) { sdkClearInterval(zoneTimer); zoneTimer = null; }
        if (gateTimer) { sdkClearTimeout(gateTimer); gateTimer = null; }
        if (resumeTimer) { sdkClearTimeout(resumeTimer); resumeTimer = null; }
        for (const t of journeyTimers) sdkClearTimeout(t);
        journeyTimers.clear();
        stopLoadTimers();
      };
      const stopAll = () => { stopped = true; zoneEpoch++; stopTimers(); };
      ctx.onDestroy(stopAll);
      ctx.onHalt(stopAll);
      ctx.onResume?.(() => { stopped = false; });

      const getResolution = () => {
        const scr = (typeof window !== 'undefined' && window.screen) || {};
        let width = scr.width ? parseInt(scr.width, 10) : 0;
        let height = scr.height ? parseInt(scr.height, 10) : 0;
        if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.documentElement) {
          const vw = Math.min(window.innerWidth || 0, document.documentElement.clientWidth || 0);
          const vh = Math.min(window.innerHeight || 0, document.documentElement.clientHeight || 0);
          if (vw) width = vw;
          if (vh) height = vh;
        }
        return { width, height };
      };

      const buildPayload = () => {
        const { width: w, height: h } = getResolution();
        const lWidthPHeight = Math.max(w, h);
        const lHeightPWidth = Math.min(w, h);
        const resToSend = {
          l: { w: lWidthPHeight, h: lHeightPWidth },
          p: { w: lHeightPWidth, h: lWidthPHeight },
        };
        const locale = navigator.language || navigator.browserLanguage
          || navigator.systemLanguage || navigator.userLanguage || '';
        const payload = {
          method: 'queue',
          la: locale.split('-')[0],
          resolution: JSON.stringify(resToSend),
          cly_ws: 1,
          cly_origin: window.location.origin,
          dt: userAgentDeviceDetection(),
          app_key: client.appKey,
          device_id: client.deviceId,
          sdk_name: cfg.sdkName,
          sdk_version: cfg.sdkVersion,
          t: DEVICE_ID_TYPE_TO_NUMERIC[client.deviceIdType],
          timestamp: Date.now(),
        };
        const d = new Date(payload.timestamp);
        payload.hour = d.getHours();
        payload.dow = d.getDay();
        payload.tz = -d.getTimezoneOffset();
        if (cfg.appVersion !== undefined) payload.av = cfg.appVersion;
        if (typeof cfg.ua === 'string' && cfg.ua) {
          payload.metrics = { _ua: cfg.ua };
        }
        return payload;
      };

      const placeContent = (iframe) => {
        if (!layout) return false;
        const { width: w, height: h } = getResolution();
        const box = (disableRotation || w < h) ? layout.p : layout.l;
        if (!box || typeof box !== 'object') return false;
        iframe.style.left = box.x + 'px';
        iframe.style.top = box.y + 'px';
        iframe.style.width = box.w + 'px';
        iframe.style.height = box.h + 'px';
        return true;
      };

      const armStallReload = (iframe, url) => {
        stallTimer = sdkSetTimeout(() => {
          stallTimer = null;
          if (currentIframe !== iframe) return;
          ctx.logger.debug(`displayContent, the content page has not appeared within ${stallMs} ms; it is loaded again`);
          iframe.src = url;
          armStallReload(iframe, url);
        }, stallMs);
      };

      const watchLoading = (iframe, url) => {
        let appeared = false;
        sdkAddListener(iframe, 'load', () => {
          if (appeared || currentIframe !== iframe) return;
          appeared = true;
          stopLoadTimers();
          iframe.style.visibility = '';
        });
        loadTimer = sdkSetTimeout(() => {
          loadTimer = null;
          if (currentIframe !== iframe) return;
          ctx.logger.warn(`displayContent, the content page has not loaded within ${LOAD_LIMIT_MS / 1000} seconds; the content is closed`);
          closeContent(false);
        }, LOAD_LIMIT_MS);
        if (reloadOnStall) armStallReload(iframe, url);
      };

      const displayContent = (response) => {
        try {
          let contentUrl = response.html;
          if (typeof contentUrl === 'string') {
            const serverUrl = client.config.url;
            const parts = parseUrlParts(contentUrl);
            let base = parts.origin + parts.pathname;
            if (serverUrl && contentUrl.indexOf(serverUrl) !== 0) {
              base = stripTrailingSlash(serverUrl) + parts.pathname;
            }
            let search = parts.search;
            const providedPath = serverUrl ? stripTrailingSlash(parseUrlParts(serverUrl).pathname) : '';
            if (providedPath) {
              search += (search ? '&' : '?') + 'provided_url=' + encodeURIComponent(providedPath);
            }
            contentUrl = presentation.withTheme(base + search + parts.hash);
            ctx.logger.debug('displayContent, Content iframe URL:[' + contentUrl + ']');
          }
          const iframe = document.createElement('iframe');
          iframe.id = IFRAME_ID;
          iframe.src = contentUrl;
          // the server places the content on the screen, so it stays there when the page is scrolled
          iframe.style.position = 'fixed';
          layout = { l: response.geo.l, p: response.geo.p };
          if (!placeContent(iframe)) {
            ctx.logger.error('displayContent, the content has no placement for the current orientation; it is not shown');
            return false;
          }
          iframe.style.border = 'none';
          iframe.style.zIndex = '999999';
          iframe.style.visibility = 'hidden';
          document.body.appendChild(iframe);
          currentIframe = iframe;
          watchLoading(iframe, contentUrl);
          attachMessageListener();
          attachResizeListener();
          return true;
        } catch (err) {
          ctx.logger?.error?.('content: error while creating iframe: ' + err);
          return false;
        }
      };

      const gateSpec = consentGated ? { consentFeature: 'content' } : {};

      const sendContentRequest = async (callback, previewParams) => {
        const finalize = (success) => { if (typeof callback === 'function') callback(success); };
        if (webViewsOff()) { finalize(false); return; }
        if (ctx.direct.gate(gateSpec)) { finalize(false); return; }
        const epochAtStart = zoneEpoch;
        const deviceIdAtStart = client.deviceId;
        if (client.feedback?._isWidgetShown?.()) {
          ctx.logger.debug('sendContentRequest, a feedback widget is displayed; no content is fetched');
          finalize(false);
          return;
        }
        let parsed;
        try {
          const result = await ctx.direct.send({
            path: '/o/sdk/content',
            payload: previewParams ? { ...buildPayload(), ...previewParams } : buildPayload(),
            functionName: 'sendContentRequest,',
            ...gateSpec,
          });
          if (result.blocked || !(result.status >= 200 && result.status < 300) || !result.body) {
            finalize(false);
            return;
          }
          parsed = JSON.parse(result.body);
        } catch {
          finalize(false);
          return;
        }
        if (!parsed || !parsed.html || !parsed.geo) {
          const answer = parsed && parsed.result !== undefined ? parsed.result : JSON.stringify(parsed);
          ctx.logger.debug(`sendContentRequest, the server has no content to show:[${answer}]`);
          finalize(false);
          return;
        }
        if (epochAtStart !== zoneEpoch || deviceIdAtStart !== client.deviceId) {
          ctx.logger.debug('sendContentRequest, the zone was left or the device ID changed while the content was on its way; it is not shown');
          finalize(false);
          return;
        }
        if (contentShown()) {
          ctx.logger.debug('sendContentRequest, other content is displayed; this content is not shown');
          finalize(false);
          return;
        }

        if (!previewParams) {
          const qIndex = parsed.html.indexOf('?');
          const queryParams = qIndex === -1 ? {} : parseQueryString(parsed.html.slice(qIndex + 1));
          if (filterCallback && filterCallback(queryParams) === false) { finalize(false); return; }
        }

        if (!displayContent(parsed)) { finalize(false); return; }
        if (zoneTimer) { sdkClearInterval(zoneTimer); zoneTimer = null; }
        finalize(true);
      };

      const VIEW_KEY = '[CLY]_view';
      /** Keys the content triggers use for what the SDK records besides events. */
      const TRIGGER_KEY = Object.freeze({
        SESSION: '[CLY]_session',
        USER_PROPERTIES: '[CLY]_property_update',
        CRASH: '[CLY]_crash',
        CONSENT: '[CLY]_consent',
      });
      const TRIGGER_KEYS = new Set(Object.values(TRIGGER_KEY));
      /** Least time before the same trigger starts another round: a listed event key, view name or user property. */
      const GAP_SPECIFIC_MS = 10000;
      /** The same for any view, any user property change and any error, which can happen often. */
      const GAP_NON_SPECIFIC_MS = 60000;
      const MAX_EARLY_TRIGGERS = 50;

      let journeyInProgress = false;
      let journeyPending = false;
      let journeyChain = 0;
      let earlyTriggers = [];
      const journeyPendingEventIds = new Set();
      const journeyTimers = new Set();
      const journeyTimeout = (fn, ms) => {
        const t = sdkSetTimeout(() => { journeyTimers.delete(t); fn(); }, ms);
        journeyTimers.add(t);
      };

      const gapsKey = `countly:${client.storageAppKey ?? client.appKey}:ct_gaps`;
      let gapTimes = {};
      let gapsLoaded = false;
      const gapsReady = Promise.resolve()
        .then(() => ctx.storage.get(gapsKey))
        .then((raw) => {
          const stored = raw ? JSON.parse(raw) : null;
          if (stored && typeof stored === 'object' && !Array.isArray(stored)) gapTimes = { ...stored, ...gapTimes };
        })
        .catch(() => { /* without stored times the gaps start now */ })
        .then(() => { gapsLoaded = true; });

      const markJourneyEventIfSent = (params) => {
        if (!params || !params.events) return;
        try {
          const sentEvents = typeof params.events === 'string'
            ? JSON.parse(params.events)
            : params.events;
          if (!Array.isArray(sentEvents)) return;
          for (const evt of sentEvents) {
            if (evt && evt.id) journeyPendingEventIds.delete(evt.id);
          }
        } catch {
          ctx.logger?.debug?.('content: could not parse events while marking sent journey ids');
        }
      };

      /**
       * Ask for the content of a round: up to 3 content requests, 1 second
       * apart, while nothing is displayed. Waits up to 3 times 300 ms for the
       * events of the round to be confirmed sent. A newer round's requests
       * replace the remaining ones of an older round.
       * @param {number} [attempt] - content requests of this round so far
       * @param {number} [waits] - waits for the events of this round so far
       * @param {number} [chain] - the round these requests belong to
       */
      const triggerJourneyContentWithRetries = (attempt, waits, chain) => {
        const currentAttempt = attempt || 0;
        const currentWaits = waits || 0;
        const maxAttempts = 3;
        if (stopped) return;
        const currentChain = typeof chain === 'number' ? chain : ++journeyChain;
        if (currentChain !== journeyChain) {
          ctx.logger.debug('journeyTrigger, A newer round asks for the content, so this one stops');
          return;
        }
        if (typeof document !== 'undefined' && document.getElementById(IFRAME_ID)) {
          ctx.logger.debug('journeyTrigger, Content is already being displayed, skipping content request');
          return;
        }
        if (journeyPendingEventIds.size > 0) {
          if (currentWaits < maxAttempts) {
            journeyTimeout(() => triggerJourneyContentWithRetries(currentAttempt, currentWaits + 1, currentChain), 300);
            return;
          }
          ctx.logger.debug('journeyTrigger, Journey events are still not confirmed sent, requesting the content anyway');
          journeyPendingEventIds.clear();
        }
        sendContentRequest((success) => {
          if (!success && currentAttempt + 1 < maxAttempts) {
            journeyTimeout(() => triggerJourneyContentWithRetries(currentAttempt + 1, currentWaits, currentChain), 1000);
          }
        });
      };

      const processJourney = async () => {
        if (journeyInProgress || stopped) return;
        journeyInProgress = true;
        journeyPending = false;
        try {
          await client.ready;
          const flushed = await client._journeyDrain?.(markJourneyEventIfSent);
          if (flushed) triggerJourneyContentWithRetries();
          else ctx.logger?.debug?.('content: could not flush request queue before content refresh');
        } finally {
          journeyInProgress = false;
          if (journeyPending) {
            journeyPending = false;
            journeyTimeout(() => {
              if (stopped) return;
              client.events?.flush();
              processJourney();
            }, 0);
          }
        }
      };

      /**
       * The match against the deprecated journey trigger events ("jte") and
       * views ("jtv"): a custom event whose key the events list has, or a
       * view, when it starts and when it ends, whose whole name the views
       * list has. They apply also while the content zone is not wanted.
       * @param {string} key - event key, or the trigger key of what was recorded
       * @param {string} [viewName] - name of the recorded view, as the app passed it
       * @param {string} suffix - ":end" for the event of the end of a view, else empty
       * @returns {{ gapKeys: string[], gapMs: number } | null}
       */
      const journeyTriggerMatch = (key, viewName, suffix) => {
        if (key === VIEW_KEY) {
          const jtv = ctx.behaviorSettings.get('jtv');
          if (typeof viewName !== 'string' || !Array.isArray(jtv) || jtv.indexOf(viewName) === -1) return null;
          return { gapKeys: [`v:${viewName}${suffix}`], gapMs: GAP_SPECIFIC_MS };
        }
        const jte = ctx.behaviorSettings.get('jte');
        if (typeof key !== 'string' || isInternalEventKey(key) || TRIGGER_KEYS.has(key) || !Array.isArray(jte) || jte.indexOf(key) === -1) return null;
        return { gapKeys: [key], gapMs: GAP_SPECIFIC_MS };
      };

      /**
       * Whether recording this makes the SDK ask for content right away, and
       * how long the same trigger then waits. With content triggers ("jt")
       * only they decide, and only while the app wants the content zone;
       * without them the journey trigger events and views decide. The start
       * and the end of a view are separate triggers.
       * @param {string} key - event key, or the trigger key of what was recorded
       * @param {string} [viewName] - name of the recorded view, as the app passed it
       * @param {string[]} [properties] - the user properties a request sends
       * @param {boolean} [viewEnd] - true for the event of the end of a view
       * @returns {{ gapKeys: string[], gapMs: number } | null} the triggers the gap is counted for and the gap, or null
       */
      const contentTriggerMatch = (key, viewName, properties, viewEnd) => {
        const isView = key === VIEW_KEY;
        const suffix = isView && viewEnd ? ':end' : '';
        const triggers = typeof ctx.behaviorSettings.contentTriggers === 'function' ? ctx.behaviorSettings.contentTriggers() : null;
        if (!triggers) return journeyTriggerMatch(key, viewName, suffix);
        if (!zoneWanted) return null;
        if (isView && typeof viewName === 'string' && triggers.v.indexOf(viewName) !== -1) {
          return { gapKeys: [`v:${viewName}${suffix}`], gapMs: GAP_SPECIFIC_MS };
        }
        if (key === TRIGGER_KEY.USER_PROPERTIES && Array.isArray(properties)) {
          const listed = properties.filter((name) => triggers.p.indexOf(name) !== -1);
          if (listed.length > 0) return { gapKeys: listed.map((name) => `p:${name}`), gapMs: GAP_SPECIFIC_MS };
        }
        if (triggers.e.indexOf(key) === -1) return null;
        const nonSpecific = isView || key === TRIGGER_KEY.USER_PROPERTIES || key === TRIGGER_KEY.CRASH;
        return { gapKeys: [key + suffix], gapMs: nonSpecific ? GAP_NON_SPECIFIC_MS : GAP_SPECIFIC_MS };
      };

      /**
       * Whether a matched trigger may start a round now. When it may, its
       * time is kept, also in storage, so that the gap holds on the next page.
       * @param {{ gapKeys: string[], gapMs: number }} match
       * @returns {boolean} true when at least one of the triggers is outside its gap
       */
      const claimTriggerGap = (match) => {
        const now = Date.now();
        const inGap = (time, gapMs) => typeof time === 'number' && now >= time && now - time < gapMs;
        if (match.gapKeys.every((gapKey) => inGap(gapTimes[gapKey], match.gapMs))) return false;
        const kept = {};
        for (const gapKey of Object.keys(gapTimes)) {
          if (inGap(gapTimes[gapKey], GAP_NON_SPECIFIC_MS)) kept[gapKey] = gapTimes[gapKey];
        }
        for (const gapKey of match.gapKeys) kept[gapKey] = now;
        gapTimes = kept;
        Promise.resolve(ctx.storage.set(gapsKey, JSON.stringify(kept))).catch(() => { /* the gap still holds on this page */ });
        return true;
      };

      /**
       * Keep what was recorded before the first behavior settings answer of
       * the run when the settings in use did not list it, so that the answer
       * can still start its round.
       */
      const rememberEarlyTrigger = (key, viewName, properties, viewEnd) => {
        if (ctx.behaviorSettings.isSettled?.() !== false || earlyTriggers.length >= MAX_EARLY_TRIGGERS) return;
        const propertyList = Array.isArray(properties) ? properties.join(',') : '';
        const known = earlyTriggers.some((early) => early.key === key && early.viewName === viewName && early.viewEnd === !!viewEnd
          && (Array.isArray(early.properties) ? early.properties.join(',') : '') === propertyList);
        if (!known) earlyTriggers.push({ key, viewName, properties, viewEnd: !!viewEnd });
      };

      /**
       * What the SDK recorded: when it is a content trigger outside its gap,
       * the queue is sent right away and content is asked for. While a round
       * is going on, a new trigger only makes one more round follow it.
       * @param {string} key - event key, or the trigger key of what was recorded
       * @param {string} [eventId] - ID of the recorded event
       * @param {string} [viewName] - name of the recorded view, as the app passed it
       * @param {string[]} [properties] - the user properties a request sends
       * @param {boolean} [viewEnd] - true for the event of the end of a view
       */
      const handleTrigger = (key, eventId, viewName, properties, viewEnd) => {
        if (!isBrowser() || stopped) return;
        if (!gapsLoaded) {
          gapsReady.then(() => handleTrigger(key, eventId, viewName, properties, viewEnd));
          return;
        }
        const match = contentTriggerMatch(key, viewName, properties, viewEnd);
        if (!match) {
          rememberEarlyTrigger(key, viewName, properties, viewEnd);
          return;
        }
        if (leftByApp || webViewsOff() || (consentGated && !ctx.consent.has('content'))) {
          ctx.logger.debug(`journeyTrigger, Matched [${key}], but content can not be shown now, so it is not asked for`);
          return;
        }
        if (!claimTriggerGap(match)) {
          ctx.logger.debug(`journeyTrigger, Matched [${key}], but it asked for content less than ${match.gapMs / 1000} seconds ago`);
          return;
        }
        ctx.logger.debug(`journeyTrigger, Matched journey trigger event: [${key}]`);
        if (eventId) journeyPendingEventIds.add(eventId);
        if (journeyInProgress) { journeyPending = true; return; }
        client.events?.flush();
        processJourney();
      };

      /**
       * The user properties a user details request sends, as content
       * triggers list them: a user detail ("email"), or "custom." and the key
       * of a custom property.
       * @param {any} details - the user_details of the request
       * @returns {string[]}
       */
      const sentUserProperties = (details) => {
        let values = details;
        if (typeof values === 'string') {
          try { values = JSON.parse(values); } catch { return []; }
        }
        if (!values || typeof values !== 'object') return [];
        const names = [];
        for (const name of Object.keys(values)) {
          if (name === 'custom') {
            if (values.custom && typeof values.custom === 'object') {
              for (const customKey of Object.keys(values.custom)) names.push(`custom.${customKey}`);
            }
          } else if (values[name] !== undefined) {
            names.push(name);
          }
        }
        return names;
      };

      ctx.bus.on(BusEvent.EVENT_QUEUED, ({ event, originalKey, originalViewName } = {}) => {
        if (!event) return;
        const key = originalKey !== undefined ? originalKey : event.key;
        if (key === VIEW_KEY) {
          const name = originalViewName !== undefined ? originalViewName : (event.segmentation && event.segmentation.name);
          handleTrigger(key, event.id, name, undefined, !(event.segmentation && event.segmentation.visit === 1));
          return;
        }
        handleTrigger(key, event.id);
      });

      ctx.bus.on(BusEvent.SESSION_BEGAN, ({ resumed } = {}) => {
        if (resumed !== true) handleTrigger(TRIGGER_KEY.SESSION);
      });

      ctx.bus.on(BusEvent.REQUEST_ENQUEUED, ({ envelope } = {}) => {
        const payload = envelope && envelope.payload;
        if (!payload || typeof payload !== 'object') return;
        if (payload.user_details !== undefined) handleTrigger(TRIGGER_KEY.USER_PROPERTIES, undefined, undefined, sentUserProperties(payload.user_details));
        if (payload.crash !== undefined) handleTrigger(TRIGGER_KEY.CRASH);
        if (payload.consent !== undefined) handleTrigger(TRIGGER_KEY.CONSENT);
      });

      ctx.bus.on(BusEvent.SBS_SETTLED, ({ answered, settingsAtInit } = {}) => {
        const early = earlyTriggers;
        earlyTriggers = [];
        if (!answered || stopped) return;
        if (!settingsAtInit && ctx.behaviorSettings.get('ecz') && !enteredBySdk && !zoneWanted && !leftByApp) {
          ctx.logger.debug('content, no behavior settings were stored at init and the first answer has ecz on; entering the content zone');
          enterBySdk();
        }
        for (const trigger of early) {
          if (contentTriggerMatch(trigger.key, trigger.viewName, trigger.properties, trigger.viewEnd)) {
            ctx.logger.debug(`journeyTrigger, [${trigger.key}] was recorded before the behavior settings arrived`);
            handleTrigger(trigger.key, undefined, trigger.viewName, trigger.properties, trigger.viewEnd);
            return;
          }
        }
      });

      const contentShown = () => isBrowser() && !!(currentIframe || document.getElementById(IFRAME_ID));

      const removeContent = () => {
        if (!isBrowser()) return false;
        const iframe = currentIframe || document.getElementById(IFRAME_ID);
        if (!iframe) return false;
        stopLoadTimers();
        iframe.remove();
        currentIframe = null;
        layout = null;
        detachMessageListener();
        detachResizeListener();
        return true;
      };

      const startZoneTimer = () => {
        if (zoneTimer) sdkClearInterval(zoneTimer);
        zoneTimer = sdkSetInterval(sendContentRequest, intervalMs());
      };

      const closeContent = (byUser, data) => {
        if (!removeContent()) return;
        if (byUser) notifyContentCallback(ContentStatus.CLOSED, data);
        if (!inContentZone) return;
        if (zoneTimer) { sdkClearInterval(zoneTimer); zoneTimer = null; }
        if (resumeTimer) sdkClearTimeout(resumeTimer);
        resumeTimer = sdkSetTimeout(() => {
          resumeTimer = null;
          if (!inContentZone) return;
          sendContentRequest();
          startZoneTimer();
        }, 2 * intervalMs());
      };

      const openLink = (link) => {
        if (typeof cfg.contentUrlHandler === 'function') {
          try {
            if (cfg.contentUrlHandler(link) === true) return;
          } catch (err) {
            ctx.logger.error(`content, the content URL handler threw an error:[${err}]`);
          }
        }
        let scheme = null;
        try { scheme = new URL(link, window.location.href).protocol.slice(0, -1).toLowerCase(); }
        catch { scheme = null; }
        const allowed = (Array.isArray(cfg.allowedLinkSchemes) ? cfg.allowedLinkSchemes : [])
          .filter((s) => typeof s === 'string' && s.length)
          .map((s) => s.toLowerCase().replace(/:$/, ''));
        if (!scheme || DANGEROUS_LINK_SCHEMES.has(scheme) || (allowed.length && allowed.indexOf(scheme) === -1)) {
          ctx.logger.warn(`content, a link with a scheme that is not allowed was not opened:[${scheme}]`);
          return;
        }
        if (scheme !== 'http' && scheme !== 'https' && !CONTACT_LINK_SCHEMES.has(scheme) && !APP_LINK_PATTERN.test(link)) {
          ctx.logger.warn(`content, an app link opens only in the form scheme://, this link was not opened:[${scheme}]`);
          return;
        }
        window.open(link, '_blank', 'noopener');
      };

      let messageListener = null;
      const detachMessageListener = () => {
        if (!messageListener) return;
        sdkRemoveListener(window, 'message', messageListener);
        messageListener = null;
      };
      const attachMessageListener = () => {
        if (messageListener) return;
        messageListener = (e) => interpretMessage(e);
        sdkAddListener(window, 'message', messageListener);
      };
      ctx.onDestroy(detachMessageListener);
      ctx.onHalt(detachMessageListener);

      let resizeListener = null;
      let resizeDebounce = null;
      const detachResizeListener = () => {
        if (resizeDebounce) { sdkClearTimeout(resizeDebounce); resizeDebounce = null; }
        if (!resizeListener) return;
        sdkRemoveListener(window, 'resize', resizeListener);
        resizeListener = null;
      };
      const attachResizeListener = () => {
        if (resizeListener) return;
        resizeListener = () => {
          if (resizeDebounce) sdkClearTimeout(resizeDebounce);
          resizeDebounce = sdkSetTimeout(() => {
            resizeDebounce = null;
            const iframe = currentIframe;
            if (!iframe) return;
            if (!disableRotation) placeContent(iframe);
            if (!iframe.contentWindow) return;
            iframe.contentWindow.postMessage(
              { type: 'resize', width: window.innerWidth, height: window.innerHeight },
              '*',
            );
          }, 200);
        };
        sdkAddListener(window, 'resize', resizeListener);
      };
      ctx.onDestroy(detachResizeListener);
      ctx.onHalt(detachResizeListener);

      const interpretMessage = (messageEvent) => {
        if (!contentWhitelist().some((entry) => parseUrlParts(entry).origin === messageEvent.origin)) return;
        if (messageEvent.data === null || typeof messageEvent.data !== 'object') return;
        const iframe = currentIframe;
        if (!iframe || messageEvent.source !== iframe.contentWindow) return;
        const { close, link, resize_me } = messageEvent.data;
        let { event } = messageEvent.data;

        if (event) {
          if (!Array.isArray(event)) event = typeof event === 'object' ? [event] : null;
          if (event) {
            for (let i = 0; i < event.length; i++) {
              const contentEvent = event[i];
              if (contentEvent && typeof contentEvent === 'object') {
                contentEvent.segmentation = presentation.withGlobalSegmentation(contentEvent.segmentation);
              }
              client.events?.track(contentEvent, consentGated ? { recordedBySdk: true } : { consentFeature: 'events' });
            }
          } else {
            ctx.logger?.error?.('content: invalid event type: [' + typeof messageEvent.data.event + ']');
          }
        }

        if (link && typeof link === 'string') openLink(link);

        if (resize_me) {
          if (!resize_me.l || !resize_me.p) {
            ctx.logger?.error?.('content: invalid resize object');
          } else {
            layout = { l: resize_me.l, p: resize_me.p };
            placeContent(iframe);
          }
        }

        if (close === 1) closeContent(true, { ...messageEvent.data });
      };

      const enterInternal = (filter) => {
        if (!isBrowser() || webViewsOff()) return;
        zoneWanted = true;
        if (consentGated && !ctx.consent.has('content')) {
          enterWanted = true;
          if (filter && typeof filter === 'function') filterCallback = filter;
          return;
        }
        if (inContentZone) return;
        if (filter && typeof filter === 'function') filterCallback = filter;
        if (Date.now() - initAt < 4000) {
          if (gateTimer) sdkClearTimeout(gateTimer);
          gateTimer = sdkSetTimeout(() => { gateTimer = null; enterInternal(); }, 4001);
          return;
        }
        inContentZone = true;
        sendContentRequest();
        startZoneTimer();
      };

      /**
       * Enter the content zone for the SDK itself: the server's `ecz` at
       * init, with the first answer of a first start, and after offline mode.
       */
      const enterBySdk = () => {
        if (webViewsOff()) return;
        enteredBySdk = true;
        enterInternal();
      };

      const exitInternal = () => {
        zoneWanted = false;
        inContentZone = false;
        zoneEpoch++;
        stopTimers();
        removeContent();
      };

      ctx.bus.on(BusEvent.SBS_CHANGED, ({ changed } = {}) => {
        if (!changed) return;
        if ('czi' in changed && inContentZone && zoneTimer) startZoneTimer();
      });

      ctx.bus.on(BusEvent.DEVICE_ID_CHANGED, ({ before, after, merge } = {}) => {
        if (before === TEMPORARY_ID_VALUE && after !== TEMPORARY_ID_VALUE) {
          if (ctx.behaviorSettings.get('ecz')) enterBySdk();
          return;
        }
        if (merge === false) {
          enterWanted = false;
          exitInternal();
        }
      });

      if (consentGated) {
        ctx.onConsentChanged(() => {
          if (!ctx.consent.has('content')) {
            // as in countly-sdk-js, the zone is left but entered again when the consent is given again
            if (zoneWanted) enterWanted = true;
            exitInternal();
            return;
          }
          if (enterWanted) { enterWanted = false; enterInternal(); }
        });
      }

      return {
        /**
         * Enter the content zone: one immediate content fetch plus the
         * periodic refresh timer. Without the content consent the zone is
         * entered once the consent is given.
         * @param {function} [filter_callback] - receives the content URL's
         *   query params as a plain object; returning `false` suppresses
         *   that content's display.
         */
        enterContentZone(filter_callback) {
          ctx.logger.info('enterContentZone, entering the content zone');
          if (webViewsOff()) {
            ctx.logger.warn('enterContentZone, the SDK web views are turned off (disableWebView); the call is omitted');
            return;
          }
          if (consentGated && !ctx.consent.has('content')) {
            ctx.logger.debug('enterContentZone, Content consent is not given, the zone is entered once it is');
          }
          leftByApp = false;
          enterInternal(filter_callback);
        },

        /**
         * Enter the content zone for the SDK itself (the server's `ecz`, at
         * init and after offline mode). Without the content consent the entry
         * waits until the consent is given.
         * @internal
         */
        _enterBySdk() { enterBySdk(); },

        /**
         * Leave the zone, send the stored requests (events are folded into
         * them first, so the server knows the latest events), then enter the
         * zone again. The .q drain half of the legacy call is shim-owned (the
         * global Countly.content wrapper performs it). Omitted while content
         * is displayed, when the server's `rcz` setting is off, and with
         * disableWebView.
         */
        refreshContentZone() {
          ctx.logger.info('refreshContentZone, refreshing the content zone');
          if (!isBrowser()) return;
          if (webViewsOff()) {
            ctx.logger.warn('refreshContentZone, the SDK web views are turned off (disableWebView); the call is omitted');
            return;
          }
          if (ctx.behaviorSettings.get('rcz') === false) return;
          if (contentShown()) {
            ctx.logger.info('refreshContentZone, content is displayed; the call is omitted');
            return;
          }
          exitInternal();
          client.events?.flush();
          const epoch = zoneEpoch;
          Promise.resolve(client._journeyDrain?.()).then(() => {
            if (epoch === zoneEpoch) enterInternal();
          });
        },

        /**
         * Fetch and show one content by its ID, once, without entering the
         * content zone (the request carries content_id and preview=true).
         * Omitted while content is displayed and with disableWebView. Needs
         * server 26.01.8 or later; older servers answer as for a normal fetch.
         * @param {string} contentId - the 24-character hexadecimal content ID
         */
        previewContent(contentId) {
          ctx.logger.info(`previewContent, previewing the content:[${contentId}]`);
          if (!isBrowser()) return;
          if (webViewsOff()) {
            ctx.logger.warn('previewContent, the SDK web views are turned off (disableWebView); the call is omitted');
            return;
          }
          if (typeof contentId !== 'string' || !CONTENT_ID_PATTERN.test(contentId)) {
            ctx.logger.warn(`previewContent, the content ID must be 24 hexadecimal characters:[${contentId}]; the call is omitted`);
            ctx.logger.code('w700');
            return;
          }
          if (contentShown()) {
            ctx.logger.info('previewContent, content is displayed; the call is omitted');
            return;
          }
          sendContentRequest(undefined, { content_id: contentId, preview: true });
        },

        /**
         * Leave the content zone: stop the refresh timer and remove the
         * displayed content. Content that is on its way is not shown, and
         * journey events fetch no content until enterContentZone is called.
         */
        exitContentZone() {
          ctx.logger.info('exitContentZone, exiting the content zone');
          leftByApp = true;
          enterWanted = false;
          exitInternal();
        },

        /**
         * Set the segmentation added to every content and feedback widget
         * event, apart from the older rating popups; the events' own keys win.
         * @param {Record<string, string|number|boolean|Array<string|number|boolean>>|null} segmentation
         *   null or an empty object clears it
         */
        setGlobalContentSegmentation(segmentation) {
          presentation.setGlobalSegmentation(segmentation, 'content.setGlobalContentSegmentation');
        },

        /**
         * Set the theme content and feedback widgets are shown in.
         * @param {'dark'|'light'|false|null} theme - false tells them no
         *   theme; null follows the page's color scheme or the browser setting
         */
        setTheme(theme) {
          presentation.setTheme(theme, 'content.setTheme');
        },

        /**
         * Remove the displayed content iframe (legacy #closeContentFrame,
         * exposed as `Countly._internals.closeContent` — the cypress harness
         * calls it between tests).
         */
        closeContent() { closeContent(false); },

        /**
         * Whether content is on screen; feedback widgets are not shown meanwhile.
         * @returns {boolean}
         */
        _isContentShown() { return contentShown(); },
      };
    },
  };
}
