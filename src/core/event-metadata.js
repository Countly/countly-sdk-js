/**
 * Per-client event-metadata tracker.
 *
 * Tracks three pieces of cross-event state used to populate the required
 * `pvid` / `cvid` / `peid` fields on outgoing events (SDK Development Guide "View Tracking",
 * "Event Pipeline"):
 *
 *   - currentViewId  - the id of the view currently open (set by the views
 *                      plugin on start()).
 *   - previousViewId - the id of the most-recently-closed view; rolled
 *                      forward on each setView() call (spec wording: "when a
 *                      new view starts, the current view ID becomes the
 *                      previous view ID").
 *   - lastEventId    - the id of the most recently emitted event; used to
 *                      populate `peid` on the NEXT event so the server can
 *                      reconstruct event ordering.
 *
 * The tracker holds NO storage references — it is pure in-memory state.
 * Crash-tolerance is not required: per spec these IDs are session-local
 * orderings and are regenerated on the next client lifetime.
 *
 * @returns {{
 *   currentView: () => string | null,
 *   previousView: () => string | null,
 *   lastEvent: () => string | null,
 *   setView: (newId: string | null) => void,
 *   noteEvent: (id: string) => void,
 *   reset: () => void,
 * }}
 */
export function createEventMetadataTracker() {
  let currentViewId  = null;
  let previousViewId = null;
  let lastEventId    = null;
  return {
    currentView()  { return currentViewId; },
    previousView() { return previousViewId; },
    lastEvent()    { return lastEventId; },
    /**
     * Roll the current view id into previousViewId and adopt the new id.
     * Passing `null` (view-close) leaves currentViewId at null while
     * previousViewId retains the just-closed view's id — that's what the
     * views plugin reads when emitting the close event's `pvid`.
     */
    setView(newId) {
      previousViewId = currentViewId;
      currentViewId  = newId ?? null;
    },
    noteEvent(id) { lastEventId = id; },
    reset() {
      currentViewId  = null;
      previousViewId = null;
      lastEventId    = null;
    },
  };
}
