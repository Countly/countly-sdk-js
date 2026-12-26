import { DeviceIdType, TEMPORARY_ID_VALUE } from '../core/constants.js';
import { localStorageBackend } from '../adapters/browser/storage.js';
import { decodeLegacyCookieValue } from './legacy-cookie.js';
// legacy web's cly_id placeholder === the core constant

// Legacy countly-sdk-js stored the identity under `${appKey}/cly_id` with a
// NUMERIC `${appKey}/cly_id_type` (DeviceIdTypeInternalEnums: 0=DEVELOPER_
// SUPPLIED, 1=SDK_GENERATED, 2=TEMPORARY_ID, 3=URL_PROVIDED).
const LEGACY_TYPE_MAP = {
  0: DeviceIdType.DEVELOPER_SUPPLIED,
  1: DeviceIdType.SDK_GENERATED,
  2: DeviceIdType.TEMPORARY_ID,
  3: DeviceIdType.URL_PROVIDED,
};

// Legacy storage key format (mirrors src/legacy/storage.js resolveKey): a
// namespaced install stores under `${namespace}/${appKey}/${key}` (a single
// trailing slash on the namespace stripped), otherwise `${appKey}/${key}`. All
// seeds below resolve their legacy source key through this so a page that ran
// the legacy SDK WITH a `namespace` still migrates. The MODERN keys
// (`countly:${appKey}:*`) are never namespaced — the modern core does not
// namespace its storage — so migration reads namespaced-legacy, writes
// non-namespaced-modern.
const stripTrailingSlash = (s) =>
  (typeof s === 'string' && s.charAt(s.length - 1) === '/') ? s.slice(0, -1) : s;
const legacyKey = (appKey, key, namespace) =>
  namespace ? `${stripTrailingSlash(namespace)}/${appKey}/${key}` : `${appKey}/${key}`;

/**
 * Undo a custom legacy storage codec on a raw stored value. Without a codec the
 * raw value is returned untouched; with one, the decoded value is normalised
 * back to the text form the readers below expect.
 * @param {string|null} raw
 * @param {{ serialize: Function, deserialize: Function }} [codec]
 * @returns {string|null}
 */
export function decodeStored(raw, codec) {
  if (raw === null || raw === undefined || !codec) return raw;
  const value = codec.deserialize(raw);
  return typeof value === 'string' ? value : JSON.stringify(value);
}

const encodeStored = (text, codec) => (codec ? codec.serialize(text) : text);

/**
 * A query string part percent-decoded; a malformed part stays as written.
 * @param {string} part
 * @returns {string}
 */
const decodeQueryPart = (part) => {
  try { return decodeURIComponent(part); } catch { return part; }
};

/**
 * The synchronous backend the helpers read and write: the one of the chosen
 * storage mode, or localStorage when none is passed.
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv]
 */
const backendOf = (kv) => kv || localStorageBackend();

/**
 * A value of the legacy web SDK's storage, read as that SDK reads it: a cookie
 * as it is stored (a value with the `~cly~` prefix URI-decoded), any other
 * storage as it is.
 * @param {{ getItem: Function, getRawItem?: Function }} store
 * @param {string} key - legacy storage key
 * @returns {string|null} the stored value, null when there is none
 */
const readLegacy = (store, key) => (typeof store.getRawItem === 'function'
  ? decodeLegacyCookieValue(store.getRawItem(key))
  : store.getItem(key));

/**
 * Delete a value of the legacy web SDK's storage: a cookie by its name as that
 * SDK wrote it, any other storage by its key.
 * @param {{ removeItem: Function, removeRawItem?: Function }} store
 * @param {string} key - legacy storage key
 */
const removeLegacy = (store, key) => {
  if (typeof store.removeRawItem === 'function') store.removeRawItem(key);
  else store.removeItem(key);
};

/**
 * Take over the device ID that countly-sdk-web stored, with its type, as the
 * stored ID of this SDK, so that a visitor stays the same one when a site
 * moves to it (guide § Device ID Management). It runs before the client is
 * created, which then finds the ID as one it stored itself, and does nothing
 * once there is one. The earlier value stays where it is. The placeholder ID
 * of the offline mode is no ID of a visitor, so it is not taken over. Releases
 * up to 21.11 stored no type: such an ID counts as given by the site, as in
 * the later ones, because it can be that of a user who logged in, and a login
 * would merge that user into the next one otherwise.
 *
 * @param {string} appKey
 * @param {string} [namespace] - legacy `namespace` config (prefixes the key)
 * @param {{ serialize: Function, deserialize: Function }} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 */
export function seedModernDeviceIdFromLegacy(appKey, namespace, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return;
    const modernKey = `countly:${appKey}:deviceId`;
    if (store.getItem(modernKey) !== null) return;
    const legacyId = decodeStored(readLegacy(store, legacyKey(appKey, 'cly_id', namespace)), codec);
    if (legacyId === null || legacyId === '' || legacyId === TEMPORARY_ID_VALUE) return;
    const rawType = decodeStored(readLegacy(store, legacyKey(appKey, 'cly_id_type', namespace)), codec);
    const legacyType = (rawType !== null ? LEGACY_TYPE_MAP[Number(rawType)] : undefined)
      ?? DeviceIdType.DEVELOPER_SUPPLIED;
    store.setItem(modernKey, encodeStored(JSON.stringify({ id: String(legacyId), type: legacyType }), codec));
  } catch { /* storage unavailable/corrupt — fall through to normal acquisition */ }
}

/**
 * Synchronously read the MODERN persisted identity (`countly:${appKey}:deviceId`)
 * so the legacy build can hand it to the core as `initialDeviceState` — legacy
 * countly-sdk-js resolved `cly_id` SYNCHRONOUSLY during init, and legacy
 * callers read `get_device_id()` synchronously right after init; the core's
 * async rehydrate() alone resolves too late for them.
 * @param {string} appKey
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 * @returns {{ id: string, type?: string } | null}
 */
export function readModernDeviceIdSync(appKey, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return null;
    const raw = decodeStored(store.getItem(`countly:${appKey}:deviceId`), codec);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.id !== 'string' || parsed.id.length === 0) return null;
    return { id: parsed.id, type: parsed.type };
  } catch { return null; }
}

/**
 * Synchronously read the persisted event buffer (`countly:${appKey}:eventQueue`)
 * so the legacy build can hand it to the core as `initialEventBuffer` — legacy
 * countly-sdk-js resolved `cly_event` SYNCHRONOUSLY during init, and legacy
 * `change_id` folds the buffer synchronously right after a re-init. On an
 * upgrade this key is populated by seedModernEventBufferFromLegacy (below),
 * which must run BEFORE this read.
 * @param {string} appKey
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 * @returns {any[] | null}
 */
export function readPersistedEventBufferSync(appKey, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return null;
    const raw = decodeStored(store.getItem(`countly:${appKey}:eventQueue`), codec);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    return (Array.isArray(arr) && arr.length > 0) ? arr : null;
  } catch { return null; }
}

/**
 * Synchronously overwrite the MODERN persisted identity
 * (`countly:${appKey}:deviceId`). Used by the legacy entry when a
 * `?cly_device_id=` URL id must win over an ALREADY-PERSISTED identity (a
 * stored TEMP placeholder, guard) on a non-clear boot: the core's async
 * rehydrate() re-reads this key and would otherwise re-adopt the stale stored
 * value (stored-wins). Writing the URL state here makes rehydrate find
 * stored === sync-init and no-op, so the URL id survives (legacy persists the
 * url-provided id). Synchronous; legacy build only.
 * @param {string} appKey
 * @param {{ id: string, type?: string }} state
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 */
export function writeModernDeviceIdSync(appKey, state, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey || !state || typeof state.id !== 'string') return;
    store.setItem(`countly:${appKey}:deviceId`, encodeStored(JSON.stringify({ id: state.id, type: state.type }), codec));
  } catch { /* storage unavailable — rehydrate will reconcile from sync-init */ }
}

/**
 * Parse the legacy `?cly_device_id=` URL device id. `source` is
 * the legacy `getSearchQuery` config: a function returning the search string,
 * a string, or absent → window.location.search. The value is percent-decoded,
 * so `john%40mail.com` is read as `john@mail.com`. Returns null when
 * absent/unavailable, and for the placeholder of the offline mode, which is
 * no ID of a visitor.
 * @param {Function|string} [source]
 * @returns {string|null}
 */
export function readUrlDeviceIdSync(source) {
  try {
    let search = typeof source === 'function' ? source()
      : typeof source === 'string' ? source
      : (typeof window !== 'undefined' ? window.location.search : '');
    if (typeof search !== 'string' || search.length === 0) return null;
    if (search[0] === '?') search = search.slice(1);
    for (const pair of search.split('&')) {
      const eq = pair.indexOf('=');
      if (eq > 0 && decodeQueryPart(pair.slice(0, eq)) === 'cly_device_id') {
        const v = decodeQueryPart(pair.slice(eq + 1));
        return v.length > 0 && v !== TEMPORARY_ID_VALUE ? v : null;
      }
    }
    return null;
  } catch { return null; }
}

/**
 * Legacy clear-flow step 3: wipe the legacy identity keys so a
 * later non-clear init cannot re-seed (resurrect) the cleared identity.
 * `cly_session` is cleared by the sessions plugin. Synchronous; legacy build only.
 * @param {string} appKey
 * @param {string} [namespace]
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 */
export function clearLegacyDeviceIdKeys(appKey, namespace, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return;
    removeLegacy(store, legacyKey(appKey, 'cly_id', namespace));
    removeLegacy(store, legacyKey(appKey, 'cly_id_type', namespace));
  } catch { /* storage unavailable — nothing to wipe */ }
}

/**
 * One-time seed of the modern remote-config cache from the legacy
 * web SDK's `${appKey}/cly_remote_configs` key (legacy #setValueInStorage →
 * Countly.serialize = JSON.stringify for objects) so an
 * upgrading page keeps its cached RC values, stored in the modern
 * `{ key: { v, c: 1 } }` form (values of the current user). Same contract as the device-id
 * seed above: synchronous, runs BEFORE createClient (the RC plugin's async
 * rehydrate then adopts it through its normal path), idempotent (an existing
 * modern key wins), legacy key left intact, corrupt/non-object values
 * ignored.
 * @param {string} appKey
 * @param {string} [namespace]
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 */
export function seedModernRemoteConfigFromLegacy(appKey, namespace, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return;
    const modernKey = `countly:${appKey}:remote-config`;
    if (store.getItem(modernKey) !== null) return;
    const raw = decodeStored(readLegacy(store, legacyKey(appKey, 'cly_remote_configs', namespace)), codec);
    if (raw === null || raw === '') return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const values = {};
    for (const key of Object.keys(parsed)) values[key] = { v: parsed[key], c: 1 };
    store.setItem(modernKey, encodeStored(JSON.stringify(values), codec));
  } catch { /* storage unavailable / corrupt legacy value — skip the seed */ }
}

/**
 * One-time seed of the modern campaign-data keys
 * (`countly:${appKey}:cmp_id` / `:cmp_uid`) from the legacy web SDK's
 * `${appKey}/cly_cmp_id` / `${appKey}/cly_cmp_uid` keys, mirroring
 * seedModernDeviceIdFromLegacy. Legacy stored campaign strings RAW (Countly
 * .serialize only JSON-stringifies objects), so the value is copied verbatim
 * with no JSON.parse. Idempotent: once the modern cmp_id key exists this is a
 * no-op. Legacy keys are left intact. Synchronous; legacy build only.
 * @param {string} appKey
 * @param {string} [namespace]
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 */
export function seedCampaignDataFromLegacy(appKey, namespace, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return;
    if (store.getItem(`countly:${appKey}:cmp_id`) !== null) return;
    const legacyId = decodeStored(readLegacy(store, legacyKey(appKey, 'cly_cmp_id', namespace)), codec);
    if (legacyId === null || legacyId === '') return;
    store.setItem(`countly:${appKey}:cmp_id`, encodeStored(legacyId, codec));
    const legacyUid = decodeStored(readLegacy(store, legacyKey(appKey, 'cly_cmp_uid', namespace)), codec);
    if (legacyUid !== null && legacyUid !== '') {
      store.setItem(`countly:${appKey}:cmp_uid`, encodeStored(legacyUid, codec));
    }
  } catch { /* storage unavailable/corrupt — fall through to cly_organic */ }
}

/**
 * Upgrade migration: seed the modern request queue (`countly:${appKey}:queue`)
 * from the legacy web SDK's `cly_queue` so requests the old SDK QUEUED BUT
 * NEVER SENT (offline / pre-unload / backoff) are not lost — the new SDK's
 * async rehydrate() loads the seeded envelopes and the heartbeat drains them.
 *
 * Legacy `cly_queue` is an array of FLAT, already-stamped wire-param objects
 * (device_id, timestamp, app_key, and complex fields like `metrics` as JSON
 * STRINGS). Each becomes a modern envelope `{ id, url:'/i', method, payload,
 * enqueuedAt }`: the legacy params ARE the payload verbatim — serializeWire
 * encodes a JSON-string field identically to the modern object form, and
 * send-time stamp() only ADDS app_key/rr/t/checksum256 (it does not clobber the
 * preserved device_id/timestamp), so each request goes out faithfully. The
 * original timestamp rides as `enqueuedAt` so age-eviction/ordering is honoured.
 *
 * Image-upload entries (legacy `__imageUpload`) are SKIPPED: the binary lived on
 * a side-channel that cannot be reconstructed from the stored params.
 *
 * Idempotent (an existing modern queue wins), legacy key left intact,
 * corrupt/empty values ignored. Synchronous; runs BEFORE createClient; legacy
 * build only.
 * @param {string} appKey
 * @param {string} [namespace]
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 */
export function seedModernRequestQueueFromLegacy(appKey, namespace, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return;
    const modernKey = `countly:${appKey}:queue`;
    if (store.getItem(modernKey) !== null) return;
    const raw = decodeStored(readLegacy(store, legacyKey(appKey, 'cly_queue', namespace)), codec);
    if (raw === null || raw === '') return;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length === 0) return;
    const envelopes = [];
    for (let i = 0; i < arr.length; i++) {
      const params = arr[i];
      if (!params || typeof params !== 'object') continue;
      if (params.__imageUpload) continue;
      const ts = typeof params.timestamp === 'number' ? params.timestamp : Date.now();
      envelopes.push({
        id:         `legacy-mig-${i}`,
        url:        '/i',
        method:     'POST',
        payload:    params,
        enqueuedAt: ts,
        validator:  'strict',
      });
    }
    if (envelopes.length === 0) return;
    store.setItem(modernKey, encodeStored(JSON.stringify(envelopes), codec));
  } catch { /* storage unavailable / corrupt legacy queue — skip migration */ }
}

/**
 * Upgrade migration: seed the modern event buffer (`countly:${appKey}:eventQueue`)
 * from the legacy web SDK's `cly_event` so events the old SDK BUFFERED BUT NEVER
 * FOLDED into a request are not lost. The event object shape is shared between
 * the legacy and modern SDKs (key/count/sum/dur/segmentation/timestamp/…), so
 * the array is copied verbatim. readPersistedEventBufferSync (run by the legacy
 * entry right after this) then hands them to the core as initialEventBuffer,
 * which folds + sends them. Idempotent (an existing modern key wins), legacy key
 * left intact. Synchronous; runs BEFORE createClient; legacy build only.
 * @param {string} appKey
 * @param {string} [namespace]
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 */
export function seedModernEventBufferFromLegacy(appKey, namespace, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return;
    const modernKey = `countly:${appKey}:eventQueue`;
    if (store.getItem(modernKey) !== null) return;
    const raw = decodeStored(readLegacy(store, legacyKey(appKey, 'cly_event', namespace)), codec);
    if (raw === null || raw === '') return;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length === 0) return;
    store.setItem(modernKey, encodeStored(JSON.stringify(arr), codec));
  } catch { /* storage unavailable / corrupt legacy events — skip migration */ }
}

/**
 * Init-time capture of the legacy deep-link campaign params
 * (`?cly_id=` → `countly:${appKey}:cmp_id`, `?cly_uid=` →
 * `countly:${appKey}:cmp_uid`),. Values are taken RAW (not
 * URI-decoded), matching and readUrlDeviceIdSync's convention. A
 * fresh click overwrites any previously stored/seeded value (legacy
 * #setValueInStorage overwrote unconditionally). `source` is a function
 * returning the search string, a string, or absent → window.location.search.
 * Unconditional — legacy ran this before the consent flow. Synchronous;
 * browser/legacy build only.
 * @param {string} appKey
 * @param {Function|string} [source]
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 */
export function captureCampaignUrlParamsSync(appKey, source, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return;
    let search = typeof source === 'function' ? source()
      : typeof source === 'string' ? source
      : (typeof window !== 'undefined' ? window.location.search : '');
    if (typeof search !== 'string' || search.length === 0) return;
    if (search[0] === '?') search = search.slice(1);
    for (const pair of search.split('&')) {
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = decodeQueryPart(pair.slice(0, eq));
      const value = decodeQueryPart(pair.slice(eq + 1));
      if (name === 'cly_id' && value.length > 0) {
        store.setItem(`countly:${appKey}:cmp_id`, encodeStored(value, codec));
      } else if (name === 'cly_uid' && value.length > 0) {
        store.setItem(`countly:${appKey}:cmp_uid`, encodeStored(value, codec));
      }
    }
  } catch { /* storage unavailable / malformed query — skip capture */ }
}

/**
 * Synchronously read the persisted opt-out flag (`countly:${appKey}:optout`) so
 * a platform with synchronous storage can hand it to the core as
 * `initialOptOut`, blocking the very first tracking call after init instead of
 * waiting for the async rehydrate.
 * @param {string} appKey
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 * @returns {boolean}
 */
export function readOptOutSync(appKey, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return false;
    return decodeStored(store.getItem(`countly:${appKey}:optout`), codec) === 'true';
  } catch { return false; }
}

/**
 * Keeps the opt-out of this SDK the same as the one that countly-sdk-web
 * stored (`cly_ignore`, written by `opt_out()`), so that a visitor who opted
 * out there stays opted out when a site moves to `createClient()`. The client
 * itself has no opt-out switch: once the site removed the stored entry, or
 * `opt_in()` made it `false`, the visitor is tracked again.
 * @param {string} appKey
 * @param {string} [namespace] - legacy `namespace` config (prefixes the key)
 * @param {{ serialize: Function, deserialize: Function } | null} [codec] - custom legacy storage codec
 * @param {{ getItem: Function, setItem: Function, removeItem: Function } | null} [kv] - the storage backend, localStorage by default
 */
export function seedModernOptOutFromLegacy(appKey, namespace, codec, kv) {
  try {
    const store = backendOf(kv);
    if (!store || !appKey) return;
    const modernKey = `countly:${appKey}:optout`;
    const raw = decodeStored(readLegacy(store, legacyKey(appKey, 'cly_ignore', namespace)), codec);
    let legacyValue = raw;
    try { legacyValue = JSON.parse(raw); } catch { /* a bare string is judged as-is */ }
    if (legacyValue === true || legacyValue === 'true') store.setItem(modernKey, encodeStored('true', codec));
    else if (store.getItem(modernKey) !== null) store.removeItem(modernKey);
  } catch { /* storage unavailable/corrupt — nothing to adopt */ }
}

/**
 * Takes over what countly-sdk-web did not send for the app key: its requests and the events it did not queue, where
 * this SDK has none of its own yet; with `clearStoredID` the earlier device ID is removed after that, as a stored ID of
 * this SDK is. A site that moves from countly-sdk-web passes this function to the browser entry's `createClient` as the
 * `migrateLegacyData` option; a site that leaves it out keeps its code out of the page. The earlier device ID and
 * opt-out are read without it.
 * @param {{ appKey: string, kv: object, namespace?: string, clearStoredID?: boolean }} options - the app key, the storage
 *   backend of the client, and its `namespace` and `clearStoredID` options
 */
export function migrateLegacyData({ appKey, kv, namespace, clearStoredID }) {
  seedModernDeviceIdFromLegacy(appKey, namespace, undefined, kv);
  seedModernRequestQueueFromLegacy(appKey, namespace, undefined, kv);
  seedModernEventBufferFromLegacy(appKey, namespace, undefined, kv);
  if (clearStoredID) clearLegacyDeviceIdKeys(appKey, namespace, kv);
}
