import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { createClient as createBrowserClient } from '../../../src/entries/browser.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

describe('config device ID values (guide § Device ID Management, setDeviceId)', () => {
  it('a null device ID counts as not given: the SDK generates one', async () => {
    const client = createTestClient({ deviceId: null });
    await client.ready;
    expect(client.deviceIdType).toBe('sdk-generated');
    expect(client.deviceId).toMatch(UUID);
  });

  it('an empty device ID is ignored with a warning, and the SDK generates one', async () => {
    const lines = [];
    const client = createTestClient({ deviceId: '', logger: (message, level) => lines.push([level, message]) });
    await client.ready;
    expect(client.deviceIdType).toBe('sdk-generated');
    expect(client.deviceId).toMatch(UUID);
    expect(lines.some(([level, message]) => level === 'warn' && /deviceId/.test(message))).toBe(true);
  });

  it('a device ID that is neither a string nor a number is ignored with a warning', async () => {
    const lines = [];
    const client = createTestClient({ deviceId: true, logger: (message, level) => lines.push([level, message]) });
    await client.ready;
    expect(client.deviceIdType).toBe('sdk-generated');
    expect(lines.some(([level, message]) => level === 'warn' && /deviceId/.test(message))).toBe(true);
  });

  it('a numeric device ID is used as its text', async () => {
    const client = createTestClient({ deviceId: 12345 });
    await client.ready;
    expect(client.deviceId).toBe('12345');
    expect(client.deviceIdType).toBe('developer-supplied');
  });

  it('a null device ID keeps offline mode that is still active from the previous run', async () => {
    const storage = memoryStorage();
    await storage.set('countly:TEST_KEY:deviceId', JSON.stringify({ id: '[CLY]_temp_id', type: 'temporary-id' }));
    const client = createTestClient({ storage, deviceId: null });
    await client.ready;
    expect(client.deviceIdType).toBe('temporary-id');
  });

  it('the browser entry treats a null device ID as not given', async () => {
    localStorage.setItem('countly:BROWSER_KEY:deviceId', JSON.stringify({ id: '[CLY]_temp_id', type: 'temporary-id' }));
    const client = createBrowserClient({
      appKey: 'BROWSER_KEY', url: 'https://test.count.ly', deviceId: null,
      transport: fakeTransport(), disableHeartbeat: true, disableSBSUpdates: true, disableHealthCheck: true,
    });
    await client.ready;
    expect(client.deviceIdType).toBe('temporary-id');
    await client.destroy();
  });

  it('the legacy init treats a null device_id as not given', async () => {
    const Countly = wireLegacyShim({
      buildClient: (init) => createTestClient({ ...init, storage: memoryStorage() }),
    });
    const instance = Countly.init({ app_key: 'LEGACY_KEY', url: 'https://test.count.ly', device_id: null });
    await instance.ready;
    expect(instance.get_device_id()).toMatch(UUID);
    Countly.halt();
  });
});
