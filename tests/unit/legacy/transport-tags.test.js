/**
 * Semantic functionName tags on transport sends.
 *
 * Boots the REAL legacy entry (src/legacy/index.js) so the real
 * capturingTransport is exercised. shim.test.js uses wireLegacyShim with a
 * mock buildClient that bypasses src/legacy/index.js entirely; we need the
 * real path to verify the capturingTransport wiring.
 *
 * The happy-dom environment (vitest.config.js `environment: 'happy-dom'`)
 * provides localStorage + window, matching the browser globals that the
 * legacy entry expects. globalThis.fetch is stubbed so sends resolve locally
 * without hitting the network.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// Import the REAL legacy entry — not the shim — so the real capturingTransport
// is exercised and testingGetRequests() is wired up.
import Countly from '../../../src/legacy/index.js';

// Stub fetch so every send resolves with a 200 success locally. The
// browserTransport calls fetch(url, opts) and returns { ok, status, body }.
// We intercept at the global level so the full capturingTransport → inner send
// → browserTransport → fetch chain fires without hitting the network.
function makeFetchStub() {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => '{"result":"Success"}',
  });
}

describe('transport-tags — testingGetRequests carries semantic functionName', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = makeFetchStub();
    localStorage.clear();
  });

  afterEach(async () => {
    // Tear down any running client so timers/intervals don't leak between tests.
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  it('testingGetRequests tags entries with legacy semantic functionNames (send_request_queue / [healthCheck])', async () => {
    // Init without test_mode so the drain runs; offline/testMode are both off.
    // The module-level `Countly.noHeartBeat` property is left unset so the SDK
    // boots normally and fires the health-check (functionName:'[healthCheck]').
    const client = Countly.init({
      app_key: 'TEST_APP_KEY',
      url: 'https://try.count.ly',
      // Disable SBS fetches so the fetchNow('server_config') call doesn't race
      // (legacy key disable_sdk_behavior_settings_updates → core disableSBSUpdates).
      disable_sdk_behavior_settings_updates: true,
      // Use a very short heartbeat so the drain fires quickly in the test
      // (legacy key `interval` → core heartbeatMs).
      interval: 10,
    });

    // Wait for the client to finish its async rehydrate + post-ready hooks
    // (health-check send, heartbeat arm, etc.).
    await client.ready;

    // Add an event and force it into the request queue via sendEventsForced so
    // the queue drain fires and produces a 'send_request_queue'-tagged entry.
    Countly.add_event({ key: 'tag_test' });
    await Countly._internals.sendEventsForced();

    // Drain the request queue: flush() drives drainOnce() until the queue is
    // empty. The stubbed fetch always resolves 200 so each drain succeeds.
    await client.flush();

    const reqs = Countly._internals.testingGetRequests();
    const names = reqs.map(r => r.functionName);

    // The health-check send must carry the '[healthCheck]' tag.
    expect(names).toContain('[healthCheck]');
    // The queue drain send must carry the 'send_request_queue' tag.
    expect(names).toContain('send_request_queue');
    // HTTP method strings are no longer used as the tag.
    expect(names).not.toContain('POST');
    expect(names).not.toContain('GET');
  });
});
