import { describe, it, expect, vi } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';

const sinkClient = (overrides = {}) => {
  const sink = vi.fn();
  const client = createTestClient({ logger: sink, logLevel: 'verbose', ...overrides }).use(events()).use(views());
  return { client, sink };
};
const byModule = (sink, level) => sink.mock.calls.filter(c => c[1] === level && c[4] === 'ModuleViews').map(c => c[0]);

describe('views logs [ModuleViews]', () => {
  it('logs trackView entry at INFO', () => {
    const { client, sink } = sinkClient();
    client.views.track('home');
    expect(byModule(sink, 'info').some(m => /^trackView, starting view:\[home\]/.test(m))).toBe(true);
  });

  it('logs a consent-blocked view at VERBOSE', () => {
    const { client, sink } = sinkClient({ requireConsent: true });
    client.views.track('home');
    expect(byModule(sink, 'verbose').some(m => /^trackView, consent not given for views/.test(m))).toBe(true);
  });
});
