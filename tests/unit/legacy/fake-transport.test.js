/**
 * Fake_request_handler transport routing.
 *
 * Boots the REAL legacy entry (src/legacy/index.js) so the real
 * fakeableTransport + capturingTransport stack is exercised.
 * Mirrors the transport-tags.test.js setup conventions (fetch stub,
 * localStorage, halt teardown).
 *
 * The happy-dom environment provides localStorage + window so the browser
 * globals the legacy entry expects are present.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

// Stub fetch so the REAL network is never hit. Tests that install a
// fake_request_handler assert this stub was NOT called.
function makeFetchStub() {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => '{"result":"Success"}',
  });
}

// Shared init config matching transport-tags.test.js.
const BASE_INIT = {
  app_key: 'FAKE_TRANSPORT_APP_KEY',
  url: 'https://try.count.ly',
  disable_sdk_behavior_settings_updates: true,
  interval: 10,
};

describe('fake_request_handler routing (legacy #makeNetworkRequest :5756-5780)', () => {
  let fetchStub;
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    fetchStub = makeFetchStub();
    globalThis.fetch = fetchStub;
    localStorage.clear();
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  it('routes sends through the handler with {functionName,url,params}; capture log still records; runtime swap works', async () => {
    const seen = [];
    const handler = (req) => {
      seen.push(req);
      return { status: 200, responseText: '{"result":"Success"}' };
    };

    const client = Countly.init({
      ...BASE_INIT,
      fake_request_handler: handler,
    });

    await client.ready;

    // Force at least one queued request through (add an event and drain).
    Countly.add_event({ key: 'fake_test' });
    await Countly._internals.sendEventsForced();
    await client.flush();

    // Handler must have been called (the [healthCheck] direct send fires at
    // ready time, so seen is non-empty even before the event drain).
    expect(seen.length).toBeGreaterThan(0);

    // Each handler invocation receives the legacy {functionName, url, params} shape.
    expect(seen[0]).toHaveProperty('functionName');
    expect(seen[0]).toHaveProperty('url');
    expect(seen[0]).toHaveProperty('params');

    // The REAL fetch stub must NOT have been hit — all sends went to the handler.
    expect(fetchStub).not.toHaveBeenCalled();

    // capture log (capturingTransport) still records all attempts.
    expect(Countly._internals.testingGetRequests().length).toBeGreaterThan(0);

    // Runtime swap via _internals.
    const h2 = () => ({ status: 200, responseText: '{"result":"Success"}' });
    Countly._internals.setFakeRequestHandler(h2);
    expect(Countly._internals.getFakeRequestHandler()).toBe(h2);
  });

  it('the handler and the request log get nested values as JSON text, like the Web SDK', async () => {
    const seen = [];
    const client = Countly.init({
      ...BASE_INIT,
      fake_request_handler: (req) => { seen.push(req); },
    });
    await client.ready;
    Countly.add_event({ key: 'nested', segmentation: { a: 1 } });
    await Countly._internals.sendEventsForced();
    await client.flush();
    const withEvents = seen.find((r) => r.params && r.params.events !== undefined);
    expect(typeof withEvents.params.events).toBe('string');
    expect(JSON.parse(withEvents.params.events)[0].key).toBe('nested');
    const logged = Countly._internals.testingGetRequests().find((r) => r.params && r.params.events !== undefined);
    expect(typeof logged.params.events).toBe('string');
  });

  it('500 response retains envelope in queue; 200 drains it', async () => {
    // Install a 500-returning handler so the drain ATTEMPT actually
    // reaches the handler, fails, and the envelope stays in the request queue.
    // NOTE: we deliberately do NOT use offline_mode/test_mode here — those hold
    // the queue from the drain side, so the envelope would be retained by the
    // offline-hold and the handler's 500 path would never run. Initing WITHOUT
    // those flags lets the drain reach the fake handler: it returns 500, the
    // envelope must be RETAINED by the FAILURE (not by a hold), and the handler
    // must have been CALLED (proving the 500 path actually executed). The 60s
    // failTimeout then pauses further re-attempts so the envelope sticks.
    let failCalls = 0;
    const failHandler = () => { failCalls += 1; return { status: 500, responseText: 'err' }; };

    const client = Countly.init({
      ...BASE_INIT,
      disable_sdk_behavior_settings_updates: true,
      fake_request_handler: failHandler,
    });

    await client.ready;

    // Add an event and fold it into the request queue.
    Countly.add_event({ key: 'retention_test' });
    // The drain attempt hits the fake handler and gets 500 — the envelope must
    // be retained by the failure and the handler must have been called.
    await Countly._internals.sendEventsForced();

    const afterFail = Countly._internals.getLocalQueues().requestQ.length;
    expect(afterFail).toBeGreaterThan(0);          // envelope RETAINED by the 500
    expect(failCalls).toBeGreaterThan(0);          // the 500 path actually ran

    // Swap to a 200 handler on a FRESH init (phase 1's failed drain
    // armed the 60s failTimeout on its client; re-initing sidesteps it) and
    // verify the positive path: the handler's 200 drains the envelope.
    await Countly.halt();
    localStorage.clear();

    const successHandler = () => ({ status: 200, responseText: '{"result":"Success"}' });
    const client2 = Countly.init({
      ...BASE_INIT,
      fake_request_handler: successHandler,
    });

    await client2.ready;
    Countly.add_event({ key: 'drain_test' });
    await Countly._internals.sendEventsForced();
    await client2.flush();

    // After a successful drain the request queue should be empty.
    expect(Countly._internals.getLocalQueues().requestQ.length).toBe(0);
  });
});
