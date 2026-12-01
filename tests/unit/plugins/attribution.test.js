import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { attribution } from '../../../src/plugins/attribution/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('attribution plugin', () => {
  it('recordCampaign({ campaign_id, campaign_user }) emits /i with both top-level fields', async () => {
    const client = createTestClient().use(attribution());
    await client.flush();
    client.attribution.recordCampaign({ campaign_id: 'C', campaign_user: 'U' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/i',
      payload: expect.objectContaining({
        campaign_id:   'C',
        campaign_user: 'U',
      }),
    });
  });

  it('skips recordCampaign() when attribution consent has been removed', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['attribution'] }).use(attribution()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    await client.removeConsent('attribution');
    client.attribution.recordCampaign({ campaign_id: 'C', campaign_user: 'U' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('skips recordCampaign() when global tracking is disabled', async () => {
    const client = createTestClient({ behaviorSettings: { c: { tracking: false } } }).use(attribution());
    await client.flush();
    client.attribution.recordCampaign({ campaign_id: 'C', campaign_user: 'U' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('with only campaign_id supplied, payload omits campaign_user', async () => {
    const client = createTestClient().use(attribution());
    await client.flush();
    client.attribution.recordCampaign({ campaign_id: 'C' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.campaign_id).toBe('C');
    expect(sent[0].payload.campaign_user).toBeUndefined();
  });
});
