import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { users } from '../../../src/plugins/users/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const build = (cfg) => {
  const logs = [];
  const client = createTestClient({ testMode: true, testModeEq: true, logger: (msg, level) => logs.push([level, msg]), ...cfg })
    .use(events()).use(views()).use(feedback()).use(crashes()).use(users());
  return { client, logs };
};
const warnings = (logs) => logs.filter(([level]) => level === 'warn').map(([, msg]) => msg);
const queuedEvents = (client) => client.snapshotQueues().eq;

describe('SDK internal limits (guide § SDK Internal Limits)', () => {
  it('a custom event is cut at record time, with warnings that name what was cut or dropped; numbers stay', async () => {
    const { client, logs } = build({ maxKeyLength: 5, maxValueSize: 4, maxSegmentationValues: 2 });
    await client.ready;
    client.events.track({ key: 'purchase', segmentation: { category: 'electronics', n: 123456789, third: 'x' } });
    const [event] = queuedEvents(client);
    expect(event.key).toBe('purch');
    expect(event.segmentation).toEqual({ categ: 'elec', n: 123456789 });
    const text = warnings(logs).join('\n');
    expect(text).toContain('purchase');
    expect(text).toContain('category');
    expect(text).toContain('third');
  });

  it('an internal event keeps its key, and only the values that the app gives for one follow the limits', async () => {
    const { client, logs } = build({ maxKeyLength: 5, maxValueSize: 4, maxSegmentationValues: 1 });
    await client.ready;
    const given = { key: '[CLY]_orientation', segmentation: { mode: 'landscape', extra: 'dropped' } };
    client.events.track(given, { recordedBySdk: true });
    expect(warnings(logs).filter((m) => /cut|dropped/.test(m))).toEqual([]);
    client.events.track(given);
    expect(queuedEvents(client).map((event) => [event.key, event.segmentation])).toEqual([
      ['[CLY]_orientation', { mode: 'landscape', extra: 'dropped' }],
      ['[CLY]_orientation', { mode: 'land' }],
    ]);
    expect(warnings(logs).filter((m) => /cut|dropped/.test(m))).toHaveLength(2);
  });

  it('a view name is cut to the key length; the SDK\'s own view keys are not cut and not counted', async () => {
    const { client, logs } = build({ maxKeyLength: 4, maxValueSize: 3, maxSegmentationValues: 1, getViewUrl: () => '/a-rather-long-page-path' });
    await client.ready;
    client.views.start('Dashboard', { plan: 'enterprise', extra: 'dropped' });
    const [view] = queuedEvents(client);
    expect(view.segmentation).toMatchObject({ name: 'Dash', plan: 'ent', visit: 1, view: '/a-rather-long-page-path', domain: location.hostname });
    expect(view.segmentation).not.toHaveProperty('extra');
    const text = warnings(logs).join('\n');
    expect(text).toContain('Dashboard');
    expect(text).toContain('extra');
  });

  it('manual feedback results are cut to the value size; the widget fields are not', async () => {
    const { client, logs } = build({ maxValueSize: 4 });
    await client.ready;
    client.feedback.reportFeedback({ _id: 'widget-0001', type: 'rating' }, null, { rating: 5, comment: 'a long comment' });
    const [event] = queuedEvents(client).length ? queuedEvents(client) : client.snapshotQueues().rq.flatMap((r) => r.payload.events || []);
    expect(event.segmentation).toMatchObject({ widget_id: 'widget-0001', comment: 'a lo', rating: 5 });
    expect(warnings(logs).join('\n')).toContain('comment');
  });

  it('crash segmentation values are cut with a warning', async () => {
    const { client, logs } = build({ maxValueSize: 4 });
    await client.ready;
    client.crashes.recordHandledException(new Error('boom'), { info: 'long value' });
    const env = client.snapshotQueues().rq.find((r) => r.payload.crash);
    expect(env.payload.crash._custom).toEqual({ info: 'long' });
    expect(warnings(logs).join('\n')).toContain('info');
  });

  it('a crash stack trace with more lines than the limit is cut with a warning', async () => {
    const { client, logs } = build({ maxStackTraceLinesPerThread: 2 });
    await client.ready;
    const error = new Error('boom');
    error.stack = 'Error: boom\n at a\n at b\n at c';
    client.crashes.recordHandledException(error);
    const env = client.snapshotQueues().rq.find((r) => r.payload.crash);
    expect(env.payload.crash._error).toBe('Error: boom\n at a');
    expect(warnings(logs).some((m) => /stack/.test(m))).toBe(true);
  });

  it('a custom user property value is cut with a warning', async () => {
    const { client, logs } = build({ maxValueSize: 4 });
    await client.ready;
    client.users.set({ custom: { note: 'a long note' } });
    client.users.save();
    const env = client.snapshotQueues().rq.find((r) => r.payload.user_details);
    expect(env.payload.user_details.custom).toEqual({ note: 'a lo' });
    expect(warnings(logs).join('\n')).toContain('note');
  });
});
