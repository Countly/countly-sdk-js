import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests, fakeTransport } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { starRating } from '../../../src/plugins/star-rating/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('star-rating plugin', () => {
  it('recordRating({ widget_id, rating, comment }) emits a [CLY]_star_rating event with rating + comment in segmentation', async () => {
    const client = createTestClient().use(events()).use(feedback()).use(starRating());
    await client.flush();

    client.starRating.recordRating({ widget_id: 'W1', rating: 5, comment: 'good' });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({
      key:   '[CLY]_star_rating',
      count: 1,
      segmentation: {
        widget_id: 'W1',
        rating:    5,
        comment:   'good',
      },
    });
  });

  it('drops recordRating() when widget_id is missing', async () => {
    const client = createTestClient().use(events()).use(feedback()).use(starRating());
    await client.flush();
    client.starRating.recordRating({ rating: 4 });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('ignores a rating outside 1 to 5 or not a whole number, with a warning, and never moves it into the range (guide § Legacy Features)', async () => {
    const logs = [];
    const client = createTestClient({ logger: (msg, level) => logs.push([level, msg]) }).use(events()).use(feedback()).use(starRating());
    await client.flush();
    for (const rating of [9, 0, 4.6, '4', NaN]) client.starRating.recordRating({ widget_id: 'W2', rating });
    client.starRating.recordRating({ widget_id: 'W3', rating: 3 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent.flatMap((r) => r.payload.events).map((e) => [e.segmentation.widget_id, e.segmentation.rating])).toEqual([['W3', 3]]);
    expect(logs.filter(([level, msg]) => level === 'warn' && /rating/.test(msg))).toHaveLength(5);
  });

  it('without `feedback` plugin: install warns and every method is a no-op (does not throw)', async () => {
    const logs = [];
    const client = createTestClient({ logger: (message, level) => logs.push([level, message]) });
    client.use(starRating());
    await client.flush();

    // Core client logged the missing-requires warning at install time.
    expect(logs.some(([lvl, msg]) => lvl === 'warn' && /star-rating.*feedback/.test(msg))).toBe(true);

    // Every method must be safe to call.
    expect(() => client.starRating.show()).not.toThrow();
    expect(() => client.starRating.hide()).not.toThrow();
    expect(() => client.starRating.recordRating({ rating: 4 })).not.toThrow();
    await client.flush();

    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('skips recordRating() when star-rating consent has been removed', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['star-rating'] }).use(events()).use(feedback()).use(starRating()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    await client.removeConsent('star-rating');
    client.starRating.recordRating({ rating: 3 });
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('skips recordRating() when global tracking is disabled', async () => {
    const client = createTestClient({ behaviorSettings: { c: { tracking: false } } })
      .use(events()).use(feedback()).use(starRating());
    await client.flush();
    client.starRating.recordRating({ rating: 4 });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });
});

describe('older rating widget page URL', () => {
  it('passes the values unchanged, whatever characters they hold, and uses the current server URL', async () => {
    const deviceId = 'john+test@mail.com&x#y 100%';
    const transport = fakeTransport({ responses: [{ status: 200, body: { _id: 'w1' } }] });
    const client = createTestClient({ transport, deviceId }).use(events()).use(feedback()).use(starRating());
    await client.ready;
    client.changeServerUrl('https://moved.count.ly');
    client.starRating.presentRatingWidgetWithID('w1');
    await vi.advanceTimersByTimeAsync(10);
    const iframe = document.getElementById('countly-feedback-iframe');
    const url = new URL(iframe.src);
    expect(url.origin).toBe('https://moved.count.ly');
    expect(url.searchParams.get('device_id')).toBe(deviceId);
    expect(url.searchParams.get('widget_id')).toBe('w1');
    document.body.innerHTML = '';
  });
});
