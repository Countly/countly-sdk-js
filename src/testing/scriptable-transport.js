/**
 * Scriptable Transport for tests that need to vary a send's outcome and its
 * REPORTED response time MID-TEST — without ever sleeping.
 *
 * fakeTransport's `latencyMs` is fixed at construction and couples the reported
 * `durationMs` to a real `setTimeout` sleep. The request-backoff mechanism keys
 * purely on the transport-reported `result.durationMs` (request-queue.js:136 →
 * backoff.recordResponseTime), so a test can arm/clear backoff by REPORTING a
 * large or small `durationMs` with zero wall-clock cost. This transport does
 * exactly that, and adds a `mode` so a send can be made to fail/abort (the 30 s
 * request-timeout retain path) on demand.
 *
 * Shape matches fakeTransport (a `sent` array + a `send()` returning
 * `{ ok, status, body, durationMs, error? }`), so `inspectRequests()` works
 * unchanged.
 *
 * @param {Object} [opts]
 * @param {number} [opts.durationMs] initial reported response time (ms). No real delay.
 * @param {'ok'|'timeout'|'fail'} [opts.mode] initial outcome:
 *   - 'ok'      → 200 { result:'Success' }
 *   - 'timeout' → ok:false, status:0, AbortError (mirrors the requestTimeoutMs abort → envelope retained)
 *   - 'fail'    → ok:false, status:0, network error (envelope retained)
 */
export function scriptableTransport(opts = {}) {
  const sent = [];
  const state = { durationMs: opts.durationMs ?? 0, mode: opts.mode ?? 'ok' };

  return {
    /** @internal captured outbound requests (inspectRequests-compatible) */
    get sent() { return sent; },

    /**
     * Set the response time REPORTED to the SDK for subsequent sends (no real
     * sleep). The legacy cy.task('setResponseDelay', ms) analog.
     * @param {number} ms
     */
    setDurationMs(ms) { state.durationMs = ms; },

    /**
     * Set the outcome for subsequent sends.
     * @param {'ok'|'timeout'|'fail'} mode
     */
    setMode(mode) { state.mode = mode; },

    async send(request) {
      sent.push(structuredClone(request));
      const durationMs = state.durationMs;
      if (state.mode === 'timeout') {
        return { ok: false, status: 0, body: '', durationMs, error: { name: 'AbortError' } };
      }
      if (state.mode === 'fail') {
        return { ok: false, status: 0, body: '', durationMs, error: { name: 'NetworkError' } };
      }
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs };
    },
    destroy() {},
  };
}
