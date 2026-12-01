import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { attribution } from '../../../src/plugins/attribution/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';
import { starRating } from '../../../src/plugins/star-rating/index.js';
import { webPush } from '../../../src/plugins/browser/web-push/index.js';

const build = () => {
  const lines = [];
  const client = createTestClient({ requireConsent: true, logLevel: 'verbose', logger: (message, level) => lines.push([level, message]) })
    .use(events()).use(users()).use(feedback()).use(attribution()).use(metrics()).use(starRating()).use(webPush());
  return { client, lines };
};
const ignored = (lines, fn) => lines.some(([level, message]) => level === 'verbose' && message.startsWith(`${fn}, consent not given`));

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); });

describe('calls without their feature\'s consent are ignored with a log (guide § Conventions, Consent)', () => {
  it('a manual feedback widget report', async () => {
    const { client, lines } = build();
    await client.ready;
    client.feedback.reportFeedback({ _id: 'w1', type: 'rating' }, null, { rating: 5 });
    expect(ignored(lines, 'reportFeedbackWidgetManually')).toBe(true);
  });

  it('a direct attribution', async () => {
    const { client, lines } = build();
    await client.ready;
    client.attribution.recordDirectAttribution({ campaign_id: 'c1' });
    expect(ignored(lines, 'recordDirectAttribution')).toBe(true);
  });

  it('user profile changes, which are not kept for later', async () => {
    const { client, lines } = build();
    await client.ready;
    client.users.inc('score');
    client.users.set({ name: 'Ann' });
    expect(ignored(lines, 'increment')).toBe(true);
    expect(ignored(lines, 'setProperties')).toBe(true);
    client.giveConsent('users');
    await client.users.save();
    expect(client.snapshotQueues().rq.filter((r) => r.payload.user_details)).toEqual([]);
  });

  it('a manual metrics request', async () => {
    const { client, lines } = build();
    await client.ready;
    client.metrics.record();
    expect(ignored(lines, 'recordMetrics')).toBe(true);
  });

  it('a rating widget result', async () => {
    const { client, lines } = build();
    await client.ready;
    client.starRating.recordRating({ widget_id: 'w1', rating: 3 });
    expect(ignored(lines, 'recordRatingWidgetWithID')).toBe(true);
  });

  it('a push notification tap', async () => {
    const { client, lines } = build();
    await client.ready;
    client.webPush.recordAction('598e7e0f4d8c000001000001', 0);
    expect(ignored(lines, 'record_push_action')).toBe(true);
  });
});
