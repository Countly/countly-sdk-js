const storageKey = (appKey) => `countly:${appKey}:optout`;

/**
 * Single decision point for "may this visitor be tracked at all".
 *
 * Two independent inputs: the construction-time `ignoreVisitor` flag (bot
 * detection, heatmap preview, explicit config) and a runtime opt-out that is
 * persisted under `countly:<appKey>:optout` so it survives a reload. Every
 * enqueue and every direct send consults `blocked()`; nothing else in the
 * pipeline needs to know which of the two inputs is active.
 *
 * @param {Object} args
 * @param {string} args.appKey
 * @param {import('./types.js').Storage} args.storage
 * @param {boolean} [args.ignoreVisitor] - construction-time hard block; optIn cannot lift it
 * @param {boolean} [args.initialOptOut] - synchronously known persisted opt-out (platforms with sync storage)
 * @param {{ warn?: Function, info?: Function }} [args.logger]
 * @param {(optedOut: boolean) => void} [args.onChange] - fired once per real opt-out/opt-in transition
 */
export function createTrackingGate({ appKey, storage, ignoreVisitor = false, initialOptOut = false, logger, onChange }) {
  const key = storageKey(appKey);
  const ignored = ignoreVisitor === true;
  let optedOut = initialOptOut === true;

  const persist = (action) => {
    try {
      Promise.resolve(action()).catch((e) => { logger?.error?.('opt-out persist failed', e); logger?.code?.('e501'); });
    } catch (e) {
      logger?.error?.('opt-out persist failed', e);
      logger?.code?.('e501');
    }
  };

  return {
    /** @returns {boolean} true when nothing may be recorded or sent for this visitor */
    blocked() { return ignored || optedOut; },
    /** @returns {boolean} true when the construction-time ignore flag is set */
    isIgnoredVisitor() { return ignored; },
    /** @returns {boolean} true after optOut() (or a persisted opt-out) until optIn() */
    isOptedOut() { return optedOut; },
    /** Stop all tracking for this visitor and persist the choice. */
    optOut() {
      if (optedOut) return;
      optedOut = true;
      logger?.info?.('optOut, tracking disabled for this visitor');
      persist(() => storage.set(key, 'true'));
      onChange?.(true);
    },
    /** Lift a previous optOut(); the ignoreVisitor flag, if set, still blocks. */
    optIn() {
      if (!optedOut) return;
      optedOut = false;
      logger?.info?.('optIn, tracking re-enabled for this visitor');
      persist(() => storage.remove(key));
      onChange?.(false);
    },
    /** Adopt a persisted opt-out from async storage (edge / async adapters). */
    async rehydrate() {
      if (optedOut) return;
      try {
        const raw = await storage.get(key);
        if (raw === 'true') optedOut = true;
      } catch (e) {
        logger?.warn?.('opt-out rehydrate failed', e);
      }
    },
  };
}
