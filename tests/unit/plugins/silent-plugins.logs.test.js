import { describe, it, expect, vi } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { attribution } from '../../../src/plugins/attribution/index.js';
import { apm } from '../../../src/plugins/apm/index.js';

const byModule = (sink, level, tag) => sink.mock.calls.filter(c => c[1] === level && c[4] === tag).map(c => c[0]);

describe('remaining-plugin logs (module init + method entries)', () => {
  it('attribution: init + recordDirectAttribution at INFO [ModuleAttribution]', () => {
    const sink = vi.fn();
    const client = createTestClient({ logger: sink, logLevel: 'verbose' }).use(attribution());
    client.attribution.recordDirectAttribution({ campaign_id: 'c1', campaign_user: 'u1' });
    const info = byModule(sink, 'info', 'ModuleAttribution');
    expect(info.some(m => /^attribution, initialized/.test(m))).toBe(true);
    expect(info.some(m => /^recordDirectAttribution, recording direct attribution/.test(m))).toBe(true);
  });

  it('apm: init + startTrace at INFO [ModuleAPM]', () => {
    const sink = vi.fn();
    const client = createTestClient({ logger: sink, logLevel: 'verbose' }).use(apm());
    client.apm.startTrace({ name: 'mytrace' });
    const info = byModule(sink, 'info', 'ModuleAPM');
    expect(info.some(m => /^apm, initialized/.test(m))).toBe(true);
    expect(info.some(m => /^startTrace, starting custom trace:\[mytrace\]/.test(m))).toBe(true);
  });
});
