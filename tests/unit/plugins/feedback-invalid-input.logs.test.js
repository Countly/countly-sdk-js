import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { starRating } from '../../../src/plugins/star-rating/index.js';

beforeEach(() => { document.body.innerHTML = ''; document.head.innerHTML = ''; });
afterEach(() => vi.restoreAllMocks());

const build = (logs) => createTestClient({ logger: (msg, level) => logs.push([level, msg]) }).use(events()).use(feedback()).use(starRating());
const warnings = (logs, pattern) => logs.filter(([level, msg]) => level === 'warn' && pattern.test(msg));
const errors = (logs) => logs.filter(([level]) => level === 'error');

describe('wrong parameters are warnings, not errors (guide § Logging, Log Levels; § User Feedback)', () => {
  it('presenting without a widget object logs a warning', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    client.feedback.present(null);
    expect(warnings(logs, /at least one feedback widget object/)).toHaveLength(1);
    expect(errors(logs)).toEqual([]);
  });

  it('presenting a widget of an unknown type logs a warning', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    client.feedback.presentWidget({ _id: 'w1', type: 'bogus' });
    expect(warnings(logs, /only accepts nps, rating and survey/)).toHaveLength(1);
    expect(errors(logs)).toEqual([]);
  });

  it('presenting into a missing element id logs a warning', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    client.feedback.present({ _id: 'w2', type: 'nps' }, 'no-such-id');
    expect(warnings(logs, /Provided ID not found/)).toHaveLength(1);
    expect(errors(logs)).toEqual([]);
  });

  it('presenting into a missing element class logs a warning', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    client.feedback.present({ _id: 'w3', type: 'nps' }, undefined, 'no-such-class');
    expect(warnings(logs, /Provided class not found/)).toHaveLength(1);
    expect(errors(logs)).toEqual([]);
  });

  it('a manual report whose result is not an object logs a warning and records nothing', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    client.feedback.reportFeedback({ _id: 'w1', type: 'nps' }, null, 'bad');
    expect(warnings(logs, /result must be an object or null/)).toHaveLength(1);
    expect(errors(logs)).toEqual([]);
    expect(client.snapshotQueues().rq).toEqual([]);
  });

  it('enabling the older rating widgets without an ID logs a warning', async () => {
    const logs = [];
    const client = build(logs);
    await client.ready;
    client.starRating.enableRatingWidgets({});
    expect(warnings(logs, /at least one widget id/)).toHaveLength(1);
    expect(errors(logs)).toEqual([]);
  });
});
