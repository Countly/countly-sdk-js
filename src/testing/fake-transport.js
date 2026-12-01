/**
 * Controllable Transport for tests.
 * @param {Object} [opts]
 * @param {boolean} [opts.alwaysOk]            every send returns 2xx { result: 'Success' }
 * @param {Array<{ status: number, body: any }>} [opts.responses]
 *                                              queue of canned responses, drained in order;
 *                                              when empty falls back to alwaysOk behaviour
 * @param {number} [opts.latencyMs]            simulated latency per send
 */
export function fakeTransport(opts = {}) {
  const { alwaysOk = true, responses = [], latencyMs = 0 } = opts;
  const sent = [];
  let idx = 0;

  const transport = {
    async send(request) {
      sent.push(structuredClone(request));
      if (latencyMs) await new Promise(r => setTimeout(r, latencyMs));
      const canned = responses[idx++];
      if (canned) {
        const ok = canned.status >= 200 && canned.status < 300;
        return { ok, status: canned.status, body: JSON.stringify(canned.body), durationMs: latencyMs };
      }
      if (alwaysOk) {
        return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: latencyMs };
      }
      return { ok: false, status: 0, body: '', durationMs: latencyMs };
    },
    destroy() {},
    /** @internal */ get sent() { return sent; },
  };
  return transport;
}
