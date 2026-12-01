import { describe, it, expect } from 'vitest';
import { createBehaviorSettings } from '../../../src/core/behavior-settings.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { createBus } from '../../../src/core/bus.js';
import { BusEvent } from '../../../src/core/constants.js';

const answer = (c, extra = {}) => ({ v: 2, t: 1742459739383, c, ...extra });

const setup = (overrides = {}) => {
  const storage = overrides.storage ?? memoryStorage();
  const transport = overrides.transport ?? fakeTransport({ responses: [] });
  const bus = createBus();
  const warnings = [];
  const sbs = createBehaviorSettings({
    appKey: 'K', url: 'https://t', sdkName: 'countly-sdk-javascript', sdkVersion: '26.6.0',
    deviceId: () => 'dev-1', storage, transport, bus, disabled: false,
    logger: { warn: (m) => warnings.push(m), debug: () => {}, error: () => {}, info: () => {} },
    ...overrides,
  });
  return { sbs, storage, transport, bus, warnings };
};

describe('SDK Behavior Settings layers (guide § SDK Behavior Settings)', () => {
  it('a key the developer configured uses that value until the server sends the key', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: answer({ rqs: 200 }) }] });
    const { sbs } = setup({ transport, developer: { rqs: 500, eqs: 20 } });
    expect(sbs.get('rqs')).toBe(500);
    await sbs.fetchNow();
    expect(sbs.get('rqs')).toBe(200);
    expect(sbs.get('eqs')).toBe(20);
  });

  it('each answer replaces the previous one: a key it no longer contains goes back to the developer value, then the default', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: answer({ rqs: 200, eqs: 7, tracking: false }) },
      { status: 200, body: answer({ eqs: 9 }) },
    ] });
    const { sbs } = setup({ transport, developer: { rqs: 500 } });
    await sbs.fetchNow();
    expect([sbs.get('rqs'), sbs.get('eqs'), sbs.get('tracking')]).toEqual([200, 7, false]);
    await sbs.fetchNow();
    expect([sbs.get('rqs'), sbs.get('eqs'), sbs.get('tracking')]).toEqual([500, 9, true]);
  });

  it('an answer with an empty c is valid and returns every setting to the developer value or default', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: answer({ networking: false, lkl: 10 }) },
      { status: 200, body: answer({}) },
    ] });
    const { sbs, bus } = setup({ transport });
    const changes = [];
    bus.on(BusEvent.SBS_CHANGED, (p) => changes.push(p.changed));
    await sbs.fetchNow();
    await sbs.fetchNow();
    expect(sbs.get('networking')).toBe(true);
    expect(sbs.get('lkl')).toBe(128);
    expect(changes[1]).toEqual({ networking: true, lkl: 128 });
  });

  it('provided settings stand in only while nothing is stored', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:sbs', JSON.stringify({ fetchedAt: 1, rawResponse: answer({ eqs: 5 }) }));
    const { sbs } = setup({ storage, bootstrap: answer({ rqs: 300 }) });
    expect(sbs.get('rqs')).toBe(300);
    await sbs.rehydrate();
    expect(sbs.get('rqs')).toBe(1000);
    expect(sbs.get('eqs')).toBe(5);
  });

  it('values of the wrong type or out of range are ignored with a warning, as if the key were missing', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: answer({
      rqs: 0, eqs: 'x', bom_rqp: 2, tracking: 'no', czi: 10, dort: -1, scui: 1, eb: 'not-a-list',
    }) }] });
    const { sbs, warnings } = setup({ transport, developer: { rqs: 50 } });
    await sbs.fetchNow();
    expect(sbs.get('rqs')).toBe(50);
    expect(sbs.get('eqs')).toBe(100);
    expect(sbs.get('bom_rqp')).toBe(0.5);
    expect(sbs.get('tracking')).toBe(true);
    expect(sbs.get('czi')).toBe(30);
    expect(sbs.get('dort')).toBe(0);
    expect(sbs.get('scui')).toBe(1);
    expect(sbs.get('eb')).toEqual([]);
    expect(warnings.filter((w) => /invalid/.test(w))).toHaveLength(7);
  });

  it('an answer that is not {v: number, t: number, c: object} is neither applied nor stored', async () => {
    const storage = memoryStorage();
    const transport = fakeTransport({ responses: [
      { status: 200, body: answer({ rqs: 200 }) },
      { status: 200, body: { result: 'error' } },
      { status: 200, body: { v: 2, t: 1, c: [] } },
    ] });
    const { sbs } = setup({ storage, transport });
    await sbs.fetchNow();
    await sbs.fetchNow();
    await sbs.fetchNow();
    expect(sbs.get('rqs')).toBe(200);
    expect(JSON.parse(await storage.get('countly:K:sbs')).rawResponse.c).toEqual({ rqs: 200 });
  });

  it('extra top-level keys such as lg and ct do not make an answer invalid', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: answer({ rqs: 222 }, { lg: { e: true }, ct: {} }) }] });
    const { sbs } = setup({ transport });
    await sbs.fetchNow();
    expect(sbs.get('rqs')).toBe(222);
  });

  it('an invalid developer value is ignored with a warning and the default is used', () => {
    const { sbs, warnings } = setup({ developer: { rqs: -1, lkl: 2.5 } });
    expect(sbs.get('rqs')).toBe(1000);
    expect(sbs.get('lkl')).toBe(128);
    expect(warnings.filter((w) => /invalid/.test(w))).toHaveLength(2);
  });

  it('has() tells whether the settings in effect contain a key', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: answer({ bom: true }) }] });
    const { sbs } = setup({ transport, developer: { bom: false } });
    expect(sbs.has('bom')).toBe(false);
    expect(sbs.get('bom')).toBe(false);
    await sbs.fetchNow();
    expect(sbs.has('bom')).toBe(true);
    expect(sbs.get('bom')).toBe(true);
  });
});
