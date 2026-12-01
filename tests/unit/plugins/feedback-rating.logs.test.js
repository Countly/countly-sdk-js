import { describe, it, expect, vi } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { starRating } from '../../../src/plugins/star-rating/index.js';

const byModule = (sink, level, tag) => sink.mock.calls.filter(c => c[1] === level && c[4] === tag).map(c => c[0]);

describe('feedback logs [ModuleFeedback]', () => {
  it('logs getAvailableFeedbackWidgets entry at INFO', async () => {
    const sink = vi.fn();
    const client = createTestClient({ logger: sink, logLevel: 'verbose' }).use(events()).use(feedback());
    await client.feedback.getWidgets().catch(() => {});
    expect(byModule(sink, 'info', 'ModuleFeedback').some(m => /^getAvailableFeedbackWidgets, fetching/.test(m))).toBe(true);
  });

  it('logs a failed answer (not valid JSON) at DEBUG, like any failed request', async () => {
    const sink = vi.fn();
    const transport = { send: async () => ({ ok: true, status: 200, body: 'not-json<<', durationMs: 0 }) };
    const client = createTestClient({ logger: sink, logLevel: 'verbose', transport }).use(events()).use(feedback());
    await client.feedback.getWidgets().catch(() => {});
    expect(byModule(sink, 'debug', 'ModuleFeedback').some(m => /error while parsing feedback widgets list:\[/.test(m))).toBe(true);
    expect(byModule(sink, 'error', 'ModuleFeedback')).toEqual([]);
  });
});

describe('star-rating logs [ModuleRatings]', () => {
  it('logs recordRatingWidgetWithID entry at INFO', () => {
    const sink = vi.fn();
    const client = createTestClient({ logger: sink, logLevel: 'verbose' }).use(events()).use(feedback()).use(starRating());
    client.starRating.recordRating({ rating: 4, widget_id: 'w1' });
    expect(byModule(sink, 'info', 'ModuleRatings').some(m => /^recordRatingWidgetWithID, recording rating:\[4\], widget_id:\[w1\]/.test(m))).toBe(true);
  });
});
