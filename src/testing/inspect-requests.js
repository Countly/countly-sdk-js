/**
 * @param {ReturnType<typeof import('./fake-transport.js').fakeTransport>} transport
 */
export function inspectRequests(transport) {
  return {
    sent: transport.sent,
    sentPayloads: transport.sent.map(r => r.payload),
    sentByUrl: (urlSuffix) => transport.sent.filter(r => r.url.endsWith(urlSuffix)),
    /**
     * The SDK emits a `consent_to_send` /i request on every consent change.
     * Plugin-behavior tests that don't care about consent traffic can use this
     * filter to focus on their own envelopes.
     */
    sentExcludingConsent: () => transport.sent.filter(r => !('consent' in r.payload)),
    countByEventKey: () => {
      const counts = {};
      for (const r of transport.sent) {
        const events = r.payload.events ?? [];
        for (const e of events) counts[e.key] = (counts[e.key] ?? 0) + 1;
      }
      return counts;
    },
  };
}
