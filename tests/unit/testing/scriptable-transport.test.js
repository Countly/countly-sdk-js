import { describe, it, expect } from 'vitest';
import { scriptableTransport } from '../../../src/testing/scriptable-transport.js';
import { inspectRequests } from '../../../src/testing/inspect-requests.js';

describe('scriptableTransport', () => {
  it('defaults to ok 200 with Success body and durationMs 0', async () => {
    const t = scriptableTransport();
    const r = await t.send({ url: '/i', method: 'POST', payload: { x: 1 } });
    expect(r).toMatchObject({ ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 });
  });

  it('reports the configured durationMs WITHOUT sleeping', async () => {
    const t = scriptableTransport({ durationMs: 11000 });
    const start = Date.now();
    const r = await t.send({ url: '/i', method: 'POST', payload: {} });
    expect(r.durationMs).toBe(11000);
    // no real delay — the whole send resolves effectively instantly
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('setDurationMs changes the reported duration for subsequent sends', async () => {
    const t = scriptableTransport();
    t.setDurationMs(2000);
    expect((await t.send({ url: '/i', method: 'POST', payload: {} })).durationMs).toBe(2000);
    t.setDurationMs(0);
    expect((await t.send({ url: '/i', method: 'POST', payload: {} })).durationMs).toBe(0);
  });

  it("setMode('timeout') fails the send with an AbortError (retain path)", async () => {
    const t = scriptableTransport();
    t.setMode('timeout');
    const r = await t.send({ url: '/i', method: 'POST', payload: {} });
    expect(r).toMatchObject({ ok: false, status: 0 });
    expect(r.error.name).toBe('AbortError');
  });

  it("setMode('fail') fails the send with a network error (retain path)", async () => {
    const t = scriptableTransport({ mode: 'fail' });
    const r = await t.send({ url: '/i', method: 'POST', payload: {} });
    expect(r).toMatchObject({ ok: false, status: 0 });
    expect(r.error.name).toBe('NetworkError');
  });

  it('records sent requests in order and is inspectRequests-compatible', async () => {
    const t = scriptableTransport();
    await t.send({ url: '/i', method: 'POST', payload: { i: 1 } });
    await t.send({ url: '/o/sdk', method: 'POST', payload: { method: 'sc' } });
    expect(t.sent.map(r => r.payload.i ?? r.payload.method)).toEqual([1, 'sc']);
    expect(inspectRequests(t).sent).toHaveLength(2);
  });
});
