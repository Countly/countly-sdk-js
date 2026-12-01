import { createClient } from '../core/client.js';
import {
  browserTransport,
  browserStorage,
  resolveStorageBackend,
  resolveTabStorageBackend,
  currentUserAgentString,
  userAgentDeviceDetection,
  userAgentSearchBotDetection,
  isPrerendering,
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
import { isCustomCodec, createCodecStorage, defaultGetViewName, defaultGetViewUrl } from './legacy-config.js';
import { DeviceIdType } from '../core/constants.js';
import { getGlobal } from '../core/global.js';
import { callsWaitForInit } from './pre-init.js';
import { isUsableDeviceId } from '../core/device-id.js';
import {
  seedModernDeviceIdFromLegacy,
  seedModernRemoteConfigFromLegacy,
  seedModernRequestQueueFromLegacy,
  seedModernEventBufferFromLegacy,
  readModernDeviceIdSync,
  readPersistedEventBufferSync,
  clearLegacyDeviceIdKeys,
  readUrlDeviceIdSync,
  writeModernDeviceIdSync,
  seedCampaignDataFromLegacy,
  captureCampaignUrlParamsSync,
  seedModernOptOutFromLegacy,
  readOptOutSync,
  decodeStored,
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
    if (response === false) {
      return Promise.resolve({ ok: false, status: 0, body: '', durationMs: 0 });
    }
    const status = Number(response.status) || 0;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      body: String(response.responseText ?? ''),
      durationMs: 0,
    });
  },
});

/**
 * Build the legacy `Countly` object of this copy of the SDK.
 * @returns {Record<string, any>}
 */
const createCountly = () => wireLegacyShim({
  buildClient: (init, hooks) => {
    const ns = init.namespace;
    // A caller-supplied storage codec (legacy `serialize` / `deserialize`, e.g.
    // encryption) applies to everything the SDK persists, including the
    // synchronous reads below and the legacy keys written by the old SDK.
    const codec = isCustomCodec(init.serialize, init.deserialize)
      ? { serialize: init.serialize, deserialize: init.deserialize }
      : null;
    const startupWarnings = Array.isArray(init.startupWarnings) ? init.startupWarnings.slice() : [];
    const kv = resolveStorageBackend(init.storage, ns, { warn: (message, code) => startupWarnings.push(code ? { message, code } : message) });
    init.startupWarnings = startupWarnings;
    const tabKv = resolveTabStorageBackend(init.storage, ns);
    init.storageMode = typeof init.storage === 'string' ? init.storage : (init.storage ? 'custom' : 'default');
    delete init.storage;
    seedModernDeviceIdFromLegacy(init.appKey, ns, codec, kv);
    seedModernRemoteConfigFromLegacy(init.appKey, ns, codec, kv);
    seedModernRequestQueueFromLegacy(init.appKey, ns, codec, kv);
    seedModernEventBufferFromLegacy(init.appKey, ns, codec, kv);
    seedCampaignDataFromLegacy(init.appKey, ns, codec, kv);
    seedModernOptOutFromLegacy(init.appKey, ns, codec, kv);
    if (readOptOutSync(init.appKey, codec, kv)) init.initialOptOut = true;
    captureCampaignUrlParamsSync(init.appKey, init.getSearchQuery, codec, kv);
    if (init.clearStoredID) {
      clearLegacyDeviceIdKeys(init.appKey, ns, kv);
    }
    if (!init.clearStoredID) {
      const storedId = readModernDeviceIdSync(init.appKey, codec, kv);
      if (storedId) init.initialDeviceState = storedId;
      const persistedEvents = readPersistedEventBufferSync(init.appKey, codec, kv);
      if (persistedEvents) init.initialEventBuffer = persistedEvents;
      try {
        const raw = decodeStored(kv.getItem(`countly:${init.appKey}:cly_session`), codec);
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
          if (stored) writeModernDeviceIdSync(init.appKey, urlState, codec, kv);
        }
      }
    }
    if (init.ignoreVisitor !== true
        && init.botDetection !== false
        && userAgentSearchBotDetection()) {
      init.ignoreVisitor = true;
    }
    if (init.ignoreVisitor !== true && init.ignorePrefetch !== false && isPrerendering()) {
      init.ignoreVisitor = true;
    }
    if (maybeLoadHeatmapPreview({ appKey: init.appKey, url: init.url, whitelist: init.heatmapWhitelist, namespace: init.namespace, isGlobal: true })) {
      init.ignoreVisitor = true;
    }
    const fakeHandlerBox = { handler: typeof init.fakeRequestHandler === 'function' ? init.fakeRequestHandler : null };
    const client = createClient({
      transport: capturingTransport(
        fakeableTransport(
          browserTransport({ headers: init.headers, useSendBeacon: init.useSendBeacon }),
          fakeHandlerBox,
        )
      ),
      storage:   codec ? createCodecStorage(browserStorage(kv), codec) : browserStorage(kv),
      ...(tabKv ? { tabStorage: codec ? createCodecStorage(browserStorage(tabKv), codec) : browserStorage(tabKv) } : {}),
      ua: currentUserAgentString(),
      fakeRequestHandlerBox: fakeHandlerBox,
      healthCheckPerVisit: true,
      manualSessionControl: true,
      ...init,
    })
      .use(metrics()).use(sessions({ sessionCookie: init.useSessionCookie !== false, sessionCookieTimeout: init.sessionCookieTimeout, inactivityMin: init.inactivityTime })).use(events()).use(orientation()).use(views()).use(users())
      .use(utm({ tags: init.utm, getSearchQuery: utmGetSearchQuery }))
      .use(crashes())
      .use(remoteConfig({
        autoFetchGate: () => hooks?.remoteConfigEnabled?.() === true,
        useExplicitRcApi: init.useExplicitRcApi,
      }))
      .use(apm()).use(abTesting()).use(feedback())
      .use(starRating()).use(attribution()).use(location())
      .use(spaViews({
        automatic: init.enableAutomaticViewTracking === true,
        initialView: true,
        mode: init.automaticViewTrackingMode,
        exclusions: init.automaticViewTrackingExclusions,
        nameExtractor: typeof init.getViewName === 'function' && init.getViewName !== defaultGetViewName ? init.getViewName : undefined,
        urlExtractor: typeof init.getViewUrl === 'function' && init.getViewUrl !== defaultGetViewUrl ? init.getViewUrl : undefined,
      })).use(clicks({ autoAttach: false })).use(scrolls({ autoAttach: false })).use(links({ autoAttach: false }))
      .use(forms({ autoAttach: false, collectValues: init.trackFormValues !== false }))
      .use(content()).use(connectionTest()).use(webPush()).use(testUtils());

    if (!init.clearStoredID) {
      writeModernDeviceIdSync(init.appKey, { id: client.deviceId, type: client.deviceIdType }, codec, kv);
    }

    client.remoteConfig?.registerDownloadCallback((requestResult, error) => {
      const cb = hooks?.remoteConfigCallback?.();
      if (typeof cb === 'function') {
        try { cb(error === null ? null : new Error(error), client.remoteConfig.getAll()); } catch { /* user callback must not break the SDK */ }
      }
    });

    client.ready.then(() => {
      if (hooks?.remoteConfigEnabled?.()) client.remoteConfig?.fetch().catch(() => { /* routed to the bridge */ });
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
// the SDK an app imported first.
const globalObject = getGlobal();
const runningCountly = globalObject.Countly;
const Countly = runningCountly && typeof runningCountly === 'object' && runningCountly.clySdk === true
  ? runningCountly
  : createCountly();
if (callsWaitForInit()) globalObject.Countly = Countly;
export default Countly;
