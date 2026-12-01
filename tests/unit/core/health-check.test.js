import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { createHealthCheck } from '../../../src/core/health-check.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('health-check module', () => {
  it('records errors / warnings / failed-request / backoff into the snapshot', () => {
    const hc = createHealthCheck();
    hc.recordError();
    hc.recordError();
    hc.recordWarning();
    hc.recordFailedRequest(503, 'Service Unavailable');
    hc.incrementBackoff();
    hc.incrementBackoff();
    hc.incrementBackoff();
    hc.resetConsecutiveBackoff(); // current run resets but max stays at 3
    hc.incrementBackoff();        // current run now 1, max still 3

    const snap = hc.snapshot();
    expect(snap).toEqual({
      el:   2,
      wl:   1,
      sc:   503,
      em:   'Service Unavailable',
      bom:  4,
      cbom: 3,
      fu:   {},
      lc:   { w320: 4, w321: 2 },
    });

    // em is truncated to 1000 chars
    hc.recordFailedRequest(500, 'x'.repeat(2000));
    expect(hc.snapshot().em.length).toBe(1000);

    hc.reset();
    expect(hc.snapshot()).toEqual({ el: 0, wl: 0, sc: -1, em: '', bom: 0, cbom: 0, fu: {}, lc: {} });
  });
});

describe('client.sendHealthCheck', () => {
  it('sends a DIRECT /i request with hc JSON (not queued), once per SDK lifecycle', async () => {
    const client = createTestClient({ disableHealthCheck: false });
    await client.ready;
    for (let i = 0; i < 10; i++) await Promise.resolve();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://test.count.ly/i');
    expect(sent[0].payload.app_key).toBe('TEST_KEY');
    expect(JSON.parse(sent[0].payload.hc)).toMatchObject({ el: 0, wl: 0, sc: -1, em: '', bom: 0, cbom: 0 });
    expect(client.snapshotQueues().rq).toHaveLength(0);

    await client.sendHealthCheck();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(1);
  });

  it('does NOT send a health-check when offline', async () => {
    const client = createTestClient({ disableHealthCheck: true, offlineMode: true });
    await client.ready;
    await client.sendHealthCheck();
    const hcSent = inspectRequests(client.config.transport).sent.filter(r => r.payload.hc !== undefined);
    expect(hcSent).toHaveLength(0);
  });

  it('auto-sends a DIRECT health-check on client ready when not disabled', async () => {
    const client = createTestClient({ disableHealthCheck: false });
    await client.ready;
    // The auto-send is fire-and-forget inside the ready chain; let its async
    // stamp + send settle (microtasks only — no timers involved).
    for (let i = 0; i < 5; i++) await Promise.resolve();
    const sent = inspectRequests(client.config.transport).sent;
    const hcSent = sent.filter(r => r.payload.hc !== undefined);
    expect(hcSent).toHaveLength(1);
    const parsed = JSON.parse(hcSent[0].payload.hc);
    expect(parsed).toMatchObject({ el: expect.any(Number), wl: expect.any(Number) });
  });
});
