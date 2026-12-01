import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClient } from '../../../src/core/client.js';
import { memoryStorage } from '../../../src/testing/index.js';
import { browserTransport } from '../../../src/adapters/browser/transport.js';
import { edgeTransport } from '../../../src/adapters/edge/transport.js';

const okResponse = () => ({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
const headersOf = (call) => {
  const h = call[1].headers;
  if (!h) return {};
  return typeof h.get === 'function' ? Object.fromEntries(h.entries()) : { ...h };
};
const build = (transport, extra = {}) => createClient({
  appKey: 'HEADERS_KEY', url: 'https://test.count.ly', storage: memoryStorage(), transport,
  disableHeartbeat: true, disableSBSUpdates: true, disableHealthCheck: true, ...extra,
});

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn(async () => okResponse());
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('custom request headers (guide § Init Configuration, addCustomNetworkRequestHeaders)', () => {
  it('headers added while the SDK runs go with the following requests', async () => {
    const client = build(browserTransport({ headers: { 'X-Start': '1' } }));
    await client.ready;
    client.addCustomNetworkRequestHeaders({ Authorization: 'Bearer new' });
    client.addDirectRequest({ probe: 1 });
    await client._drainQueueOnce();
    const headers = headersOf(fetchMock.mock.calls.at(-1));
    expect(headers['X-Start']).toBe('1');
    expect(headers.Authorization).toBe('Bearer new');
  });

  it('values that are not text are left out with a warning, and no header value is logged', async () => {
    const lines = [];
    const client = build(browserTransport(), { logger: (message, level) => lines.push([level, message]) });
    await client.ready;
    client.addCustomNetworkRequestHeaders({ 'X-Token': 'secret-value', 'X-Bad': 5 });
    client.addDirectRequest({ probe: 1 });
    await client._drainQueueOnce();
    const headers = headersOf(fetchMock.mock.calls.at(-1));
    expect(headers['X-Token']).toBe('secret-value');
    expect(headers['X-Bad']).toBeUndefined();
    expect(lines.some(([level, message]) => level === 'warn' && /X-Bad/.test(message))).toBe(true);
    expect(lines.some(([, message]) => /secret-value/.test(message))).toBe(false);
  });

  it('the edge transport copies the header map when it is created', async () => {
    const headers = { 'X-Start': '1' };
    const transport = edgeTransport({ headers });
    headers['X-Later'] = '2';
    await transport.send({ url: 'https://test.count.ly/i', method: 'POST', payload: { a: 1 } });
    const sent = headersOf(fetchMock.mock.calls.at(-1));
    expect(sent['X-Start']).toBe('1');
    expect(sent['X-Later']).toBeUndefined();
  });

  it('a profile picture upload carries the custom headers too', async () => {
    const transport = browserTransport({ headers: { 'X-Start': '1' } });
    await transport.send({
      url: 'https://test.count.ly/i', method: 'POST', payload: { user_details: '{}' },
      upload: { base64: 'aGVsbG8=', name: 'a.png', type: 'image/png', field: 'user_details[picture]' },
    });
    expect(headersOf(fetchMock.mock.calls.at(-1))['X-Start']).toBe('1');
  });
});
