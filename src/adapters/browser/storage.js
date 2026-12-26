/**
 * Browser storage (guide § Platform Specifics, Storage Modes).
 *
 * A synchronous key-value backend per storage mode, and an adapter that turns
 * a backend into the core's asynchronous Storage contract. The same backend is
 * used by the browser entries' synchronous start-up reads, so both see the
 * same data.
 */

const COOKIE_DAYS = 30;
const PROBE_KEY = 'countly:__probe__';

/**
 * localStorage as a backend, or null when it can't be read or written (for
 * example blocked site data or a private window that refuses writes).
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function } | null}
 */
export function localStorageBackend() {
  try {
    if (typeof localStorage === 'undefined' || localStorage === null) return null;
    localStorage.setItem(PROBE_KEY, '1');
    localStorage.removeItem(PROBE_KEY);
  } catch { return null; }
  return {
    getItem: (k) => localStorage.getItem(k),
    setItem: (k, v) => { localStorage.setItem(k, v); },
    removeItem: (k) => { localStorage.removeItem(k); },
    keys: () => {
      const out = [];
      for (let i = 0; i < localStorage.length; i++) out.push(localStorage.key(i));
      return out;
    },
  };
}

/**
 * Whether scripts may use the cookies of this page. In a sandboxed frame
 * without its own origin, reading `document.cookie` throws.
 * @returns {boolean}
 */
export function canUseCookies() {
  try {
    return typeof document !== 'undefined' && typeof document.cookie === 'string';
  } catch {
    return false;
  }
}

/**
 * Cookies as a backend, kept for 30 days. Names and values are URI-encoded.
 * `getRawItem` and `removeRawItem` read and delete a cookie by its name as it
 * is stored, for cookies that another script wrote without this encoding.
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function, getRawItem: Function, removeRawItem: Function } | null}
 *   null when the page has no cookie access
 */
export function cookieBackend() {
  if (!canUseCookies()) return null;
  const all = () => {
    const out = {};
    for (const part of document.cookie.split(';')) {
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      try { out[decodeURIComponent(part.slice(0, eq).trim())] = decodeURIComponent(part.slice(eq + 1)); }
      catch { /* a cookie of another script with malformed encoding */ }
    }
    return out;
  };
  const write = (k, v, days) => {
    const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toUTCString();
    document.cookie = `${encodeURIComponent(k)}=${encodeURIComponent(v)}; expires=${expires}; path=/`;
  };
  return {
    getItem: (k) => { const v = all()[k]; return v === undefined ? null : v; },
    setItem: (k, v) => write(k, String(v), COOKIE_DAYS),
    removeItem: (k) => write(k, '', -1),
    keys: () => Object.keys(all()),
    getRawItem: (k) => {
      for (const part of document.cookie.split(';')) {
        const eq = part.indexOf('=');
        if (eq > 0 && part.slice(0, eq).trim() === k) return part.slice(eq + 1);
      }
      return null;
    },
    removeRawItem: (k) => { document.cookie = `${k}=; expires=${new Date(0).toUTCString()}; path=/`; },
  };
}

/**
 * An in-memory backend: nothing outlives the page.
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function }}
 */
export function memoryBackend() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    keys: () => [...map.keys()],
  };
}

/**
 * A developer-supplied storage object with getItem, setItem and removeItem.
 * The keys written through it are remembered, because such an object has no
 * way to list its keys.
 * @param {{ getItem: Function, setItem: Function, removeItem: Function }} obj
 */
function objectBackend(obj) {
  const written = new Set();
  return {
    getItem: (k) => obj.getItem(k),
    setItem: (k, v) => { written.add(k); return obj.setItem(k, v); },
    removeItem: (k) => { written.delete(k); return obj.removeItem(k); },
    keys: () => [...written],
  };
}

/**
 * True for a developer-supplied storage object.
 * @param {any} v
 * @returns {boolean}
 */
export const isStorageObject = (v) => !!v && typeof v === 'object'
  && typeof v.getItem === 'function' && typeof v.setItem === 'function' && typeof v.removeItem === 'function';

/**
 * The backend of a storage mode:
 *   - 'default' (or nothing): localStorage, cookies where localStorage is not available
 *   - 'localstorage': localStorage only; where it is not available nothing is stored
 *   - 'cookie': cookies only
 *   - 'none': nothing is stored, the SDK works in memory only
 *   - an object with getItem, setItem and removeItem
 * A mode whose storage is not available falls back to memory. The SDK's own
 * keys ("countly:..." ) get the namespace in front when one is set.
 * @param {string | object} [mode]
 * @param {string} [namespace]
 * @param {{ warn?: Function }} [logger]
 */
export function resolveStorageBackend(mode, namespace, logger) {
  let backend;
  if (isStorageObject(mode)) backend = objectBackend(mode);
  else if (mode === 'none') backend = memoryBackend();
  else if (mode === 'cookie') backend = cookieBackend();
  else if (mode === 'localstorage') backend = localStorageBackend();
  else {
    if (mode !== undefined && mode !== null && mode !== 'default') {
      logger?.warn?.(`storage, unknown storage mode:[${mode}]; using the default mode`, 'w121');
    }
    backend = localStorageBackend();
    if (!backend) {
      backend = cookieBackend();
      if (backend) logger?.warn?.('storage, localStorage is not available; keeping the data in cookies', 'w502');
    }
  }
  if (!backend) {
    logger?.warn?.(`storage, the storage of mode:[${typeof mode === 'string' ? mode : 'default'}] is not available; keeping the data in memory`, 'w502');
    backend = memoryBackend();
  }
  if (typeof namespace !== 'string' || namespace.length === 0) return backend;
  const prefix = `${namespace}:`;
  const own = (k) => (typeof k === 'string' && k.indexOf('countly:') === 0 ? prefix + k : k);
  return {
    getItem: (k) => backend.getItem(own(k)),
    setItem: (k, v) => backend.setItem(own(k), v),
    removeItem: (k) => backend.removeItem(own(k)),
    keys: () => backend.keys()
      .filter((k) => k.indexOf(prefix) === 0)
      .map((k) => k.slice(prefix.length)),
    ...(typeof backend.getRawItem === 'function' ? { getRawItem: (k) => backend.getRawItem(own(k)) } : {}),
    ...(typeof backend.removeRawItem === 'function' ? { removeRawItem: (k) => backend.removeRawItem(own(k)) } : {}),
  };
}

/**
 * sessionStorage as a backend, or null when it can't be read or written.
 * @returns {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function } | null}
 */
export function sessionStorageBackend() {
  try {
    if (typeof sessionStorage === 'undefined' || sessionStorage === null) return null;
    sessionStorage.setItem(PROBE_KEY, '1');
    sessionStorage.removeItem(PROBE_KEY);
  } catch { return null; }
  return {
    getItem: (k) => sessionStorage.getItem(k),
    setItem: (k, v) => { sessionStorage.setItem(k, v); },
    removeItem: (k) => { sessionStorage.removeItem(k); },
    keys: () => {
      const out = [];
      for (let i = 0; i < sessionStorage.length; i++) out.push(sessionStorage.key(i));
      return out;
    },
  };
}

/**
 * The storage of this tab for its requests (guide § SDK Storage and
 * Requests): sessionStorage, with the same namespace as the main storage,
 * when the main storage mode keeps the data in localStorage. Null for the
 * other modes, a storage object of the app, or when either storage is not
 * available, so that the requests are kept in the main storage as before.
 * @param {any} mode - the storage option of the config
 * @param {string} [namespace]
 * @returns {ReturnType<typeof sessionStorageBackend>}
 */
export function resolveTabStorageBackend(mode, namespace) {
  if (isStorageObject(mode) || mode === 'none' || mode === 'cookie') return null;
  if (!localStorageBackend()) return null;
  const backend = sessionStorageBackend();
  if (!backend || typeof namespace !== 'string' || namespace.length === 0) return backend;
  const prefix = `${namespace}:`;
  const own = (k) => (typeof k === 'string' && k.indexOf('countly:') === 0 ? prefix + k : k);
  return {
    getItem: (k) => backend.getItem(own(k)),
    setItem: (k, v) => backend.setItem(own(k), v),
    removeItem: (k) => backend.removeItem(own(k)),
    keys: () => backend.keys()
      .filter((k) => k.indexOf(prefix) === 0)
      .map((k) => k.slice(prefix.length)),
  };
}

/**
 * The core's asynchronous Storage contract over a backend.
 * @param {ReturnType<typeof resolveStorageBackend>} [backend] - default: the default mode
 * @returns {import('../../core/types.js').Storage}
 */
export function browserStorage(backend = resolveStorageBackend()) {
  return {
    async get(key)        { const v = await backend.getItem(key); return v === undefined ? null : v; },
    async set(key, value) { await backend.setItem(key, value); },
    async remove(key)     { await backend.removeItem(key); },
    async keys(prefix)    {
      const all = backend.keys();
      return prefix ? all.filter((k) => k.indexOf(prefix) === 0) : all;
    },
    /**
     * Read a value at once, for callers that must not wait, such as a page
     * that is being left.
     * @param {string} key
     * @returns {string | null}
     */
    getSync(key) { const v = backend.getItem(key); return v === undefined ? null : v; },
    /**
     * Store a value at once.
     * @param {string} key
     * @param {string} value
     */
    setSync(key, value) { backend.setItem(key, value); },
    /**
     * Remove a value at once.
     * @param {string} key
     */
    removeSync(key) { backend.removeItem(key); },
    /**
     * List the keys at once, only those that start with the prefix when one
     * is given.
     * @param {string} [prefix]
     * @returns {string[]}
     */
    keysSync(prefix) {
      const all = backend.keys();
      return prefix ? all.filter((k) => k.indexOf(prefix) === 0) : all;
    },
    ...(typeof backend.getList === 'function' ? {
      getListSync: (key) => backend.getList(key),
      setListSync: (key, list) => { backend.setList(key, list); },
    } : {}),
  };
}
