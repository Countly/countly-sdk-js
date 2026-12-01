import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

const viewEvents = (client) => client.snapshotQueues().eq.filter((e) => e.key === '[CLY]_view');

describe('two-phase consent notification (guide § User Consent, consentWillChange)', () => {
  it('removing the "views" consent records the end events of the running views first', async () => {
    const client = createTestClient({ testMode: true, testModeEq: true, requireConsent: true, consent: ['views', 'events'] }).use(events()).use(views());
    await client.ready;
    client.views.start('Checkout');
    vi.advanceTimersByTime(5000);
    client.removeConsent('views');
    const ends = viewEvents(client).filter((e) => e.dur !== undefined);
    expect(ends.map((e) => [e.segmentation.name, e.dur])).toEqual([['Checkout', 5]]);
    client.views.start('After');
    expect(viewEvents(client).some((e) => e.segmentation.name === 'After')).toBe(false);
  });

  it('the server turning the consent requirement on also records the running views first', async () => {
    const transport = {
      async send(req) {
        const body = req.payload && req.payload.method === 'sc' ? { v: 2, t: 1, c: { cr: true } } : { result: 'Success' };
        return { ok: true, status: 200, body: JSON.stringify(body), durationMs: 0 };
      },
      destroy() {},
    };
    const client = createTestClient({ testMode: true, testModeEq: true, disableSBSUpdates: false, transport }).use(events()).use(views());
    client.views.start('Home');
    vi.advanceTimersByTime(2000);
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(client.getConsent()).toEqual([]);
    const ends = viewEvents(client).filter((e) => e.dur !== undefined);
    expect(ends.map((e) => [e.segmentation.name, e.dur])).toEqual([['Home', 2]]);
  });
});
