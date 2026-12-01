import { describe, it, expect } from 'vitest';
import { fakeTransport } from '../../../src/testing/fake-transport.js';

describe('fakeTransport', () => {
  it('defaults to ok 200 with Success body', async () => {
    const t = fakeTransport();
    const r = await t.send({ url: '/i', method: 'POST', payload: { x: 1 } });
    expect(r).toMatchObject({ ok: true, status: 200, body: '{"result":"Success"}' });
  });
  it('records sent requests in order', async () => {
    const t = fakeTransport();
    await t.send({ url: '/i', method: 'POST', payload: { i: 1 } });
    await t.send({ url: '/i', method: 'POST', payload: { i: 2 } });
    expect(t.sent.map(r => r.payload.i)).toEqual([1, 2]);
  });
  it('drains canned responses in order then falls back to alwaysOk', async () => {
    const t = fakeTransport({ responses: [{ status: 500, body: { result: 'Error' } }] });
    expect((await t.send({ url: '/i', method: 'POST', payload: {} })).status).toBe(500);
    expect((await t.send({ url: '/i', method: 'POST', payload: {} })).status).toBe(200);
  });
});
