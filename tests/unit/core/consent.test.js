import { describe, it, expect, vi } from 'vitest';
import { createConsentManager } from '../../../src/core/consent.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { createBus } from '../../../src/core/bus.js';
import { BusEvent, CONSENT_FEATURES } from '../../../src/core/constants.js';

const setup = (opts = {}) => {
  const storage = opts.storage ?? memoryStorage();
  const bus = createBus();
  const mgr = createConsentManager({ appKey: 'K', storage, bus, ...opts });
  return { storage, bus, mgr };
};

describe('ConsentManager', () => {
  it('requireConsent:false grants all standard features by default', () => {
    const { mgr } = setup({ requireConsent: false });
    for (const f of CONSENT_FEATURES) expect(mgr.has(f)).toBe(true);
  });

  it('requireConsent:true grants nothing by default', () => {
    const { mgr } = setup({ requireConsent: true });
    for (const f of CONSENT_FEATURES) expect(mgr.has(f)).toBe(false);
  });

  it('giveConsent("all") grants every registered feature', () => {
    const { mgr } = setup({ requireConsent: true });
    mgr.register(['custom-1']);
    mgr.giveConsent('all');
    expect(mgr.has('events')).toBe(true);
    expect(mgr.has('custom-1')).toBe(true);
  });

  it('giveConsent / removeConsent accept string or array', () => {
    const { mgr } = setup({ requireConsent: true });
    mgr.giveConsent('events');
    mgr.giveConsent(['views', 'crashes']);
    expect(mgr.getConsent().sort()).toEqual(['crashes', 'events', 'views']);
    mgr.removeConsent(['views']);
    expect(mgr.getConsent().sort()).toEqual(['crashes', 'events']);
  });

  it('consent is SESSION-ONLY — a fresh instance does NOT inherit a prior instance\'s grants (legacy parity)', async () => {
    const storage = memoryStorage();
    const m1 = createConsentManager({ appKey: 'K', storage, bus: createBus(), requireConsent: true });
    m1.giveConsent(['events']);
    // Legacy rebuilds #consents fresh from Countly.features at every init and
    // never persists the consent set. After, rehydrate no
    // longer adopts a consent array, so m2 starts empty.
    const m2 = createConsentManager({ appKey: 'K', storage, bus: createBus(), requireConsent: true });
    await m2.rehydrate();
    expect(m2.has('events')).toBe(false);
    expect(await storage.get('countly:K:consent')).toBeNull(); // no consent-set key was ever written
  });

  it('emits CONSENT_CHANGED with before/after on change', () => {
    const { mgr, bus } = setup({ requireConsent: true });
    const evs = []; bus.on(BusEvent.CONSENT_CHANGED, e => evs.push(e));
    mgr.giveConsent('events');
    expect(evs[0]).toEqual({ before: [], after: ['events'], silent: false });
  });

  it('does not emit when nothing changes', () => {
    const { mgr, bus } = setup({ requireConsent: true });
    mgr.giveConsent('events');
    const evs = []; bus.on(BusEvent.CONSENT_CHANGED, e => evs.push(e));
    mgr.giveConsent('events');                                          // already granted
    expect(evs).toHaveLength(0);
  });

  it('rehydrate: no-op when storage empty', async () => {
    const { mgr } = setup({ requireConsent: true });
    await mgr.rehydrate();                                              // no stored consent
    expect(mgr.getConsent()).toEqual([]);
  });

  it('giveConsent does NOT write any storage (consent is session-only)', () => {
    const set = vi.fn();
    const noopStorage = { async get() { return null; }, set, async remove() {} };
    const mgr = createConsentManager({
      appKey: 'K', storage: noopStorage, bus: createBus(), requireConsent: true,
    });
    mgr.giveConsent('events');
    expect(mgr.has('events')).toBe(true);   // in-memory state updates
    expect(set).not.toHaveBeenCalled();     // but no persistence
  });
});
