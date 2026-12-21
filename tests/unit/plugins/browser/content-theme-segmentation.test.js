import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../../src/testing/index.js';
import { events } from '../../../../src/plugins/events/index.js';
import { feedback } from '../../../../src/plugins/feedback/index.js';
import { starRating } from '../../../../src/plugins/star-rating/index.js';
import { content } from '../../../../src/plugins/browser/content/index.js';

const GEO = { l: { x: 1, y: 2, w: 300, h: 100 }, p: { x: 3, y: 4, w: 100, h: 300 } };

const contentServer = () => ({
  sent: [],
  async send(req) {
    this.sent.push(structuredClone(req));
    if (/\/o\/sdk\/content/.test(req.url)) {
      return { ok: true, status: 200, body: JSON.stringify({ html: 'https://test.count.ly/c?cid=7#top', geo: GEO }), durationMs: 0 };
    }
    return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
  },
  destroy() {},
});

const prefers = (scheme) => vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
  matches: query === `(prefers-color-scheme: ${scheme})`,
  media: query,
  addEventListener() {},
  removeEventListener() {},
}));

const widgetUrl = () => {
  const iframe = document.querySelector('iframe#countly-surveys-iframe, iframe#countly-ratings-iframe');
  return iframe ? new URL(iframe.src) : null;
};

const queuedEvents = (client) => {
  const { rq, eq } = client.snapshotQueues();
  return [...rq.flatMap((e) => e.payload.events || []), ...eq];
};

const build = (cfg = {}, logs = []) => createTestClient({
  testMode: true,
  logger: (msg, level) => logs.push([level, msg]),
  ...cfg,
}).use(events()).use(feedback()).use(starRating()).use(content());

beforeEach(() => { document.body.innerHTML = ''; document.head.innerHTML = ''; });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('the theme content and feedback widgets are shown in', () => {
  it('follows the browser setting when the page declares none', async () => {
    prefers('dark');
    const client = build();
    await client.ready;
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    expect(widgetUrl().searchParams.get('th')).toBe('d');
  });

  it('follows the page when it declares a single color scheme', async () => {
    prefers('dark');
    document.head.innerHTML = '<meta name="color-scheme" content="light">';
    const client = build();
    await client.ready;
    client.feedback.presentWidget({ _id: 'W1', type: 'survey' });
    expect(widgetUrl().searchParams.get('th')).toBe('l');
  });

  it('uses the theme set by the app, and none when it is turned off', async () => {
    prefers('light');
    const dark = build({ contentTheme: 'dark' });
    await dark.ready;
    dark.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    expect(widgetUrl().searchParams.get('th')).toBe('d');
    document.body.innerHTML = '';

    const none = build({ contentTheme: false });
    await none.ready;
    none.feedback.presentWidget({ _id: 'W2', type: 'nps' });
    expect(widgetUrl().searchParams.has('th')).toBe(false);
  });

  it('setTheme takes dark, light, false or null and keeps the current theme for anything else, with a warning', async () => {
    prefers('light');
    const logs = [];
    const client = build({}, logs);
    await client.ready;
    client.content.setTheme('dark');
    client.content.setTheme('blue');
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    expect(widgetUrl().searchParams.get('th')).toBe('d');
    expect(logs.some(([level, msg]) => level === 'warn' && msg.startsWith('content.setTheme'))).toBe(true);
    document.body.innerHTML = '';

    client.content.setTheme(null);
    client.feedback.presentWidget({ _id: 'W2', type: 'nps' });
    expect(widgetUrl().searchParams.get('th')).toBe('l');
  });

  it('set through content is also used for the feedback widgets of the same client', async () => {
    const client = build({ contentTheme: false });
    await client.ready;
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    expect(widgetUrl().searchParams.get('th')).toBe(null);
    document.body.innerHTML = '';
    client.content.setTheme('dark');
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    expect(widgetUrl().searchParams.get('th')).toBe('d');
  });

  it('is added to the content page before its fragment, and to the older rating popup', async () => {
    vi.useFakeTimers();
    const transport = contentServer();
    const client = createTestClient({ transport, contentTheme: 'light' }).use(events()).use(feedback()).use(starRating()).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    await client.flush();
    expect(document.getElementById('cly-content-iframe').src).toBe('https://test.count.ly/c?cid=7&th=l#top');

    const rating = createTestClient({ transport: fakeTransport({ responses: [{ status: 200, body: { _id: 'w1' } }] }), contentTheme: 'dark' })
      .use(events()).use(feedback()).use(starRating());
    await rating.ready;
    rating.starRating.presentRatingWidgetWithID('w1');
    await vi.advanceTimersByTimeAsync(10);
    expect(new URL(document.getElementById('countly-feedback-iframe').src).searchParams.get('th')).toBe('d');
  });
});

describe('global content segmentation', () => {
  it('is added to manual feedback reports and ratings, where the event\'s own keys win', async () => {
    const client = build({ globalContentSegmentation: { campaign: 'spring', channel: 'web' } });
    await client.ready;
    client.feedback.reportFeedback({ _id: 'N1', type: 'nps' }, {}, { rating: 9, channel: 'kiosk' });
    client.starRating.recordRating({ widget_id: 'R1', rating: 4 });
    const [nps, rating] = queuedEvents(client);
    expect(nps.segmentation).toMatchObject({ widget_id: 'N1', rating: 9, campaign: 'spring', channel: 'kiosk' });
    expect(rating.segmentation).toMatchObject({ widget_id: 'R1', rating: 4, campaign: 'spring', channel: 'web' });
  });

  it('is passed to the feedback widget page', async () => {
    const client = build();
    await client.ready;
    client.content.setGlobalContentSegmentation({ campaign: 'spring' });
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' }, { origin_page: 'pricing' });
    expect(JSON.parse(widgetUrl().searchParams.get('custom')).sg).toEqual({ origin_page: 'pricing', campaign: 'spring' });
  });

  it('belongs to one client: another client keeps its own theme and global segmentation', async () => {
    const one = build({ appKey: 'app-one', contentTheme: false });
    const two = build({ appKey: 'app-two', contentTheme: false, globalContentSegmentation: { campaign: 'autumn' } });
    await Promise.all([one.ready, two.ready]);
    one.content.setTheme('dark');
    one.content.setGlobalContentSegmentation({ campaign: 'spring' });
    two.feedback.presentWidget({ _id: 'W2', type: 'nps' });
    const url = widgetUrl();
    expect(url.searchParams.get('th')).toBe(null);
    expect(JSON.parse(url.searchParams.get('custom')).sg).toEqual({ campaign: 'autumn' });
  });

  it('is cleared by halt', async () => {
    const client = build({ globalContentSegmentation: { campaign: 'spring' } });
    await client.ready;
    client.feedback.reportFeedback({ _id: 'N1', type: 'nps' }, {}, { rating: 9 });
    expect(queuedEvents(client)[0].segmentation.campaign).toBe('spring');
    client.halt();
    client.resume();
    client.feedback.reportFeedback({ _id: 'N2', type: 'nps' }, {}, { rating: 8 });
    const [nps] = queuedEvents(client);
    expect(nps.segmentation).toMatchObject({ widget_id: 'N2', rating: 8 });
    expect(nps.segmentation).not.toHaveProperty('campaign');
  });

  it('is added to the events content sends', async () => {
    vi.useFakeTimers();
    const transport = contentServer();
    const client = createTestClient({ transport }).use(events()).use(feedback()).use(content());
    await client.flush();
    client.content.setGlobalContentSegmentation({ campaign: 'spring' });
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    await client.flush();
    const iframe = document.getElementById('cly-content-iframe');
    window.dispatchEvent(new MessageEvent('message', {
      data: { event: [{ key: 'content_click', segmentation: { button: 'buy' } }] },
      origin: 'https://test.count.ly',
      source: iframe.contentWindow,
    }));
    const click = queuedEvents(client).find((e) => e.key === 'content_click');
    expect(click.segmentation).toEqual({ button: 'buy', campaign: 'spring' });
  });

  it('leaves out reserved keys and values that are not strings, numbers, booleans or lists of those, with a warning; null clears it', async () => {
    const logs = [];
    const client = build({}, logs);
    await client.ready;
    client.content.setGlobalContentSegmentation({ campaign_id: 'c1', answ_x: 'a', closed: 1, nested: { a: 1 }, tags: ['a', 2, { b: 1 }], plan: 'pro' });
    client.feedback.reportFeedback({ _id: 'N1', type: 'nps' }, {}, { rating: 7 });
    const first = queuedEvents(client)[0].segmentation;
    expect(first).toMatchObject({ widget_id: 'N1', rating: 7, tags: ['a', 2], plan: 'pro' });
    for (const key of ['campaign_id', 'answ_x', 'closed', 'nested']) expect(first).not.toHaveProperty(key);
    expect(logs.filter(([level, msg]) => level === 'warn' && msg.startsWith('content.setGlobalContentSegmentation'))).toHaveLength(2);

    client.content.setGlobalContentSegmentation(null);
    client.feedback.reportFeedback({ _id: 'N2', type: 'nps' }, {}, { rating: 8 });
    const second = queuedEvents(client)[1].segmentation;
    expect(second).toMatchObject({ widget_id: 'N2', rating: 8 });
    expect(second).not.toHaveProperty('plan');
  });
});
