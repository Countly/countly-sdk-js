import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport, inspectRequests } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { starRating } from '../../../src/plugins/star-rating/index.js';

const WIDGET = { _id: 'w1', is_active: 'true', target_devices: { desktop: true, phone: true, tablet: true }, target_page: 'all', hide_sticker: false };
const logged = (logs, level, pattern) => logs.some((args) => args.includes(level)
  && args.some((a) => typeof a === 'string' && pattern.test(a)));

beforeEach(() => {
  vi.useFakeTimers();
  window.happyDOM.settings.disableIframePageLoading = true;
});
afterEach(() => {
  vi.useRealTimers();
  window.happyDOM.settings.disableIframePageLoading = false;
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('older rating widgets with disableWebView (guide § Init Configuration, Web View UI)', () => {
  it('presentRatingWidgetWithID, initializeRatingWidgets and enableRatingWidgets show nothing and warn', async () => {
    const logs = [];
    const transport = fakeTransport({ responses: [{ status: 200, body: WIDGET }, { status: 200, body: [WIDGET] }, { status: 200, body: [WIDGET] }] });
    const client = createTestClient({ transport, disableWebView: true, logger: (...a) => logs.push(a), logLevel: 'verbose' })
      .use(events()).use(feedback()).use(starRating());
    await client.ready;
    client.starRating.presentRatingWidgetWithID('w1');
    client.starRating.initializeRatingWidgets(['w1']);
    client.starRating.enableRatingWidgets({ popups: ['w1'] });
    await vi.advanceTimersByTimeAsync(10);
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.querySelector('.countly-feedback-sticker')).toBeNull();
    expect(transport.sent).toHaveLength(0);
    for (const name of ['presentRatingWidgetWithID', 'initializeRatingWidgets', 'enableRatingWidgets']) {
      expect(logged(logs, 'warn', new RegExp('^' + name + ', .*disableWebView'))).toBe(true);
    }
  });

  it('a rating the app records itself is still recorded', async () => {
    const client = createTestClient({ disableWebView: true }).use(events()).use(feedback()).use(starRating());
    await client.flush();
    client.starRating.recordRating({ widget_id: 'w1', rating: 4 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({ key: '[CLY]_star_rating', segmentation: { widget_id: 'w1', rating: 4 } });
  });

  it('without disableWebView the widget is shown', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: WIDGET }] });
    const client = createTestClient({ transport }).use(events()).use(feedback()).use(starRating());
    await client.ready;
    client.starRating.presentRatingWidgetWithID('w1');
    await vi.advanceTimersByTimeAsync(10);
    expect(document.getElementById('countly-feedback-iframe')).not.toBeNull();
  });
});
