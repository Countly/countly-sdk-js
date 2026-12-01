import { describe, it, expect, vi } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';

const sinkClient = (overrides = {}) => {
  const sink = vi.fn();
  const client = createTestClient({ logger: sink, logLevel: 'verbose', ...overrides }).use(crashes());
  return { client, sink };
};
const byModule = (sink, level) => sink.mock.calls.filter(c => c[1] === level && c[4] === 'ModuleCrash').map(c => c[0]);

describe('crashes logs [ModuleCrash]', () => {
  it('logs recordError entry at INFO with the message + fatal flag', () => {
    const { client, sink } = sinkClient();
    client.crashes.report(new Error('boom'));
    expect(byModule(sink, 'info').some(m => /^recordError, recording error:\[boom\], fatal:\[true\]/.test(m))).toBe(true);
  });

  it('logs a consent-blocked crash at VERBOSE', () => {
    const { client, sink } = sinkClient({ requireConsent: true });
    client.crashes.report(new Error('x'));
    expect(byModule(sink, 'verbose').some(m => /^recordError, consent not given for crashes/.test(m))).toBe(true);
  });
});
