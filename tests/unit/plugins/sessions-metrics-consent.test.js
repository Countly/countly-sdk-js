import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/**
 * The begin_session request of a manual session, given the consent config.
 * @param {Record<string, any>} consentCfg
 */
const beginSessionPayload = async (consentCfg) => {
  const client = createTestClient({ appVersion: '1.2', ...consentCfg })
    .use(metrics({ autoCollectBrowserMetrics: false, os: 'Linux' }))
    .use(sessions({ sessionCookie: false }))
    .use(events());
  await client.ready;
  client.sessions.begin();
  await vi.advanceTimersByTimeAsync(5);
  const env = client.snapshotQueues().rq.find((e) => e.payload.begin_session === 1);
  await client.destroy();
  return env && env.payload;
};

describe('begin_session metrics need the "metrics" consent (guide § Device Metrics, Consent)', () => {
  it('with only the "sessions" consent, begin_session is sent without metrics', async () => {
    const payload = await beginSessionPayload({ requireConsent: true, consent: ['sessions'] });
    expect(payload).toBeDefined();
    expect(payload.metrics).toBeUndefined();
  });

  it('with the "sessions" and "metrics" consent, begin_session carries the metrics', async () => {
    const payload = await beginSessionPayload({ requireConsent: true, consent: ['sessions', 'metrics'] });
    expect(payload.metrics).toEqual({ _os: 'Linux', _app_version: '1.2' });
  });

  it('while consent is not required, begin_session carries the metrics', async () => {
    const payload = await beginSessionPayload({});
    expect(payload.metrics).toEqual({ _os: 'Linux', _app_version: '1.2' });
  });
});
