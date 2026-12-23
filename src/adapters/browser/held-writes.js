/** The values that are stored at once: the device ID, also the one that offline mode gives back, the opt-out, the word to the other tabs, and the queues, which hold back what is new themselves. */
const STORED_AT_ONCE = /:(deviceId|deviceIdBeforeOffline|optout|handover|queue|eventQueue)$/;

/**
 * A storage backend that can keep what is written to it in memory for a while.
 * It starts to do so right away.
 * @param {{ getItem: Function, setItem: Function, removeItem: Function, keys: Function }} backend
 * @returns {{ backend: any, hold: () => void, release: () => void, drop: () => void }} the backend to use;
 *   `release` writes what was kept, `drop` forgets it, and `hold` starts again
 */
export function holdWrites(backend) {
  /** @type {Map<string, any>} null for a removed value */
  const kept = new Map();
  let holding = true;
  const waits = (key) => holding && !STORED_AT_ONCE.test(key);
  const end = (write) => {
    holding = false;
    if (write) {
      kept.forEach((value, key) => {
        try {
          if (value === null) backend.removeItem(key);
          else backend.setItem(key, value);
        } catch { /* the value is not kept */ }
      });
    }
    kept.clear();
  };
  return {
    backend: {
      ...backend,
      getItem: (key) => (kept.has(key) ? kept.get(key) : backend.getItem(key)),
      setItem: (key, value) => { if (waits(key)) kept.set(key, value); else backend.setItem(key, value); },
      removeItem: (key) => { if (waits(key)) kept.set(key, null); else backend.removeItem(key); },
      keys: () => {
        const names = backend.keys().filter((key) => kept.get(key) !== null);
        kept.forEach((value, key) => { if (value !== null && names.indexOf(key) === -1) names.push(key); });
        return names;
      },
    },
    hold: () => { holding = true; },
    release: () => end(true),
    drop: () => end(false),
  };
}
