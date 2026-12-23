import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { abTesting } from '../../../src/plugins/ab-testing/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { starRating } from '../../../src/plugins/star-rating/index.js';
import { content } from '../../../src/plugins/browser/content/index.js';
import { optOut } from '../../../src/legacy/opt-out.js';

const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.useRealTimers());

describe('remote-config on the shared direct sender', () => {
  it('refuses to fetch while opted out', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport }).use(optOut()).use(remoteConfig());
    await client.ready;
    client.optOut();
    await expect(client.remoteConfig.fetch()).resolves.toEqual({});
    const [requestResult, error] = await new Promise((resolve) => client.remoteConfig.fetch({}, (...args) => resolve(args)));
    expect(requestResult).toBe('Error');
    expect(error).toMatch(/blocked by opt-out gate/);
    expect(transport.sent).toHaveLength(0);
  });
});

describe('ab-testing enrol is gated like its siblings', () => {
  const build = (extra = {}) => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, ...extra }).use(optOut()).use(remoteConfig()).use(abTesting());
    return { client, transport };
  };

  it('does not enrol without remote-config consent', async () => {
    const { client, transport } = build({ requireConsent: true });
    await client.ready;
    await client.abTesting.enrollIntoABTestsForKeys(['k']);
    expect(transport.sent).toHaveLength(0);
  });

  it('does not enrol in temporary-id mode', async () => {
    const { client, transport } = build({ offlineMode: true });
    await client.ready;
    await client.abTesting.enrollIntoABTestsForKeys(['k']);
    expect(transport.sent).toHaveLength(0);
  });

  it('does not enrol while opted out', async () => {
    const { client, transport } = build();
    await client.ready;
    client.optOut();
    await client.abTesting.enrollIntoABTestsForKeys(['k']);
    await client.abTesting.exitABTestsForKeys(['k']);
    expect(transport.sent).toHaveLength(0);
  });

  it('records no enrollment while the server tracking switch is off', async () => {
    const { client, transport } = build({ behaviorSettings: { c: { tracking: false } } });
    await client.ready;
    client.abTesting.enrollIntoABTestsForKeys(['k']);
    await client.flush();
    expect(transport.sent.filter((r) => r.payload.method === 'ab')).toHaveLength(0);
    expect(client.snapshotQueues().rq).toHaveLength(0);
  });
});

describe('feedback on the shared direct sender', () => {
  it('refuses widget calls while opted out', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport }).use(optOut()).use(feedback());
    await client.ready;
    client.optOut();
    await expect(client.feedback.getWidgets()).resolves.toEqual([]);
    await expect(client.feedback.getWidgetData({ _id: 'w', type: 'nps' })).resolves.toBeNull();
    const [data, error] = await new Promise((resolve) => client.feedback.getWidgetData({ _id: 'w', type: 'nps' }, (...args) => resolve(args)));
    expect(data).toBeNull();
    expect(error).toMatch(/blocked by opt-out gate/);
    expect(transport.sent).toHaveLength(0);
  });
});

describe('star-rating on the shared direct sender', () => {
  it('follows changeServerUrl instead of the install-time url', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport }).use(feedback()).use(starRating());
    await client.ready;
    client.changeServerUrl('https://moved.count.ly');
    client.starRating.presentRatingWidgetWithID('widget-1');
    await settle();
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].url).toBe('https://moved.count.ly/o/feedback/widget');
    expect(transport.sent[0].functionName).toBe('presentRatingWidgetWithID,');
  });

  it('does not fetch widget lists in temporary-id mode or while opted out', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const offline = createTestClient({ transport, offlineMode: true }).use(feedback()).use(starRating());
    await offline.ready;
    offline.starRating.initializeRatingWidgets(['a']);
    await settle();
    expect(transport.sent).toHaveLength(0);
    const online = createTestClient({ transport }).use(optOut()).use(feedback()).use(starRating());
    await online.ready;
    online.optOut();
    online.starRating.initializeRatingWidgets(['a']);
    await settle();
    expect(transport.sent).toHaveLength(0);
  });
});

describe('content on the shared direct sender', () => {
  const contentRequests = (transport) => transport.sent.filter(r => typeof r.url === 'string' && r.url.includes('/o/sdk/content'));

  it('follows changeServerUrl for the content endpoint', async () => {
    vi.useFakeTimers();
    const transport = fakeTransport({ responses: [{ status: 200, body: {} }] });
    const client = createTestClient({ transport }).use(content());
    await client.ready;
    client.changeServerUrl('https://moved.count.ly');
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    expect(contentRequests(transport)[0]?.url).toBe('https://moved.count.ly/o/sdk/content');
    client.content.exitContentZone();
  });

  it('sends no content request while opted out or in temporary-id mode', async () => {
    vi.useFakeTimers();
    const transport = fakeTransport({ alwaysOk: true });
    const optedOut = createTestClient({ transport }).use(optOut()).use(content());
    await optedOut.ready;
    optedOut.optOut();
    optedOut.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    optedOut.content.exitContentZone();
    const offline = createTestClient({ transport, offlineMode: true }).use(content());
    await offline.ready;
    offline.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    offline.content.exitContentZone();
    expect(contentRequests(transport)).toHaveLength(0);
  });
});
