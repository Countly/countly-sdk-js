/**
 * testUtils plugin — the dedicated home for TEST-related methods and configs,
 * so test-only surface stops accreting in core config and the legacy shim.
 * Installed by the legacy build (and any test harness that opts in); edge /
 * modern-browser entries do not include it.
 *
 * Current surface:
 *   - shouldHoldEventFold(): legacy `test_mode_eq` semantics — when the client
 *     was configured with `testModeEq` (mapped from legacy `test_mode_eq` by
 *     the shim's translateConfig), the PERIODIC heartbeat must not fold
 *     buffered events into the request queue (countly-sdk-js #heartBeat:
 *     `eventQueue.length > 0 && !this.test_mode_eq`). Explicit fold paths
 *     (change_id, user_details, userData.save) stay ungated — legacy
 *     #sendEventsForced has no test_mode_eq gate.
 *   - isUUID(): legacy `_internals.isUUID` (CountlyClass.js#isUUID) — the
 *     regex is copied verbatim, including being UNANCHORED.
 *   - setFakeRequestHandler(handler) / getFakeRequestHandler(): legacy
 *     `fake_request_handler` state. The handler
 *     lives in a mutable BOX created by the platform entry (legacy build) and
 *     threaded through config — the transport layer reads it at send time, so
 *     runtime swaps via these accessors apply to the next request. No-ops when
 *     the platform didn't provide a box (modern builds).
 *
 * Platform-neutral: no DOM/edge APIs.
 */
import { isResponseValidStrict, isResponseValidBroad as isResponseBroad } from '../../core/request-builder.js';

const UUID_V4_SHAPE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;

export function testUtils() {
  return {
    name: /** @type {const} */ ('test-utils'),
    install(client) {
      return {
        /**
         * True when the periodic heartbeat must NOT fold buffered events.
         * @returns {boolean}
         */
        shouldHoldEventFold() { return client.config.testModeEq === true; },
        /**
         * Legacy `_internals.isUUID` — UUID-v4 shape check. No type guard —
         * legacy parity: non-strings are coerced by RegExp#test, exactly as
         * the legacy SDK behaved.
         * @param {string} value
         * @returns {boolean}
         */
        isUUID(value) { return UUID_V4_SHAPE.test(value); },

        /**
         * Legacy `fake_request_handler` state.
         * The handler lives in a mutable BOX created by the platform entry
         * (legacy build) and threaded through config — the transport layer
         * reads it at send time, so runtime swaps via these accessors apply
         * to the next request. No-ops when the platform didn't provide a box.
         * @param {Function|any} handler
         */
        setFakeRequestHandler(handler) {
          const box = client.config.fakeRequestHandlerBox;
          if (box) box.handler = (typeof handler === 'function') ? handler : null;
        },
        /**
         * Returns the currently installed fake request handler, or null if
         * none is set (or the platform didn't provide a box).
         * @returns {Function|null}
         */
        getFakeRequestHandler() {
          return client.config.fakeRequestHandlerBox?.handler ?? null;
        },

        /**
         * Legacy `_internals.isResponseValid` / `isResponseValidBroad`
         * (CountlyClass.js) — the core request-builder validators
         * (request-builder.js). Pure `(status, body) -> boolean`, platform-
         * neutral, and `this`-free so they can be passed as bare callbacks
         * (response-validation specs pass them by reference). Additive: they
         * call the same functions the client uses internally, changing nothing.
         * @param {number} status
         * @param {any} body
         * @returns {boolean}
         */
        isResponseValid(status, body) { return isResponseValidStrict(status, body); },
        isResponseValidBroad(status, body) { return isResponseBroad(status, body); },
      };
    },
  };
}
