import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('client.changeServerUrl', () => {
  it('updates cfg.url so subsequent plugin requests target the new server', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { foo: 1 } },
      { status: 200, body: { foo: 2 } },
    ] });
    const client = createTestClient({ transport, url: 'https://a.count.ly' }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();
    expect(transport.sent[0].url).toBe('https://a.count.ly/o/sdk');

    client.changeServerUrl('https://b.count.ly');
    expect(client.config.url).toBe('https://b.count.ly');

    await client.remoteConfig.fetch();
    expect(transport.sent[1].url).toBe('https://b.count.ly/o/sdk');
  });

  it('ignores invalid urls with an error log and trims trailing slashes', () => {
    const errors = [];
    const client = createTestClient({
      logger: (msg, level) => { if (level === 'error') errors.push(msg); },
      logLevel: 'warn',
    });

    // Trailing slash trimmed
    client.changeServerUrl('https://x.count.ly/');
    expect(client.config.url).toBe('https://x.count.ly');

    // Invalid inputs rejected
    client.changeServerUrl('');
    client.changeServerUrl(null);
    client.changeServerUrl('not a url');
    expect(client.config.url).toBe('https://x.count.ly');
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });
});
