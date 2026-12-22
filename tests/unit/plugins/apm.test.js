import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { apm } from '../../../src/plugins/apm/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('apm plugin', () => {
  it('recordCustomTrace emits /i with apm: { type, name, stz, etz, apm_metrics }', async () => {
    const client = createTestClient().use(apm());
    await client.flush();

    client.apm.recordCustomTrace({ name: 'fetch_data', durationMs: 123, success: true });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://test.count.ly/i');
    // The apm object also carries inner timestamp/hour/dow (reference parity).
    // Assert the core fields as a subset.
    expect(sent[0].payload.apm).toMatchObject({
      type: 'device',
      name: 'fetch_data',
      stz:  1716800000000 - 123,
      etz:  1716800000000,
      timestamp: 1716800000000 - 123,
    });
    expect(sent[0].payload.apm.apm_metrics).toEqual({ duration: 123, success: true });
  });

  it('skips recordCustomTrace when apm consent has been removed', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['apm'] }).use(apm()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    await client.removeConsent('apm');
    client.apm.recordCustomTrace({ name: 'op', durationMs: 50 });
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('skips recordCustomTrace when global tracking is disabled', async () => {
    const client = createTestClient({ behaviorSettings: { c: { tracking: false } } }).use(apm());
    await client.flush();
    client.apm.recordCustomTrace({ name: 'op', durationMs: 50 });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  // I13: explicit stz/etz must override the Date.now()-derived defaults; the
  // call must validate stz <= etz and drop otherwise.
  it('honors explicit stz/etz when supplied', async () => {
    const client = createTestClient().use(apm());
    await client.flush();
    client.apm.recordCustomTrace({
      name: 'replay', durationMs: 1000,
      stz: 1_700_000_000_000,
      etz: 1_700_000_001_000,
    });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.apm.stz).toBe(1_700_000_000_000);
    expect(sent[0].payload.apm.etz).toBe(1_700_000_001_000);
  });

  it('drops the trace when stz > etz', async () => {
    const client = createTestClient().use(apm());
    await client.flush();
    client.apm.recordCustomTrace({
      name: 'inverted', durationMs: 100,
      stz: 2_000, etz: 1_000,
    });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('no-ops when name or durationMs is missing/invalid', async () => {
    const client = createTestClient().use(apm());
    await client.flush();

    client.apm.recordCustomTrace({ durationMs: 50 });               // missing name
    client.apm.recordCustomTrace({ name: '', durationMs: 50 });     // empty name
    client.apm.recordCustomTrace({ name: 'op' });                   // missing durationMs
    client.apm.recordCustomTrace({ name: 'op', durationMs: 'oops' }); // invalid duration
    await client.flush();

    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  // v2 surface — startTrace/endTrace/cancelTrace
  it('startTrace + endTrace emits a device trace with computed duration', async () => {
    const client = createTestClient().use(apm());
    await client.flush();

    const traceId = client.apm.startTrace({ name: 'init' });
    expect(typeof traceId).toBe('string');
    vi.advanceTimersByTime(250);
    client.apm.endTrace(traceId, { payload: { extra: 1 } });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.apm).toMatchObject({
      type: 'device',
      name: 'init',
      // No fabricated `success`: endTrace was called without one,
      // so apm_metrics carries only the measured duration + caller payload.
      apm_metrics: { duration: 250, extra: 1 },
    });
    expect('success' in sent[0].payload.apm.apm_metrics).toBe(false);
  });

  it('cancelTrace drops a started trace without emitting', async () => {
    const client = createTestClient().use(apm());
    await client.flush();
    const traceId = client.apm.startTrace({ name: 'drop' });
    client.apm.cancelTrace(traceId);
    // endTrace on a cancelled id is a warned no-op
    client.apm.endTrace(traceId);
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('recordNetworkTrace emits a network trace with response_time/response_code', async () => {
    const client = createTestClient().use(apm());
    await client.flush();

    client.apm.recordNetworkTrace({
      name: '/api/x',
      statusCode: 200,
      payloadSize: 70,
      responsePayloadSize: 120,
      startedAt: 1_700_000_000_000,
      endedAt:   1_700_000_001_330,
    });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.apm).toMatchObject({
      type: 'network',
      name: '/api/x',
      stz: 1_700_000_000_000,
      etz: 1_700_000_001_330,
      apm_metrics: {
        response_time: 1330,
        response_code: 200,
        request_payload_size: 70,
        response_payload_size: 120,
      },
    });
  });

  it('recordNetworkTrace validates statusCode and sizes', async () => {
    const client = createTestClient().use(apm());
    await client.flush();
    // missing name
    client.apm.recordNetworkTrace({ statusCode: 200, payloadSize: 0, startedAt: 0, endedAt: 1 });
    // non-integer statusCode
    client.apm.recordNetworkTrace({ name: 'n', statusCode: 1.5, payloadSize: 0, startedAt: 0, endedAt: 1 });
    // negative payloadSize
    client.apm.recordNetworkTrace({ name: 'n', statusCode: 200, payloadSize: -1, startedAt: 0, endedAt: 1 });
    // startedAt > endedAt
    client.apm.recordNetworkTrace({ name: 'n', statusCode: 200, payloadSize: 0, startedAt: 10, endedAt: 1 });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('startNetworkRequest + endNetworkRequest tracks duration via composite key', async () => {
    const client = createTestClient().use(apm());
    await client.flush();

    client.apm.startNetworkRequest('/api/y', 'req-1');
    vi.advanceTimersByTime(500);
    client.apm.endNetworkRequest('req-1', { statusCode: 201, payloadSize: 10, responsePayloadSize: 20 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.apm).toMatchObject({
      type: 'network',
      name: '/api/y',
      apm_metrics: {
        response_time: 500,
        response_code: 201,
        request_payload_size: 10,
        response_payload_size: 20,
      },
    });
  });

  it('endTrace on unknown traceId is a warned no-op', async () => {
    const client = createTestClient().use(apm());
    await client.flush();
    client.apm.endTrace('bogus');
    client.apm.cancelTrace('bogus');
    client.apm.endNetworkRequest('bogus', { statusCode: 200, payloadSize: 0 });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('removing the consent cancels the traces and the network requests that run', async () => {
    const client = createTestClient({ requireConsent: true }).use(apm());
    await client.ready;
    client.giveConsent('apm');
    const trace = client.apm.startTrace({ name: 'checkout' });
    client.apm.startNetworkRequest('api', 'r1');
    client.removeConsent('apm');
    client.giveConsent('apm');
    client.apm.endTrace(trace);
    client.apm.endNetworkRequest('r1', { statusCode: 200, payloadSize: 1 });
    expect(client.snapshotQueues().rq.filter((request) => request.payload.apm)).toEqual([]);
    const next = client.apm.startTrace({ name: 'later' });
    client.apm.endTrace(next);
    expect(client.snapshotQueues().rq.filter((request) => request.payload.apm)).toHaveLength(1);
  });
});
