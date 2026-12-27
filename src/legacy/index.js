import { createClient } from '../core/client.js';
import {
  browserTransport,
  browserStorage,
  currentUserAgentString,
  userAgentDeviceDetection,
  userAgentSearchBotDetection,
  isPrerendering,
  onceOpened,
} from '../adapters/browser/index.js';
import { maybeLoadHeatmapPreview } from '../adapters/browser/heatmap-preview.js';
import { metrics }      from '../plugins/metrics/index.js';
import { sessions }     from '../plugins/sessions/index.js';
import { events }       from '../plugins/events/index.js';
import { views }        from '../plugins/views/index.js';
import { users }        from '../plugins/users/index.js';
import { crashes }      from '../plugins/crashes/index.js';
import { remoteConfig } from '../plugins/remote-config/index.js';
import { apm }          from '../plugins/apm/index.js';
import { abTesting }    from '../plugins/ab-testing/index.js';
import { feedback }     from '../plugins/feedback/index.js';
import { starRating }   from '../plugins/star-rating/index.js';
import { attribution }  from '../plugins/attribution/index.js';
import { utm }          from '../plugins/utm/index.js';
import { location }     from '../plugins/location/index.js';
import { orientation }  from '../plugins/browser/orientation/index.js';
import { spaViews }     from '../plugins/browser/spa-views/index.js';
import { content }      from '../plugins/browser/content/index.js';
import { connectionTest } from '../plugins/browser/connection-test/index.js';
import { webPush }      from '../plugins/browser/web-push/index.js';
import { links }        from '../plugins/browser/links/index.js';
import { forms }        from '../plugins/browser/forms/index.js';
import { clicks }       from '../plugins/browser/clicks/index.js';
import { scrolls }      from '../plugins/browser/scrolls/index.js';
import { testUtils }    from '../plugins/test-utils/index.js';
import { wireLegacyShim, toWireParams } from './shim.js';
import { optOut }       from './opt-out.js';
import { isCustomCodec, defaultGetViewName, defaultGetViewUrl } from './legacy-config.js';
import { createJsStorageLayout } from './js-storage.js';
import { enableTempConsentMode } from '../plugins/temp-consent/index.js';
import { isOpenersCopy } from '../adapters/browser/tab-coordination.js';
import { DeviceIdType } from '../core/constants.js';
import { getGlobal } from '../core/global.js';
import { addPreInitFunctions, callsWaitForInit, earlierRelease } from './pre-init.js';
import { isUsableDeviceId } from '../core/device-id.js';
import {
  readModernDeviceIdSync,
  readPersistedEventBufferSync,
  readUrlDeviceIdSync,
  writeModernDeviceIdSync,
  captureCampaignUrlParamsSync,
  readOptOutSync,
} from './legacy-migration.js';

// Legacy `_internals.testingGetRequests()` parity: the old SDK logs every
// network ATTEMPT — direct health-check / server-config sends and queue
// drains alike, success or failure — by pushing `{ functionName, url,
// params }` onto `#generatedRequests` inside `#makeNetworkRequest` (the
// single network chokepoint). The modern equivalent chokepoint is the
// transport adapter, so the legacy build wraps it with a capture log that
// records the STAMPED wire params as each send fires. One log per client
// (a re-init builds a fresh transport → fresh log, mirroring legacy's
// per-instance `#generatedRequests = []`); the shim exposes it via
// `Countly._internals.testingGetRequests`.
const capturingTransport = (inner) => {
  const sent = [];
  return {
    ...inner,
    send(req) {
      sent.push({
        functionName: (req && req.functionName) || (req && req.method),
        url: req && req.url,
        params: req && req.payload && typeof req.payload === 'object' ? toWireParams(req.payload) : req && req.payload,
      });
      return inner.send(req);
    },
    /** @returns {Array<{functionName: string, url: string, params: Object}>} */
    sentRequests() { return sent; },
  };
};

// Legacy `fake_request_handler`: when a handler is
// installed it becomes the transport — invoked with {functionName, url,
// params} (the legacy #makeNetworkRequest shape); its {status, responseText}
// return is adapted to the modern transport result. Return-contract parity:
// `undefined` → default 200 success; `false` → the request neither succeeds
// nor fails in legacy (callback skipped; the queued request stays) — the
// closest modern mapping is a retryable failure so the envelope is retained.
// Composed UNDER capturingTransport so every attempt is still logged
// (legacy pushes to #generatedRequests before the fake branch, :5753).
const fakeableTransport = (inner, box) => ({
  ...inner,
  send(req) {
    const handler = box.handler;
    if (typeof handler !== 'function') return inner.send(req);
    let response;
    try {
      response = handler({
        functionName: (req && req.functionName) || (req && req.method),
        url: req && req.url,
        params: req && req.payload && typeof req.payload === 'object' ? toWireParams(req.payload) : req && req.payload,
      });
    } catch {
      response = undefined;
    }
    if (response === undefined) response = { status: 200, responseText: '{"result":"Success"}' };
    // countly-sdk-js: the request neither succeeds nor fails, so it stays on its way
    if (response === false) return new Promise(() => {});
    const status = Number(response.status) || 0;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      body: String(response.responseText ?? ''),
      durationMs: 0,
    });
  },
});

/** Sends nothing: a request never ends, so nothing of it is tried again. */
const SILENT_TRANSPORT = /* @__PURE__ */ Object.freeze({ send: () => new Promise(() => {}), beacon: () => false });

/**
 * A storage that is read as it is, while what is written stays in memory, the
 * request list as text too.
 * @param {{ getItem: Function, setItem: Function, removeItem: Function, keys?: Function }} kv
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function }}
 */
const keepWritesInMemory = (kv) => {
  const written = new Map();
  return {
    ...kv,
    getList: undefined,
    setList: undefined,
    getItem: (key) => (written.has(key) ? written.get(key) : kv.getItem(key)),
    setItem: (key, value) => { written.set(key, value); },
    removeItem: (key) => { written.set(key, null); },
  };
};

/**
 * Build the legacy `Countly` object of this copy of the SDK.
 * @returns {Record<string, any>}
 */
const createCountly = () => wireLegacyShim({
  prerender: { isPrerendering, onceOpened },
  buildClient: (init, hooks) => {
    const ns = init.namespace;
    // The storage keeps the countly-sdk-js layout and applies a caller-supplied
    // codec (legacy `serialize` / `deserialize`) the way countly-sdk-js does, so
    // the reads below get decoded values.
    const codec = isCustomCodec(init.serialize, init.deserialize)
      ? { serialize: init.serialize, deserialize: init.deserialize }
      : null;
    const startupWarnings = Array.isArray(init.startupWarnings) ? init.startupWarnings.slice() : [];
    // the client of a page that the visitor may never open only answers the page: it stores and sends nothing, and it
    // does not use the storage of the tab, which is a copy of what the page that is still open stored
    const idle = init.waitsForVisitor === true;
    const layout = createJsStorageLayout({
      mode: init.storage,
      namespace: ns,
      appKey: init.appKey,
      codec,
      warn: (message, code) => startupWarnings.push(code ? { message, code } : message),
      readOnly: idle,
    });
    if (idle) {
      Object.assign(layout, { kv: keepWritesInMemory(layout.kv), tabKv: null });
      delete init.fakeRequestHandler;
    }
    init.startupWarnings = startupWarnings;
    if (init.enableTempConsentMode === true) init.tempConsent = enableTempConsentMode(layout.kv);
    const kv = init.tempConsent ? init.tempConsent.backend : layout.kv;
    const tabKv = layout.tabKv;
    init.storageMode = layout.inCookies ? 'cookie' : (typeof init.storage === 'string' ? init.storage : (init.storage ? 'custom' : 'default'));
    delete init.storage;
    layout.migrate();
    if (!idle && isOpenersCopy()) layout.dropTabCopy();
    if (readOptOutSync(init.appKey, null, kv)) init.initialOptOut = true;
    captureCampaignUrlParamsSync(init.appKey, init.getSearchQuery, null, kv);
    if (!init.clearStoredID) {
      const storedId = readModernDeviceIdSync(init.appKey, null, kv);
      if (storedId) init.initialDeviceState = storedId;
      const persistedEvents = readPersistedEventBufferSync(init.appKey, null, kv);
      if (persistedEvents) init.initialEventBuffer = persistedEvents;
      try {
        const raw = kv.getItem(`countly:${init.appKey}:cly_session`);
        const expiry = raw === null || raw === undefined ? NaN : parseInt(raw, 10);
        if (Number.isFinite(expiry)) init.initialSessionExpiry = expiry;
      } catch { /* storage unavailable — begin() starts a fresh session */ }
    }
    if (isUsableDeviceId(init.deviceId)
        && init.initialDeviceState
        && init.initialDeviceState.type === DeviceIdType.TEMPORARY_ID) {
      delete init.initialDeviceState;
    }
    const urlDeviceId = readUrlDeviceIdSync(init.getSearchQuery);
    const utmGetSearchQuery = init.getSearchQuery;
    delete init.getSearchQuery;
    if (urlDeviceId !== null) {
      const stored = init.initialDeviceState;
      const storedRealWins = stored && stored.type !== DeviceIdType.TEMPORARY_ID;
      if (!storedRealWins) {
        const urlState = { id: urlDeviceId, type: DeviceIdType.URL_PROVIDED };
        if (init.clearStoredID) {
          init.freshDeviceState = urlState;
        } else {
          init.initialDeviceState = urlState;
          if (stored) writeModernDeviceIdSync(init.appKey, urlState, null, kv);
        }
      }
    }
    if (init.ignoreVisitor !== true
        && init.botDetection !== false
        && userAgentSearchBotDetection()) {
      init.ignoreVisitor = true;
    }
    // the ID that such a page got for a new visitor stays the visitor's
    if (!init.freshDeviceState && init.shownDeviceId) init.freshDeviceState = { id: init.shownDeviceId, type: DeviceIdType.SDK_GENERATED };
    if (!idle && init.ignoreVisitor !== true && init.ignorePrefetch !== false && isPrerendering()) {
      init.ignoreVisitor = true;
    }
    if (maybeLoadHeatmapPreview({ appKey: init.appKey, url: init.url, whitelist: init.heatmapWhitelist, namespace: init.namespace, isGlobal: true, storage: hooks?.storage })) {
      init.ignoreVisitor = true;
    }
    /** The remote_config callback of init, in its classic shape: the error or false, then every stored value. */
    const onAutomaticDownload = (requestResult, error) => {
      const cb = hooks?.remoteConfigCallback?.();
      if (typeof cb !== 'function') return;
      try { cb(error === null ? false : new Error(error), client.remoteConfig.getAll()); } catch { /* a callback of the page must not break the SDK */ }
    };
    const fakeHandlerBox = { handler: typeof init.fakeRequestHandler === 'function' ? init.fakeRequestHandler : null };
    const client = createClient({
      transport: capturingTransport(
        fakeableTransport(
          idle ? SILENT_TRANSPORT : browserTransport({ headers: init.headers, useSendBeacon: init.useSendBeacon }),
          fakeHandlerBox,
        )
      ),
      storage:   browserStorage(kv),
      ...(tabKv ? { tabStorage: browserStorage(tabKv) } : {}),
      ua: currentUserAgentString(),
      fakeRequestHandlerBox: fakeHandlerBox,
      healthCheckPerVisit: true,
      manualSessionControl: true,
      // where the web SDK and the modular API follow different rules, those of the web SDK apply
      webSdkRules: true,
      // countly-sdk-js stores its queues at every change; a page closed right after an event keeps it
      persistDebounceMs: 0,
      ...init,
      ...(idle ? { disableHeartbeat: true } : {}),
    })
      .use(metrics()).use(sessions({ sessionCookie: init.useSessionCookie !== false, sessionCookieTimeout: init.sessionCookieTimeout, inactivityMin: init.inactivityTime })).use(events()).use(orientation()).use(views()).use(users({ maxPictureSize: init.maxPictureSize, acceptObjects: true }))
      .use(utm({ tags: init.utm, getSearchQuery: utmGetSearchQuery }))
      .use(crashes())
      .use(remoteConfig({
        autoFetchGate: () => hooks?.remoteConfigEnabled?.() === true,
        onAutomaticDownload,
        useExplicitRcApi: init.useExplicitRcApi,
      }))
      .use(apm()).use(abTesting()).use(feedback())
      .use(optOut())
      .use(starRating()).use(attribution()).use(location())
      .use(spaViews({
        automatic: !idle && init.enableAutomaticViewTracking === true,
        initialView: true,
        mode: init.automaticViewTrackingMode,
        exclusions: init.automaticViewTrackingExclusions,
        nameExtractor: typeof init.getViewName === 'function' && init.getViewName !== defaultGetViewName ? init.getViewName : undefined,
        urlExtractor: typeof init.getViewUrl === 'function' && init.getViewUrl !== defaultGetViewUrl ? init.getViewUrl : undefined,
      })).use(clicks({ autoAttach: false })).use(scrolls({ autoAttach: false })).use(links({ autoAttach: false }))
      .use(forms({ autoAttach: false, collectValues: init.trackFormValues !== false }))
      .use(content()).use(connectionTest()).use(testUtils());
    if (idle) return client;
    const { logger } = client._internals;
    layout.reportTo((message, code) => { logger.error(message); logger.code(code); });
    client.use(webPush());

    if (!init.clearStoredID) {
      writeModernDeviceIdSync(init.appKey, { id: client.deviceId, type: client.deviceIdType }, null, kv);
    }

    client.ready.then(() => {
      if (hooks?.remoteConfigEnabled?.()) client.remoteConfig?.fetch({}, onAutomaticDownload).catch(() => { /* the callback hears it */ });
    }).catch(() => { /* ready failure already logged by core */ });

    return client;
  },
  userAgent: {
    currentUserAgentString,
    userAgentDeviceDetection,
    userAgentSearchBotDetection,
  },
});

// One Countly per page or worker, as with the script tag: another copy of the
// SDK on the page, as from a script tag and a bundle, shares the Countly of
// the first copy and its instances, and `countly-sdk-javascript/loader` finds
// the SDK an app imported first. An earlier release that already runs is shared
// too, as the web SDK does, so that a visit is not recorded twice; the
// functions it does not have are there, but do nothing.
const globalObject = getGlobal();
const runningCountly = globalObject.Countly;
const earlierRuns = earlierRelease(runningCountly) === 'runs';
const Countly = earlierRuns || (runningCountly && typeof runningCountly === 'object' && runningCountly.clySdk === true)
  ? runningCountly
  : createCountly();
if (earlierRuns) addPreInitFunctions(Countly, true);
if (callsWaitForInit()) globalObject.Countly = Countly;
// `import` and `require()` give Countly itself. Code written as Countly.default.init, and what a compiler makes of a
// default import without esModuleInterop, find it under `default`; neither shows when Countly is listed. The script
// file of an earlier release on the page fixes the second one on its Countly.
for (const [name, value] of [['default', Countly], ['__esModule', true]]) {
  if (Object.getOwnPropertyDescriptor(Countly, name)?.configurable !== false) {
    Object.defineProperty(Countly, name, { value, enumerable: false, writable: true, configurable: true });
  }
}
export default Countly;
