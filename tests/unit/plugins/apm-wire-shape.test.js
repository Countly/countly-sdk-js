// APM wire-shape fixes: the SDK must not
// FABRICATE apm_metrics.success — it is included only when the caller
// provided it (recordCustomTrace({ success }) / endTrace(id, { success })).
// And the apm object regains the reference's inner timestamp/hour/dow
// (countly-sdk-js stamps timestamp = stz + hour + dow inside
// the apm JSON).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { apm } from '../../../src/plugins/apm/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const apmOf = (client) => inspectRequests(client.config.transport).sent
  .filter((r) => r.payload.apm)
  .map((r) => (typeof r.payload.apm === 'string' ? JSON.parse(r.payload.apm) : r.payload.apm));

describe('apm wire shape', () => {
  it('recordCustomTrace without success does NOT invent apm_metrics.success', async () => {
    const client = createTestClient().use(apm());
    await client.ready;
    client.apm.recordCustomTrace({ name: 'parse', durationMs: 50 });
    await client.flush();
    const [trace] = apmOf(client);
    expect(trace.apm_metrics.duration).toBe(50);
    expect('success' in trace.apm_metrics).toBe(false);
  });

  it('recordCustomTrace({ success: false }) is passed through verbatim', async () => {
    const client = createTestClient().use(apm());
    await client.ready;
    client.apm.recordCustomTrace({ name: 'parse', durationMs: 50, success: false });
    await client.flush();
    const [trace] = apmOf(client);
    expect(trace.apm_metrics.success).toBe(false);
  });

  it('the apm object carries inner timestamp=stz plus hour/dow (reference parity)', async () => {
    const client = createTestClient().use(apm());
    await client.ready;
    const stz = 1716800000000 - 50;
    client.apm.recordCustomTrace({ name: 'parse', durationMs: 50, stz, etz: 1716800000000 });
    await client.flush();
    const [trace] = apmOf(client);
    const d = new Date(stz);
    expect(trace.timestamp).toBe(stz);
    expect(trace.hour).toBe(d.getHours());
    expect(trace.dow).toBe(d.getDay());
  });

  it('endTrace only includes success when explicitly given', async () => {
    const client = createTestClient().use(apm());
    await client.ready;
    const id1 = client.apm.startTrace({ name: 'step1' });
    client.apm.endTrace(id1);
    const id2 = client.apm.startTrace({ name: 'step2' });
    client.apm.endTrace(id2, { success: true });
    await client.flush();
    const traces = apmOf(client);
    const t1 = traces.find((t) => t.name === 'step1');
    const t2 = traces.find((t) => t.name === 'step2');
    expect('success' in t1.apm_metrics).toBe(false);
    expect(t2.apm_metrics.success).toBe(true);
  });
});
