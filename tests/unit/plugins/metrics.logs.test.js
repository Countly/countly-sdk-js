import { describe, it, expect, vi } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';

const byModule = (sink, level) => sink.mock.calls.filter(c => c[1] === level && c[4] === 'ModuleConfiguration').map(c => c[0]);

describe('metrics logs [ModuleConfiguration]', () => {
  it('logs the resolved metrics payload at DEBUG', () => {
    const sink = vi.fn();
    const client = createTestClient({ logger: sink, logLevel: 'verbose' }).use(metrics());
    client.metrics.override({ os: 'TestOS', appVersion: '1.2.3' });
    client.metrics.record();
    expect(byModule(sink, 'debug').some(m => /^getMetrics, resolved metrics:\[/.test(m) && m.includes('TestOS'))).toBe(true);
  });
});
