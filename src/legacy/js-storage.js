/**
 * The storage of the legacy build, in the countly-sdk-js layout.
 *
 * The core names its values `countly:<app_key>:<name>`. This layer keeps them
 * where and how countly-sdk-js keeps them: under `[<namespace>/]<app_key>/cly_*`,
 * in localStorage, in cookies or in the app's storage object, with the js value
 * formats and the same serialize / deserialize rules. A site that moves between
 * countly-sdk-js and this build therefore finds its device ID, queues and
 * settings in place, in both directions.
 *
 * It offers the synchronous key-value interface of the browser storage
 * backends, over the core's key names, so `browserStorage()` and the start-up
 * reads work on it unchanged.
 */

import { stripTrailingSlash } from '../adapters/shared/url-parts.js';
import { DeviceIdType, DEVICE_ID_TYPE_TO_NUMERIC, TEMPORARY_ID_VALUE } from '../core/constants.js';
import { secureRandom21 } from '../core/runtime-uuid.js';
import { defaultSerialize, defaultDeserialize } from './legacy-config.js';
import { encodeLegacyCookieValue, decodeLegacyCookieValue } from './legacy-cookie.js';
import { isStorageObject, canUseCookies } from '../adapters/browser/storage.js';

const COOKIE_DAYS = 30;

/** Request fields that countly-sdk-js keeps as JSON text in its queue. */
const NESTED_FIELDS = ['events', 'user_details', 'crash', 'metrics', 'consent', 'apm'];

/** The health check record fields and the countly-sdk-js keys that hold them. */
const HEALTH_FIELDS = /* @__PURE__ */ Object.freeze([
  ['LErr', 'cly_hc_error_count', 0],
  ['LWar', 'cly_hc_warning_count', 0],
  ['RStatC', 'cly_hc_status_code', 0],
  ['REMsg', 'cly_hc_error_message', ''],
  ['BReq', 'cly_hc_backoff_count', 0],
  ['CBReq', 'cly_hc_consecutive_backoff_count', 0],
  ['MU', 'cly_hc_method_usage', {}],
  ['LC', 'cly_hc_log_codes', {}],
]);

/** Core names kept as the same JSON value under a countly-sdk-js name. */
const JSON_NAMES = /* @__PURE__ */ Object.freeze({
  eventQueue: 'cly_event',
  cly_fb_widgets: 'cly_fb_widgets',
  ct_gaps: 'cly_ct_gaps',
  deviceIdBeforeOffline: 'cly_id_before_offline',
  browser: 'cly_browser',
});

/** Core names kept as text under a countly-sdk-js name. */
const TEXT_NAMES = /* @__PURE__ */ Object.freeze({
  cly_session: 'cly_session',
  cmp_id: 'cly_cmp_id',
  cmp_uid: 'cly_cmp_uid',
});

const NUMERIC_TO_TYPE = {};
for (const type of Object.keys(DEVICE_ID_TYPE_TO_NUMERIC)) NUMERIC_TO_TYPE[DEVICE_ID_TYPE_TO_NUMERIC[type]] = type;

const snake = (name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (name) => name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * @param {Storage} storage
 * @returns {string[]} the names of everything a browser storage holds
 */
function storedKeys(storage) {
  const keys = [];
  for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
  return keys;
}

/**
 * localStorage, or null when it can't be read or written.
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function } | null}
 */
function localBackend() {
  try {
    if (typeof localStorage === 'undefined' || localStorage === null) return null;
    localStorage.setItem('cly_testLocal', 'true');
    localStorage.removeItem('cly_testLocal');
  } catch { return null; }
  return localAccess();
}

/**
 * localStorage as it is at each call: a write throws while it is full or the browser refuses it.
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function }}
 */
function localAccess() {
  return {
    getItem: (k) => localStorage.getItem(k),
    setItem: (k, v) => localStorage.setItem(k, v),
    removeItem: (k) => localStorage.removeItem(k),
    keys: () => storedKeys(localStorage),
  };
}

/**
 * sessionStorage, or null when it can't be read or written (countly-sdk-js
 * `#canUseTabStore`).
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function } | null}
 */
function sessionBackend() {
  try {
    if (typeof sessionStorage === 'undefined' || sessionStorage === null) return null;
    sessionStorage.setItem('cly_tab_check', '1');
    sessionStorage.removeItem('cly_tab_check');
  } catch { return null; }
  return {
    getItem: (k) => sessionStorage.getItem(k),
    setItem: (k, v) => sessionStorage.setItem(k, v),
    removeItem: (k) => sessionStorage.removeItem(k),
    keys: () => storedKeys(sessionStorage),
  };
}

/**
 * Cookies as countly-sdk-js writes them: the name as it is, the value as it is
 * unless a cookie can't carry it, then `~cly~` and URI-encoded; 30 days.
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function } | null}
 */
function cookieBackend() {
  if (!canUseCookies()) return null;
  const parts = () => document.cookie.split(';').map((p) => p.replace(/^ +/, '')).filter(Boolean);
  const write = (k, v, days) => {
    const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toUTCString();
    document.cookie = `${k}=${encodeLegacyCookieValue(v)}; expires=${expires}; path=/`;
  };
  return {
    getItem: (k) => {
      const found = parts().find((p) => p.indexOf(`${k}=`) === 0);
      return found === undefined ? null : decodeLegacyCookieValue(found.slice(k.length + 1));
    },
    setItem: (k, v) => write(k, String(v), COOKIE_DAYS),
    removeItem: (k) => write(k, '', -1),
    keys: () => parts().map((p) => (p.indexOf('=') === -1 ? p : p.slice(0, p.indexOf('=')))),
  };
}

/**
 * Values kept for this page only.
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function }}
 */
function memoryBackend() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
    keys: () => [...map.keys()],
  };
}

/**
 * The app's storage object. It has no way to list its keys, so the keys
 * written through it are remembered.
 * @param {{ getItem: Function, setItem: Function, removeItem: Function }} obj
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function }}
 */
function objectBackend(obj) {
  const written = new Set();
  return {
    getItem: (k) => obj.getItem(k),
    setItem: (k, v) => { written.add(k); obj.setItem(k, v); },
    removeItem: (k) => { written.delete(k); obj.removeItem(k); },
    keys: () => [...written],
  };
}

/**
 * Values in a backend with the countly-sdk-js rules: values are stored
 * serialized and read deserialized, except the device ID, which is stored and
 * read as it is (`raw`).
 * @param {ReturnType<typeof memoryBackend>} backend
 * @param {{ serialize: Function, deserialize: Function }} rules
 * @param {(key: string, error?: any) => void} [written] - hears of every write, with the error of one that failed
 */
function valueStore(backend, rules, written = () => {}) {
  return {
    get(key, raw) {
      let data;
      try { data = backend.getItem(key); } catch { return undefined; }
      if (raw || data === null || data === undefined) return data;
      try { return rules.deserialize(data); } catch { return data; }
    },
    set(key, value, raw) {
      if (value === undefined || value === null) return;
      try { this.put(key, value, raw); } catch (e) { written(key, e); return; }
      written(key);
    },
    /** Store a value; throws when it is not kept. */
    put(key, value, raw) { backend.setItem(key, raw ? value : rules.serialize(value)); },
    remove(key) {
      try { backend.removeItem(key); } catch { /* nothing to remove */ }
    },
    keys() {
      try { return backend.keys(); } catch { return []; }
    },
  };
}

/**
 * The request queue of the core as countly-sdk-js request lists.
 * @param {Array<object>} envelopes
 * @returns {Array<object>}
 */
export function toJsRequests(envelopes) {
  return envelopes.filter((env) => env && typeof env === 'object').map((env) => {
    const params = { ...(env.payload || {}) };
    for (const field of NESTED_FIELDS) {
      if (params[field] !== undefined && typeof params[field] !== 'string') params[field] = JSON.stringify(params[field]);
    }
    if (env.upload && typeof env.upload.base64 === 'string') {
      params.__imageUpload = true;
      params.imageData = env.upload.base64;
      if (env.upload.name) params.imageName = env.upload.name;
      if (env.upload.type) params.imageType = env.upload.type;
    }
    return params;
  });
}

/**
 * countly-sdk-js request lists as the request queue of the core.
 * @param {Array<object>} requests
 * @returns {Array<object>}
 */
export function fromJsRequests(requests) {
  return requests.filter((r) => r && typeof r === 'object' && !Array.isArray(r)).map((request) => {
    const payload = { ...request };
    let upload;
    if (payload.__imageUpload === true || (payload.imageData && (payload.imageName || payload.imageType))) {
      upload = { base64: String(payload.imageData || '') };
      if (payload.imageName) upload.name = payload.imageName;
      if (payload.imageType) upload.type = payload.imageType;
      for (const key of ['__imageUpload', '_forceImageUpload', 'imageData', 'imageName', 'imageType']) delete payload[key];
    }
    for (const field of NESTED_FIELDS) {
      if (typeof payload[field] !== 'string') continue;
      try {
        const parsed = JSON.parse(payload[field]);
        if (parsed && typeof parsed === 'object') payload[field] = parsed;
      } catch { /* kept as text */ }
    }
    return {
      id: secureRandom21(),
      url: '/i',
      method: 'POST',
      payload,
      enqueuedAt: typeof payload.timestamp === 'number' ? payload.timestamp : Date.now(),
      validator: 'strict',
      ...(upload ? { upload } : {}),
    };
  });
}

/**
 * The storage of one legacy instance in the countly-sdk-js layout.
 * @param {{ mode?: any, namespace?: string, appKey: string,
 *   codec?: { serialize: Function, deserialize: Function } | null,
 *   warn?: (message: string, code?: string) => void, readOnly?: boolean }} opts -
 *   `readOnly` for a page that is not open yet: a stored list is not moved, nor
 *   deleted when it can not be read
 * @returns {{ kv: object, tabKv: object | null, migrate: () => void, inCookies: boolean, reportTo: (report: (message: string, code: string) => void) => void }}
 *   `kv` for the core's storage, `tabKv` for its tab storage (null without one),
 *   `migrate`, which moves values of SDK versions that kept no app key in the
 *   key, `inCookies` for a storage that is the cookies of the page, and
 *   `reportTo`, which gives the place where problems of the storage are logged;
 *   those that came before are reported then
 */
export function createJsStorageLayout({ mode, namespace, appKey, codec, warn, readOnly = false }) {
  const ns = typeof namespace === 'string' && namespace.length ? stripTrailingSlash(namespace) : '';
  const prefix = `${ns ? `${ns}/` : ''}${appKey}/`;
  const jsKey = (name) => prefix + name;
  const corePrefix = `countly:${appKey}:`;
  const rules = {
    serialize: codec && typeof codec.serialize === 'function' ? codec.serialize : defaultSerialize,
    deserialize: codec && typeof codec.deserialize === 'function' ? codec.deserialize : defaultDeserialize,
  };

  const early = [];
  let report = (message, code) => { early.push([message, code]); };
  /**
   * What hears of the writes to one storage. A run of failed ones is reported
   * once: a page writes again and again, and would report the same failure
   * each time.
   * @returns {(key: string, error?: any) => void} called after a write, with the error of one that failed
   */
  const watchWrites = () => {
    let failing = false;
    return (key, error) => {
      const isNew = error !== undefined && !failing;
      // set before the report, as a listener of the log can store something itself
      failing = error !== undefined;
      if (isNew) report(`storage, storing [${key}] failed; the SDK keeps working in memory:[${error}]`, 'e501');
    };
  };

  const inBrowser = typeof window !== 'undefined';
  let mainBackend;
  let inCookies = false;
  if (isStorageObject(mode)) {
    mainBackend = objectBackend(mode);
  } else if (mode === 'none' || !inBrowser) {
    mainBackend = memoryBackend();
  } else {
    if (mode !== undefined && mode !== null && mode !== 'default' && mode !== 'cookie' && mode !== 'localstorage') {
      warn?.(`storage, unknown storage mode:[${mode}]; using the default mode`, 'w121');
    }
    const local = mode === 'cookie' ? null : localBackend();
    mainBackend = local || (mode === 'localstorage' ? null : cookieBackend());
    inCookies = !local && !!mainBackend;
    if (!local && mainBackend && mode !== 'cookie') warn?.('storage, localStorage is not available; keeping the data in cookies', 'w502');
    if (!mainBackend) {
      warn?.(`storage, the storage of mode:[${typeof mode === 'string' ? mode : 'default'}] is not available; keeping the data in memory`, 'w502');
      mainBackend = memoryBackend();
    }
  }
  const objectMode = isStorageObject(mode);
  const written = watchWrites();
  const main = valueStore(mainBackend, rules, written);

  // countly-sdk-js keeps each tab's queues in sessionStorage, also in cookie mode, and the shared request list in localStorage
  const tabBackend = inBrowser && mode !== 'none' && !objectMode ? sessionBackend() : null;
  const tab = tabBackend ? valueStore(tabBackend, rules, watchWrites()) : null;
  let sharedQueue = main;
  if (!objectMode) {
    // a page that loads while localStorage is full keeps its requests in the tab: the list has to refuse them then
    const local = tab ? localAccess() : (mode === 'none' || !inBrowser ? null : localBackend());
    sharedQueue = valueStore(local || memoryBackend(), rules, written);
  }
  const eventStore = tab || main;
  // the tab handover signal is plain JSON in localStorage, whatever the storage mode, as countly-sdk-js writes it
  const signalBackend = (!objectMode && inBrowser && mode !== 'none' ? localBackend() : null) || memoryBackend();

  /**
   * The core name of a core key of this instance, or null for another key.
   * @param {string} key
   * @returns {string | null}
   */
  const coreName = (key) => (typeof key === 'string' && key.indexOf(corePrefix) === 0 ? key.slice(corePrefix.length) : null);

  const readJson = (store, name) => {
    const value = store.get(jsKey(name));
    if (value === null || value === undefined) return null;
    return typeof value === 'string' ? value : JSON.stringify(value);
  };
  const writeJson = (store, name, text) => {
    let value = text;
    try { value = JSON.parse(text); } catch { /* kept as text */ }
    store.set(jsKey(name), value);
  };

  const readDeviceId = () => {
    // countly-sdk-js keeps the device ID as it is, so a numeric ID stays text; releases up to 26.8.1 stored it through a custom codec
    let id = main.get(jsKey('cly_id'), true);
    if (codec && typeof id === 'string') {
      const decoded = main.get(jsKey('cly_id'));
      try { if (typeof decoded === 'string' && decoded.length && rules.serialize(decoded) === id) id = decoded; } catch { /* it was stored as it is */ }
    }
    if (id !== null && id !== undefined && typeof id !== 'string') id = String(id);
    if (typeof id !== 'string' || !id.length) return null;
    const rawType = main.get(jsKey('cly_id_type'));
    const numeric = typeof rawType === 'number' ? rawType : (typeof rawType === 'string' && /^\d+$/.test(rawType) ? Number(rawType) : undefined);
    let type = numeric === undefined ? undefined : NUMERIC_TO_TYPE[numeric];
    if (id === TEMPORARY_ID_VALUE) type = DeviceIdType.TEMPORARY_ID;
    return JSON.stringify(type ? { id, type } : { id });
  };
  const writeDeviceId = (text) => {
    let state;
    try { state = JSON.parse(text); } catch { return; }
    if (!state || typeof state.id !== 'string' || !state.id.length) return;
    main.set(jsKey('cly_id'), state.id, true);
    const numeric = DEVICE_ID_TYPE_TO_NUMERIC[state.type];
    if (numeric !== undefined) main.set(jsKey('cly_id_type'), numeric);
  };

  /**
   * A stored list. Anything else under its key can not be read; it is reported
   * and deleted.
   * @param {ReturnType<typeof valueStore>} store
   * @param {string} name - its countly-sdk-js name
   * @returns {Array<any> | null} null without a readable one
   */
  const readList = (store, name) => {
    const list = store.get(jsKey(name));
    if (Array.isArray(list)) return list;
    if (list !== null && list !== undefined && list !== '' && !readOnly) {
      store.remove(jsKey(name));
      report(`storage, the stored [${name}] can not be read and is deleted`, 'e503');
    }
    return null;
  };

  /**
   * The events this tab keeps. Events that SDK versions sharing one event queue
   * between tabs left in the shared storage are taken over first, once, as
   * countly-sdk-js `#takeHandedOver` does.
   * @returns {string | null}
   */
  const readEvents = () => {
    const own = readList(eventStore, 'cly_event');
    const left = eventStore === main ? null : readList(main, 'cly_event');
    if (!left || !left.length) return own && JSON.stringify(own);
    const merged = left.concat(own ?? []);
    if (!readOnly) {
      eventStore.set(jsKey('cly_event'), merged);
      main.remove(jsKey('cly_event'));
    }
    return JSON.stringify(merged);
  };

  const readRemoteConfig = () => {
    const values = main.get(jsKey('cly_remote_configs'));
    if (!isPlainObject(values)) return null;
    const cached = main.get(jsKey('cly_remote_configs_cached'));
    const cachedKeys = Array.isArray(cached) ? cached : [];
    const out = {};
    for (const key of Object.keys(values)) out[key] = { v: values[key], c: cachedKeys.includes(key) ? 0 : 1 };
    return JSON.stringify(out);
  };
  const writeRemoteConfig = (text) => {
    let store;
    try { store = JSON.parse(text); } catch { return; }
    if (!isPlainObject(store)) return;
    const values = {};
    const cachedKeys = [];
    for (const key of Object.keys(store)) {
      const entry = store[key];
      if (!isPlainObject(entry) || !('v' in entry)) continue;
      values[key] = entry.v;
      if (entry.c === 0) cachedKeys.push(key);
    }
    main.set(jsKey('cly_remote_configs'), values);
    if (cachedKeys.length) main.set(jsKey('cly_remote_configs_cached'), cachedKeys);
    else main.remove(jsKey('cly_remote_configs_cached'));
  };

  const readSettings = () => {
    let answer = main.get(jsKey('cly_config'));
    if (typeof answer === 'string') {
      try { answer = JSON.parse(answer); } catch { return null; }
    }
    if (!isPlainObject(answer)) return null;
    const fetchedAt = main.get(jsKey('cly_config_fetched_at'));
    return JSON.stringify({ fetchedAt: typeof fetchedAt === 'number' ? fetchedAt : 0, rawResponse: answer });
  };
  const writeSettings = (text) => {
    let record;
    try { record = JSON.parse(text); } catch { return; }
    if (!record || !isPlainObject(record.rawResponse)) return;
    main.set(jsKey('cly_config'), record.rawResponse);
    if (typeof record.fetchedAt === 'number') main.set(jsKey('cly_config_fetched_at'), record.fetchedAt);
  };

  const readHealth = () => {
    const values = HEALTH_FIELDS.map(([, name]) => main.get(jsKey(name)));
    if (values.every((v) => v === null || v === undefined)) return null;
    const record = {};
    HEALTH_FIELDS.forEach(([field, , fallback], i) => {
      record[field] = values[i] === null || values[i] === undefined ? fallback : values[i];
    });
    return JSON.stringify(record);
  };
  const writeHealth = (text) => {
    let record;
    try { record = JSON.parse(text); } catch { return; }
    if (!isPlainObject(record)) return;
    for (const [field, name] of HEALTH_FIELDS) {
      if (record[field] === undefined) main.remove(jsKey(name));
      else main.set(jsKey(name), record[field]);
    }
  };

  /**
   * The requests kept in the given place, or null.
   * @param {boolean} inTab - the core's tab storage
   * @returns {Array<object> | null}
   */
  const readRequests = (inTab) => {
    const store = inTab ? tab : sharedQueue;
    const list = store && readList(store, 'cly_queue');
    return list && fromJsRequests(list);
  };

  /**
   * A value under a core name, as text, from the given place.
   * @param {string} name
   * @param {boolean} inTab - the core's tab storage
   * @returns {string | null}
   */
  const read = (name, inTab) => {
    if (name === 'queue') {
      const requests = readRequests(inTab);
      return requests && JSON.stringify(requests);
    }
    if (name === 'deviceId') return readDeviceId();
    if (name === 'eventQueue') return readEvents();
    if (name === 'handover') {
      try { return signalBackend.getItem(jsKey('cly_handover')); } catch { return null; }
    }
    if (name === 'optout') {
      const value = main.get(jsKey('cly_ignore'));
      return value === true || value === 'true' ? 'true' : null;
    }
    if (name === 'remote-config') return readRemoteConfig();
    if (name === 'sbs') return readSettings();
    if (name === 'healthCheck') return readHealth();
    if (JSON_NAMES[name]) return readJson(main, JSON_NAMES[name]);
    if (TEXT_NAMES[name]) {
      const value = main.get(jsKey(TEXT_NAMES[name]));
      return value === null || value === undefined ? null : String(value);
    }
    if (name.indexOf('push:') === 0) {
      const value = main.get(jsKey(`cly_push_${snake(name.slice(5))}`));
      return value === null || value === undefined ? null : JSON.stringify(value);
    }
    if (name.indexOf('js:') === 0) return readJson(main, name.slice(3));
    return readJson(main, name);
  };

  /**
   * Keep a value under a core name in the given place.
   * @param {string} name
   * @param {string} text
   * @param {boolean} inTab - the core's tab storage
   */
  const write = (name, text, inTab) => {
    if (name === 'queue') {
      let envelopes;
      try { envelopes = JSON.parse(text); } catch { return; }
      if (Array.isArray(envelopes)) (inTab ? tab : sharedQueue)?.set(jsKey('cly_queue'), toJsRequests(envelopes));
      return;
    }
    if (name === 'deviceId') { writeDeviceId(text); return; }
    if (name === 'eventQueue') { writeJson(eventStore, JSON_NAMES.eventQueue, text); return; }
    if (name === 'handover') {
      try { signalBackend.setItem(jsKey('cly_handover'), text); } catch { /* the other tabs are not told */ }
      return;
    }
    if (name === 'optout') { main.set(jsKey('cly_ignore'), text === 'true'); return; }
    if (name === 'remote-config') { writeRemoteConfig(text); return; }
    if (name === 'sbs') { writeSettings(text); return; }
    if (name === 'healthCheck') { writeHealth(text); return; }
    if (JSON_NAMES[name]) { writeJson(main, JSON_NAMES[name], text); return; }
    if (TEXT_NAMES[name]) {
      const numeric = name === 'cly_session' && /^\d+$/.test(text) ? Number(text) : text;
      main.set(jsKey(TEXT_NAMES[name]), numeric);
      return;
    }
    if (name.indexOf('push:') === 0) { writeJson(main, `cly_push_${snake(name.slice(5))}`, text); return; }
    if (name.indexOf('js:') === 0) { writeJson(main, name.slice(3), text); return; }
    writeJson(main, name, text);
  };

  /**
   * Remove the value under a core name from the given place.
   * @param {string} name
   * @param {boolean} inTab - the core's tab storage
   */
  const remove = (name, inTab) => {
    if (name === 'queue') { (inTab ? tab : sharedQueue)?.remove(jsKey('cly_queue')); return; }
    if (name === 'deviceId') { main.remove(jsKey('cly_id')); main.remove(jsKey('cly_id_type')); return; }
    if (name === 'handover') {
      try { signalBackend.removeItem(jsKey('cly_handover')); } catch { /* nothing to remove */ }
      return;
    }
    if (name === 'eventQueue') { eventStore.remove(jsKey(JSON_NAMES.eventQueue)); return; }
    if (name === 'optout') { main.remove(jsKey('cly_ignore')); return; }
    if (name === 'remote-config') { main.remove(jsKey('cly_remote_configs')); main.remove(jsKey('cly_remote_configs_cached')); return; }
    if (name === 'sbs') { main.remove(jsKey('cly_config')); main.remove(jsKey('cly_config_fetched_at')); return; }
    if (name === 'healthCheck') { for (const [, js] of HEALTH_FIELDS) main.remove(jsKey(js)); return; }
    if (JSON_NAMES[name]) { main.remove(jsKey(JSON_NAMES[name])); return; }
    if (TEXT_NAMES[name]) { main.remove(jsKey(TEXT_NAMES[name])); return; }
    if (name.indexOf('push:') === 0) { main.remove(jsKey(`cly_push_${snake(name.slice(5))}`)); return; }
    if (name.indexOf('js:') === 0) { main.remove(jsKey(name.slice(3))); return; }
    main.remove(jsKey(name));
  };

  /**
   * The core name of a countly-sdk-js name.
   * @param {string} js
   * @returns {string}
   */
  const nameOf = (js) => {
    if (js === 'cly_id' || js === 'cly_id_type') return 'deviceId';
    if (js === 'cly_queue') return 'queue';
    if (js === 'cly_handover') return 'handover';
    if (js === 'cly_ignore') return 'optout';
    if (js === 'cly_remote_configs' || js === 'cly_remote_configs_cached') return 'remote-config';
    if (js === 'cly_config' || js === 'cly_config_fetched_at') return 'sbs';
    if (js.indexOf('cly_hc_') === 0) return 'healthCheck';
    if (js.indexOf('cly_push_') === 0) return `push:${camel(js.slice(9))}`;
    for (const table of [JSON_NAMES, TEXT_NAMES]) {
      const found = Object.keys(table).find((name) => table[name] === js);
      if (found) return found;
    }
    return `js:${js}`;
  };

  const keysOf = (stores) => {
    const names = new Set();
    for (const store of stores) {
      for (const key of store.keys()) {
        if (typeof key === 'string' && key.indexOf(prefix) === 0) names.add(nameOf(key.slice(prefix.length)));
      }
    }
    return [...names].map((name) => corePrefix + name);
  };

  /**
   * A key-value backend over core keys, for one place.
   * @param {boolean} inTab - the core's tab storage
   */
  const backendFor = (inTab) => ({
    getItem(key) {
      const name = coreName(key);
      return name === null ? main.get(key, true) ?? null : read(name, inTab);
    },
    setItem(key, value) {
      const name = coreName(key);
      if (name === null) main.set(key, value);
      else write(name, String(value), inTab);
    },
    removeItem(key) {
      const name = coreName(key);
      if (name === null) main.remove(key);
      else remove(name, inTab);
    },
    getList: () => readRequests(inTab),
    setList: (key, requests) => {
      const list = toJsRequests(requests);
      // the core keeps the requests in the tab when the list shared by the tabs refuses them
      if (tab && !inTab) sharedQueue.put(jsKey('cly_queue'), list);
      else (inTab ? tab : sharedQueue)?.set(jsKey('cly_queue'), list);
    },
    keys() {
      return inTab ? keysOf([tab]) : keysOf([main, sharedQueue, eventStore].filter((s, i, all) => all.indexOf(s) === i));
    },
  });

  /**
   * Move the values of SDK versions that kept no app key in the key (countly-sdk-js `#migrate`).
   */
  const migrate = () => {
    const old = (name) => `${typeof namespace === 'string' ? namespace : ''}${name}`;
    const oldStore = valueStore(objectMode ? mainBackend : (mode === 'none' || !inBrowser ? memoryBackend() : (cookieBackend() || memoryBackend())), rules);
    const id = oldStore.get(old('cly_id'), true);
    if (!id) return;
    main.set(jsKey('cly_id'), id, true);
    for (const name of ['cly_id_type', 'cly_event', 'cly_session', 'cly_cmp_id', 'cly_cmp_uid', 'cly_ignore']) {
      const value = oldStore.get(old(name));
      if (value !== null && value !== undefined) main.set(jsKey(name), value);
    }
    const requests = oldStore.get(old('cly_queue'));
    if (Array.isArray(requests)) sharedQueue.set(jsKey('cly_queue'), requests.filter((r) => r && r.app_key === appKey));
    for (const name of ['cly_id', 'cly_id_type', 'cly_event', 'cly_session', 'cly_queue', 'cly_cmp_id', 'cly_cmp_uid', 'cly_ignore']) {
      oldStore.remove(name);
    }
  };

  /**
   * Drop the queues this tab's storage holds as a copy of the page that opened
   * it: a tab opened by script starts with a copy of its opener's
   * sessionStorage, while the opener keeps and sends its own unsent data.
   */
  const dropTabCopy = () => {
    if (!tab) return;
    tab.remove(jsKey('cly_queue'));
    tab.remove(jsKey('cly_event'));
  };

  const reportTo = (log) => {
    report = log;
    for (const [message, code] of early.splice(0)) log(message, code);
  };

  return { kv: backendFor(false), tabKv: tab ? backendFor(true) : null, migrate, dropTabCopy, jsKey, inCookies, reportTo };
}
