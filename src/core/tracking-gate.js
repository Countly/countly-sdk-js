/**
 * Single decision point for "may this visitor be tracked at all".
 *
 * Two independent inputs: the construction-time `ignoreVisitor` flag (bot
 * detection, heatmap preview, explicit config) and an opt-out of the visitor,
 * which countly-sdk-web stored or the script-tag API sets. Every enqueue and
 * every direct send consults `blocked()`; nothing else in the pipeline needs
 * to know which of the two inputs is active.
 *
 * @param {Object} args
 * @param {boolean} [args.ignoreVisitor] - construction-time hard block; the end of an opt-out does not lift it
 * @param {boolean} [args.initialOptOut] - the visitor opted out on an earlier page
 * @param {(optedOut: boolean) => void} [args.onChange] - fired once per real change of the opt-out
 */
export function createTrackingGate({ ignoreVisitor = false, initialOptOut = false, onChange }) {
  const ignored = ignoreVisitor === true;
  let optedOut = initialOptOut === true;

  return {
    /** @returns {boolean} true when nothing may be recorded or sent for this visitor */
    blocked() { return ignored || optedOut; },
    /** @returns {boolean} true when the construction-time ignore flag is set */
    isIgnoredVisitor() { return ignored; },
    /** @returns {boolean} true while the visitor is opted out */
    isOptedOut() { return optedOut; },
    /**
     * Starts or ends the opt-out of the visitor for this page.
     * @param {boolean} value
     */
    setOptedOut(value) {
      if (value === optedOut) return;
      optedOut = value;
      onChange?.(value);
    },
  };
}
