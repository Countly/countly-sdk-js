import { BusEvent } from '../../core/constants.js';
import { sdkAddListener, sdkRemoveListener } from '../../core/zone-free.js';

/**
 * Whether this tab's sessionStorage is a copy of the page that opened it: a
 * tab opened by script starts with a copy of its opener's sessionStorage,
 * while the opener keeps and sends its own unsent data.
 * @returns {boolean} true on a new visit of a tab another page opened
 */
export function isOpenersCopy() {
  try {
    if (typeof window === 'undefined' || !window.opener) return false;
    const entries = typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function'
      ? performance.getEntriesByType('navigation')
      : [];
    if (entries && entries.length) return entries[0].type === 'navigate';
    // older browsers number the type, 0 being a new visit
    return !!(typeof performance !== 'undefined' && performance.navigation && performance.navigation.type === 0);
  } catch {
    return false;
  }
}

/**
 * Pass the page and storage events of a browser tab to the client, so the
 * tabs of a site share their requests as countly-sdk-js tabs do: the page
 * going to the background or to the front, coming back from the back/forward
 * cache, and another tab leaving requests or changing the device ID, the
 * profile, the opt-out of the visitor, the behavior settings or the remote
 * config values.
 * @param {object} client - a client with `_tabs`
 * @param {(name: string) => string} storageKey - the storage key of a
 *   countly-sdk-js name, such as `cly_queue`, with the app key and namespace
 * @param {{ decode?: (value: string) => any }} [opts] - `decode` turns a
 *   stored value into the value itself, for a custom storage codec
 * @returns {() => void} removes the listeners
 */
export function coordinateTabs(client, storageKey, opts = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !client || !client._tabs) return () => {};
  const tabs = client._tabs;
  const queueKey = storageKey('cly_queue');
  const signalKey = storageKey('cly_handover');
  const idKey = storageKey('cly_id');
  const typeKey = storageKey('cly_id_type');
  const siteKeys = { [storageKey('cly_ignore')]: 'optout', [storageKey('cly_config')]: 'sbs', [storageKey('cly_remote_configs')]: 'remote-config' };
  const decoded = (value) => (typeof value === 'string' && typeof opts.decode === 'function' ? opts.decode(value) : value);
  const parsed = (text) => {
    const value = decoded(text);
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); } catch { return value; }
  };
  const onVisibility = () => (document.hidden ? tabs.hidden() : tabs.visible());
  const onPageShow = (event) => tabs.pageShow(!!(event && event.persisted));
  const onStorage = (event) => {
    if (!event || typeof event.key !== 'string') return;
    // each tab keeps its queues in its own sessionStorage, which other frames of that tab can change too
    try {
      if (event.storageArea && event.storageArea !== window.localStorage) return;
    } catch {
      return;
    }
    if (event.key === queueKey) {
      // another tab left its unsent requests: the tab in front sends them, as only one window has the focus
      if (event.newValue && !document.hidden && (typeof document.hasFocus !== 'function' || document.hasFocus())) tabs.sharedChanged();
      return;
    }
    if (event.key === signalKey) {
      let signal = null;
      try { signal = JSON.parse(event.newValue); } catch { return; }
      if (signal && typeof signal === 'object') tabs.otherTabChange(signal);
      return;
    }
    // the device ID is taken as it was stored, as countly-sdk-js does, also when another tab removed it
    if (event.key === idKey) {
      tabs.deviceIdStored(decoded(event.newValue));
      return;
    }
    if (event.key === typeKey) {
      const type = decoded(event.newValue);
      if (/^\d+$/.test(String(type))) tabs.deviceIdTypeStored(Number(type));
      return;
    }
    if (siteKeys[event.key]) tabs.stored(siteKeys[event.key], parsed(event.newValue));
  };
  sdkAddListener(document, 'visibilitychange', onVisibility);
  sdkAddListener(window, 'pageshow', onPageShow);
  sdkAddListener(window, 'storage', onStorage);
  const stop = () => {
    sdkRemoveListener(document, 'visibilitychange', onVisibility);
    sdkRemoveListener(window, 'pageshow', onPageShow);
    sdkRemoveListener(window, 'storage', onStorage);
  };
  client.on?.(BusEvent.DESTROY, stop);
  client.on?.(BusEvent.HALT, stop);
  return stop;
}
