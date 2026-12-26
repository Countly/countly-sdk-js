/** The values that are stored at once: the device ID, also the one that offline mode gives back, the opt-out, the word to the other tabs, and the request queue, which holds only what may be sent. */
const STORED_AT_ONCE = /:(deviceId|deviceIdBeforeOffline|optout|handover|queue)$/;
const EVENTS = /:eventQueue$/;

/**
 * A storage that can keep what is written to it in memory for a while. It
 * starts to do so right away, except for the event queue: the events that an
 * earlier page stored go into a request first, and `hold` includes it then.
 * @param {any} backend - a storage backend (getItem, setItem, removeItem, keys) or a core Storage adapter, whose
 *   functions (get, set, remove, keys) give promises
 * @returns {{ backend: any, hold: () => void, release: () => void, drop: () => void }} the storage to use in its place;
 *   `release` writes what was kept, `drop` forgets it, and `hold` starts again
 */
export function holdWrites(backend) {
  const later = typeof backend.getItem !== 'function';
  const [read, write, remove] = later ? ['get', 'set', 'remove'] : ['getItem', 'setItem', 'removeItem'];
  const answer = (value) => (later ? Promise.resolve(value) : value);
  /** @type {Map<string, any>} null for a removed value */
  const kept = new Map();
  let holding = true;
  let holdsEvents = false;
  const waits = (key) => holding && !STORED_AT_ONCE.test(key) && (holdsEvents || !EVENTS.test(key));
  const withKept = (keys) => {
    const names = keys.filter((key) => kept.get(key) !== null);
    kept.forEach((value, key) => { if (value !== null && names.indexOf(key) === -1) names.push(key); });
    return names;
  };
  const store = (value, key) => {
    try {
      Promise.resolve(value === null ? backend[remove](key) : backend[write](key, value)).catch(() => { /* the value is not kept */ });
    } catch { /* the value is not kept */ }
  };
  return {
    backend: {
      ...backend,
      [read]: (key) => (kept.has(key) ? answer(kept.get(key)) : backend[read](key)),
      [write]: (key, value) => (waits(key) ? answer(void kept.set(key, value)) : backend[write](key, value)),
      [remove]: (key) => (waits(key) ? answer(void kept.set(key, null)) : backend[remove](key)),
      keys: () => {
        const names = backend.keys();
        return later ? Promise.resolve(names).then(withKept) : withKept(names);
      },
    },
    hold: () => { holding = holdsEvents = true; },
    release: () => {
      holding = false;
      kept.forEach(store);
      kept.clear();
    },
    drop: () => {
      holding = false;
      kept.clear();
    },
  };
}
