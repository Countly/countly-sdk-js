import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createBehaviorSettings } from '../../../src/core/behavior-settings.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { createBus } from '../../../src/core/bus.js';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { metrics } from '../../../src/plugins/metrics/index.js';

// ---------------------------------------------------------------------------
// SBS server-config fetch stamps hour/dow/av.
// ---------------------------------------------------------------------------
const sbsSetup = (overrides = {}) => {
  const storage = overrides.storage ?? memoryStorage();
  const transport = overrides.transport ?? fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: {} } }] });
  const bus = overrides.bus ?? createBus();
  const sbs = createBehaviorSettings({
    appKey: 'K', url: 'https://t', sdkName: 'countly-sdk-javascript', sdkVersion: '26.6.0',
    deviceId: () => 'dev-1', storage, transport, bus,
    bootstrap: undefined, disabled: false,
    ...overrides,
  });
  return { sbs, storage, transport, bus };
};

describe('SBS fetch stamps hour/dow/av', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('stamps hour, dow and tz from the local clock on the server_config fetch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-05-27T10:00:00'));   // Monday → dow 1, hour 10
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: {} } }] });
    const { sbs } = sbsSetup({ transport });
    await sbs.fetchNow();
    expect(transport.sent[0].payload.hour).toBe(10);
    expect(transport.sent[0].payload.dow).toBe(1);
    expect(transport.sent[0].payload.tz).toBe(-new Date('2024-05-27T10:00:00').getTimezoneOffset());
  });

  it('stamps av from the threaded appVersion getter', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: {} } }] });
    const { sbs } = sbsSetup({ transport, appVersion: () => '1.2.3' });
    await sbs.fetchNow();
    expect(transport.sent[0].payload.av).toBe('1.2.3');
  });

  it('omits av when no appVersion is supplied (non-client callers unaffected)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: {} } }] });
    const { sbs } = sbsSetup({ transport });   // sbsSetup supplies no appVersion
    await sbs.fetchNow();
    expect(transport.sent[0].payload.av).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Metrics gain _store = usable (external) document.referrer
// (#isReferrerUsable).
// ---------------------------------------------------------------------------
const setReferrer = (value) => {
  Object.defineProperty(document, 'referrer', { configurable: true, get() { return value; } });
};

describe('metrics _store = usable external referrer', () => {
  beforeEach(() => freezeTime(1716800000000));
  afterEach(() => {
    vi.useRealTimers();
    setReferrer('');   // restore happy-dom default (empty referrer)
  });

  it('record() carries _store when document.referrer is an external host', async () => {
    setReferrer('https://www.baidu.com/landing');   // host !== localhost → usable
    const client = createTestClient().use(metrics({ os: 'CustomOS' }));
    await client.flush();
    client.metrics.record();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.metrics._store).toBe('https://www.baidu.com/landing');
  });

  it('record() omits _store when the referrer is empty (default page)', async () => {
    setReferrer('');
    const client = createTestClient().use(metrics({ os: 'CustomOS' }));
    await client.flush();
    client.metrics.record();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.metrics._store).toBeUndefined();
  });

  it('record() omits _store when the referrer matches an ignoreReferrers entry', async () => {
    setReferrer('https://www.baidu.com/landing');
    const client = createTestClient({ ignoreReferrers: ['baidu.com'] }).use(metrics({ os: 'CustomOS' }));
    await client.flush();
    client.metrics.record();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.metrics._store).toBeUndefined();
  });
});
