import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createConsentManager } from '../../../src/core/consent.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { createBus } from '../../../src/core/bus.js';
import { BusEvent, CONSENT_FEATURES } from '../../../src/core/constants.js';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { events } from '../../../src/plugins/events/index.js';

const setup = (opts = {}) => {
  const storage = opts.storage ?? memoryStorage();
  const bus = createBus();
  const mgr = createConsentManager({ appKey: 'K', storage, bus, ...opts });
  return { storage, bus, mgr };
};

describe('runtime cr re-apply (consent manager unit)', () => {
  it('setRequired(true) gates an auto-seeded (requireConsent:false) host: granted cleared, has() flips', () => {
    const { mgr } = setup({ requireConsent: false });
    for (const f of CONSENT_FEATURES) expect(mgr.has(f)).toBe(true); // auto-seeded ALL
    mgr.setRequired(true);
    for (const f of CONSENT_FEATURES) expect(mgr.has(f)).toBe(false); // now gated
    expect(mgr.getConsent()).toEqual([]);
  });

  it('consent given while consent was not required is not remembered when it becomes required', () => {
    const { mgr } = setup({ requireConsent: false });
    mgr.giveConsent(['events']);
    mgr.setRequired(true);
    expect(mgr.has('events')).toBe(false);
    expect(mgr.has('views')).toBe(false);
  });

  // removeConsent must discard the auto-fill SYMMETRICALLY with giveConsent: the
  // FIRST explicit mutation on an auto-seeded (requireConsent:false) host means
  // the host is now explicitly managing consent, so the auto-filled ALL set is
  // dropped and only the post-remove set is "explicit". Without the symmetric
  // discard, removeConsent(['views']) would leave granted = ALL − {views} with
  // autoSeeded=false, and a subsequent server cr:true would treat that as
  // explicit grants — leaking events tracking. Legacy gates EVERYTHING off here:
  // #updateConsent builds the optin record from the falsy baseline
  // and a runtime cr:true finds no explicit grants.
  it('remove-first then setRequired(true) gates ALL features (symmetric auto-fill discard)', () => {
    const { mgr } = setup({ requireConsent: false });
    mgr.removeConsent(['views']);          // FIRST explicit mutation → discard auto-fill
    expect(mgr.has('views')).toBe(true);   // still not required → tracking allowed
    expect(mgr.has('events')).toBe(true);
    mgr.setRequired(true);                 // server pushes cr:true at runtime
    for (const f of CONSENT_FEATURES) expect(mgr.has(f)).toBe(false); // ALL gated, like legacy
    expect(mgr.has('events')).toBe(false); // the leak the bug allowed is closed
    expect(mgr.getConsent()).toEqual([]);
  });

  it('turning the requirement on acts like removing consent: features are told', () => {
    const { mgr, bus } = setup({ requireConsent: false });
    const spy = vi.fn();
    bus.on(BusEvent.CONSENT_CHANGED, spy);
    mgr.setRequired(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].after).toEqual([]);
    expect(spy.mock.calls[0][0].source).toBe('requirement');
  });

});

describe('runtime cr re-apply (client, SBS-driven)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1716800000000));
  });
  afterEach(() => vi.useRealTimers());

  it('SBS cr:true STOPS an auto-seeded host from tracking events (no /i events traffic)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { cr: true } } }] });
    const client = createTestClient({ disableSBSUpdates: false, transport }).use(events());
    await client.ready;
    // The ready chain fires behaviorSettings.fetchNow() in the background; drain
    // microtasks + advance timers so the SBS response folds and SBS_CHANGED fires.
    await vi.advanceTimersByTimeAsync(0);
    await client.flush();
    expect(client.hasConsent('events')).toBe(false); // auto-seeded host now gated
    client.events.track({ key: 'login', count: 1 });
    await client.flush();
    const sent = inspectRequests(transport).sent;
    expect(sent.filter(r => 'events' in r.payload)).toHaveLength(0);
  });

  it('SBS cr:true PRESERVES an explicitly-granted feature (events still tracked)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { cr: true } } }] });
    const client = createTestClient({ disableSBSUpdates: false, transport }).use(events());
    await client.ready;
    client.giveConsent(['events']);               // explicit grant before the push
    await vi.advanceTimersByTimeAsync(1050);       // also fires the consent_to_send debounce
    await client.flush();
    expect(client.hasConsent('events')).toBe(true);
    client.events.track({ key: 'login', count: 1 });
    await client.flush();
    const sent = inspectRequests(transport).sent;
    expect(sent.filter(r => 'events' in r.payload)).toHaveLength(1);
  });
});

describe('trailing consent_to_send debounce (client)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1716800000000));
  });
  afterEach(() => vi.useRealTimers());

  it('two rapid changes reschedule the 1 s timer: NO consent request 1100 ms after the FIRST', async () => {
    const client = createTestClient({ requireConsent: true });
    await client.ready;
    client.giveConsent(['events']);             // arms the timer (t=0)
    await vi.advanceTimersByTimeAsync(600);      // t=600, < 1000 → not fired
    client.giveConsent(['views']);              // trailing: reschedules to t=600
    await vi.advanceTimersByTimeAsync(500);      // t=1100 (>1000 since FIRST), only 500 since LAST
    await client.flush();
    // Under TRAILING semantics the 2nd change reset the timer, so 500 ms after
    // the last change it has NOT fired. (Under the OLD leading guard it would
    // have fired at t=1000 → this assertion FAILS on current source.)
    expect(inspectRequests(client.config.transport).sent.filter(r => 'consent' in r.payload)).toHaveLength(0);
  });

  it('fires exactly ONE consent_to_send carrying the FINAL combined state 1 s after the LAST change', async () => {
    const client = createTestClient({ requireConsent: true });
    await client.ready;
    client.giveConsent(['events']);
    await vi.advanceTimersByTimeAsync(600);
    client.giveConsent(['views']);
    await vi.advanceTimersByTimeAsync(1050);      // > 1000 since the LAST change
    await client.flush();
    const consentReqs = inspectRequests(client.config.transport).sent.filter(r => 'consent' in r.payload);
    expect(consentReqs).toHaveLength(1);
    const record = JSON.parse(consentReqs[0].payload.consent);
    expect(record.events).toBe(true);
    expect(record.views).toBe(true);
    expect(record.sessions).toBe(false);
  });
});
