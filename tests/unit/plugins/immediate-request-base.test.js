import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { abTesting } from '../../../src/plugins/ab-testing/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const BASE_KEYS = ['app_key', 'device_id', 't', 'timestamp', 'hour', 'dow', 'tz', 'sdk_name', 'sdk_version', 'av', 'rr'];

describe('immediate requests carry the full base request (guide § SDK Storage and Requests, Immediate Requests)', () => {
  it('the feedback widget list request', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [] } }] });
    const client = createTestClient({ appVersion: '3.1', deviceId: 'dev-1', transport }).use(feedback());
    await client.ready;
    await client.feedback.getWidgets();
    const { payload } = transport.sent.find((r) => r.payload.method === 'feedback');
    expect(Object.keys(payload)).toEqual(expect.arrayContaining(BASE_KEYS));
    expect(payload).toMatchObject({ method: 'feedback', app_key: 'TEST_KEY', device_id: 'dev-1', t: 0, av: '3.1' });
  });

  it('the feedback widget data request', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { _id: 'w1' } }] });
    const client = createTestClient({ appVersion: '3.1', deviceId: 'dev-1', transport }).use(feedback());
    await client.ready;
    await client.feedback.getWidgetData({ _id: 'w1', type: 'nps' });
    const { payload } = transport.sent.find((r) => /\/o\/surveys\/nps\/widget$/.test(r.url));
    expect(Object.keys(payload)).toEqual(expect.arrayContaining(BASE_KEYS));
    expect(payload).toMatchObject({ widget_id: 'w1', shown: 1, app_version: '3.1', platform: 'web', device_id: 'dev-1' });
  });

  it('the A/B variants download', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: {} }] });
    const client = createTestClient({ appVersion: '3.1', deviceId: 'dev-1', transport }).use(remoteConfig()).use(abTesting());
    await client.ready;
    await client.abTesting.downloadVariantInformation();
    const { payload } = transport.sent.find((r) => r.payload.method === 'ab_fetch_variants');
    expect(Object.keys(payload)).toEqual(expect.arrayContaining(BASE_KEYS));
  });
});
