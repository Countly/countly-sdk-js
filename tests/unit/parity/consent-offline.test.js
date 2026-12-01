import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createConsentManager } from '../../../src/core/consent.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { createBus } from '../../../src/core/bus.js';
import { BusEvent, CONSENT_FEATURES } from '../../../src/core/constants.js';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

const setup = (opts = {}) => {
  const storage = opts.storage ?? memoryStorage();
  const bus = createBus();
  const mgr = createConsentManager({ appKey: 'K', storage, bus, ...opts });
  return { storage, bus, mgr };
};

describe('clearAllSilently (consent manager unit)', () => {
  it('empties granted and tells the features with a silent change', () => {
    const { mgr, bus } = setup({ requireConsent: true });
    mgr.giveConsent(['events', 'views']);
    const spy = vi.fn();
    bus.on(BusEvent.CONSENT_CHANGED, spy);
    mgr.clearAllSilently('offlineMode');
    expect(mgr.getConsent()).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toMatchObject({ after: [], silent: true, source: 'offlineMode' });
  });

  it('does NOT flip required-mode — a not-required host stays not-required', () => {
    const { mgr } = setup({ requireConsent: false });
    mgr.clearAllSilently();
    for (const f of CONSENT_FEATURES) expect(mgr.has(f)).toBe(true);
  });
});

describe('offline mode coordination (client)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1716800000000));
  });
  afterEach(() => vi.useRealTimers());

  it('enableOfflineMode REMOVES all consents SILENTLY — getConsent() empties and NO consent_to_send fires', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['events', 'views'] }).use(events());
    await client.ready;
    await vi.advanceTimersByTimeAsync(1050);
    expect(client.getConsent().length).toBeGreaterThan(0);
    const consentBefore = inspectRequests(client.config.transport)
      .sent.filter(r => 'consent' in r.payload).length;
    client.enableOfflineMode();
    expect(client.getConsent()).toEqual([]);     // grants removed in memory
    // A CONSENT_CHANGED → consent_to_send would arm a 1 s debounce. Advance well
    // past it and flush: a silent clear must add ZERO consent requests.
    await vi.advanceTimersByTimeAsync(1050);
    await client.flush();
    const consentAfter = inspectRequests(client.config.transport)
      .sent.filter(r => 'consent' in r.payload).length;
    expect(consentAfter).toBe(consentBefore);     // no NEW consent request
  });

  it('enableOfflineMode exits the content zone (client → content wiring)', async () => {
    // Stub `content` plugin exposing an exitContentZone spy — tests the
    // client→content wiring without the real browser content plugin's internals
    // or a jsdom environment.
    const exitSpy = vi.fn();
    const client = createTestClient()
      .use({
        name: 'content',
        install: () => ({ exitContentZone: exitSpy, enterContentZone: () => {} }),
      })
      .use(events());
    await client.ready;
    expect(exitSpy).not.toHaveBeenCalled();
    client.enableOfflineMode();
    expect(exitSpy).toHaveBeenCalledTimes(1);     // exited on enable
  });

  it('enableOfflineMode is safe when NO content plugin is installed (optional-chain no-op)', async () => {
    const client = createTestClient().use(events());
    await client.ready;
    expect(() => client.enableOfflineMode()).not.toThrow();
    expect(client.config.offlineMode).toBe(true); // still flips offline + temp id
    expect(client.deviceId).toBe('[CLY]_temp_id');
  });
});
