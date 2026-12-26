import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createClient as createEntryClient, sessions, events, migrateLegacyData } from '../../../src/entries/browser.js';
import { fakeTransport, inspectRequests } from '../../../src/testing/index.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';

// A running client for the same app key and namespace is returned instead of a new one,
// so every test destroys the clients it created.
const liveClients = [];
const createClient = (...args) => { const client = createEntryClient(...args); liveClients.push(client); return client; };
afterEach(async () => { for (const client of liveClients.splice(0)) await client.destroy(); });


describe('browser entry', () => {
  it('createClient with no transport/storage falls back to browser adapters', () => {
    const client = createClient({ appKey: 'K', url: 'https://t', disableSBSUpdates: true, heartbeatMs: 1_000_000 })
      .use(sessions()).use(events());
    expect(client.appKey).toBe('K');
    expect(client.has('events')).toBe(true);
  });
});

describe('browser entry — botDetection', () => {
  // Save & swap `navigator` so we can spoof the user-agent without leaking
  // state across tests. happy-dom's navigator descriptor is configurable.
  const originalNavigator = globalThis.navigator;
  const setUA = (ua) => {
    Object.defineProperty(globalThis, 'navigator', {
      value: ua === undefined ? undefined : { userAgent: ua },
      configurable: true,
      writable: true,
    });
  };
  beforeEach(() => setUA(originalNavigator.userAgent));
  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true, writable: true });
  });

  const baseCfg = (extra = {}) => ({
    appKey: 'K',
    url: 'https://t',
    storage: memoryStorage(),
    transport: fakeTransport({ alwaysOk: true }),
    heartbeatMs: 1_000_000,
    disableSBSUpdates: true,
    disableHealthCheck: true,
    ...extra,
  });

  it('a bot user-agent → tracking calls produce zero transport sends', async () => {
    setUA('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)');
    const client = createClient(baseCfg()).use(sessions()).use(events());
    await client.ready;
    client.sessions.begin();
    client.events.track({ key: 'click' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('a real browser user-agent → tracking works normally', async () => {
    setUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36');
    const client = createClient(baseCfg()).use(sessions()).use(events());
    await client.ready;
    client.events.track({ key: 'click' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent.length).toBeGreaterThan(0);
  });

  it('botDetection: false disables the check (bot UA still tracks)', async () => {
    setUA('Mozilla/5.0 (compatible; Googlebot/2.1)');
    const client = createClient(baseCfg({ botDetection: false })).use(sessions()).use(events());
    await client.ready;
    client.events.track({ key: 'click' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent.length).toBeGreaterThan(0);
  });

  it('explicit ignoreVisitor: true overrides everything (no requests sent)', async () => {
    setUA('Mozilla/5.0 (Windows NT 10.0) Chrome/120');
    const client = createClient(baseCfg({ ignoreVisitor: true })).use(sessions()).use(events());
    await client.ready;
    client.events.track({ key: 'click' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('custom botRegex matches against navigator.userAgent', async () => {
    setUA('MyCustomMonitor/1.0');
    const client = createClient(baseCfg({ botRegex: /MyCustomMonitor/ })).use(events());
    await client.ready;
    client.events.track({ key: 'click' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });
});

describe('browser entry — legacy request-queue / event-buffer migration (web → ESM)', () => {
  // These exercise the localStorage-backed default storage (NOT memoryStorage),
  // because the legacy→modern seeds write the modern keys to localStorage and the
  // core rehydrate must read them from the SAME store.
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { localStorage.clear(); });

  const seedLegacyStrand = (appKey) => {
    localStorage.setItem(`${appKey}/cly_id`, 'legacy-web-uuid');
    localStorage.setItem(`${appKey}/cly_id_type`, '1'); // SDK_GENERATED
    // one request the legacy web SDK queued but never sent (flat, pre-stamped)
    localStorage.setItem(`${appKey}/cly_queue`, JSON.stringify([
      {
        app_key: appKey, device_id: 'legacy-web-uuid', sdk_name: 'javascript_native_web',
        timestamp: 1700000000000, events: JSON.stringify([{ key: 'stranded_evt', count: 1 }]),
      },
    ]));
  };
  const newClient = (appKey) => createClient({
    appKey, url: 'https://t', transport: fakeTransport({ alwaysOk: true }), migrateLegacyData,
    botDetection: false, disableSBSUpdates: true, disableHealthCheck: true, heartbeatMs: 1_000_000,
  }).use(sessions()).use(events());

  it('replays a stranded legacy cly_queue when the app_key matches', async () => {
    seedLegacyStrand('MK');
    const client = newClient('MK');
    await client.ready;
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const replayed = sent.find((r) => r.payload && JSON.stringify(r.payload).includes('stranded_evt'));
    expect(replayed, 'stranded legacy request should be replayed').toBeTruthy();
    // identity of the replayed request is the legacy id, verbatim
    expect(replayed.payload.device_id).toBe('legacy-web-uuid');
    await client.destroy();
  });

  it('migrates the legacy cly_event buffer when the app_key matches', async () => {
    localStorage.setItem('EK/cly_id', 'legacy-web-uuid');
    localStorage.setItem('EK/cly_id_type', '1');
    localStorage.setItem('EK/cly_event', JSON.stringify([{ key: 'buffered_evt', count: 1 }]));
    const client = newClient('EK');
    await client.ready;
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const folded = sent.find((r) => r.payload && JSON.stringify(r.payload).includes('buffered_evt'));
    expect(folded, 'buffered legacy event should be folded + sent').toBeTruthy();
    await client.destroy();
  });

  it('does NOT migrate when the app_key differs (only matching app_keys migrate)', async () => {
    seedLegacyStrand('APPKEY_A');
    const client = newClient('APPKEY_B'); // different app_key
    await client.ready;
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const leaked = sent.find((r) => r.payload && JSON.stringify(r.payload).includes('stranded_evt'));
    expect(leaked, 'app_key B must not pick up app_key A stranded data').toBeUndefined();
    // and B must not adopt A's identity
    expect(client.deviceId).not.toBe('legacy-web-uuid');
    await client.destroy();
  });
});

describe('browser entry — the stored data of countly-sdk-web without migrateLegacyData', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { localStorage.clear(); });

  const seedWebData = (appKey) => {
    localStorage.setItem(`${appKey}/cly_id`, 'legacy-web-uuid');
    localStorage.setItem(`${appKey}/cly_id_type`, '1');
    localStorage.setItem(`${appKey}/cly_queue`, JSON.stringify([
      { app_key: appKey, device_id: 'legacy-web-uuid', timestamp: 1700000000000, events: JSON.stringify([{ key: 'stranded_evt', count: 1 }]) },
    ]));
    localStorage.setItem(`${appKey}/cly_event`, JSON.stringify([{ key: 'buffered_evt', count: 1 }]));
  };
  const build = (appKey, extra = {}) => createClient({
    appKey, url: 'https://t', transport: fakeTransport({ alwaysOk: true }),
    botDetection: false, disableSBSUpdates: true, disableHealthCheck: true, heartbeatMs: 1_000_000,
    ...extra,
  }).use(sessions()).use(events());

  it('gives the client its device ID, so the visitor stays the same; the requests and events are left where they are', async () => {
    seedWebData('WK');
    const client = build('WK');
    await client.ready;
    await client.flush();
    expect(client.deviceId).toBe('legacy-web-uuid');
    expect(client.deviceIdType).toBe('sdk-generated');
    const sent = JSON.stringify(inspectRequests(client.config.transport).sent);
    expect(sent).not.toContain('stranded_evt');
    expect(sent).not.toContain('buffered_evt');
    expect(localStorage.getItem('WK/cly_id')).toBe('legacy-web-uuid');
    expect(localStorage.getItem('WK/cly_queue')).toContain('stranded_evt');
    expect(localStorage.getItem('WK/cly_event')).toContain('buffered_evt');
  });

  it('does not merge the user of an ID without a type, which releases up to 21.11 stored, into the one who logs in next', async () => {
    localStorage.setItem('UK/cly_id', 'user-a');
    const client = build('UK');
    await client.ready;
    await client.setID('user-b');
    const requests = client.snapshotQueues().rq.map((request) => request.payload);
    expect(client.deviceId).toBe('user-b');
    expect(requests.some((payload) => payload.begin_session && payload.device_id === 'user-a')).toBe(true);
    expect(requests.filter((payload) => payload.old_device_id)).toEqual([]);
  });

  it('is left where it is when migrateLegacyData is not the function the package exports, with a warning', async () => {
    seedWebData('XK');
    const logs = [];
    const client = build('XK', { migrateLegacyData: true, logLevel: 'verbose', logger: (msg, level) => logs.push([level, msg]) });
    await client.ready;
    expect(client.snapshotQueues().rq.some((request) => JSON.stringify(request).includes('stranded_evt'))).toBe(false);
    expect(logs.some(([level, msg]) => level === 'warn'
      && msg.includes('migrateLegacyData must be the function that the package exports; it is ignored:[true]'))).toBe(true);
  });

  it('gives no device ID with clearStoredID, for another namespace, from its offline mode, or once the client has its own', async () => {
    seedWebData('CK');
    expect(build('CK', { clearStoredID: true }).deviceId).not.toBe('legacy-web-uuid');
    seedWebData('NK');
    expect(build('NK', { namespace: 'other' }).deviceId).not.toBe('legacy-web-uuid');
    localStorage.setItem('shop/NK/cly_id', 'id-of-the-shop');
    expect(build('NK', { namespace: 'shop' }).deviceId).toBe('id-of-the-shop');
    localStorage.setItem('TK/cly_id', '[CLY]_temp_id');
    localStorage.setItem('TK/cly_id_type', '2');
    const online = build('TK');
    expect([online.deviceIdType, online.config.offlineMode]).toEqual(['sdk-generated', false]);
    localStorage.setItem('countly:OK:deviceId', JSON.stringify({ id: 'own', type: 'sdk-generated' }));
    seedWebData('OK');
    expect(build('OK').deviceId).toBe('own');
  });

  it('keeps a visitor out who opted out there, also under a namespace', () => {
    localStorage.setItem('shop/PK/cly_ignore', 'true');
    const recorded = (extra) => {
      const client = build('PK', extra);
      client.events.track({ key: 'visit' });
      return client.snapshotQueues().eq.length;
    };
    expect([recorded({ namespace: 'shop' }), recorded({ namespace: 'other' }), recorded()]).toEqual([0, 1, 1]);
  });
});
