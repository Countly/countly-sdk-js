import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { browserTransport } from '../../../src/adapters/browser/transport.js';
import { events } from '../../../src/plugins/events/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const withLogs = (cfg = {}) => {
  const logs = [];
  const transport = fakeTransport({ alwaysOk: true });
  const client = createTestClient({ transport, logger: (msg, level) => logs.push([level, msg]), ...cfg }).use(events());
  return { client, logs, transport };
};

describe('initialization (guide § Integration, Initialization)', () => {
  for (const [what, cfg] of [
    ['a server URL that is not http or https', { url: 'ftp://files.example.com' }],
    ['a missing server URL', { url: undefined }],
    ['an empty app key', { appKey: '' }],
    ['the placeholder app key YOUR_APP_KEY', { appKey: 'YOUR_APP_KEY' }],
  ]) {
    it(`${what} stops the SDK with an error; later calls are ignored with a warning`, async () => {
      const { client, logs, transport } = withLogs({ ...cfg, logLevel: 'verbose' });
      expect(logs.some(([l]) => l === 'error')).toBe(true);
      await client.ready;
      client.events.track({ key: 'ignored' });
      await client.flush();
      await vi.advanceTimersByTimeAsync(10);
      expect(transport.sent).toEqual([]);
      expect(logs.some(([l, m]) => l === 'warn' && /did not start/.test(m))).toBe(true);
    });
  }

  it('removes trailing slashes from the server URL with a warning', async () => {
    const { client, logs } = withLogs({ url: 'https://test.count.ly///' });
    await client.ready;
    expect(client.config.url).toBe('https://test.count.ly');
    expect(logs.some(([l, m]) => l === 'warn' && /trailing/.test(m))).toBe(true);
  });

  it('the default minimum log level is debug: verbose lines are left out', async () => {
    const { client, logs } = withLogs({ requireConsent: true });
    await client.ready;
    client.events.track({ key: 'no-consent' });
    expect(logs.some(([l]) => l === 'verbose')).toBe(false);
    expect(logs.some(([l]) => l === 'debug' || l === 'info')).toBe(true);
  });
});

describe('requests (guide § Making Requests, Using GET or POST)', () => {
  it('every request is sent as POST, queued or immediate, also with forcePost off', async () => {
    const { client, transport } = withLogs({ disableSBSUpdates: false, forcePost: false });
    client.use(remoteConfig());
    await client.ready;
    client.events.track({ key: 'small' });
    await client.flush();
    await client.remoteConfig.fetch();
    await vi.advanceTimersByTimeAsync(10);
    expect(transport.sent.length).toBeGreaterThanOrEqual(3);
    expect(transport.sent.map((r) => r.method)).toEqual(transport.sent.map(() => 'POST'));
  });

  it('immediate requests use the request timeout too', async () => {
    const { client, transport } = withLogs({ requestTimeoutMs: 12_000 });
    client.use(remoteConfig());
    await client.ready;
    await client.remoteConfig.fetch();
    const rc = transport.sent.find((r) => r.payload.method === 'rc');
    expect(rc.timeoutMs).toBe(12_000);
  });

  it('custom headers are copied at init: changing the object later has no effect', async () => {
    const headers = { Authorization: 'Bearer first' };
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => '{"result":"Success"}' }));
    vi.stubGlobal('fetch', fetchMock);
    const transport = browserTransport({ headers, useSendBeacon: false });
    headers.Authorization = 'Bearer changed';
    await transport.send({ url: 'https://test.count.ly/i', method: 'POST', payload: { a: 1 } });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer first');
    vi.unstubAllGlobals();
  });
});
