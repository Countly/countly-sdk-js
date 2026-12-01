import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createLegacyStorage } from '../../../src/legacy/storage.js';

// Clear both backing stores between cases (happy-dom provides localStorage +
// document.cookie). Cookies are expired by name; we only ever set our own.
function clearCookies() {
  for (const pair of document.cookie.split(';')) {
    const name = pair.split('=')[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
}

const APP = 'YOUR_APP_KEY';
const cookieHas = (k, v) => document.cookie.includes(`${k}=${v}`);

describe('legacy storage (_internals.*ValueFromStorage parity)', () => {
  beforeEach(() => {
    localStorage.clear();
    clearCookies();
  });
  afterEach(() => {
    localStorage.clear();
    clearCookies();
  });

  describe('default mode (localStorage)', () => {
    it('round-trips via localStorage under the ${appKey}/${key} prefix', () => {
      const s = createLegacyStorage();
      s.configure({ appKey: APP, mode: 'default' });
      s.setValueInStorage('key', 'value');
      expect(localStorage.getItem(`${APP}/key`)).toBe('value');
      expect(s.getValueFromStorage('key')).toBe('value');
      s.removeValueFromStorage('key');
      expect(s.getValueFromStorage('key')).toBeNull();
    });

    it('JSON-serializes objects and deserializes them back', () => {
      const s = createLegacyStorage();
      s.configure({ appKey: APP, mode: 'default' });
      s.setValueInStorage('obj', { a: 1, b: [2, 3] });
      expect(localStorage.getItem(`${APP}/obj`)).toBe('{"a":1,"b":[2,3]}');
      expect(s.getValueFromStorage('obj')).toEqual({ a: 1, b: [2, 3] });
    });

    it('useRawKey stores without the appKey prefix', () => {
      const s = createLegacyStorage();
      s.configure({ appKey: APP, mode: 'default' });
      s.setValueInStorage('key', 'value', undefined, true);
      expect(localStorage.getItem('key')).toBe('value');
      expect(localStorage.getItem(`${APP}/key`)).toBeNull();
    });

    it('prepends a stripped namespace when configured', () => {
      const s = createLegacyStorage();
      s.configure({ appKey: APP, namespace: 'ns/', mode: 'default' });
      s.setValueInStorage('key', 'value');
      expect(localStorage.getItem(`ns/${APP}/key`)).toBe('value');
    });

    it('does not store undefined/null (legacy no-op guard)', () => {
      const s = createLegacyStorage();
      s.configure({ appKey: APP, mode: 'default' });
      s.setValueInStorage('u', undefined);
      s.setValueInStorage('n', null);
      expect(localStorage.getItem(`${APP}/u`)).toBeNull();
      expect(localStorage.getItem(`${APP}/n`)).toBeNull();
    });
  });

  describe('cookie mode (lsSupport forced false)', () => {
    it('writes a cookie (not localStorage) on a default-arg set', () => {
      const s = createLegacyStorage();
      s.configure({ appKey: APP, mode: 'cookie' });
      s.setValueInStorage('key', 'value');
      expect(localStorage.getItem(`${APP}/key`)).toBeNull();
      expect(cookieHas(`${APP}/key`, 'value')).toBe(true);
      expect(s.getValueFromStorage('key')).toBe('value');
      s.removeValueFromStorage('key');
      expect(s.getValueFromStorage('key')).toBeNull();
    });

    it('keeps a value with a semicolon, written with the ~cly~ prefix as countly-sdk-js writes it', () => {
      const s = createLegacyStorage();
      s.configure({ appKey: APP, mode: 'cookie' });
      s.setValueInStorage('key', 'a;b');
      expect(cookieHas(`${APP}/key`, '~cly~a%3Bb')).toBe(true);
      expect(s.getValueFromStorage('key')).toBe('a;b');
    });

    it('reads a value that countly-sdk-js wrote with the ~cly~ prefix', () => {
      document.cookie = `${APP}/key=~cly~${encodeURIComponent(' padded ')}; path=/`;
      const s = createLegacyStorage();
      s.configure({ appKey: APP, mode: 'cookie' });
      expect(s.getValueFromStorage('key')).toBe(' padded ');
    });
  });

  describe('none mode (disabled)', () => {
    it('stores nothing and reads back undefined', () => {
      const s = createLegacyStorage();
      s.configure({ appKey: APP, mode: 'none' });
      s.setValueInStorage('key', 'value');
      expect(localStorage.getItem(`${APP}/key`)).toBeNull();
      expect(s.getValueFromStorage('key')).toBeUndefined();
    });
  });

  describe('localstorage mode', () => {
    it('uses localStorage, and suppresses the cookie fallback when useLocalStorage=false', () => {
      const s = createLegacyStorage();
      s.configure({ appKey: APP, mode: 'localstorage' });
      s.setValueInStorage('key', 'value'); // default args → localStorage
      expect(localStorage.getItem(`${APP}/key`)).toBe('value');
      // useLocalStorage=false in localstorage mode writes NOWHERE (no cookie fallback)
      s.setValueInStorage('k2', 'v2', false);
      expect(cookieHas(`${APP}/k2`, 'v2')).toBe(false);
      expect(s.getValueFromStorage('k2', false)).toBeUndefined();
    });
  });

  // The regression the cypress spec (Electron, localStorage always present)
  // cannot reach: isDisabled() must gate on `window` (legacy `!isBrowser`), NOT
  // on `localStorage`. In a browser where the localStorage global is absent or
  // throws on access, cookie mode must still work and accessors must never
  // throw — matching legacy's silent-fail / cookie-fallback contract.
  //
  // These cases mutate the `localStorage` global, so they manage it with
  // try/finally locally (rather than the shared hooks, whose own
  // `localStorage.clear()` would race with a hostile global).
  describe('localStorage-hostile browser (gate-fix parity)', () => {
    // Run `fn` with `localStorage` replaced by `descriptor`, always restoring.
    function withLocalStorage(descriptor, fn) {
      const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...descriptor });
      try { fn(); }
      finally {
        if (real) Object.defineProperty(globalThis, 'localStorage', real);
        else delete globalThis.localStorage;
      }
    }

    it('cookie mode still works when the localStorage global is undefined', () => {
      clearCookies();
      withLocalStorage({ value: undefined }, () => {
        const s = createLegacyStorage();
        s.configure({ appKey: APP, mode: 'cookie' }); // window still defined → not disabled
        s.setValueInStorage('key', 'value');
        expect(cookieHas(`${APP}/key`, 'value')).toBe(true);
        expect(s.getValueFromStorage('key')).toBe('value');
      });
    });

    it('accessors never throw, and fall back to cookies, when localStorage throws on access', () => {
      clearCookies();
      withLocalStorage({ get() { throw new Error('SecurityError'); } }, () => {
        const s = createLegacyStorage();
        // configure()'s probe is wrapped in try/catch → lsSupport=false, no throw.
        expect(() => s.configure({ appKey: APP, mode: 'default' })).not.toThrow();
        // Default mode with lsSupport=false falls back to cookies (legacy parity).
        expect(() => s.setValueInStorage('key', 'value')).not.toThrow();
        expect(() => s.getValueFromStorage('key')).not.toThrow();
        expect(cookieHas(`${APP}/key`, 'value')).toBe(true);
        expect(() => s.removeValueFromStorage('key')).not.toThrow();
      });
    });
  });
});
