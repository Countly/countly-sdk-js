import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { users } from '../../../src/plugins/users/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const sentDetails = async (details, cfg = {}) => {
  const logs = [];
  const client = createTestClient({ testMode: true, logger: (msg, level) => logs.push([level, msg]), ...cfg }).use(users());
  await client.ready;
  client.users.set(details);
  client.users.save();
  const env = client.snapshotQueues().rq.find((e) => e.payload.user_details);
  return { userDetails: env && env.payload.user_details, logs };
};

describe('byear (guide § User Profiles, setProperties: an integer; other values are ignored with a warning)', () => {
  for (const value of ['nineteen ninety', 1990.5, true]) {
    it(`${JSON.stringify(value)} is ignored with a warning`, async () => {
      const { userDetails, logs } = await sentDetails({ byear: value, name: 'Ada' });
      expect(userDetails).toEqual({ name: 'Ada' });
      expect(logs.some(([level, msg]) => level === 'warn' && msg.includes('byear'))).toBe(true);
    });
  }

  it('a whole number, also given as digits, is sent as a number', async () => {
    expect((await sentDetails({ byear: 1990 })).userDetails).toEqual({ byear: 1990 });
    expect((await sentDetails({ byear: '1984' })).userDetails).toEqual({ byear: 1984 });
  });

  it('is not cut by the value size limit, because it is not a string', async () => {
    expect((await sentDetails({ byear: 1848 }, { behaviorSettings: { c: { lvs: 2 } } })).userDetails).toEqual({ byear: 1848 });
  });
});
