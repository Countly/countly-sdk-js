import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { browserTransport } from '../../../src/adapters/browser/transport.js';
import { edgeTransport } from '../../../src/adapters/edge/transport.js';
import { gzipRequestBody, REQUEST_COMPRESSION } from '../../../src/adapters/shared/gzip-body.js';

const T = 1716800000000;

/**
 * A transport that records every request, answers the behavior settings fetch
 * with the given answer and acts as a transport that compressed what it was
 * asked to compress.
 */
const recordingTransport = (state) => {
  const sent = [];
  return {
    sent,
    send(req) {
      sent.push(req);
      const method = req.payload && req.payload.method;
      if (method === 'sc') return Promise.resolve({ ok: true, status: 200, body: JSON.stringify(state.sbs), durationMs: 1 });
      const status = state.status ?? 200;
      const result = { ok: status >= 200 && status < 300, status, body: state.body ?? '{"result":"Success"}', durationMs: 1 };
      if (req.compress === true) result.compressed = { from: 2000, to: 500 };
      return Promise.resolve(result);
    },
  };
};

const start = async (state, cfg = {}) => {
  const transport = recordingTransport(state);
  const logs = [];
  const client = createTestClient({
    transport, disableSBSUpdates: false, enableRequestCompression: true,
    logger: (msg, level) => logs.push([level, msg]), logLevel: 'verbose', failTimeoutMs: 1000, ...cfg,
  }).use(events()).use(remoteConfig());
  await client.ready;
  await vi.advanceTimersByTimeAsync(10);
  return { client, transport, logs };
};

const sendEvent = async (client, key) => {
  client.events.track({ key });
  client.events.flush();
  await client.flush();
};
const lastEventRequest = (transport) => transport.sent.filter((r) => r.payload.events !== undefined).at(-1);

describe('request compression in the core (guide § Request Compression)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(T)); });
  afterEach(() => { vi.useRealTimers(); });

  it('is off by default: the behavior settings request has no gzip parameter and nothing is compressed', async () => {
    const { client, transport } = await start({ sbs: { v: 1, t: 1, c: {}, gzip: true } }, { enableRequestCompression: undefined });
    expect(transport.sent.find((r) => r.payload.method === 'sc').payload.gzip).toBeUndefined();
    await sendEvent(client, 'e1');
    expect(lastEventRequest(transport).compress).not.toBe(true);
  });

  it('asks with gzip=1 and compresses queued and immediate requests once the server says it reads compressed bodies', async () => {
    const { client, transport } = await start({ sbs: { v: 1, t: 1, c: {}, gzip: true } });
    expect(transport.sent.find((r) => r.payload.method === 'sc').payload.gzip).toBe(1);
    await sendEvent(client, 'e1');
    expect(lastEventRequest(transport).compress).toBe(true);
    await client.remoteConfig.fetch();
    expect(transport.sent.find((r) => r.payload.method === 'rc').compress).toBe(true);
  });

  it('does not compress when the answer has no gzip key, or another value than true', async () => {
    for (const sbs of [{ v: 1, t: 1, c: {} }, { v: 1, t: 1, c: {}, gzip: 'true' }, { v: 1, t: 1, c: { gzip: true } }]) {
      const { client, transport } = await start({ sbs });
      await sendEvent(client, 'e1');
      expect(lastEventRequest(transport).compress).not.toBe(true);
      await client.destroy();
    }
  });

  it('provided behavior settings cannot turn compression on, and without settings fetches nothing is compressed', async () => {
    const { client, transport } = await start({ sbs: { v: 1, t: 1, c: {}, gzip: true } }, { disableSBSUpdates: true, behaviorSettings: { v: 1, t: 1, c: {}, gzip: true } });
    await sendEvent(client, 'e1');
    expect(lastEventRequest(transport).compress).not.toBe(true);
  });

  it('stops compressing after a compressed request was answered without being accepted, until a settings answer allows it again', async () => {
    const state = { sbs: { v: 1, t: 1, c: {}, gzip: true }, status: 400, body: 'Bad Request' };
    const { client, transport, logs } = await start(state);
    await sendEvent(client, 'e1');
    expect(lastEventRequest(transport).compress).toBe(true);
    expect(logs.some(([l, m]) => l === 'info' && /compressed request was refused/.test(m))).toBe(true);

    state.status = 200;
    state.body = '{"result":"Success"}';
    await vi.advanceTimersByTimeAsync(1100);
    await client.flush();
    const retry = lastEventRequest(transport);
    expect(retry.compress).not.toBe(true);
    expect(client.snapshotQueues().rq).toEqual([]);

    await client._internals.behaviorSettings.fetchNow();
    await sendEvent(client, 'e2');
    expect(lastEventRequest(transport).compress).toBe(true);
  });

  it('an immediate request that is answered with something that is not JSON stops compression too', async () => {
    const state = { sbs: { v: 1, t: 1, c: {}, gzip: true }, body: '<html>proxy</html>' };
    const { client, transport } = await start(state);
    await client.remoteConfig.fetch();
    expect(transport.sent.filter((r) => r.payload.method === 'rc').at(-1).compress).toBe(true);
    await client.remoteConfig.fetch();
    expect(transport.sent.filter((r) => r.payload.method === 'rc').at(-1).compress).not.toBe(true);
  });

  it('network errors do not stop compression', async () => {
    const state = { sbs: { v: 1, t: 1, c: {}, gzip: true }, status: 0, body: '' };
    const { client, transport } = await start(state);
    await sendEvent(client, 'e1');
    expect(lastEventRequest(transport).compress).toBe(true);
    state.status = 200;
    state.body = '{"result":"Success"}';
    await vi.advanceTimersByTimeAsync(1100);
    await client.flush();
    expect(lastEventRequest(transport).compress).toBe(true);
  });

  it('keeps the answer for the server URL it came from: after changeServerUrl nothing is compressed until the new server answers', async () => {
    const state = { sbs: { v: 1, t: 1, c: {}, gzip: true } };
    const { client, transport } = await start(state);
    state.sbs = { v: 1, t: 1, c: {} };
    client.changeServerUrl('https://other.example');
    await vi.advanceTimersByTimeAsync(10);
    await sendEvent(client, 'e1');
    expect(lastEventRequest(transport).url.startsWith('https://other.example/')).toBe(true);
    expect(lastEventRequest(transport).compress).not.toBe(true);
  });
});

const gunzip = async (bytes) => {
  const stream = new DecompressionStream('gzip');
  const writer = stream.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const reader = stream.readable.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
};
const bigPayload = () => ({ app_key: 'K', device_id: 'D', events: [{ key: 'x'.repeat(1500), count: 1 }] });

describe.each([['browser', browserTransport], ['edge', edgeTransport]])('request compression in the %s transport', (name, makeTransport) => {
  let fetchSpy;
  beforeEach(() => {
    fetchSpy = vi.fn(async () => new Response('{"result":"Success"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('sends a body of at least 1,024 bytes as gzip with the marker as the only URL query', async () => {
    const transport = makeTransport({ headers: { 'X-Custom': '1' } });
    const result = await transport.send({ url: 'https://s.example/i', method: 'POST', payload: bigPayload(), compress: true });
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://s.example/i?content_encoding=gzip');
    expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(Object.keys(init.headers).map((h) => h.toLowerCase())).not.toContain('content-encoding');
    expect(init.body).toBeInstanceOf(Uint8Array);
    expect([init.body[0], init.body[1]]).toEqual([0x1f, 0x8b]);
    const plain = await gunzip(init.body);
    expect(plain).toContain('app_key=K');
    expect(plain.length).toBeGreaterThan(init.body.length);
    expect(result.compressed).toEqual({ from: new TextEncoder().encode(plain).length, to: init.body.length });
  });

  it('sends the prebuilt wire text of a salted request unchanged inside the gzip data', async () => {
    const wire = `app_key=K&device_id=D&note=${'y'.repeat(1200)}&checksum256=ABC`;
    await makeTransport().send({ url: 'https://s.example/i', method: 'POST', payload: {}, wire, compress: true });
    expect(await gunzip(fetchSpy.mock.calls[0][1].body)).toBe(wire);
  });

  it('leaves a small body, a request it was not asked to compress, a GET and a URL with a query plain', async () => {
    const transport = makeTransport();
    await transport.send({ url: 'https://s.example/i', method: 'POST', payload: { app_key: 'K' }, compress: true });
    await transport.send({ url: 'https://s.example/i', method: 'POST', payload: bigPayload() });
    await transport.send({ url: 'https://s.example/i', method: 'GET', payload: bigPayload(), compress: true });
    await transport.send({ url: 'https://s.example/i?a=1', method: 'POST', payload: bigPayload(), compress: true });
    for (const [url, init] of fetchSpy.mock.calls) {
      expect(url).not.toContain('content_encoding');
      expect(init.body === undefined || typeof init.body === 'string').toBe(true);
    }
  });

  it('keeps bodies plain where the runtime has no CompressionStream', async () => {
    vi.stubGlobal('CompressionStream', undefined);
    const result = await makeTransport().send({ url: 'https://s.example/i', method: 'POST', payload: bigPayload(), compress: true });
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://s.example/i');
    expect(typeof init.body).toBe('string');
    expect(result.compressed).toBeUndefined();
  });
});

describe('gzipRequestBody', () => {
  it('returns null outside 1,024 bytes to 1 MB, and for text that does not shrink', async () => {
    expect(await gzipRequestBody('a'.repeat(REQUEST_COMPRESSION.MIN_BYTES - 1))).toBeNull();
    expect(await gzipRequestBody('a'.repeat(REQUEST_COMPRESSION.MAX_BYTES + 1))).toBeNull();
    expect(await gzipRequestBody(42)).toBeNull();
    expect(await gzipRequestBody('a'.repeat(REQUEST_COMPRESSION.MIN_BYTES))).toBeInstanceOf(Uint8Array);
  });
});
