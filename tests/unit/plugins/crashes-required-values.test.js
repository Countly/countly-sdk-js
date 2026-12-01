import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';

const crashPayloads = (client) => client.snapshotQueues().rq.map((r) => r.payload.crash).filter(Boolean);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); });

describe('the error a crash call records (guide § Conventions, Required values)', () => {
  it('a handled exception without an error is ignored with a warning', async () => {
    const lines = [];
    const client = createTestClient({ logger: (message, level) => lines.push([level, message]) }).use(crashes());
    await client.ready;
    client.crashes.recordHandledException(null);
    client.crashes.recordHandledException(undefined);
    expect(crashPayloads(client)).toEqual([]);
    expect(lines.filter(([level, message]) => level === 'warn' && /recordError/.test(message)).length).toBe(2);
  });

  it('an unhandled exception without an error is ignored with a warning', async () => {
    const lines = [];
    const client = createTestClient({ logger: (message, level) => lines.push([level, message]) }).use(crashes());
    await client.ready;
    client.crashes.recordUnhandledException(null);
    expect(crashPayloads(client)).toEqual([]);
    expect(lines.some(([level, message]) => level === 'warn' && /recordError/.test(message))).toBe(true);
  });

  it('a text error is still recorded', async () => {
    const client = createTestClient().use(crashes());
    await client.ready;
    client.crashes.recordHandledException('something failed');
    expect(crashPayloads(client).map((c) => c._error)).toEqual(['something failed']);
  });
});

describe('the crash title limit (guide § SDK Internal Limits, maxStackTraceLineLength)', () => {
  it('a crash title longer than the stack trace line length is cut, with a warning', async () => {
    const lines = [];
    const client = createTestClient({ maxStackTraceLineLength: 50, logger: (message, level) => lines.push([level, message]) }).use(crashes());
    await client.ready;
    client.crashes.recordHandledException(new Error('x'.repeat(500)));
    const [crash] = crashPayloads(client);
    expect(crash._name).toBe('x'.repeat(50));
    expect(lines.some(([level, message]) => level === 'warn' && /crash title/.test(message))).toBe(true);
  });

  it('a title the crash filter makes too long is cut again, and the filter still counts as a change', async () => {
    const client = createTestClient({
      maxStackTraceLineLength: 20,
      crashFilter: (crash) => { crash.description = 'y'.repeat(100); return false; },
    }).use(crashes());
    await client.ready;
    client.crashes.recordHandledException(new Error('short'));
    const [crash] = crashPayloads(client);
    expect(crash._name).toBe('y'.repeat(20));
    expect(crash._ob & 64).toBe(64);
  });
});
