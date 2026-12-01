import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

const consentRequests = (client) => client.snapshotQueues().rq
  .filter((e) => e.payload.consent !== undefined)
  .map((e) => ({ device_id: e.payload.device_id, state: JSON.parse(e.payload.consent) }));

describe('consent (guide § User Consent)', () => {
  it('consent calls while consent is not required are ignored with a log and send nothing', async () => {
    const logs = [];
    const client = createTestClient({ testMode: true, logger: (m, l) => logs.push([l, m]), logLevel: 'verbose' }).use(events());
    await client.ready;
    client.giveConsent('events');
    client.removeConsent('sessions');
    await vi.advanceTimersByTimeAsync(1500);
    expect(consentRequests(client)).toEqual([]);
    expect(client.hasConsent('sessions')).toBe(true);
    expect(logs.some(([, m]) => /not required/.test(m))).toBe(true);
  });

  it('consent given while it was not required is not remembered when the server turns the requirement on', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { cr: true } } }] });
    const client = createTestClient({ transport, testMode: true, disableSBSUpdates: false }).use(events());
    client.giveConsent('events');
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(transport.sent.some((r) => r.payload.method === 'sc')).toBe(true);
    expect(client.hasConsent('events')).toBe(false);
  });

  it('with consent required, the full state is sent once at the end of init', async () => {
    const client = createTestClient({ testMode: true, requireConsent: true }).use(events());
    await client.ready;
    await vi.advanceTimersByTimeAsync(1500);
    const sent = consentRequests(client);
    expect(sent).toHaveLength(1);
    expect(Object.values(sent[0].state).every((v) => v === false)).toBe(true);
  });

  it('consent given in the config is part of that one request', async () => {
    const client = createTestClient({ testMode: true, requireConsent: true, consent: ['sessions'] }).use(events());
    await client.ready;
    await vi.advanceTimersByTimeAsync(1500);
    const sent = consentRequests(client);
    expect(sent).toHaveLength(1);
    expect(sent[0].state.sessions).toBe(true);
    expect(sent[0].state.events).toBe(false);
  });

  it('giving consent that is already given sends nothing', async () => {
    const client = createTestClient({ testMode: true, requireConsent: true, consent: ['events'] }).use(events());
    await client.ready;
    await vi.advanceTimersByTimeAsync(1500);
    client.giveConsent('events');
    await vi.advanceTimersByTimeAsync(1500);
    expect(consentRequests(client)).toHaveLength(1);
  });

  it('a change without merge removes consent silently; a change made just before it goes out under the old ID', async () => {
    const client = createTestClient({ testMode: true, requireConsent: true, deviceId: 'old' }).use(events());
    await client.ready;
    await vi.advanceTimersByTimeAsync(1500);
    client.giveConsent('events');
    client.changeDeviceID('new', { merge: false });
    await vi.advanceTimersByTimeAsync(1500);
    const sent = consentRequests(client);
    expect(sent.map((r) => [r.device_id, r.state.events])).toEqual([['old', false], ['old', true]]);
    expect(client.hasConsent('events')).toBe(false);
  });

  it('changing the server URL while consent is required sends the consent state again', async () => {
    const client = createTestClient({ testMode: true, requireConsent: true, consent: ['events'] }).use(events());
    await client.ready;
    await vi.advanceTimersByTimeAsync(1500);
    client.changeServerUrl('https://other.count.ly');
    await vi.advanceTimersByTimeAsync(1500);
    expect(consentRequests(client).map((r) => r.state.events)).toEqual([true, true]);
  });

  it('unknown feature names are ignored with a warning', async () => {
    const logs = [];
    const client = createTestClient({ testMode: true, requireConsent: true, logger: (m, l) => logs.push([l, m]), logLevel: 'verbose' }).use(events());
    await client.ready;
    client.giveConsent(['events', 'bogus']);
    await vi.advanceTimersByTimeAsync(1500);
    const last = consentRequests(client).at(-1).state;
    expect(last.events).toBe(true);
    expect('bogus' in last).toBe(false);
    expect(client.getConsent()).not.toContain('bogus');
    expect(logs.some(([l, m]) => l === 'warn' && /bogus/.test(m))).toBe(true);
  });

  it('the consent state lists only the features this SDK has', async () => {
    const client = createTestClient({ testMode: true, requireConsent: true }).use(events());
    await client.ready;
    await vi.advanceTimersByTimeAsync(1500);
    const names = Object.keys(consentRequests(client)[0].state);
    expect(names).not.toContain('accessory-devices');
    expect(names).toEqual(expect.arrayContaining(['sessions', 'events', 'views', 'users', 'crashes', 'location', 'metrics', 'push']));
  });
});
