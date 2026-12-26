import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { browserTransport } from '../../../src/adapters/browser/transport.js';

class FakeXHR {
  static instances = [];
  constructor() {
    this.headers = {};
    this.readyState = 0;
    this.status = 0;
    this.responseText = '';
    this.timeout = 0;
    FakeXHR.instances.push(this);
  }
  open(method, url) { this.method = method; this.url = url; this.readyState = 1; }
  setRequestHeader(k, v) { this.headers[k] = v; }
  send(body) { this.sentBody = body; FakeXHR.onSend?.(this); }
  respond(status, text) { this.status = status; this.responseText = text; this.readyState = 4; this.onload?.(); }
  fail() { this.onerror?.(new Error('network')); }
  expire() { this.ontimeout?.(); }
}

describe('browser transport falls back to XMLHttpRequest when fetch is missing or replaced', () => {
  let originalFetch; let originalXHR;
  beforeEach(() => {
    originalFetch = globalThis.fetch; originalXHR = globalThis.XMLHttpRequest;
    globalThis.fetch = undefined;
    globalThis.XMLHttpRequest = FakeXHR;
    FakeXHR.instances = []; FakeXHR.onSend = null;
  });
  afterEach(() => { globalThis.fetch = originalFetch; globalThis.XMLHttpRequest = originalXHR; });

  it('sends a GET with the query on the url and resolves with the response', async () => {
    FakeXHR.onSend = (x) => x.respond(200, '{"result":"Success"}');
    const t = browserTransport();
    const res = await t.send({ url: 'https://s.count.ly/i', method: 'GET', payload: { a: 'b c', n: 1 } });
    const xhr = FakeXHR.instances[0];
    expect(xhr.method).toBe('GET');
    expect(xhr.url).toBe('https://s.count.ly/i?a=b+c&n=1');
    expect(xhr.sentBody).toBeUndefined();
    expect(res).toMatchObject({ ok: true, status: 200, body: '{"result":"Success"}' });
    expect(typeof res.durationMs).toBe('number');
  });

  it('sends a POST as a form-urlencoded body with custom headers', async () => {
    FakeXHR.onSend = (x) => x.respond(200, '{"result":"Success"}');
    const t = browserTransport({ headers: { 'X-Custom': 'yes' } });
    await t.send({ url: 'https://s.count.ly/i', method: 'POST', payload: { a: 'b' }, wire: 'a=b&checksum256=X' });
    const xhr = FakeXHR.instances[0];
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe('https://s.count.ly/i');
    expect(xhr.sentBody).toBe('a=b&checksum256=X');
    expect(xhr.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(xhr.headers['X-Custom']).toBe('yes');
  });

  it('reports a network failure as status 0 with the error attached', async () => {
    FakeXHR.onSend = (x) => x.fail();
    const res = await browserTransport().send({ url: 'https://s.count.ly/i', method: 'POST', payload: {} });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(0);
    expect(res.error).toBeTruthy();
  });

  it('applies the request timeout and reports it like an aborted fetch', async () => {
    FakeXHR.onSend = (x) => x.expire();
    const res = await browserTransport().send({ url: 'https://s.count.ly/i', method: 'POST', payload: {}, timeoutMs: 1234 });
    expect(FakeXHR.instances[0].timeout).toBe(1234);
    expect(res.status).toBe(0);
    expect(res.error?.name).toBe('AbortError');
  });

  it('sends through the XMLHttpRequest of the browser on a page that replaced fetch, and not in a test environment that replaced both', async () => {
    const own = (name) => () => `function ${name}() { [native code] }`;
    const replaced = vi.fn(async () => new Response('{"result":"Success"}', { status: 200 }));
    const send = () => browserTransport().send({ url: 'https://s.count.ly/i', method: 'POST', payload: { a: 'b' } });
    FakeXHR.onSend = (x) => x.respond(200, '{"result":"Success"}');
    globalThis.fetch = replaced;
    globalThis.XMLHttpRequest = class extends FakeXHR { static toString() { return own('XMLHttpRequest')(); } };
    expect((await send()).ok).toBe(true);
    expect([replaced.mock.calls.length, FakeXHR.instances.length]).toEqual([0, 1]);
    // a wrapper made with bind looks native, but has no name
    globalThis.fetch = replaced.bind(null);
    await send();
    expect([replaced.mock.calls.length, FakeXHR.instances.length]).toEqual([0, 2]);
    globalThis.fetch = Object.assign((...args) => replaced(...args), { toString: own('fetch') });
    await send();
    expect([replaced.mock.calls.length, FakeXHR.instances.length], 'the fetch of the browser').toEqual([1, 2]);
    globalThis.fetch = replaced;
    globalThis.XMLHttpRequest = FakeXHR;
    await send();
    expect([replaced.mock.calls.length, FakeXHR.instances.length], 'a test environment').toEqual([2, 2]);
  });

  it('uploads multipart bodies through XMLHttpRequest as well', async () => {
    FakeXHR.onSend = (x) => x.respond(200, '{"result":"Success"}');
    const res = await browserTransport().send({
      url: 'https://s.count.ly/i', method: 'POST', payload: { user_details: '{}' },
      upload: { base64: 'iVBORw0KGgo=', name: 'a.png', type: 'image/png' },
    });
    const xhr = FakeXHR.instances[0];
    expect(xhr.sentBody).toBeInstanceOf(FormData);
    expect(xhr.headers['Content-Type']).toBeUndefined();
    expect(res.status).toBe(200);
  });
});
