/**
 * Tiny pub/sub. Re-entrancy contract:
 *   - `emit` iterates over a snapshot of the handler set (taken with
 *     `[...set]`). Handlers added during the same emit are NOT invoked for
 *     that emission; handlers removed during emit (including `once` wrappers
 *     unsubscribing themselves) are still invoked if they were present in the
 *     snapshot taken at the start of the loop.
 *   - Handler errors are routed to `opts.onError` (if provided) and never
 *     interrupt sibling handlers.
 *
 * @param {{ onError?: (err: any, event: string) => void }} [opts]
 */
export function createBus(opts = {}) {
  const handlers = new Map();
  const onError = opts.onError ?? (() => {});

  const api = {
    /**
     * Subscribe a handler. Adding during an in-flight `emit` for the same
     * event is allowed but the new handler will NOT see the current emission
     * (snapshot semantics — see module JSDoc).
     */
    on(event, handler) {
      let set = handlers.get(event);
      if (!set) { set = new Set(); handlers.set(event, set); }
      set.add(handler);
    },
    /**
     * Subscribe once. The wrapper unsubscribes itself before invoking the
     * user handler — re-entrant `emit(event)` from inside the handler will
     * therefore not re-trigger it. Safe within the emit snapshot rule.
     */
    once(event, handler) {
      const wrap = (payload) => { api.off(event, wrap); handler(payload); };
      api.on(event, wrap);
    },
    /**
     * Unsubscribe. Calling during an in-flight `emit` for the same event
     * does not remove the handler from the current emission's snapshot (it
     * will still be invoked once more if not yet visited), but it is removed
     * for all subsequent emits.
     */
    off(event, handler) {
      const set = handlers.get(event);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) handlers.delete(event);
    },
    /**
     * Synchronously invoke every handler subscribed at the moment of the
     * call (snapshot semantics). Handlers may safely `on`/`off`/`emit` —
     * see module JSDoc for the exact contract.
     */
    emit(event, payload) {
      const set = handlers.get(event);
      if (!set) return;
      for (const h of [...set]) {
        try { h(payload); }
        catch (e) { try { onError(e, event); } catch { /* ignore */ } }
      }
    },
    clearAll() { handlers.clear(); },
  };
  return api;
}
