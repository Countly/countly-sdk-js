import { isPrerendering } from './bot-detect.js';
import { sdkAddListener, sdkRemoveListener } from '../../core/zone-free.js';

/**
 * Run a function once the visitor opens a page that the browser only prepares
 * in advance. Only then does the page have the storage of its tab: before, it
 * has a copy of what the page that is still open stored.
 * @param {() => void} run
 * @returns {() => void} stops waiting, so that the function does not run
 */
export function onceOpened(run) {
  const stop = () => {
    sdkRemoveListener(document, 'prerenderingchange', check);
    sdkRemoveListener(document, 'visibilitychange', check);
  };
  const check = () => {
    if (isPrerendering()) return;
    stop();
    run();
  };
  sdkAddListener(document, 'prerenderingchange', check);
  sdkAddListener(document, 'visibilitychange', check);
  return stop;
}

/** The stored queues of a client. The client writes them again once it has added what it recorded in the meantime. */
const isQueue = (key) => /:(queue|eventQueue)$/.test(key);

/**
 * A storage that keeps what is written in memory until it is released.
 * @param {import('../../core/types.js').Storage} inner
 * @param {boolean} ofTab - the inner storage is a copy of the open page's, so its values are not read
 */
function heldStorage(inner, ofTab) {
  const written = new Map();
  /** What the open page had stored for a key when this page first wrote it. */
  const seen = new Map();
  let held = true;
  const keep = (key, value) => {
    if (!written.has(key) && typeof inner.getSync === 'function') seen.set(key, inner.getSync(key));
    written.set(key, value);
  };
  const get = (key) => (written.has(key) ? written.get(key) : (ofTab ? null : inner.get(key)));
  const storage = {
    ...inner,
    get: async (key) => (held ? get(key) : inner.get(key)),
    set: async (key, value) => { if (held) keep(key, value); else await inner.set(key, value); },
    remove: async (key) => { if (held) keep(key, null); else await inner.remove(key); },
  };
  if (typeof inner.getSync === 'function') {
    storage.getSync = (key) => {
      if (!held) return inner.getSync(key);
      return written.has(key) ? written.get(key) : (ofTab ? null : inner.getSync(key));
    };
    storage.setSync = (key, value) => { if (held) keep(key, value); else inner.setSync(key, value); };
    storage.removeSync = (key) => { if (held) keep(key, null); else inner.removeSync(key); };
  }
  const release = () => {
    held = false;
    written.forEach((value, key) => {
      // what the open page stored in the meantime is newer, for example the device ID after a login
      if (isQueue(key) || (seen.has(key) && inner.getSync(key) !== seen.get(key))) return;
      Promise.resolve(value === null ? inner.remove(key) : inner.set(key, value)).catch(() => { /* the client stores it again at the next change */ });
    });
    written.clear();
  };
  return { storage, release };
}

/**
 * Hold what a client sends and stores until the visitor opens the page.
 * @param {{ transport: any, storage: any, tabStorage?: any }} parts - what the client would use on a page that is open
 * @returns {{ transport: any, storage: any, tabStorage?: any, opened: Promise<boolean>, stop: () => void }} what it uses
 *   instead; `opened` gives true once the page is opened, and false after `stop`, which drops the held requests
 */
export function holdUntilOpened({ transport, storage, tabStorage }) {
  const own = heldStorage(storage, false);
  const ofTab = tabStorage ? heldStorage(tabStorage, true) : null;
  let settle;
  const opened = new Promise((resolve) => { settle = resolve; });
  let open = false;
  const stopWaiting = onceOpened(() => {
    open = true;
    own.release();
    if (ofTab) ofTab.release();
    settle(true);
  });
  return {
    opened,
    storage: own.storage,
    ...(ofTab ? { tabStorage: ofTab.storage } : {}),
    transport: {
      ...transport,
      send: async (request) => ((await opened) ? transport.send(request) : { ok: false, status: 0, body: '', durationMs: 0 }),
      beacon: (...args) => open && typeof transport.beacon === 'function' && transport.beacon(...args),
    },
    stop() {
      stopWaiting();
      settle(false);
    },
  };
}
