import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const build = (logs = []) => createTestClient({
  testMode: true,
  appVersion: '2.1',
  logger: (msg, level) => logs.push([level, msg]),
  logLevel: 'verbose',
}).use(events()).use(feedback());

const queuedEvents = (client) => client.snapshotQueues().rq.flatMap((e) => e.payload.events || []);

describe('feedback.reportFeedback (guide: reportFeedbackWidgetManually)', () => {
  it('records an NPS score of 0', async () => {
    const client = build();
    await client.ready;
    client.feedback.reportFeedback({ _id: 'N0', type: 'nps' }, {}, { rating: 0 });
    expect(queuedEvents(client).map((e) => e.segmentation.rating)).toEqual([0]);
  });

  it('rejects NPS scores that are out of range or not whole, with a warning', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    client.feedback.reportFeedback({ _id: 'N1', type: 'nps' }, {}, { rating: 11 });
    client.feedback.reportFeedback({ _id: 'N2', type: 'nps' }, {}, { rating: 7.5 });
    client.feedback.reportFeedback({ _id: 'N3', type: 'nps' }, {}, { rating: -1 });
    client.feedback.reportFeedback({ _id: 'N4', type: 'nps' }, {}, { comment: 'no score' });
    expect(queuedEvents(client)).toHaveLength(0);
    expect(client.snapshotQueues().eq).toHaveLength(0);
    expect(logs.filter(([l, m]) => l === 'warn' && /rating must be a whole number/.test(m))).toHaveLength(4);
    expect(logs.filter(([l]) => l === 'error')).toHaveLength(0);
  });

  it('accepts ratings 1 to 5 and rejects 0, 6 and non-whole values', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    for (const rating of [0, 6, 2.5]) {
      client.feedback.reportFeedback({ _id: `R${rating}`, type: 'rating' }, {}, { rating });
    }
    client.feedback.reportFeedback({ _id: 'R4', type: 'rating' }, {}, { rating: 4 });
    expect(queuedEvents(client).map((e) => e.segmentation.rating)).toEqual([4]);
    expect(logs.filter(([l, m]) => l === 'warn' && /rating must be a whole number/.test(m))).toHaveLength(3);
    expect(logs.filter(([l]) => l === 'error')).toHaveLength(0);
  });

  it('segmentation always has widget_id, platform and app_version, and merges every result entry', async () => {
    const client = build();
    await client.ready;
    client.feedback.reportFeedback({ _id: 'W1', type: 'nps' }, {}, { rating: 8, comment: 'ok', extra: 'kept' });
    const [ev] = queuedEvents(client);
    expect(ev.key).toBe('[CLY]_nps');
    expect(ev.segmentation).toEqual({
      widget_id: 'W1', platform: 'web', app_version: '2.1', rating: 8, comment: 'ok', extra: 'kept',
    });
  });

  it('drops result entries with a null value, with a warning', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    client.feedback.reportFeedback({ _id: 'S1', type: 'survey' }, {}, { q1: 'a', q2: null });
    const [ev] = queuedEvents(client);
    expect(ev.segmentation.q1).toBe('a');
    expect('q2' in ev.segmentation).toBe(false);
    expect(logs.some(([l, m]) => l === 'warn' && /q2/.test(m))).toBe(true);
  });

  it('records without widget data, and warns when the widget data belongs to another widget', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    client.feedback.reportFeedback({ _id: 'A', type: 'survey' }, null, { q: 'x' });
    client.feedback.reportFeedback({ _id: 'B', type: 'survey' }, { _id: 'other', type: 'survey' }, { q: 'y' });
    expect(queuedEvents(client).map((e) => e.segmentation.widget_id)).toEqual(['A', 'B']);
    expect(logs.some(([l, m]) => l === 'warn' && /does not match/.test(m))).toBe(true);
  });

  it('a closed widget (null result) records closed:1', async () => {
    const client = build();
    await client.ready;
    client.feedback.reportFeedback({ _id: 'C', type: 'survey' }, {}, null);
    const [ev] = queuedEvents(client);
    expect(ev.segmentation).toMatchObject({ widget_id: 'C', closed: 1, platform: 'web' });
  });

  it('moves the event queue into a request right away', async () => {
    const client = build();
    await client.ready;
    client.events.track({ key: 'before' });
    client.feedback.reportFeedback({ _id: 'F', type: 'nps' }, {}, { rating: 5 });
    expect(client.snapshotQueues().eq).toHaveLength(0);
    expect(queuedEvents(client).map((e) => e.key)).toEqual(['before', '[CLY]_nps']);
  });
});

describe('immediate flush events recorded through recordEvent', () => {
  it('[CLY]_survey recorded with events.track is moved into a request right away', async () => {
    const client = createTestClient({ testMode: true }).use(events()).use(feedback());
    await client.ready;
    client.events.track({ key: '[CLY]_survey', segmentation: { widget_id: 'x', closed: 1 } });
    expect(client.snapshotQueues().eq).toHaveLength(0);
    expect(queuedEvents(client).map((e) => e.key)).toEqual(['[CLY]_survey']);
  });

  it('a custom event stays in the event queue', async () => {
    const client = createTestClient({ testMode: true }).use(events());
    await client.ready;
    client.events.track({ key: 'plain' });
    expect(client.snapshotQueues().eq).toHaveLength(1);
  });
});
