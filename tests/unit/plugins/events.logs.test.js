import { describe, it, expect, vi } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

const sinkClient = (overrides = {}) => {
  const sink = vi.fn();
  const client = createTestClient({ logger: sink, logLevel: 'verbose', ...overrides }).use(events());
  return { client, sink };
};
const byModule = (sink, level) => sink.mock.calls.filter(c => c[1] === level && c[4] === 'ModuleEvents').map(c => c[0]);

describe('events logs [ModuleEvents]', () => {
  it('logs recordEvent entry at INFO with key/count/segmentation', () => {
    const { client, sink } = sinkClient();
    client.events.track({ key: 'Login', count: 2, segmentation: { isLoggedIn: true } });
    expect(byModule(sink, 'info').some(m => /^recordEvent, recording event key:\[Login\], count:\[2\]/.test(m) && m.includes('isLoggedIn'))).toBe(true);
  });

  it('logs startEvent entry at INFO', () => {
    const { client, sink } = sinkClient();
    client.events.startEvent('timer1');
    expect(byModule(sink, 'info').some(m => /^startEvent, starting timed event key:\[timer1\]/.test(m))).toBe(true);
  });

  it('logs a consent-blocked event at VERBOSE', () => {
    const { client, sink } = sinkClient({ requireConsent: true });
    client.events.track({ key: 'Login' });
    expect(byModule(sink, 'verbose').some(m => /^recordEvent, consent not given/.test(m))).toBe(true);
  });
});
