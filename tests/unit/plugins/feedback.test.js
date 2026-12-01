import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('feedback plugin', () => {
  it('getWidgets() issues a direct /o/sdk?method=feedback request (POST by default) and resolves with the widgets array', async () => {
    const widgets = [{ _id: 'W1', type: 'nps', name: 'NPS' }, { _id: 'W2', type: 'survey', name: 'Survey' }];
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: widgets } }] });
    const client = createTestClient({ transport }).use(feedback());
    await client.flush();

    const result = await client.feedback.getWidgets();

    expect(result).toEqual(widgets.map((w) => ({ ...w, widgetId: w._id, tags: [], widgetVersion: null })));
    const sent = transport.sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/o/sdk',
      method: 'POST',   // POST-by-default: forcePost defaults to true (legacy force_post parity)
      payload: expect.objectContaining({
        method:  'feedback',
        app_key: 'TEST_KEY',
      }),
    });
  });

  it('getWidgets() sends method=feedback with the full base request', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [] } }] });
    const client = createTestClient({ appVersion: '3.1', transport }).use(feedback());
    await client.flush();
    await client.feedback.getWidgets();
    const p = transport.sent[0].payload;
    expect(p).toMatchObject({ method: 'feedback', device_id: expect.any(String), app_key: 'TEST_KEY', av: '3.1', sdk_name: expect.any(String), sdk_version: expect.any(String) });
    expect(p).not.toHaveProperty('type');
  });

  it('getWidgets() is blocked by the offline gate while offlineMode is on (sends nothing): an empty list, and the callback gets the reason', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [] } }] });
    const client = createTestClient({ transport, offlineMode: true }).use(feedback());
    await client.flush();

    await expect(client.feedback.getWidgets()).resolves.toEqual([]);
    const [widgets, error] = await new Promise((resolve) => client.feedback.getWidgets(undefined, (...args) => resolve(args)));
    expect(widgets).toEqual([]);
    expect(error).toMatch(/offline/);
    expect(transport.sent).toHaveLength(0);
  });

  // The offline gate must read the LIVE offline
  // state, not a config snapshot captured at install. Otherwise a client that
  // inits offline stays blocked forever after disableOfflineMode(), and a client
  // that enters offline at runtime keeps fetching under the temp id.
  it('getWidgets() unblocks after disableOfflineMode() (offline gate reads live state)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [] } }] });
    const client = createTestClient({ transport, offlineMode: true }).use(feedback());
    await client.flush();
    await client.disableOfflineMode('real_id');

    await expect(client.feedback.getWidgets()).resolves.toEqual([]);
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].payload.device_id).toBe('real_id');
  });

  it('getWidgets() blocks after a runtime enableOfflineMode() (offline gate reads live state)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [] } }] });
    const client = createTestClient({ transport }).use(feedback());
    await client.flush();
    client.enableOfflineMode();

    await expect(client.feedback.getWidgets()).resolves.toEqual([]);
    expect(transport.sent).toHaveLength(0);
  });

  it('reportFeedback(widget, widgetData, result) emits a [CLY]_nps event with widget_id + result in segmentation', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.flush();

    client.feedback.reportFeedback({ _id: 'W123', type: 'nps' }, { questions: [] }, { rating: 9, comment: 'good' });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({
      key:   '[CLY]_nps',
      count: 1,
      segmentation: {
        widget_id: 'W123',
        rating:    9,
        comment:   'good',
      },
    });
  });

  it('reportFeedback(widget, widgetData) for a rating widget uses the [CLY]_star_rating key', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.flush();

    client.feedback.reportFeedback({ _id: 'R7', type: 'rating' }, { questions: [] }, { rating: 5 });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({
      key:   '[CLY]_star_rating',
      count: 1,
      segmentation: { widget_id: 'R7', rating: 5 },
    });
  });

  // M21: an undefined `result` (caller invoked reportFeedback(widget, widgetData)
  // with the third arg omitted) is treated the same as explicit null —
  // "widget closed without response" with `closed: 1` on the segmentation.
  it('reportFeedback(widget, widgetData, undefined) emits closed:1 like an explicit null', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.flush();

    client.feedback.reportFeedback({ _id: 'W42', type: 'survey' }, { questions: [] });   // undefined result
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({
      key: '[CLY]_survey',
      segmentation: { widget_id: 'W42', closed: 1 },
    });
  });

  it('reportFeedback records without widgetData', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.flush();

    client.feedback.reportFeedback({ _id: 'W9', type: 'nps' }, null, { rating: 3 });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0].segmentation).toMatchObject({ widget_id: 'W9', rating: 3 });
  });

  it('getWidgets() gives an empty list and a consent error when feedback consent has been removed', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [] } }] });
    const client = createTestClient({ transport, requireConsent: true, consent: ['feedback'] }).use(feedback()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();

    await client.removeConsent('feedback');
    const [widgets, error] = await new Promise((resolve) => client.feedback.getWidgets(undefined, (...args) => resolve(args)));
    expect(widgets).toEqual([]);
    expect(error).toMatch(/consent/);
    expect(transport.sent.filter((r) => r.payload.method === 'feedback')).toHaveLength(0);
  });

  // I10: the wire must always use `av` (matching the /i convention). A legacy
  // `app_version` filter is mapped onto `av`; `app_version` itself is never
  // emitted alongside it.
  it('getWidgets() sends `av` on the wire and never `app_version`', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [] } }] });
    const client = createTestClient({ appVersion: '3.1', transport }).use(feedback());
    await client.flush();
    await client.feedback.getWidgets({ app_version: '4.2' });
    const sent = transport.sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.av).toBe('4.2');
    expect(sent[0].payload).not.toHaveProperty('app_version');
  });

  // GetWidgetData uses the LONG `app_version` key (legacy),
  // unlike getWidgets which keeps the short `av`. An earlier suite
  // pinned `av` here; this reverses that for the direct getFeedbackWidgetData
  // path only.
  it('getWidgetData() sends `app_version` with the base request, which carries `av`', async () => {
    const widgetData = { _id: 'W1', type: 'nps', questions: [] };
    const transport = fakeTransport({ responses: [{ status: 200, body: widgetData }] });
    const client = createTestClient({ appVersion: '3.1', transport }).use(feedback());
    await client.flush();
    const result = await client.feedback.getWidgetData({ _id: 'W1', type: 'nps' });
    expect(result).toEqual(widgetData);
    const sent = transport.sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.app_version).toBe('3.1');
    expect(sent[0].payload.av).toBe('3.1');
    expect(sent[0].payload.platform).toBe('web'); // — platform on the wire
  });

  // present / presentNPS/Survey/Rating / hideWidget DOM behavior is covered by
  // feedback-present.test.js (faithful present_feedback_widget port).
});
