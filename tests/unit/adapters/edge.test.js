import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { edgeTransport, edgeStorage } from '../../../src/adapters/edge/index.js';

describe('edgeStorage', () => {
  it('round-trips values in memory (no localStorage backing)', async () => {
    const s = edgeStorage();
    await s.set('a', '1');
    expect(await s.get('a')).toBe('1');
  });

  it('returns null on missing and lists keys by prefix', async () => {
    const s = edgeStorage();
    expect(await s.get('nope')).toBe(null);
    await s.set('cly_q_1', 'x');
    await s.set('cly_q_2', 'y');
    await s.set('other', 'z');
    const keys = await s.keys('cly_q_');
    expect(keys.sort()).toEqual(['cly_q_1', 'cly_q_2']);
  });
});

describe('edgeTransport', () => {
  let fetchSpy;
  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"result":"Success"}', { status: 200 }));
  });
  afterEach(() => fetchSpy.mockRestore());

  it('POST sends form-urlencoded body with the correct Content-Type', async () => {
    const t = edgeTransport();
    const r = await t.send({ url: 'https://t/i', method: 'POST', payload: { x: 1 } });
    expect(fetchSpy).toHaveBeenCalledWith('https://t/i', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ 'Content-Type': 'application/x-www-form-urlencoded' }),
      body: 'x=1',
    }));
    expect(r.ok).toBe(true);
  });

  it('GET serialises payload to query string (no Content-Type) and returns ok:false on network failure', async () => {
    const t = edgeTransport();
    await t.send({ url: 'https://t/i', method: 'GET', payload: { a: 1, b: 'two' } });
    expect(fetchSpy.mock.calls[0][0]).toBe('https://t/i?a=1&b=two');
    expect(fetchSpy.mock.calls[0][1].headers['Content-Type']).toBeUndefined();

    fetchSpy.mockRejectedValue(new TypeError('network'));
    const r = await edgeTransport().send({ url: '/i', method: 'POST', payload: {} });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(0);
  });
});
