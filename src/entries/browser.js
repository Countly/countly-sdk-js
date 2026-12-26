import { createClient as createCore } from '../core/client.js';
import { browserTransport, browserStorage, resolveStorageBackend, resolveTabStorageBackend, isBot, isPrerendering, holdUntilOpened, currentUserAgentString, currentUserAgentDataString } from '../adapters/browser/index.js';
import { captureCampaignUrlParamsSync, readModernDeviceIdSync, readPersistedEventBufferSync, seedModernOptOutFromLegacy, readOptOutSync, readUrlDeviceIdSync, writeModernDeviceIdSync } from '../legacy/legacy-migration.js';
import { DeviceIdType, BusEvent } from '../core/constants.js';
import { isUsableDeviceId } from '../core/device-id.js';
import { maybeLoadHeatmapPreview } from '../adapters/browser/heatmap-preview.js';
import { createServerClient, onServer } from './server-client.js';
import { followDeviceIdAcrossTabs } from '../adapters/browser/cross-tab.js';
import { sdkAddListener, sdkRemoveListener } from '../core/zone-free.js';
import { seedModernDeviceIdFromLegacy } from '../legacy/legacy-migration.js';

/**
 * True for a storage adapter that already has the core's asynchronous
 * contract (get, set, remove, keys), as opposed to a storage mode.
 * @param {any} s
 * @returns {boolean}
 */
const isCoreStorage = (s) => !!s && typeof s === 'object' && typeof s.get === 'function' && typeof s.set === 'function';

/** @typedef {import('./client-types.js').CountlyConfig} CountlyConfig */
/** @typedef {import('./client-types.js').ConsentFeatureName} ConsentFeatureName */
/** @typedef {import('./client-types.js').Segmentation} Segmentation */
/**
 * @template [Plugins=unknown]
 * @typedef {import('./client-types.js').CountlyClient<Plugins>} CountlyClient
 */
/**
 * @template {string} [Name=string]
 * @template [Api=any]
 * @typedef {import('./client-types.js').CountlyPlugin<Name, Api>} CountlyPlugin
 */

/** The running clients, by app key and namespace (an instance's identity). */
const liveClients = new Map();

/**
 * Create a browser client. `storage` is a storage mode ('default',
 * 'localstorage', 'cookie' or 'none'), an object with getItem, setItem and
 * removeItem, or a core Storage adapter; `namespace` separates the stored data
 * of several setups that share an app key. A client for an app key and
 * namespace that already runs is returned instead of a new one, with a
 * warning; while several clients run, their log lines name their instance. A
 * client without a device ID takes the one that countly-sdk-web stored.
 * A site that moves from countly-sdk-web passes the exported `migrateLegacyData`
 * function as the `migrateLegacyData` option to take over the device ID, the
 * unsent requests and the events that countly-sdk-web stored. On a server,
 * where a framework renders the pages, the client does nothing; to record from
 * a server or an edge function, use `countly-sdk-javascript/edge`.
 * @param {import('./client-types.js').CountlyConfig} config
 * @returns {import('./client-types.js').CountlyClient}
 */
export function createClient(config) {
  const { storage: storageOption, migrateLegacyData: migrate, ...rest } = config && typeof config === 'object' ? config : {};
  if (onServer() && !rest.transport) return createServerClient(rest);
  const identity = `${typeof rest.namespace === 'string' ? rest.namespace : ''}\u0000${rest.appKey}`;
  const running = liveClients.get(identity);
  if (running) {
    running._internals.logger.warn(`createClient, a client for app key:[${rest.appKey}] and this namespace is already running; it is returned instead of a new one`);
    running._internals.logger.code('w110');
    return running;
  }
  if (rest.isGlobal === undefined) rest.isGlobal = () => liveClients.size <= 1;
  if (rest.instanceId === undefined && typeof rest.appKey === 'string') {
    rest.instanceId = typeof rest.namespace === 'string' && rest.namespace ? `${rest.namespace}:${rest.appKey}` : rest.appKey;
  }
  let ignoreVisitor = rest.ignoreVisitor === true;
  if (!ignoreVisitor
      && rest.botDetection !== false
      && (isBot(currentUserAgentString(), rest.botRegex)
          || isBot(currentUserAgentDataString(), rest.botRegex))) {
    ignoreVisitor = true;
  }
  const waitsForVisitor = !ignoreVisitor && rest.ignorePrefetch !== false && isPrerendering();
  if (maybeLoadHeatmapPreview({ appKey: rest.appKey, url: rest.url, whitelist: rest.heatmapWhitelist, isGlobal: true })) {
    ignoreVisitor = true;
  }
  /**
   * The storage to use: with the temporary consent mode one that keeps in
   * memory what is written before the visitor decides.
   */
  const storageFor = (backend) => {
    if (typeof rest.enableTempConsentMode !== 'function') return backend;
    rest.tempConsent = rest.enableTempConsentMode(backend);
    return rest.tempConsent.backend;
  };
  const coreStorage = isCoreStorage(storageOption) ? storageFor(storageOption) : null;
  const startupWarnings = [];
  if (migrate !== undefined && typeof migrate !== 'function') {
    startupWarnings.push({ message: `initialize, migrateLegacyData must be the function that the package exports; it is ignored:[${String(migrate)}]`, code: 'w121' });
  }
  if (rest.enableTempConsentMode && typeof rest.enableTempConsentMode !== 'function') {
    startupWarnings.push({ message: `initialize, enableTempConsentMode must be the function that the package exports; it is ignored:[${String(rest.enableTempConsentMode)}]`, code: 'w121' });
  }
  const pre = { storageMode: typeof storageOption === 'string' ? storageOption : (storageOption ? 'custom' : 'default'), startupWarnings };
  if (!coreStorage) {
    const kv = storageFor(resolveStorageBackend(storageOption, rest.namespace, { warn: (message, code) => startupWarnings.push(code ? { message, code } : message) }));
    pre.storage = browserStorage(kv);
    const tabKv = resolveTabStorageBackend(storageOption, rest.namespace);
    if (tabKv) pre.tabStorage = browserStorage(tabKv);
    captureCampaignUrlParamsSync(rest.appKey, undefined, undefined, kv);
    seedModernOptOutFromLegacy(rest.appKey, rest.namespace, undefined, kv);
    if (typeof migrate === 'function') migrate({ appKey: rest.appKey, kv, namespace: rest.namespace, clearStoredID: Boolean(rest.clearStoredID) });
    if (!rest.clearStoredID) seedModernDeviceIdFromLegacy(rest.appKey, rest.namespace, undefined, kv);
    if (readOptOutSync(rest.appKey, undefined, kv)) pre.initialOptOut = true;
    if (!rest.clearStoredID) {
      const storedId = readModernDeviceIdSync(rest.appKey, undefined, kv);
      if (storedId) pre.initialDeviceState = storedId;
      const persistedEvents = waitsForVisitor ? null : readPersistedEventBufferSync(rest.appKey, undefined, kv);
      if (persistedEvents) pre.initialEventBuffer = persistedEvents;
      try {
        const raw = kv.getItem(`countly:${rest.appKey}:cly_session`);
        const expiry = raw === null ? NaN : parseInt(raw, 10);
        if (Number.isFinite(expiry)) pre.initialSessionExpiry = expiry;
      } catch { /* storage unavailable — begin() starts a fresh session */ }
    }
    if (isUsableDeviceId(rest.deviceId)
        && pre.initialDeviceState
        && pre.initialDeviceState.type === DeviceIdType.TEMPORARY_ID) {
      delete pre.initialDeviceState;
    }
    const urlDeviceId = readUrlDeviceIdSync(rest.getSearchQuery);
    if (urlDeviceId !== null) {
      const stored = pre.initialDeviceState;
      const storedRealWins = stored && stored.type !== DeviceIdType.TEMPORARY_ID;
      if (!storedRealWins) {
        const urlState = { id: urlDeviceId, type: DeviceIdType.URL_PROVIDED };
        if (rest.clearStoredID) {
          pre.freshDeviceState = urlState;
        } else {
          pre.initialDeviceState = urlState;
          if (stored) writeModernDeviceIdSync(rest.appKey, urlState, undefined, kv);
        }
      }
    }
  }
  const parts = {
    transport: rest.transport ?? browserTransport({ headers: rest.headers, useSendBeacon: rest.useSendBeacon }),
    storage: coreStorage ?? pre.storage,
    ...(pre.tabStorage ? { tabStorage: pre.tabStorage } : {}),
  };
  const held = waitsForVisitor ? holdUntilOpened(parts) : null;
  const client = createCore({
    ua: (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string') ? navigator.userAgent : undefined,
    healthCheckPerVisit: true,
    manualSessionControl: false,
    ...pre,
    ...rest,
    ...(held ? { transport: held.transport, storage: held.storage, tabStorage: held.tabStorage, startWhen: held.opened } : parts),
    ignoreVisitor,
  });
  if (held) {
    client.on?.(BusEvent.DESTROY, held.stop);
    client.on?.(BusEvent.HALT, held.stop);
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onPageHide = () => client._persistQueuesNow?.();
    sdkAddListener(window, 'pagehide', onPageHide);
    client.on?.(BusEvent.DESTROY, () => sdkRemoveListener(window, 'pagehide', onPageHide));
  }
  if (!coreStorage) followDeviceIdAcrossTabs(client, { appKey: rest.appKey, namespace: rest.namespace });
  if (client._internals && client._internals.started) {
    liveClients.set(identity, client);
    const forget = () => { if (liveClients.get(identity) === client) liveClients.delete(identity); };
    client.on?.(BusEvent.DESTROY, forget);
    client.on?.(BusEvent.HALT, forget);
  }
  return client;
}

export { sessions }       from '../plugins/sessions/index.js';
export { events }         from '../plugins/events/index.js';
export { views }          from '../plugins/views/index.js';
export { users }          from '../plugins/users/index.js';
export { crashes }        from '../plugins/crashes/index.js';
export { remoteConfig }   from '../plugins/remote-config/index.js';
export { abTesting }      from '../plugins/ab-testing/index.js';
export { apm }            from '../plugins/apm/index.js';
export { feedback }       from '../plugins/feedback/index.js';
export { starRating }     from '../plugins/star-rating/index.js';
export { attribution }    from '../plugins/attribution/index.js';
export { utm }            from '../plugins/utm/index.js';
export { location }       from '../plugins/location/index.js';
export { metrics }        from '../plugins/metrics/index.js';
// `bulk` is deliberately NOT exported here. It sends on behalf of many device
// ids and skips per-feature consent and the server behaviour settings, which
// only holds up for trusted server-side ingestion — so it lives on the edge
// entry, and the legacy global has no `Countly.Bulk`.
export { clicks }         from '../plugins/browser/clicks/index.js';
export { heatmap }        from '../plugins/browser/heatmap/index.js';
export { scrolls }        from '../plugins/browser/scrolls/index.js';
export { forms }          from '../plugins/browser/forms/index.js';
export { links }          from '../plugins/browser/links/index.js';
export { spaViews }       from '../plugins/browser/spa-views/index.js';
export { orientation }    from '../plugins/browser/orientation/index.js';
export { content }        from '../plugins/browser/content/index.js';
export { connectionTest } from '../plugins/browser/connection-test/index.js';
export { webPush }        from '../plugins/browser/web-push/index.js';
export { BusEvent, ClientEvent, DeviceIdType, LogLevel, ConsentFeature } from '../core/constants.js';
export { isBot, DEFAULT_BOT_REGEX } from '../adapters/browser/index.js';
// User-agent inspection helpers — the legacy SDK surfaced these via
// Countly._internals.userAgentDeviceDetection / userAgentSearchBotDetection.
// They live in the browser adapter (already imported by the legacy entry); export
// them here so a direct modern caller (and the ported user_agent fixture) can
// reach the same device/bot detection without the shim.
export { userAgentDeviceDetection, userAgentSearchBotDetection } from '../adapters/browser/index.js';
// Referrer usability helpers — the legacy SDK surfaced isReferrerUsable via
// Countly._internals.isReferrerUsable. Export them so a direct modern caller (and
// the ported view_utm_referrer spec) can reach the same logic without the shim.
export { isReferrerUsable, isExternalReferrer } from '../legacy/utm-referrer.js';
export { migrateLegacyData } from '../legacy/legacy-migration.js';
export { enableTempConsentMode } from '../plugins/temp-consent/index.js';
