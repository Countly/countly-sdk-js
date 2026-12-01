import { describe, it, expect, vi } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { users } from '../../../src/plugins/users/index.js';

const sinkClient = (overrides = {}) => {
  const sink = vi.fn();
  const client = createTestClient({ logger: sink, logLevel: 'verbose', ...overrides }).use(users());
  return { client, sink };
};
const byModule = (sink, level) => sink.mock.calls.filter(c => c[1] === level && c[4] === 'ModuleUserProfile').map(c => c[0]);

describe('userData logs [ModuleUserProfile]', () => {
  it('logs each userData op at INFO', () => {
    const { client, sink } = sinkClient();
    client.users.set({ name: 'Jane', custom: { plan: 'pro' } });
    client.users.save();
    client.users.inc('visits', 2);
    expect(byModule(sink, 'info').some(m => /^set, userData\.set called/.test(m))).toBe(true);
    expect(byModule(sink, 'info').some(m => /^inc, userData\.inc called/.test(m))).toBe(true);
  });

  it('logs the outgoing user_details payload at DEBUG', () => {
    const { client, sink } = sinkClient();
    client.users.set({ name: 'Jane' });
    client.users.save();
    expect(byModule(sink, 'debug').some(m => /^sendUserDetails, sending user data to server:\[/.test(m))).toBe(true);
  });

  it('logs a property filtered by behavior settings at DEBUG', () => {
    const { client, sink } = sinkClient({ behaviorSettings: { c: { upb: ['secret'] } } });
    client.users.set({ custom: { secret: 'x', ok: 'y' } });
    client.users.save();
    expect(byModule(sink, 'debug').some(m => /^applyKeyFilters, user property filtered by behavior settings:\[secret\]/.test(m))).toBe(true);
  });
});
