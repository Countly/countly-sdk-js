import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';

const LIST = [
  { _id: 'tagged', type: 'nps', name: 'First', tg: ['promo', 'spring'] },
  { _id: 'promo', type: 'nps', name: 'Second', tg: [] },
  { _id: 'named', type: 'nps', name: 'spring', tg: [] },
  { _id: 'survey1', type: 'survey', name: 'promo', tg: [] },
];
const withList = (list = LIST, cfg = {}) => {
  const transport = fakeTransport({ responses: [{ status: 200, body: { result: list } }] });
  return createTestClient({ transport, ...cfg }).use(events()).use(feedback());
};
const shownWidgetId = () => {
  const wrapper = document.querySelector('[id^="countly-surveys-wrapper-"], [id^="countly-ratings-wrapper-"]');
  return wrapper ? wrapper.id.replace(/^countly-(surveys|ratings)-wrapper-/, '') : null;
};
const msg = (iframe, data) => new MessageEvent('message', { data, source: iframe.contentWindow });

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  window.happyDOM.settings.disableIframePageLoading = true;
});
afterEach(() => {
  vi.useRealTimers();
  window.happyDOM.settings.disableIframePageLoading = false;
});

describe('presentNPS / showNPS with nameIDorTag (guide § User Feedback)', () => {
  it('an ID match wins over a name or tag match, then a name match over a tag match', async () => {
    const client = withList();
    await client.ready;
    client.feedback.showNPS('promo');
    await vi.advanceTimersByTimeAsync(5);
    expect(shownWidgetId()).toBe('promo');
    document.body.innerHTML = '';

    const second = withList();
    await second.ready;
    second.feedback.presentNPS('spring');
    await vi.advanceTimersByTimeAsync(5);
    expect(shownWidgetId()).toBe('named');
  });

  it('a nameIDorTag that matches nothing shows nothing and reports an error', async () => {
    const client = withList();
    await client.ready;
    const onFinished = vi.fn();
    client.feedback.showNPS('missing', { onFinished });
    await vi.advanceTimersByTimeAsync(5);
    expect(shownWidgetId()).toBeNull();
    expect(onFinished).toHaveBeenCalledWith(expect.any(String));
  });

  it('without nameIDorTag the first widget of the type is shown', async () => {
    const client = withList();
    await client.ready;
    client.feedback.presentSurvey();
    await vi.advanceTimersByTimeAsync(5);
    expect(shownWidgetId()).toBe('survey1');
  });
});

describe('presentFeedbackWidget callbacks (guide § User Feedback, FeedbackCallback)', () => {
  it('onFinished(null) when the widget page has loaded, onClosed() when the widget is closed', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.ready;
    const onFinished = vi.fn();
    const onClosed = vi.fn();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' }, undefined, { onFinished, onClosed });
    const iframe = document.querySelector('iframe');
    expect(onFinished).not.toHaveBeenCalled();
    iframe.dispatchEvent(new Event('load'));
    expect(onFinished).toHaveBeenCalledWith(null);
    window.dispatchEvent(msg(iframe, { close: 1 }));
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('a widget page that has not loaded within 60 seconds is closed, with an error and no onClosed', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.ready;
    const onFinished = vi.fn();
    const onClosed = vi.fn();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' }, undefined, { onFinished, onClosed });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(document.querySelector('iframe')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(document.querySelector('iframe')).toBeNull();
    expect(onFinished).toHaveBeenCalledWith(expect.stringMatching(/60 seconds/));
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('removing the "feedback" consent closes the widget and calls onClosed()', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['feedback'] }).use(events()).use(feedback());
    await client.ready;
    const onClosed = vi.fn();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' }, undefined, { onClosed });
    client.removeConsent('feedback');
    expect(document.querySelector('iframe')).toBeNull();
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('a widget is not shown while content is on screen; onFinished gets an error', async () => {
    const client = createTestClient().use(events()).use(feedback()).use({ name: 'content', install: () => ({ _isContentShown: () => true }) });
    await client.ready;
    const onFinished = vi.fn();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' }, undefined, { onFinished });
    expect(document.querySelector('iframe')).toBeNull();
    expect(onFinished).toHaveBeenCalledWith(expect.stringMatching(/content/));
  });

  it('with disableWebView, no widget is shown and onFinished gets an error; the list still works', async () => {
    const client = withList(LIST, { disableWebView: true });
    await client.ready;
    const onFinished = vi.fn();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' }, undefined, { onFinished });
    expect(document.querySelector('iframe')).toBeNull();
    expect(onFinished).toHaveBeenCalledWith(expect.stringMatching(/web view/));
    expect((await client.feedback.getWidgets()).map((w) => w._id)).toEqual(['tagged', 'promo', 'named', 'survey1']);
  });
});

describe('the widget list (guide § User Feedback, getAvailableFeedbackWidgets)', () => {
  it('entries without an ID or with an unknown type are dropped; the guide\'s field names are added', async () => {
    const client = withList([
      { _id: 'a', type: 'nps', name: 'A', tg: ['x'], wv: '1' },
      { type: 'nps', name: 'no id' },
      { _id: 'b', type: 'poll', name: 'unknown type' },
      { _id: 'c', type: 'rating', name: 'C' },
    ]);
    await client.ready;
    const list = await client.feedback.getWidgets();
    expect(list.map((w) => [w._id, w.widgetId, w.type, w.name, w.tags, w.widgetVersion])).toEqual([
      ['a', 'a', 'nps', 'A', ['x'], '1'],
      ['c', 'c', 'rating', 'C', [], null],
    ]);
  });
});
