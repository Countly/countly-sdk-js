import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { apm } from '../../../src/plugins/apm/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('APM stz anchoring + name/apm_metrics truncation', () => {
  it('anchors envelope timestamp/hour/dow to the trace stz, not the send clock', async () => {
    const client = createTestClient().use(apm());
    await client.flush();

    const STZ = 1_700_000_000_000;
    const ETZ = 1_700_000_001_330;
    client.apm.recordNetworkTrace({
      name: '/api/x',
      statusCode: 200,
      payloadSize: 70,
      responsePayloadSize: 120,
      startedAt: STZ,
      endedAt:   ETZ,
    });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);

    const d = new Date(STZ);
    // Envelope time fields must derive from stz, NOT the frozen 1716800000000 clock.
    expect(sent[0].payload.timestamp).toBe(STZ);
    expect(sent[0].payload.hour).toBe(d.getHours());
    expect(sent[0].payload.dow).toBe(d.getDay());
    // tz is unchanged (legacy only overrode timestamp/hour/dow).
    expect(sent[0].payload.tz).toBe(-new Date().getTimezoneOffset());

    // The inner apm.stz/etz remain exactly as supplied.
    expect(sent[0].payload.apm.stz).toBe(STZ);
    expect(sent[0].payload.apm.etz).toBe(ETZ);
  });

  it('truncates trace name to lkl', async () => {
    const client = createTestClient({ behaviorSettings: { c: { lkl: 5 } } }).use(apm());
    await client.flush();

    client.apm.recordCustomTrace({ name: 'abcdefghij', durationMs: 100, success: true });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.apm.name).toBe('abcde');
  });

  it('truncates apm_metrics keys to lkl and string values to lvs, leaving numeric values untouched', async () => {
    // lkl: 8 keeps the built-in keys `duration` (8) and `success` (7) intact
    // while still truncating the longer user key below; lvs: 3 truncates the
    // string value. (lkl: 4 would truncate the built-in `duration` key to
    // `dura`, so 8 is the smallest limit that exercises user-key truncation
    // without mangling the protocol metric keys.)
    const client = createTestClient({ behaviorSettings: { c: { lkl: 8, lvs: 3 } } }).use(apm());
    await client.flush();

    client.apm.recordCustomTrace({
      name: 'op',
      durationMs: 1234,
      success: true,
      payload: { longkeyname: 'longvalue', n: 99999 },
    });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const metrics = sent[0].payload.apm.apm_metrics;
    // key 'longkeyname' (>8) truncated to 'longkeyn'; string value 'longvalue' (>3) -> 'lon'
    expect(metrics).toHaveProperty('longkeyn', 'lon');
    expect(metrics).not.toHaveProperty('longkeyname');
    // numeric values are NOT stringified/truncated (key 'n' is within lkl=8)
    expect(metrics.n).toBe(99999);
    // built-in numeric metric `duration` survives as a number under its full key
    expect(metrics.duration).toBe(1234);
  });
});
