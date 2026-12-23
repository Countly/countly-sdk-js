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

  // Chromium rejects keepalive requests whose body
  // exceeds ~64KiB with a TypeError, which the queue treats as a retryable network
  // failure and re-sends forever, wedging the head. Large POST bodies must omit
  // keepalive so the fetch actually completes.
  it('omits keepalive on POST bodies larger than the ~64KiB keepalive cap', async () => {
    const t = browserTransport();
    await t.send({ url: 'https://t/i', method: 'POST', payload: { big: 'x'.repeat(70000) } });
    expect(fetchSpy.mock.calls[0][1].keepalive).toBeFalsy();
  });

  describe('a request that the browser refuses with keepalive', () => {
    const request = { method: 'POST', url: 'https://t/i', payload: { a: '1' }, timeoutMs: 1000 };
    const refuseWhen = (refused) => vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
      if (init.keepalive && refused()) throw new TypeError('keepalive is not possible');
      return new Response('{"result":"Success"}', { status: 200 });
    });

    it('is sent without it; where custom headers are the reason, as before Chrome 81, the next ones go without it at once', async () => {
      const fetchSpy = refuseWhen(() => true);
      const transport = browserTransport({ headers: { 'X-Token': 't' } });
      expect((await transport.send(request)).ok).toBe(true);
      expect((await transport.send(request)).ok).toBe(true);
      expect(fetchSpy.mock.calls.map(([, init]) => init.keepalive)).toEqual([true, false, false]);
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

    it('counts as failed when it fails without it too', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
      expect(await browserTransport().send(request)).toMatchObject({ ok: false, status: 0 });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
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
