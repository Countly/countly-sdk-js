import { describe, it, expect, beforeEach } from 'vitest';
import {
  seedModernDeviceIdFromLegacy,
  seedModernRemoteConfigFromLegacy,
  seedCampaignDataFromLegacy,
  seedModernRequestQueueFromLegacy,
  seedModernEventBufferFromLegacy,
  readModernDeviceIdSync,
  readPersistedEventBufferSync,
  clearLegacyDeviceIdKeys,
  readUrlDeviceIdSync,
} from '../../../src/legacy/legacy-migration.js';

const APP = 'YOUR_APP_KEY';
const modernKey = `countly:${APP}:deviceId`;

describe('legacy cly_id adoption', () => {
  beforeEach(() => localStorage.clear());

  it('seeds the modern key from the legacy "<appKey>/cly_id" key (+type mapping 0→developer-supplied)', () => {
    localStorage.setItem(`${APP}/cly_id`, '1234567890');
    localStorage.setItem(`${APP}/cly_id_type`, '0'); // legacy DEVELOPER_SUPPLIED
    seedModernDeviceIdFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(modernKey)))
      .toEqual({ id: '1234567890', type: 'developer-supplied' });
  });

  it('maps legacy type 1 → sdk-generated', () => {
    localStorage.setItem(`${APP}/cly_id`, 'abc');
    localStorage.setItem(`${APP}/cly_id_type`, '1');
    seedModernDeviceIdFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(modernKey)).type).toBe('sdk-generated');
  });

  it('missing/unknown legacy type falls back to sdk-generated', () => {
    localStorage.setItem(`${APP}/cly_id`, 'abc');
    seedModernDeviceIdFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(modernKey)).type).toBe('sdk-generated');
  });

  it('does nothing when the modern key already exists', () => {
    localStorage.setItem(modernKey, JSON.stringify({ id: 'modern', type: 'sdk-generated' }));
    localStorage.setItem(`${APP}/cly_id`, 'legacy');
    seedModernDeviceIdFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(modernKey)).id).toBe('modern');
  });

  // Previously asserted SKIPPED; now seeds so init resumes temp mode.
  // Temp resumption exists since the device-id-change sub-project;
  // formalises the seeding path.
  it('seeds a stored legacy TEMP placeholder so init stays in temp mode (guide "Stays in Temp mode")', () => {
    localStorage.setItem(`${APP}/cly_id`, '[CLY]_temp_id');
    localStorage.setItem(`${APP}/cly_id_type`, '2');
    seedModernDeviceIdFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(modernKey)))
      .toEqual({ id: '[CLY]_temp_id', type: 'temporary-id' });
  });

  it('legacy keys are left intact (idempotent migration)', () => {
    localStorage.setItem(`${APP}/cly_id`, 'keepme');
    seedModernDeviceIdFromLegacy(APP);
    expect(localStorage.getItem(`${APP}/cly_id`)).toBe('keepme');
    // second run is a no-op (modern key now exists)
    seedModernDeviceIdFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(modernKey)).id).toBe('keepme');
  });
});

describe('legacy seeding — temp + url types', () => {
  beforeEach(() => localStorage.clear());

  // (temp-placeholder seeding is pinned once above in `legacy cly_id adoption`;
  // the duplicate that lived here — same scenario, different app key — was
  // removed in the task-4 review minor dedupe.)
  it('maps legacy numeric type 3 to url-provided', () => {
    localStorage.setItem('K/cly_id', 'fromUrl');
    localStorage.setItem('K/cly_id_type', '3');
    seedModernDeviceIdFromLegacy('K');
    expect(JSON.parse(localStorage.getItem('countly:K:deviceId')).type).toBe('url-provided');
  });
});

describe('readUrlDeviceIdSync', () => {
  it('parses cly_device_id from a function or string source and percent-decodes it (countly-sdk-web 26.8.0 parity)', () => {
    expect(readUrlDeviceIdSync(() => '?cly_device_id=someID')).toBe('someID');
    expect(readUrlDeviceIdSync('?a=b&cly_device_id=x%20y&c=d')).toBe('x y');
    expect(readUrlDeviceIdSync('?cly_device_id=john%40mail.com')).toBe('john@mail.com');
    expect(readUrlDeviceIdSync('?cly_device_id=a%3Db%3Dc')).toBe('a=b=c');
    expect(readUrlDeviceIdSync('?cly_device_id=%E0%A4%A')).toBe('%E0%A4%A');   // malformed: kept as written
    expect(readUrlDeviceIdSync(() => '?utm_source=z')).toBe(null);
    expect(readUrlDeviceIdSync(() => { throw new Error('boom'); })).toBe(null);
    // happy-dom provides window.location.search === '' here → empty → null.
    expect(readUrlDeviceIdSync(undefined)).toBe(null);
  });
});

describe('clearLegacyDeviceIdKeys', () => {
  beforeEach(() => localStorage.clear());

  it('removes ${appKey}/cly_id and cly_id_type', () => {
    localStorage.setItem('K/cly_id', 'storedID');
    localStorage.setItem('K/cly_id_type', '0');
    clearLegacyDeviceIdKeys('K');
    expect(localStorage.getItem('K/cly_id')).toBe(null);
    expect(localStorage.getItem('K/cly_id_type')).toBe(null);
  });
});

describe('synchronous pre-resolution readers (legacy init parity)', () => {
  beforeEach(() => localStorage.clear());

  it('readModernDeviceIdSync returns the parsed identity, null when absent/corrupt', () => {
    expect(readModernDeviceIdSync(APP)).toBeNull();
    localStorage.setItem(modernKey, JSON.stringify({ id: 'stored', type: 'sdk-generated' }));
    expect(readModernDeviceIdSync(APP)).toEqual({ id: 'stored', type: 'sdk-generated' });
    localStorage.setItem(modernKey, '{corrupt');
    expect(readModernDeviceIdSync(APP)).toBeNull();
    localStorage.setItem(modernKey, JSON.stringify({ id: '' }));
    expect(readModernDeviceIdSync(APP)).toBeNull();
  });

  it('readPersistedEventBufferSync returns the array, null when absent/empty/corrupt', () => {
    const key = `countly:${APP}:eventQueue`;
    expect(readPersistedEventBufferSync(APP)).toBeNull();
    localStorage.setItem(key, JSON.stringify([{ key: 'e1' }]));
    expect(readPersistedEventBufferSync(APP)).toEqual([{ key: 'e1' }]);
    localStorage.setItem(key, JSON.stringify([]));
    expect(readPersistedEventBufferSync(APP)).toBeNull();
    localStorage.setItem(key, 'not-json');
    expect(readPersistedEventBufferSync(APP)).toBeNull();
  });
});

// The real-world UPGRADE path: a page that previously ran the OLD legacy web
// SDK (countly-sdk-js, keys under `${appKey}/cly_*`, or `${ns}/${appKey}/cly_*`
// with a namespace) loads the new SDK + legacy shim. The legacy build runs the
// seeds in buildClient (src/legacy/index.js) BEFORE createClient. NOTHING
// recorded prior is lost: identity / remote config / campaign / pending
// requests / buffered events all carry over into the modern storage keys.
describe('upgrade scenario: legacy countly-sdk-js → new SDK + shim', () => {
  beforeEach(() => localStorage.clear());

  // Pre-existing legacy state, incl. a request queued but never sent (offline /
  // pre-unload — complex fields stored as legacy JSON STRINGS) and events
  // buffered but not yet folded into a request.
  const seedLegacyStorage = () => {
    localStorage.setItem(`${APP}/cly_id`, 'legacy-device-1');
    localStorage.setItem(`${APP}/cly_id_type`, '0');                                 // developer-supplied
    localStorage.setItem(`${APP}/cly_remote_configs`, JSON.stringify({ flag: true }));
    localStorage.setItem(`${APP}/cly_cmp_id`, 'campaign-9');
    localStorage.setItem(`${APP}/cly_queue`, JSON.stringify([
      { app_key: APP, device_id: 'legacy-device-1', begin_session: 1, metrics: '{"_os":"Linux"}', timestamp: 1600000000000, hour: 1, dow: 2 },
    ]));
    localStorage.setItem(`${APP}/cly_event`, JSON.stringify([{ key: 'pending_event', count: 1, timestamp: 1600000000001 }]));
  };

  it('PRESERVES identity, cached remote config, and campaign (seeded into modern keys)', () => {
    seedLegacyStorage();
    seedModernDeviceIdFromLegacy(APP);
    seedModernRemoteConfigFromLegacy(APP);
    seedCampaignDataFromLegacy(APP);
    // Same device id → the upgraded user is NOT recounted as new.
    expect(JSON.parse(localStorage.getItem(`countly:${APP}:deviceId`)))
      .toEqual({ id: 'legacy-device-1', type: 'developer-supplied' });
    expect(JSON.parse(localStorage.getItem(`countly:${APP}:remote-config`))).toEqual({ flag: { v: true, c: 1 } });
    expect(localStorage.getItem(`countly:${APP}:cmp_id`)).toBe('campaign-9');
  });

  it('MIGRATES pending requests: legacy cly_queue → modern request-queue envelopes', () => {
    seedLegacyStorage();
    seedModernRequestQueueFromLegacy(APP);
    const env = JSON.parse(localStorage.getItem(`countly:${APP}:queue`));
    expect(env).toHaveLength(1);
    expect(env[0]).toMatchObject({
      url:    '/i',
      method: 'POST',
      // the legacy wire params become the modern envelope payload verbatim —
      // complex fields stay JSON strings (serializeWire encodes them identically)
      payload: { app_key: APP, device_id: 'legacy-device-1', begin_session: 1, metrics: '{"_os":"Linux"}', timestamp: 1600000000000 },
    });
    // original timestamp preserved for age-eviction ordering
    expect(env[0].enqueuedAt).toBe(1600000000000);
    expect(env[0].id).toBeDefined();
  });

  it('MIGRATES buffered events: legacy cly_event → modern eventQueue (then read by the sync pre-read)', () => {
    seedLegacyStorage();
    seedModernEventBufferFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(`countly:${APP}:eventQueue`)))
      .toEqual([{ key: 'pending_event', count: 1, timestamp: 1600000000001 }]);
    // the legacy entry's sync pre-read now finds the migrated events
    expect(readPersistedEventBufferSync(APP)).toEqual([{ key: 'pending_event', count: 1, timestamp: 1600000000001 }]);
  });

  it('queue migration is idempotent: an existing modern queue key is not overwritten', () => {
    seedLegacyStorage();
    localStorage.setItem(`countly:${APP}:queue`, JSON.stringify([{ id: 'existing', url: '/i', method: 'POST', payload: {}, enqueuedAt: 1 }]));
    seedModernRequestQueueFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(`countly:${APP}:queue`))[0].id).toBe('existing');
  });

  it('queue migration skips legacy image-upload entries (binary cannot be reconstructed)', () => {
    localStorage.setItem(`${APP}/cly_queue`, JSON.stringify([
      { app_key: APP, begin_session: 1 },
      { __imageUpload: true, imageData: 'base64data', imageName: 'pic', app_key: APP },
    ]));
    seedModernRequestQueueFromLegacy(APP);
    const env = JSON.parse(localStorage.getItem(`countly:${APP}:queue`));
    expect(env).toHaveLength(1);
    expect(env[0].payload.begin_session).toBe(1);
  });

  it('queue/event migration is a no-op when there is no legacy data', () => {
    seedModernRequestQueueFromLegacy(APP);
    seedModernEventBufferFromLegacy(APP);
    expect(localStorage.getItem(`countly:${APP}:queue`)).toBeNull();
    expect(localStorage.getItem(`countly:${APP}:eventQueue`)).toBeNull();
  });

  describe('namespace-aware (legacy ${ns}/${appKey}/cly_*)', () => {
    const NS = 'myns';
    beforeEach(() => localStorage.clear());

    it('reads namespaced legacy keys for every seed', () => {
      localStorage.setItem(`${NS}/${APP}/cly_id`, 'ns-device');
      localStorage.setItem(`${NS}/${APP}/cly_id_type`, '0');
      localStorage.setItem(`${NS}/${APP}/cly_remote_configs`, JSON.stringify({ a: 1 }));
      localStorage.setItem(`${NS}/${APP}/cly_cmp_id`, 'ns-cmp');
      localStorage.setItem(`${NS}/${APP}/cly_queue`, JSON.stringify([{ app_key: APP, begin_session: 1 }]));
      localStorage.setItem(`${NS}/${APP}/cly_event`, JSON.stringify([{ key: 'e' }]));
      seedModernDeviceIdFromLegacy(APP, NS);
      seedModernRemoteConfigFromLegacy(APP, NS);
      seedCampaignDataFromLegacy(APP, NS);
      seedModernRequestQueueFromLegacy(APP, NS);
      seedModernEventBufferFromLegacy(APP, NS);
      expect(JSON.parse(localStorage.getItem(`countly:${APP}:deviceId`)).id).toBe('ns-device');
      expect(JSON.parse(localStorage.getItem(`countly:${APP}:remote-config`))).toEqual({ a: { v: 1, c: 1 } });
      expect(localStorage.getItem(`countly:${APP}:cmp_id`)).toBe('ns-cmp');
      expect(JSON.parse(localStorage.getItem(`countly:${APP}:queue`))).toHaveLength(1);
      expect(JSON.parse(localStorage.getItem(`countly:${APP}:eventQueue`))).toEqual([{ key: 'e' }]);
    });

    it('does NOT read the non-namespaced key when a namespace is set', () => {
      localStorage.setItem(`${APP}/cly_id`, 'plain'); // no namespace prefix
      seedModernDeviceIdFromLegacy(APP, NS);          // looks for myns/APP/cly_id
      expect(localStorage.getItem(`countly:${APP}:deviceId`)).toBeNull();
    });
  });
});
