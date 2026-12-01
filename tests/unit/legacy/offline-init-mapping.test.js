/**
 * Legacy init-time offline_mode mapping.
 *
 * Boots the REAL legacy entry (src/legacy/index.js) so the real init offline
 * mapping inside buildClient is exercised — translateConfig maps offline_mode
 * → offline, then buildClient's conditional resolves it against any concrete
 * identity (developer device_id / stored identity). Mirrors the
 * transport-tags.test.js / fake-transport.test.js harness conventions (fetch
 * stub, localStorage, halt teardown).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

function makeFetchStub() {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => '{"result":"Success"}',
  });
}

describe('legacy init offline mapping', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = makeFetchStub();
    localStorage.clear();
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  it('init maps offline_mode:true → temp id; a dev device_id wins and cancels offline (legacy branches 3-4, :928-957)', async () => {
    // offline_mode + NOTHING concrete → temporary id (branch 4).
    Countly.init({ app_key: 'K1', url: 'https://x.invalid', offline_mode: true, test_mode: true });
    expect(Countly.get_device_id()).toBe('[CLY]_temp_id');
    await Countly.halt();
    localStorage.clear();

    // offline_mode + a developer device_id → the dev id WINS and offline is
    // forced OFF (legacy :940).
    Countly.init({ app_key: 'K1', url: 'https://x.invalid', offline_mode: true, device_id: 'dev-id', test_mode: true });
    expect(Countly.get_device_id()).toBe('dev-id');
    expect(Countly.i['K1'].config.offlineMode).toBe(false);   // legacy :940 forces offline OFF
  });

  it('a stored TEMP identity re-enters offline mode at init even without offline_mode (legacy :954, guide "Stays in Temp mode")', async () => {
    // Seed the modern device-id key with a TEMP identity, then init WITHOUT
    // offline_mode — the stored temp identity must re-enter offline (:954).
    localStorage.setItem('countly:K:deviceId', JSON.stringify({ id: '[CLY]_temp_id', type: 'temporary-id' }));
    const client = Countly.init({ app_key: 'K', url: 'https://x.invalid', test_mode: true });
    await client.ready;
    expect(Countly.get_device_id()).toBe('[CLY]_temp_id');
    expect(client.config.offlineMode).toBe(true);
  });

  it('a stored NON-temp identity forces offline OFF even with offline_mode (legacy branch 1, :917)', async () => {
    // Seed a developer-supplied stored identity, init WITH offline_mode — the
    // stored real identity wins and offline is forced OFF.
    localStorage.setItem('countly:K:deviceId', JSON.stringify({ id: 'stored-real', type: 'developer-supplied' }));
    const client = Countly.init({ app_key: 'K', url: 'https://x.invalid', offline_mode: true, test_mode: true });
    await client.ready;
    expect(Countly.get_device_id()).toBe('stored-real');
    expect(client.config.offlineMode).toBe(false);
  });
});

describe('legacy URL-provided device id resolution', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = makeFetchStub();
    localStorage.clear();
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  it('URL id alone → URL_PROVIDED identity, offline forced OFF', async () => {
    const client = Countly.init({
      app_key: 'K', url: 'https://x.invalid', test_mode: true,
      getSearchQuery: () => '?cly_device_id=someID',
    });
    await client.ready;
    expect(Countly.get_device_id()).toBe('someID');
    expect(Countly.i['K'].deviceIdType).toBe('url-provided');     // internal type 3
    expect(client.config.offlineMode).toBe(false);
    expect(Countly.get_device_id_type()).toBe(3);
    expect(Countly.get_device_id_type()).toBe(Countly.DeviceIdType.URL_PROVIDED);
    expect(Countly._internals.getInternalDeviceIdType()).toBe(3);
  });

  it('URL id beats a custom device_id (before :928)', async () => {
    const client = Countly.init({
      app_key: 'K', url: 'https://x.invalid', test_mode: true,
      device_id: 'customID',
      getSearchQuery: () => '?cly_device_id=someID',
    });
    await client.ready;
    expect(Countly.get_device_id()).toBe('someID');
    expect(Countly.i['K'].deviceIdType).toBe('url-provided');
  });

  it('URL id beats offline_mode and forces offline OFF', async () => {
    const client = Countly.init({
      app_key: 'K', url: 'https://x.invalid', test_mode: true,
      offline_mode: true,
      getSearchQuery: () => '?cly_device_id=someID',
    });
    await client.ready;
    expect(Countly.get_device_id()).toBe('someID');
    expect(Countly.i['K'].deviceIdType).toBe('url-provided');
    expect(client.config.offlineMode).toBe(false);
  });

  it('URL id LOSES to a stored NON-temp modern identity (precedes)', async () => {
    localStorage.setItem('countly:K:deviceId', JSON.stringify({ id: 'stored-real', type: 'developer-supplied' }));
    const client = Countly.init({
      app_key: 'K', url: 'https://x.invalid', test_mode: true,
      getSearchQuery: () => '?cly_device_id=someID',
    });
    await client.ready;
    expect(Countly.get_device_id()).toBe('stored-real');
    expect(Countly.i['K'].deviceIdType).toBe('developer-supplied');
  });

  it('URL id BEATS a stored TEMP identity (guard skips stored-temp), exits temp, offline OFF', async () => {
    localStorage.setItem('countly:K:deviceId', JSON.stringify({ id: '[CLY]_temp_id', type: 'temporary-id' }));
    const client = Countly.init({
      app_key: 'K', url: 'https://x.invalid', test_mode: true,
      getSearchQuery: () => '?cly_device_id=someID',
    });
    await client.ready;
    expect(Countly.get_device_id()).toBe('someID');
    expect(Countly.i['K'].deviceIdType).toBe('url-provided');
    expect(client.config.offlineMode).toBe(false);
  });

  it('clear flag + URL + stored real id → URL wins (internal url-provided); old id flushed not adopted', async () => {
    localStorage.setItem('countly:K:deviceId', JSON.stringify({ id: 'stored-real', type: 'developer-supplied' }));
    const client = Countly.init({
      app_key: 'K', url: 'https://x.invalid', test_mode: true,
      clear_stored_id: true,
      getSearchQuery: () => '?cly_device_id=fromUrl',
    });
    await client.ready;
    expect(Countly.get_device_id()).toBe('fromUrl');
    expect(Countly.i['K'].deviceIdType).toBe('url-provided');
    expect(client.config.offlineMode).toBe(false);
  });
});
