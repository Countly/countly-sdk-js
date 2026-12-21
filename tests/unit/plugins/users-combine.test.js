import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { users } from '../../../src/plugins/users/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const userDetails = (client) => client.snapshotQueues().rq
  .map((e) => e.payload.user_details)
  .filter((d) => d !== undefined);

const build = (extra = {}) => createTestClient({ testMode: true, ...extra }).use(events()).use(users());

describe('users: combining pending changes of one key (guide: Combining Changes)', () => {
  it('increments of one key add up', async () => {
    const client = build();
    await client.ready;
    client.users.inc('score', 5);
    client.users.inc('score', 3);
    await client.users.save();
    expect(userDetails(client)).toEqual([{ custom: { score: { $inc: 8 } } }]);
  });

  it('multiplications of one key multiply', async () => {
    const client = build();
    await client.ready;
    client.users.mul('m', 2);
    client.users.mul('m', 3);
    await client.users.save();
    expect(userDetails(client)).toEqual([{ custom: { m: { $mul: 6 } } }]);
  });

  it('saveMax keeps the highest value and saveMin the lowest', async () => {
    const client = build();
    await client.ready;
    client.users.max('best', 9);
    client.users.max('best', 2);
    client.users.min('low', 9);
    client.users.min('low', 2);
    await client.users.save();
    expect(userDetails(client)).toEqual([{ custom: { best: { $max: 9 }, low: { $min: 2 } } }]);
  });

  it('setOnce keeps the first value', async () => {
    const client = build();
    await client.ready;
    client.users.setOnce({ first: 'a' });
    client.users.setOnce({ first: 'b' });
    await client.users.save();
    expect(userDetails(client)).toEqual([{ custom: { first: { $setOnce: 'a' } } }]);
  });

  it('push, pushUnique and pull collect all values in call order', async () => {
    const client = build();
    await client.ready;
    client.users.push('p', 'a');
    client.users.push('p', 'b');
    client.users.pushUnique('u', 'x');
    client.users.pushUnique('u', 'y');
    client.users.pull('d', 'm');
    client.users.pull('d', 'n');
    await client.users.save();
    expect(userDetails(client)).toEqual([{ custom: {
      p: { $push: ['a', 'b'] },
      u: { $addToSet: ['x', 'y'] },
      d: { $pull: ['m', 'n'] },
    } }]);
  });

  it('a new value for a key replaces the pending value', async () => {
    const client = build();
    await client.ready;
    client.users.setProperty('k', 1);
    client.users.setProperty('k', 2);
    await client.users.save();
    expect(userDetails(client)).toEqual([{ custom: { k: 2 } }]);
  });

  it('a different modifier on a key saves the pending changes first', async () => {
    const client = build();
    await client.ready;
    client.users.inc('mixed', 1);
    client.users.inc('other', 4);
    client.users.max('mixed', 50);
    await client.users.save();
    expect(userDetails(client)).toEqual([
      { custom: { mixed: { $inc: 1 }, other: { $inc: 4 } } },
      { custom: { mixed: { $max: 50 } } },
    ]);
  });

  it('a modifier after a pending value, and a value after a pending modifier, save the pending change first', async () => {
    const client = build();
    await client.ready;
    client.users.setProperty('v', 5);
    client.users.inc('v', 1);
    client.users.setProperty('v', 9);
    await client.users.save();
    expect(userDetails(client)).toEqual([
      { custom: { v: 5 } },
      { custom: { v: { $inc: 1 } } },
      { custom: { v: 9 } },
    ]);
  });

  it('an empty string deletes the property: JSON null on the wire', async () => {
    const client = build();
    await client.ready;
    client.users.setProperty('gone', '');
    await client.users.save();
    client.users.set({ phone: '' });
    client.users.save();
    expect(userDetails(client)).toEqual([{ custom: { gone: null } }, { phone: null }]);
  });

  it('a null value deletes the property, as an empty string does', async () => {
    const client = build();
    await client.ready;
    client.users.setProperty('gone', null);
    await client.users.save();
    client.users.set({ name: null, byear: null, email: 'a@b.c', custom: { team: null } });
    client.users.save();
    expect(userDetails(client)).toEqual([
      { custom: { gone: null } },
      { name: null, byear: null, email: 'a@b.c', custom: { team: null } },
    ]);
  });

  it('an undefined value is ignored with a warning', async () => {
    const logs = [];
    const client = build({ logger: (msg, level) => logs.push([level, msg]), logLevel: 'verbose' });
    await client.ready;
    client.users.setProperty('nothing', undefined);
    client.users.set({ name: undefined, email: 'a@b.c' });
    client.users.save();
    await client.users.save();
    expect(userDetails(client)).toEqual([{ email: 'a@b.c' }]);
    expect(logs.filter(([l, m]) => l === 'warn' && /undefined/.test(m))).toHaveLength(2);
  });
});

describe('legacy Countly.userData follows the same combining rules', () => {
  const buildClient = (init) => createTestClient(init).use(events()).use(users());

  it('a null value deletes the property in userData.set and user_details, as in the web SDK', async () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.userData.set('plan', null);
    Countly.user_details({ name: null, custom: { team: null } });
    Countly.userData.save();
    expect(userDetails(client)).toEqual([{ name: null, custom: { plan: null, team: null } }]);
  });

  it('increment_by twice adds up', async () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.userData.increment_by('x', 5);
    Countly.userData.increment_by('x', 3);
    Countly.userData.save();
    expect(userDetails(client)).toEqual([{ custom: { x: { $inc: 8 } } }]);
  });

  it('push then pull on one key are two requests in call order', async () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.userData.push('arr', 'new-value');
    Countly.userData.pull('arr', 'old-value');
    Countly.userData.save();
    expect(userDetails(client)).toEqual([
      { custom: { arr: { $push: ['new-value'] } } },
      { custom: { arr: { $pull: ['old-value'] } } },
    ]);
  });

  it('calls made before init are combined the same way once init runs', async () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    Countly.userData.increment('pre');
    Countly.userData.increment('pre');
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.userData.save();
    expect(userDetails(client)).toEqual([{ custom: { pre: { $inc: 2 } } }]);
  });
});
