/**
 * Legacy-parity SYNCHRONOUS storage layer for `Countly._internals`.
 *
 * Ports countly-sdk-js's CountlyClass `#getValueFromStorage` /
 * `#setValueInStorage` / `#removeValueFromStorage` (+ `#readCookie` /
 * `#createCookie`) verbatim so the existing cypress `storage.cy.js` spec runs
 * UNCHANGED against the legacy build.
 *
 * This is intentionally INDEPENDENT of the modern core's async storage ADAPTER
 * (which the client still uses for its own queue persistence). These are the
 * developer-facing `_internals.*` accessors the legacy SDK exposed: keyed
 * `${app_key}/${key}` (or raw), honoring the legacy `storage` config mode
 * (`default` | `cookie` | `none` | `localstorage`) and the synchronous
 * localStorage/cookie semantics callers depend on.
 *
 * Browser-only: the legacy build is the only consumer of the shim, so direct
 * `localStorage` / `document.cookie` access is expected. Guarded with `typeof`
 * checks so importing the module under a non-DOM toolchain stays inert.
 */

import { isStorageObject } from '../adapters/browser/storage.js';
import { defaultSerialize, defaultDeserialize } from './legacy-config.js';
import { encodeLegacyCookieValue, decodeLegacyCookieValue } from './legacy-cookie.js';
import { canUseCookies } from '../adapters/browser/storage.js';

/**
 * Build the legacy storage accessor surface. State (app key / namespace /
 * storage mode / localStorage support / value codec) is captured per init via
 * `configure()`.
 * @returns {{
 *   configure: (cfg?: { appKey?: string, namespace?: string, mode?: string, serialize?: Function, deserialize?: Function }) => void,
 *   getValueFromStorage: (key: string, useLocalStorage?: boolean, useRawKey?: boolean) => *,
 *   setValueInStorage: (key: string, value: *, useLocalStorage?: boolean, useRawKey?: boolean) => void,
 *   removeValueFromStorage: (key: string, useLocalStorage?: boolean, useRawKey?: boolean) => void,
 * }}
 */
export function createLegacyStorage() {
  let appKey = '';
  let namespace = '';
  let mode = 'default';
  /** The storage object of the page, when it gives one. */
  let own = null;
  let lsSupport = true;
  let serialize = defaultSerialize;
  let deserialize = defaultDeserialize;

  const stripTrailingSlash = (str) =>
    (typeof str === 'string' && str.charAt(str.length - 1) === '/')
      ? str.substring(0, str.length - 1)
      : str;

  const resolveKey = (key, useRawKey) => {
    if (useRawKey) return key;
    let k = appKey + '/' + key;
    if (namespace) k = stripTrailingSlash(namespace) + '/' + k;
    return k;
  };

  const isDisabled = () => mode === 'none' || (!own && typeof window === 'undefined');
  /** The device ID is stored as it is, every other value through the codec. */
  const isDeviceId = (key) => typeof key === 'string' && key.slice(-6) === 'cly_id';

  const readCookie = (cookieKey) => {
    if (!canUseCookies()) return null;
    const cookieID = cookieKey + '=';
    const cookieArray = document.cookie.split(';');
    for (let i = 0, max = cookieArray.length; i < max; i++) {
      let cookie = cookieArray[i];
      while (cookie.charAt(0) === ' ') cookie = cookie.substring(1, cookie.length);
      if (cookie.indexOf(cookieID) === 0) {
        return decodeLegacyCookieValue(cookie.substring(cookieID.length, cookie.length));
      }
    }
    return null;
  };

  const createCookie = (cookieKey, cookieVal, exp) => {
    if (!canUseCookies()) return;
    const date = new Date();
    date.setTime(date.getTime() + (exp * 24 * 60 * 60 * 1000));
    const expires = '; expires=' + date.toGMTString();
    document.cookie = cookieKey + '=' + encodeLegacyCookieValue(cookieVal) + expires + '; path=/';
  };

  return {
    /**
     * Capture per-init legacy config. Re-detects localStorage support each init
     * (cypress re-inits per `it`), forcing it OFF for `cookie` mode — legacy
     * parity (CountlyClass `if (this.storage === "cookie") lsSupport = false`).
     */
    configure({ appKey: ak, namespace: ns, mode: m, serialize: ser, deserialize: des } = {}) {
      appKey = ak == null ? '' : String(ak);
      namespace = ns == null ? '' : String(ns);
      mode = (typeof m === 'string' && m) ? m : 'default';
      own = isStorageObject(m) ? m : null;
      serialize = typeof ser === 'function' ? ser : defaultSerialize;
      deserialize = typeof des === 'function' ? des : defaultDeserialize;
      lsSupport = true;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('cly_testLocal', 'true');
          localStorage.removeItem('cly_testLocal');
        } else {
          lsSupport = false;
        }
      } catch { lsSupport = false; }
      if (mode === 'cookie') lsSupport = false;
    },

    /**
     * Getter — reads from localStorage or cookies per mode/flags.
     * @param {string} key
     * @param {boolean} [useLocalStorage] - undefined → use detected support;
     *   false → cookie (unless mode is `localstorage`, then nowhere)
     * @param {boolean} [useRawKey] - true → no `${app_key}/` prefix
     * @returns {*} stored (deserialized) value, `null`/`undefined` if absent
     */
    getValueFromStorage(key, useLocalStorage, useRawKey) {
      if (isDisabled()) return;
      key = resolveKey(key, useRawKey);
      if (useLocalStorage === undefined) useLocalStorage = lsSupport;
      let data;
      try {
        if (own) {
          data = own.getItem(key);
        } else if (useLocalStorage) {
          data = localStorage.getItem(key);
        } else if (mode !== 'localstorage') {
          data = readCookie(key);
        }
        if (isDeviceId(key)) return data;
        return deserialize(data);
      } catch { /* silent fail (legacy parity) */ }
    },

    /**
     * Setter — writes to localStorage or cookies per mode/flags. No-op for
     * `undefined`/`null` values (legacy parity).
     * @param {string} key
     * @param {*} value
     * @param {boolean} [useLocalStorage]
     * @param {boolean} [useRawKey]
     */
    setValueInStorage(key, value, useLocalStorage, useRawKey) {
      if (isDisabled()) return;
      key = resolveKey(key, useRawKey);
      try {
        if (typeof value !== 'undefined' && value !== null) {
          if (useLocalStorage === undefined) useLocalStorage = lsSupport;
          if (!isDeviceId(key)) value = serialize(value);
          if (own) {
            own.setItem(key, value);
          } else if (useLocalStorage) {
            localStorage.setItem(key, value);
          } else if (mode !== 'localstorage') {
            createCookie(key, value, 30);
          }
        }
      } catch { /* silent fail (legacy parity) */ }
    },

    /**
     * Remover — deletes from localStorage or cookies per mode/flags.
     * @param {string} key
     * @param {boolean} [useLocalStorage]
     * @param {boolean} [useRawKey]
     */
    removeValueFromStorage(key, useLocalStorage, useRawKey) {
      if (isDisabled()) return;
      key = resolveKey(key, useRawKey);
      try {
        if (useLocalStorage === undefined) useLocalStorage = lsSupport;
        if (own) {
          own.removeItem(key);
        } else if (useLocalStorage) {
          localStorage.removeItem(key);
        } else if (mode !== 'localstorage') {
          createCookie(key, '', -1);
        }
      } catch { /* silent fail (legacy parity) */ }
    },
  };
}
