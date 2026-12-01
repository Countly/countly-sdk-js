import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTestClient, fakeTransport, memoryStorage } from '../../../src/testing/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { createDeviceIdManager } from '../../../src/core/device-id.js';
import { createBus } from '../../../src/core/bus.js';
import { DeviceIdType, TEMPORARY_ID_VALUE } from '../../../src/core/constants.js';
import { edgeTransport } from '../../../src/adapters/edge/transport.js';

afterEach(() => { vi.restoreAllMocks(); });

// --- getWidgetData sends the LONG-key app_version ---
describe('item 8 — feedback.getWidgetData() app_version key', () => {
  it('sends `app_version` with the base request, which carries `av`', async () => {
    const widgetData = { _id: 'W1', type: 'nps', questions: [] };
    const transport = fakeTransport({ responses: [{ status: 200, body: widgetData }] });
    const client = createTestClient({ appVersion: '3.1', transport }).use(feedback());
    await client.flush();

    const result = await client.feedback.getWidgetData({ _id: 'W1', type: 'nps' });

    expect(result).toEqual(widgetData);
    const sent = transport.sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.app_version).toBe('3.1');
    expect(sent[0].payload.av).toBe('3.1');
  });
});

// --- typeless stored id → developer-supplied ---
describe('item 12a — typeless stored device id falls back to developer-supplied', () => {
  const setup = (config = {}) => {
    const storage = config.storage ?? memoryStorage();
    const bus = createBus();
    const mgr = createDeviceIdManager({ appKey: 'K', storage, bus, ...config });
    return { storage, bus, mgr };
  };

  it('rehydrate adopts a stored id with NO type as DEVELOPER_SUPPLIED', async () => {
    const storage = memoryStorage();
    // No `type` field at all — the legacy "device ID saved but no type info" case.
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'typeless-stored' }));
    const { mgr } = setup({ storage });
    await mgr.rehydrate();
    expect(mgr.current()).toEqual({ id: 'typeless-stored', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it('rehydrate still normalizes a PRESENT-but-bogus type to SDK_GENERATED (12a must not change this)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'tampered', type: 'not-a-real-type' }));
    const { mgr } = setup({ storage });
    await mgr.rehydrate();
    expect(mgr.current()).toEqual({ id: 'tampered', type: DeviceIdType.SDK_GENERATED });
  });
});

// --- disableOfflineMode() no-arg consults storage for the pre-offline id ---
describe('item 12b — disableOfflineMode() consults storage after a reload', () => {
  it('re-adopts the stored pre-offline {id,type} instead of a fresh UUID', async () => {
    // Shared storage simulates persistence across a page reload: a fresh
    // manager (new in-memory previousState === null) is built over storage
    // that already holds the REAL pre-offline identity.
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'pre-offline', type: DeviceIdType.DEVELOPER_SUPPLIED }));
    const bus = createBus();
    // Boot directly into temporary-id mode — models the reloaded page where
    // the SDK was put back into offline mode (no in-RAM previousState).
    const mgr = createDeviceIdManager({ appKey: 'K', storage, bus, offlineMode: true });
    expect(mgr.current().type).toBe(DeviceIdType.TEMPORARY_ID);

    await mgr.exitTemporaryIdModeFromStorage();

    expect(mgr.current()).toEqual({ id: 'pre-offline', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it('falls back to a fresh UUID when storage holds only the temp placeholder', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID }));
    const bus = createBus();
    const mgr = createDeviceIdManager({ appKey: 'K', storage, bus, offlineMode: true });

    await mgr.exitTemporaryIdModeFromStorage();

    const cur = mgr.current();
    expect(cur.type).toBe(DeviceIdType.SDK_GENERATED);
    expect(cur.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('client.enableOfflineMode() then disableOfflineMode() (no arg) restores the pre-offline developer id', async () => {
    // Public-surface check: the no-arg disable path now routes through the new
    // async exitTemporaryIdModeFromStorage(). Within a single session the
    // in-RAM previousState is the fast path, so the developer-supplied id comes
    // back (legacy disable_offline_mode re-adoption). Deterministic — no
    // rehydrate stored-wins race (the manager-level tests above cover the
    // cross-reload storage path and the UUID fallback).
    const client = createTestClient({ deviceId: 'dev-supplied' });
    await client.flush();
    expect(client.deviceId).toBe('dev-supplied');

    client.enableOfflineMode();
    expect(client.deviceId).toBe(TEMPORARY_ID_VALUE);

    await client.disableOfflineMode();
    expect(client.deviceId).toBe('dev-supplied');
    expect(client.deviceIdType).toBe(DeviceIdType.DEVELOPER_SUPPLIED);
  });
});

// --- edge transport honors requestTimeoutMs via AbortController ---
describe('item 13 — edge transport arms an AbortController from timeoutMs', () => {
  it('edgeTransport passes a signal to fetch when timeoutMs > 0', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));
    const t = edgeTransport();
    await t.send({ url: 'https://t/i', method: 'GET', payload: { a: 1 }, timeoutMs: 5000 });
    expect(spy.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('edgeTransport sends NO signal when timeoutMs is absent', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok', { status: 200 }));
    const t = edgeTransport();
    await t.send({ url: 'https://t/i', method: 'GET', payload: { a: 1 } });
    expect(spy.mock.calls[0][1].signal).toBeUndefined();
  });
});
