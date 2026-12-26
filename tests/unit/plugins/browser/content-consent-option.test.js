import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { fakeTransport } from '../../../../src/testing/fake-transport.js';
import { content } from '../../../../src/plugins/browser/content/index.js';
import { optOut } from '../../../../src/legacy/opt-out.js';

const contentRequests = (transport) => transport.sent.filter(r => typeof r.url === 'string' && r.url.includes('/o/sdk/content'));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('content({ consentGated })', () => {
  it('keeps the content consent bucket gate by default', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, requireConsent: true }).use(content());
    await client.ready;
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    expect(contentRequests(transport)).toHaveLength(0);
    client.content.exitContentZone();
  });

  it('consentGated:false enters and polls without any consent, like the legacy web SDK', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, requireConsent: true }).use(content({ consentGated: false }));
    await client.ready;
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    expect(contentRequests(transport)).toHaveLength(1);
    client.content.exitContentZone();
  });

  it('consentGated:false still obeys the visitor tracking gate', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport }).use(optOut()).use(content({ consentGated: false }));
    await client.ready;
    client.optOut();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    expect(contentRequests(transport)).toHaveLength(0);
    client.content.exitContentZone();
  });
});
