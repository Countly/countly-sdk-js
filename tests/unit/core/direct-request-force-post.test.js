/**
 * Every request to the Countly server is a POST (guide § Making Requests),
 * the direct reads included: server-config, remote-config, A/B testing,
 * feedback, content. The legacy forcePost option no longer changes that.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { createBehaviorSettings } from '../../../src/core/behavior-settings.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { createBus } from '../../../src/core/bus.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { abTesting } from '../../../src/plugins/ab-testing/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { content } from '../../../src/plugins/browser/content/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('server_config (SBS) direct fetch honors forcePost', () => {
  const setup = (forcePost) => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: {} } }] });
    const sbs = createBehaviorSettings({
      appKey: 'K', url: 'https://t', sdkName: 'countly-sdk-javascript', sdkVersion: '26.6.0',
      deviceId: () => 'dev-1', storage: memoryStorage(), transport, bus: createBus(),
      bootstrap: undefined, disabled: false, forcePost,
    });
    return { sbs, transport };
  };

  it('forcePost:true → POST /o/sdk?method=sc', async () => {
    const { sbs, transport } = setup(true);
    await sbs.fetchNow();
    expect(transport.sent[0].method).toBe('POST');
  });

  it('forcePost:false still sends POST /o/sdk?method=sc', async () => {
    const { sbs, transport } = setup(false);
    await sbs.fetchNow();
    expect(transport.sent[0].method).toBe('POST');
  });
});

describe('remote-config direct fetch honors forcePost', () => {
  it('forcePost:true → POST', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport, forcePost: true }).use(remoteConfig());
    await client.flush();
    await client.remoteConfig.fetch();
    expect(transport.sent[0].method).toBe('POST');
  });

  it('forcePost:false still sends POST', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport, forcePost: false }).use(remoteConfig());
    await client.flush();
    await client.remoteConfig.fetch();
    expect(transport.sent[0].method).toBe('POST');
  });
});

describe('ab-testing direct variant download honors forcePost', () => {
  it('forcePost:true → POST', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: {} }] });
    const client = createTestClient({ transport, forcePost: true }).use(remoteConfig()).use(abTesting());
    await client.flush();
    await client.abTesting.downloadVariantInformation();
    expect(transport.sent[0].method).toBe('POST');
  });

  it('forcePost:false still sends POST', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: {} }] });
    const client = createTestClient({ transport, forcePost: false }).use(remoteConfig()).use(abTesting());
    await client.flush();
    await client.abTesting.downloadVariantInformation();
    expect(transport.sent[0].method).toBe('POST');
  });
});

describe('feedback direct getWidgets honors forcePost', () => {
  it('forcePost:true → POST', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [] } }] });
    const client = createTestClient({ transport, forcePost: true }).use(feedback());
    await client.flush();
    await client.feedback.getWidgets();
    expect(transport.sent[0].method).toBe('POST');
  });

  it('forcePost:false still sends POST', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [] } }] });
    const client = createTestClient({ transport, forcePost: false }).use(feedback());
    await client.flush();
    await client.feedback.getWidgets();
    expect(transport.sent[0].method).toBe('POST');
  });
});

describe('content direct sendContentRequest honors forcePost', () => {
  it('forcePost:true → POST /o/sdk/content', async () => {
    // Body lacks html/geo → sendContentRequest bails before displayContent
    // (no iframe render); the network send is still captured, which is what we assert.
    const transport = fakeTransport({ responses: [{ status: 200, body: {} }] });
    const client = createTestClient({ transport, forcePost: true }).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001); // clear the legacy 4s entry gate
    const contentReq = transport.sent.find(r => typeof r.url === 'string' && r.url.includes('/o/sdk/content'));
    expect(contentReq?.method).toBe('POST');
    client.content.exitContentZone();
  });

  it('forcePost:false still sends POST /o/sdk/content', async () => {
    // Body lacks html/geo → sendContentRequest bails before displayContent
    // (no iframe render); the network send is still captured, which is what we assert.
    const transport = fakeTransport({ responses: [{ status: 200, body: {} }] });
    const client = createTestClient({ transport, forcePost: false }).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    const contentReq = transport.sent.find(r => typeof r.url === 'string' && r.url.includes('/o/sdk/content'));
    expect(contentReq?.method).toBe('POST');
    client.content.exitContentZone();
  });
});
