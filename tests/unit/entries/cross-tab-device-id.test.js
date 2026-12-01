import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClient, BusEvent } from '../../../src/entries/browser.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';

let created = [];
const build = (extra = {}) => {
  const client = createClient({
    url: 'https://test.count.ly', transport: fakeTransport(),
    disableHeartbeat: true, disableSBSUpdates: true, disableHealthCheck: true, ...extra,
  });
  created.push(client);
  return client;
};
const fire = (key, newValue) => window.dispatchEvent(new StorageEvent('storage', { key, newValue }));

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); created = []; localStorage.clear(); });
afterEach(async () => {
  for (const client of created) await client.destroy();
  vi.useRealTimers();
  localStorage.clear();
});

describe('device ID changed in another tab (countly-sdk-web 26.8.0 parity)', () => {
  it('the running client adopts the ID and type another tab stored, without change events', async () => {
    const client = build({ appKey: 'XT_A', deviceId: 'tab-a-user' });
    await client.ready;
    const changed = vi.fn();
    client.on(BusEvent.DEVICE_ID_CHANGED, changed);
    fire('countly:XT_A:deviceId', JSON.stringify({ id: 'tab-b-user', type: 'sdk-generated' }));
    expect(client.deviceId).toBe('tab-b-user');
    expect(client.deviceIdType).toBe('sdk-generated');
    expect(changed).not.toHaveBeenCalled();
  });

  it('ignores the keys of other app keys and namespaces, and values that are not a stored ID', async () => {
    const client = build({ appKey: 'XT_B', deviceId: 'tab-a-user' });
    await client.ready;
    fire('countly:XT_OTHER:deviceId', JSON.stringify({ id: 'other-app', type: 'developer-supplied' }));
    fire('shop:countly:XT_B:deviceId', JSON.stringify({ id: 'other-namespace', type: 'developer-supplied' }));
    fire('countly:XT_B:deviceId', 'not json');
    fire('countly:XT_B:deviceId', JSON.stringify({ type: 'developer-supplied' }));
    fire('countly:XT_B:deviceId', null);
    expect(client.deviceId).toBe('tab-a-user');
    expect(client.deviceIdType).toBe('developer-supplied');
  });

  it('a client with a namespace listens to its own key only', async () => {
    const client = build({ appKey: 'XT_C', namespace: 'shop', deviceId: 'tab-a-user' });
    await client.ready;
    fire('countly:XT_C:deviceId', JSON.stringify({ id: 'plain-key', type: 'developer-supplied' }));
    expect(client.deviceId).toBe('tab-a-user');
    fire('shop:countly:XT_C:deviceId', JSON.stringify({ id: 'namespaced-user', type: 'developer-supplied' }));
    expect(client.deviceId).toBe('namespaced-user');
  });

  it('stops listening once the client is destroyed', async () => {
    const client = build({ appKey: 'XT_D', deviceId: 'tab-a-user' });
    await client.ready;
    await client.destroy();
    fire('countly:XT_D:deviceId', JSON.stringify({ id: 'late', type: 'developer-supplied' }));
    expect(client.deviceId).toBe('tab-a-user');
  });
});
