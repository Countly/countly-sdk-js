import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { browserTransport, browserStorage } from '../../../src/adapters/browser/index.js';

describe('browserStorage', () => {
  beforeEach(() => localStorage.clear());
  it('round-trips values via localStorage', async () => {
    const s = browserStorage();
    await s.set('a', '1');
    expect(await s.get('a')).toBe('1');
    expect(localStorage.getItem('a')).toBe('1');
  });
});

describe('browserTransport', () => {
  let fetchSpy;
  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"result":"Success"}', { status: 200 }));
  });
  afterEach(() => fetchSpy.mockRestore());

  it('POST sends form-urlencoded body with the correct Content-Type', async () => {
    const t = browserTransport();
    const r = await t.send({ url: 'https://t/i', method: 'POST', payload: { x: 1, events: [{ key: 'a' }] } });
    expect(fetchSpy).toHaveBeenCalledWith('https://t/i', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ 'Content-Type': 'application/x-www-form-urlencoded' }),
      // Objects are JSON-stringified before form-encoding (matches encodeParams).
      body: 'x=1&events=%5B%7B%22key%22%3A%22a%22%7D%5D',
    }));
    expect(r.ok).toBe(true);
  });

  it('GET serialises payload to query string (no Content-Type header)', async () => {
    const t = browserTransport();
    await t.send({ url: 'https://t/i', method: 'GET', payload: { a: 1, b: 'two' } });
    expect(fetchSpy.mock.calls[0][0]).toBe('https://t/i?a=1&b=two');
    const headers = fetchSpy.mock.calls[0][1].headers;
    expect(headers['Content-Type']).toBeUndefined();
  });

  it('returns ok:false on network failure', async () => {
    fetchSpy.mockRejectedValue(new TypeError('network'));
    const r = await browserTransport().send({ url: '/i', method: 'POST', payload: {} });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(0);
  });

  // A browser allows 64 KB of keepalive requests for each page, all tools of the page together.
  it('gives keepalive only to requests that leave most of that to the tools of the page', async () => {
    const t = browserTransport();
    await t.send({ url: 'https://t/i', method: 'POST', payload: { big: 'x'.repeat(16 * 1024 - 4) } });
    await t.send({ url: 'https://t/i', method: 'POST', payload: { big: 'x'.repeat(16 * 1024 - 3) } });
    expect(fetchSpy.mock.calls.map(([, init]) => init.keepalive)).toEqual([true, false]);
  });

  describe('a request that the browser refuses with keepalive', () => {
    const request = { method: 'POST', url: 'https://t/i', payload: { a: '1' }, timeoutMs: 1000 };
    const refuseWhen = (refused) => vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
      if (init.keepalive && refused()) throw new TypeError('keepalive is not possible');
      return new Response('{"result":"Success"}', { status: 200 });
    });

    it('is sent without it each time, as it did not leave the browser, also with custom headers as before Chrome 81', async () => {
      const fetchSpy = refuseWhen(() => true);
      const transport = browserTransport({ headers: { 'X-Token': 't' } });
      expect((await transport.send(request)).ok).toBe(true);
      expect((await transport.send(request)).ok).toBe(true);
      expect(fetchSpy.mock.calls.map(([, init]) => init.keepalive)).toEqual([true, false, true, false]);
    });

    it('is sent without it when the page has too many of them on their way, and the next one can have it again', async () => {
      let full = true;
      const fetchSpy = refuseWhen(() => full);
      const transport = browserTransport();
      expect((await transport.send(request)).ok).toBe(true);
      full = false;
      expect((await transport.send(request)).ok).toBe(true);
      expect(fetchSpy.mock.calls.map(([, init]) => init.keepalive)).toEqual([true, false, true]);
    });

    it('is sent without it also when another refused one is just sent again', async () => {
      const fetchSpy = refuseWhen(() => true);
      const transport = browserTransport();
      expect((await Promise.all([transport.send(request), transport.send(request), transport.send(request)])).map((r) => r.ok)).toEqual([true, true, true]);
      expect(fetchSpy.mock.calls.filter(([, init]) => !init.keepalive)).toHaveLength(3);
    });

    it('is not sent a second time when it fails later, as the server may have it', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((_, reject) => { setTimeout(() => reject(new TypeError('Failed to fetch')), 80); }));
      expect(await browserTransport().send(request)).toEqual(expect.objectContaining({ ok: false, status: 0 }));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('is not sent a second time when it ends because the page is left, and says so until the page is shown again', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        window.dispatchEvent(new Event('pagehide'));
        throw new TypeError('Failed to fetch');
      });
      const transport = browserTransport();
      expect(await transport.send(request)).toMatchObject({ ok: false, pageLeft: true });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('pageshow'));
      fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));
      expect(await transport.send(request)).not.toHaveProperty('pageLeft');
    });

    it('counts as failed when it fails without it too, and the next ones are tried once until one gets through', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
      const transport = browserTransport();
      const tries = async () => { const before = fetchSpy.mock.calls.length; const { ok } = await transport.send(request); return [ok, fetchSpy.mock.calls.length - before]; };
      expect([await tries(), await tries(), await tries()]).toEqual([[false, 2], [false, 1], [false, 1]]);
      fetchSpy.mockResolvedValueOnce(new Response('{"result":"Success"}', { status: 200 }));
      expect([await tries(), await tries()]).toEqual([[true, 1], [false, 2]]);
    });
  });

  it('keeps keepalive on small POST bodies (unload-drain survivability)', async () => {
    const t = browserTransport();
    await t.send({ url: 'https://t/i', method: 'POST', payload: { x: 1 } });
    expect(fetchSpy.mock.calls[0][1].keepalive).toBe(true);
  });

  it('beacon() drains payload as form-urlencoded via navigator.sendBeacon', () => {
    const sendBeaconSpy = vi.fn().mockReturnValue(true);
    const originalNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      value: { sendBeacon: sendBeaconSpy },
      configurable: true,
      writable: true,
    });
    try {
      const t = browserTransport();
      const result = t.beacon('https://t/i', { x: 1 });
      expect(result).toBe(true);
      expect(sendBeaconSpy).toHaveBeenCalledTimes(1);
      const blob = sendBeaconSpy.mock.calls[0][1];
      expect(blob.type).toBe('application/x-www-form-urlencoded');
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true, writable: true });
    }
  });
});
