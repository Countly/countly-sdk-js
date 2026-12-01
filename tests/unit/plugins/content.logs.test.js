import { describe, it, expect, vi } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { content } from '../../../src/plugins/browser/content/index.js';

const byModule = (sink, level) => sink.mock.calls.filter(c => c[1] === level && c[4] === 'ModuleContent').map(c => c[0]);

describe('content logs [ModuleContent]', () => {
  it('logs enter/exit/refresh content zone at INFO', () => {
    const sink = vi.fn();
    const client = createTestClient({ logger: sink, logLevel: 'verbose' }).use(content());
    client.content.enterContentZone();
    client.content.refreshContentZone();
    client.content.exitContentZone();
    const info = byModule(sink, 'info');
    expect(info.some(m => /^enterContentZone, entering the content zone/.test(m))).toBe(true);
    expect(info.some(m => /^refreshContentZone, refreshing the content zone/.test(m))).toBe(true);
    expect(info.some(m => /^exitContentZone, exiting the content zone/.test(m))).toBe(true);
  });
});
