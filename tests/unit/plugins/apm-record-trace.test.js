import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { apm } from '../../../src/plugins/apm/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const legacyTrace = (extra = {}) => ({
  type: 'network',
  name: 'GET /api',
  stz: 1716799990000,
  etz: 1716800000000,
  apm_metrics: { response_time: 10000, response_code: 200 },
  ...extra,
});

describe('apm.recordTrace (legacy report_trace shape)', () => {
  it('sends the trace verbatim: caller type, metrics untouched, apm_attr carried, timestamp = stz', async () => {
    const client = createTestClient().use(apm());
    await client.flush();
    client.apm.recordTrace(legacyTrace({ apm_attr: { endpoint: 'orders' } }));
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.apm).toMatchObject({
      type: 'network',
      name: 'GET /api',
      stz: 1716799990000,
      etz: 1716800000000,
      apm_metrics: { response_time: 10000, response_code: 200 },
      apm_attr: { endpoint: 'orders' },
      timestamp: 1716799990000,
    });
    expect(sent[0].payload.apm.apm_metrics).not.toHaveProperty('duration');
    expect(sent[0].payload.apm).toHaveProperty('hour');
    expect(sent[0].payload.apm).toHaveProperty('dow');
  });

  it('omits apm_attr when the caller did not supply one', async () => {
    const client = createTestClient().use(apm());
    await client.flush();
    client.apm.recordTrace(legacyTrace());
    await client.flush();
    expect(inspectRequests(client.config.transport).sent[0].payload.apm).not.toHaveProperty('apm_attr');
  });

  it('drops a trace missing any of type, name, stz, etz, apm_metrics', async () => {
    const client = createTestClient().use(apm());
    await client.flush();
    for (const missing of ['type', 'name', 'stz', 'etz', 'apm_metrics']) {
      const trace = legacyTrace();
      delete trace[missing];
      client.apm.recordTrace(trace);
    }
    client.apm.recordTrace(null);
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('respects the apm consent gate', async () => {
    const client = createTestClient({ requireConsent: true }).use(apm());
    await client.flush();
    client.apm.recordTrace(legacyTrace());
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('truncates the trace name to the server key limit', async () => {
    const client = createTestClient().use(apm());
    await client.flush();
    client.apm.recordTrace(legacyTrace({ name: 'x'.repeat(200) }));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent[0].payload.apm.name).toHaveLength(128);
  });
});
