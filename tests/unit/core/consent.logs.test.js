import { describe, it, expect, vi } from 'vitest';
import { createConsentManager } from '../../../src/core/consent.js';
import { createBus } from '../../../src/core/bus.js';
import { createLogger } from '../../../src/core/logger.js';

const setup = () => {
  const sink = vi.fn();
  const logger = createLogger({ appKey: 'K', logLevel: 'verbose', logger: sink }).child('ModuleConsent');
  const mgr = createConsentManager({ appKey: 'K', bus: createBus(), requireConsent: true, logger });
  return { mgr, sink };
};
const find = (sink, level) => sink.mock.calls.filter(c => c[1] === level).map(c => c[0]);

describe('consent logs [ModuleConsent]', () => {
  it('logs giveConsent at INFO with the features', () => {
    const { mgr, sink } = setup();
    mgr.giveConsent(['events', 'views']);
    expect(find(sink, 'info').some(m => /^giveConsent, adding consent for:\[/.test(m) && m.includes('events'))).toBe(true);
  });

  it('logs removeConsent at INFO and warns on an unknown feature', () => {
    const { mgr, sink } = setup();
    mgr.removeConsent('not-a-feature');
    expect(find(sink, 'info').some(m => /^removeConsent, removing consent for:\[/.test(m))).toBe(true);
    expect(find(sink, 'warn').some(m => /^removeConsent, unknown feature:\[not-a-feature\]/.test(m))).toBe(true);
  });
});
