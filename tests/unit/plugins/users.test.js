import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { users } from '../../../src/plugins/users/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('users plugin', () => {
  it('set({ name }) emits /i with user_details: { name }', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.set({ name: 'Ada' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/i',
      payload: expect.objectContaining({
        user_details: { name: 'Ada' },
      }),
    });
  });

  it('skips set() when users consent has been removed', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['users'] }).use(users()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    await client.removeConsent('users');
    client.users.set({ name: 'Ada' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('blacklist (upb) strips matching keys from user_details', async () => {
    const client = createTestClient({ behaviorSettings: { c: { upb: ['secret'] } } }).use(users());
    await client.flush();
    client.users.set({ name: 'Ada', custom: { secret: 's', open: 'o' } });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.user_details).toEqual({ name: 'Ada', custom: { open: 'o' } });
  });

  it('whitelist (upw) keeps only matching keys', async () => {
    const client = createTestClient({ behaviorSettings: { c: { upw: ['kept'] } } }).use(users());
    await client.flush();
    client.users.set({ name: 'Ada', custom: { kept: 1, other: 2 } });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.user_details).toEqual({ name: 'Ada', custom: { kept: 1 } });
  });

  it('blacklist wins when BOTH upb and upw are set (legacy precedence)', async () => {
    const client = createTestClient({ behaviorSettings: { c: { upb: ['b'], upw: ['w'] } } }).use(users());
    await client.flush();
    client.users.set({ name: 'Ada', custom: { b: 1, w: 2, other: 3 } });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({ name: 'Ada', custom: { w: 2, other: 3 } });
  });

  it('tolerates a malformed (non-array) upb without throwing', async () => {
    const client = createTestClient({ behaviorSettings: { c: { upb: 'email' } } }).use(users());
    await client.flush();
    client.users.set({ name: 'Ada', email: 'a@b.c' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({ name: 'Ada', email: 'a@b.c' }); // guard → no filtering
  });

  it('truncates picture to maxPictureSize (4096) and other strings to lvs (256)', async () => {
    const client = createTestClient().use(users({ maxPictureSize: 4096 }));
    await client.flush();
    const longUrl  = 'p'.repeat(5000);
    const longName = 'n'.repeat(300);
    client.users.set({ name: longName, picture: longUrl });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.user_details.picture).toHaveLength(4096);
    expect(sent[0].payload.user_details.name).toHaveLength(256);
  });

  it('honours custom maxPictureSize when supplied', async () => {
    const client = createTestClient().use(users({ maxPictureSize: 1024 }));
    await client.flush();
    client.users.set({ picture: 'x'.repeat(5000) });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details.picture).toHaveLength(1024);
  });

  it('setOnce wraps each value in {"$setOnce": value} under user_details.custom', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.setOnce({ first_seen: '2024-01-01', plan: 'free' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.user_details).toEqual({
      custom: {
        first_seen: { '$setOnce': '2024-01-01' },
        plan:       { '$setOnce': 'free' },
      },
    });
  });

  it('inc(key, by) wraps the value as {"$inc": by} under user_details.custom', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.inc('login_count', 3);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({
      custom: { login_count: { '$inc': 3 } },
    });
  });

  it('push(key, value) wraps as {"$push": [value]} under user_details.custom', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.push('tags', 'beta');
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({
      custom: { tags: { '$push': ['beta'] } },
    });
  });

  it('pull(key, value) wraps as {"$pull": [value]} under user_details.custom', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.pull('tags', 'beta');
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({
      custom: { tags: { '$pull': ['beta'] } },
    });
  });

  // Mul/max/min/pushUnique match legacy
  // Countly.userData.multiply/max/min/push_unique respectively.
  it('mul(key, by) wraps the value as {"$mul": by}', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.mul('balance', 2);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({
      custom: { balance: { '$mul': 2 } },
    });
  });

  it('max(key, value) wraps the value as {"$max": value}', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.max('high_score', 5000);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({
      custom: { high_score: { '$max': 5000 } },
    });
  });

  it('min(key, value) wraps the value as {"$min": value}', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.min('low_score', 0);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({
      custom: { low_score: { '$min': 0 } },
    });
  });

  it('pushUnique(key, value) wraps the value as {"$addToSet": [value]}', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.pushUnique('tags', 'beta');
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({
      custom: { tags: { '$addToSet': ['beta'] } },
    });
  });

  it('mul/max/min/pushUnique no-op on invalid input', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    expect(() => client.users.mul('', 1)).not.toThrow();
    expect(() => client.users.max('', 1)).not.toThrow();
    expect(() => client.users.min('', 1)).not.toThrow();
    expect(() => client.users.pushUnique('', 1)).not.toThrow();
    expect(() => client.users.mul(123, 2)).not.toThrow();
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('mul/max/min/pushUnique respect users consent gate', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['users'] }).use(users()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    await client.removeConsent('users');
    client.users.mul('a', 2);
    client.users.max('b', 3);
    client.users.min('c', 4);
    client.users.pushUnique('d', 'x');
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('setProperty(key, value) writes the value verbatim under user_details.custom (no operator)', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    client.users.setProperty('twitter', 'ar2rsawseen');
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.user_details).toEqual({
      custom: { twitter: 'ar2rsawseen' },
    });
  });

  it('save() is a no-op stub that resolves (legacy compat)', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    await expect(client.users.save()).resolves.toBeUndefined();
    // No request was sent because save() is a stub — pending operations have
    // already been queued by set/inc/push/etc when they were called.
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('set() preserves custom values that fall within limits', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    const customPayload = { plan: 'pro', seats: 42 };
    client.users.set({ name: 'Ada', custom: customPayload });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    // Custom string values under lvs (256) pass through unchanged; non-string
    // values pass through as-is.
    expect(sent[0].payload.user_details).toEqual({
      name:   'Ada',
      custom: customPayload,
    });
  });

  // I12: custom string values must be truncated to lvs; non-string values pass
  // through. The previous implementation explicitly bypassed custom truncation
  // so 5KB strings would ship over the wire.
  it('truncates custom field string values to lvs', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    const longBio = 'x'.repeat(5000);
    client.users.set({ custom: { bio: longBio, count: 7 } });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    // lvs default in users is 256 from SBS fallback.
    expect(sent[0].payload.user_details.custom.bio).toHaveLength(256);
    // Non-string values pass through unchanged.
    expect(sent[0].payload.user_details.custom.count).toBe(7);
  });

  // I12 follow-on: setOnce / setProperty values for $setOnce should also be
  // truncated for string values.
  it('setOnce truncates inner string values to lvs', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    const long = 'y'.repeat(5000);
    client.users.setOnce({ bio: long });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.user_details.custom.bio.$setOnce).toHaveLength(256);
  });

  // internal_limits.cy.js parity: legacy truncateObject caps the custom-key
  // COUNT at maxSegmentationValues (lsv), keeping the FIRST N keys
  // (countly-sdk-js Utils.js#truncateObject). Modern SDK applies this at
  // emission time in users.set's custom walk.
  it('caps custom-key COUNT at lsv (keeps the first N keys)', async () => {
    const client = createTestClient({ behaviorSettings: { c: { lsv: 3 } } }).use(users());
    await client.flush();
    client.users.set({ custom: { a: '1', b: '2', c: '3', d: '4', e: '5' } });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const custom = sent[0].payload.user_details.custom;
    expect(Object.keys(custom)).toEqual(['a', 'b', 'c']);
  });

  // Guide § SDK Internal Limits: only strings are cut; numbers stay as given.
  it('does not cut number standard fields (byear)', async () => {
    const client = createTestClient({ behaviorSettings: { c: { lvs: 2 } } }).use(users());
    await client.flush();
    client.users.set({ byear: 1848 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.user_details.byear).toBe(1848);
  });

  // internal_limits.cy.js / check_custom_properties_limit parity: operator
  // inner values truncate — numbers ($inc/$mul/$max/$min) via toString, strings
  // ($setOnce) via substring, arrays ($push/$addToSet) element-wise. $pull is
  // the documented exception (validator compares it untruncated).
  it('truncates operator inner values in users.set custom walk', async () => {
    const client = createTestClient({ behaviorSettings: { c: { lvs: 8 } } }).use(users());
    await client.flush();
    client.users.set({
      custom: {
        plain:   'Bertrand Arthur William Russell',
        once:    { $setOnce: 'Called B48FF' },
        inc:     { $inc: 123456789012345 },
        mul:     { $mul: 2345678901234567 },
        max:     { $max: 3456789012345678 },
        min:     { $min: 4567890123456789 },
        pushed:  { $push: ['II Fernando Valdez'] },
        added:   { $addToSet: ['III Fernando Valdez'] },
        pulled:  { $pull: ['III Fernando Valdez'] },
      },
    });
    await client.flush();
    const custom = inspectRequests(client.config.transport).sent[0].payload.user_details.custom;
    expect(custom.plain).toBe('Bertrand'.substring(0, 8));
    expect(custom.once.$setOnce).toBe('Called B'); // 'Called B48FF' -> 8
    expect(custom.inc.$inc).toBe(123456789012345);
    expect(custom.mul.$mul).toBe(2345678901234567);
    expect(custom.max.$max).toBe(3456789012345678);
    expect(custom.min.$min).toBe(4567890123456789);
    expect(custom.pushed.$push[0]).toBe('II Ferna'); // 'II Fernando Valdez' -> 8
    expect(custom.added.$addToSet[0]).toBe('III Fern');
    // $pull is NOT truncated — matches check_custom_properties_limit.
    expect(custom.pulled.$pull[0]).toBe('III Fernando Valdez');
  });

  it('set/inc/push/pull/setProperty no-op on invalid input', async () => {
    const client = createTestClient().use(users());
    await client.flush();
    expect(() => client.users.set(null)).not.toThrow();
    expect(() => client.users.set('not an object')).not.toThrow();
    expect(() => client.users.setOnce(null)).not.toThrow();
    expect(() => client.users.inc('')).not.toThrow();
    expect(() => client.users.inc(123)).not.toThrow();
    expect(() => client.users.push('', 1)).not.toThrow();
    expect(() => client.users.pull('', 1)).not.toThrow();
    expect(() => client.users.setProperty('', 1)).not.toThrow();
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  // STANDALONE operator methods must apply the same lkl/lvs truncation as the
  // users.set custom walk — legacy truncates at userData accumulation
  // so every operator entry point ships truncated keys/values
  // regardless of which API produced it. $pull values stay exempt.
  describe('standalone operator truncation (legacy accumulation parity)', () => {
    const LIMITS = { behaviorSettings: { c: { lvs: 8, lkl: 8 } } };
    const lastCustom = (client) => {
      const sent = inspectRequests(client.config.transport).sent;
      return sent[sent.length - 1].payload.user_details.custom;
    };

    it('inc/mul/max/min keep numbers as given (only strings are cut)', async () => {
      const client = createTestClient(LIMITS).use(users());
      await client.flush();
      client.users.inc('inc', 123456789012345);
      client.users.mul('mul', 2345678901234567);
      client.users.max('max', 3456789012345678);
      client.users.min('min', 4567890123456789);
      await client.flush();
      const sent = inspectRequests(client.config.transport).sent;
      // Batch default: the four ops fold into ONE user_details
      // request; each value still truncates via toString at accumulation.
      expect(sent.map(r => r.payload.user_details.custom)).toEqual([{
        inc: { $inc: 123456789012345 },
        mul: { $mul: 2345678901234567 },
        max: { $max: 3456789012345678 },
        min: { $min: 4567890123456789 },
      }]);
    });

    it('in-limit numbers keep their numeric type on the wire', async () => {
      const client = createTestClient(LIMITS).use(users());
      await client.flush();
      client.users.inc('k', 42);
      await client.flush();
      expect(lastCustom(client)).toEqual({ k: { $inc: 42 } });
    });

    it('push/pushUnique truncate each element to lvs', async () => {
      const client = createTestClient(LIMITS).use(users());
      await client.flush();
      client.users.push('arr', 'II Fernando Valdez');
      client.users.pushUnique('set', 'III Fernando Valdez');
      await client.flush();
      const sent = inspectRequests(client.config.transport).sent;
      expect(sent).toHaveLength(1);
      expect(sent[0].payload.user_details.custom).toEqual({
        arr: { $push: ['II Ferna'] },
        set: { $addToSet: ['III Fern'] },
      });
    });

    it('pull keeps the value untruncated but truncates the key', async () => {
      const client = createTestClient(LIMITS).use(users());
      await client.flush();
      client.users.pull('extremely_long_key', 'III Fernando Valdez');
      await client.flush();
      expect(lastCustom(client)).toEqual({ extremel: { $pull: ['III Fernando Valdez'] } });
    });

    it('setProperty truncates the plain value and the key', async () => {
      const client = createTestClient(LIMITS).use(users());
      await client.flush();
      client.users.setProperty('extremely_long_key', 'Bertrand Arthur William Russell');
      await client.flush();
      expect(lastCustom(client)).toEqual({ extremel: 'Bertrand' });
    });

    it('setOnce keeps a number as given', async () => {
      const client = createTestClient(LIMITS).use(users());
      await client.flush();
      client.users.setOnce({ n: 123456789012345 });
      await client.flush();
      expect(lastCustom(client)).toEqual({ n: { $setOnce: 123456789012345 } });
    });

    it('upb/upw filters run on the TRUNCATED key (legacy ordering)', async () => {
      // Truncation happens at accumulation, filters at request
      // prep — so a blacklist entry matching the truncated key
      // must strip the op. If filtering ran first, 'extremely_long_key' would
      // not match 'extremel' and the request would ship.
      const client = createTestClient({
        behaviorSettings: { c: { lvs: 8, lkl: 8, upb: ['extremel'] } },
      }).use(users());
      await client.flush();
      client.users.inc('extremely_long_key', 1);
      await client.flush();
      expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
    });
  });

  // Opt-in BATCH mode (users({ batch: true })) — operator methods ACCUMULATE
  // into one pending custom block; save() flushes ONE user_details. Closes the
  // shim-hidden divergence (legacy Countly.userData accumulate-then-save).
  describe('batch mode', () => {
    it('accumulates 9 operator ops into ONE user_details on save() (vs N immediate)', async () => {
      const client = createTestClient().use(users({ batch: true }));
      await client.flush();
      client.users.setProperty('name', 'Bertrand');   // verbatim
      client.users.setOnce({ galaxy: 'B48FF' });
      client.users.inc('inc_key', 5);
      client.users.mul('mul_key', 2);
      client.users.max('max_key', 9);
      client.users.min('min_key', 1);
      client.users.push('push_key', 'a');
      client.users.pushUnique('unique_key', 'b');
      client.users.pull('pull_key', 'c');
      // Nothing enqueued yet — all accumulated. (Probed via the queue snapshot:
      // client.flush() itself now flushes pending user data.)
      expect(client.snapshotQueues().rq).toHaveLength(0);

      await client.users.save();
      await client.flush();
      const sent = inspectRequests(client.config.transport).sent;
      // ONE request (legacy parity) instead of 9.
      expect(sent).toHaveLength(1);
      const custom = sent[0].payload.user_details.custom;
      expect(custom.name).toBe('Bertrand');
      expect(custom.galaxy).toEqual({ $setOnce: 'B48FF' });
      expect(custom).toMatchObject({
        inc_key: { $inc: 5 }, mul_key: { $mul: 2 }, max_key: { $max: 9 }, min_key: { $min: 1 },
        push_key: { $push: ['a'] }, unique_key: { $addToSet: ['b'] }, pull_key: { $pull: ['c'] },
      });
    });

    it('save() resets the accumulator (a second batch is independent)', async () => {
      const client = createTestClient().use(users({ batch: true }));
      await client.flush();
      client.users.inc('x', 1);
      await client.users.save();
      await client.flush();
      client.users.inc('y', 2);
      await client.users.save();
      await client.flush();
      const sent = inspectRequests(client.config.transport).sent;
      expect(sent).toHaveLength(2);
      expect(sent[0].payload.user_details.custom).toEqual({ x: { $inc: 1 } });
      expect(sent[1].payload.user_details.custom).toEqual({ y: { $inc: 2 } });
    });

    it('save() with nothing accumulated sends no request', async () => {
      const client = createTestClient().use(users({ batch: true }));
      await client.flush();
      await client.users.save();
      await client.flush();
      expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
    });
  });

  // Event pre-fold: a user_details emit folds the buffered event queue FIRST, so
  // events tracked earlier ship ahead of the profile update (legacy parity).
  // Applies to both immediate set() and batch save().
  describe('event pre-fold (rq = [events, user_details])', () => {
    it('set() folds buffered events into the request queue before the user_details', async () => {
      const client = createTestClient().use(events()).use(users());
      await client.flush();
      client.events.track({ key: 'evt' });       // buffered (heartbeat disabled in tests)
      client.users.set({ name: 'Ada' });        // must fold the event first
      await client.flush();
      const sent = inspectRequests(client.config.transport).sent;
      const evtIdx = sent.findIndex((r) => r.payload.events !== undefined);
      const udIdx  = sent.findIndex((r) => r.payload.user_details !== undefined);
      expect(evtIdx).toBeGreaterThanOrEqual(0);
      expect(udIdx).toBeGreaterThan(evtIdx);
    });

    it('batch save() folds buffered events before the accumulated user_details', async () => {
      const client = createTestClient().use(events()).use(users({ batch: true }));
      await client.flush();
      client.events.track({ key: 'evt' });
      client.users.setProperty('k', 'v');
      await client.users.save();
      await client.flush();
      const sent = inspectRequests(client.config.transport).sent;
      const evtIdx = sent.findIndex((r) => r.payload.events !== undefined);
      const udIdx  = sent.findIndex((r) => r.payload.user_details !== undefined);
      expect(evtIdx).toBeGreaterThanOrEqual(0);
      expect(udIdx).toBeGreaterThan(evtIdx);
    });
  });
});
