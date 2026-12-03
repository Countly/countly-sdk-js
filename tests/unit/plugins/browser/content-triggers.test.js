import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../../src/testing/index.js';
import { events } from '../../../../src/plugins/events/index.js';
import { views } from '../../../../src/plugins/views/index.js';
import { sessions } from '../../../../src/plugins/sessions/index.js';
import { users } from '../../../../src/plugins/users/index.js';
import { crashes } from '../../../../src/plugins/crashes/index.js';
import { content } from '../../../../src/plugins/browser/content/index.js';

const GEO = { l: { x: 1, y: 2, w: 300, h: 100 }, p: { x: 3, y: 4, w: 100, h: 300 } };
const IFRAME = 'cly-content-iframe';
const T = 1716800000000;

/**
 * A transport that answers the behavior settings fetch with `state.sbs` (not
 * at all while `state.holdSbs`), the content request with `state.content`
 * (nothing to show by default) and everything else with success.
 */
const routed = (state) => {
  const sent = [];
  const heldSbs = [];
  return {
    sent,
    releaseSbs() { for (const release of heldSbs.splice(0)) release(); },
    async send(req) {
      sent.push({ ...structuredClone({ url: req.url, payload: req.payload }), at: Date.now() });
      if (req.payload && req.payload.method === 'sc') {
        if (state.holdSbs) await new Promise((resolve) => heldSbs.push(resolve));
        return { ok: true, status: 200, body: JSON.stringify(state.sbs), durationMs: 0 };
      }
      if (/\/o\/sdk\/content/.test(req.url)) {
        const body = state.content ? { html: 'https://test.count.ly/c?cid=7', geo: GEO } : { result: 'No content block found!' };
        return { ok: true, status: 200, body: JSON.stringify(body), durationMs: 0 };
      }
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
    },
    destroy() {},
  };
};
const contentRequests = (transport) => transport.sent.filter((r) => /\/o\/sdk\/content/.test(r.url));
const eventKeysOf = (req) => {
  const evs = req.payload && req.payload.events;
  if (!evs) return [];
  return (typeof evs === 'string' ? JSON.parse(evs) : evs).map((e) => e.key);
};
const sentEventKeys = (transport) => transport.sent.flatMap(eventKeysOf);
const answer = (jt, c = {}) => ({ v: 1, t: 1, c, ...(jt === undefined ? {} : { jt }) });

/**
 * Start a client, wait for the first behavior settings answer and, unless
 * `inZone` is false, enter the content zone and let its first request pass.
 */
async function start(state, cfg = {}, { inZone = true } = {}) {
  const transport = cfg.transport || routed(state);
  const logs = [];
  const client = createTestClient({
    transport, disableSBSUpdates: false, logger: (msg, level) => logs.push([level, msg]), logLevel: 'verbose', ...cfg,
  }).use(sessions()).use(events()).use(views()).use(users()).use(crashes()).use(content());
  await client.ready;
  await vi.advanceTimersByTimeAsync(10);
  if (inZone) {
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
  }
  return { client, transport, logs, baseline: contentRequests(transport).length };
}
const settle = () => vi.advanceTimersByTimeAsync(50);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T));
  window.happyDOM.settings.disableIframePageLoading = true;
});
afterEach(() => {
  vi.useRealTimers();
  window.happyDOM.settings.disableIframePageLoading = false;
  document.body.innerHTML = '';
});

describe('content triggers (guide § Content Zone, Content Triggers)', () => {
  it('asks for the content triggers with jt=1 in the behavior settings request', async () => {
    const { transport } = await start({ sbs: answer({}) }, {}, { inZone: false });
    expect(transport.sent.find((r) => r.payload.method === 'sc').payload.jt).toBe(1);
  });

  it('a listed event sends the queue right away and then asks for content, without waiting for the zone timer', async () => {
    const { client, transport, baseline } = await start({ sbs: answer({ e: ['purchase'] }) });
    client.events.track({ key: 'earlier' });
    client.events.track({ key: 'purchase' });
    await settle();
    expect(sentEventKeys(transport)).toEqual(['earlier', 'purchase']);
    const all = transport.sent;
    const eventsIndex = all.findIndex((r) => eventKeysOf(r).includes('purchase'));
    const contentIndex = all.findIndex((r, i) => i > eventsIndex && /\/o\/sdk\/content/.test(r.url));
    expect(contentIndex).toBeGreaterThan(eventsIndex);
    expect(contentRequests(transport).length).toBe(baseline + 1);
  });

  it('an event that is not listed neither sends the queue nor asks for content', async () => {
    const { client, transport, baseline } = await start({ sbs: answer({ e: ['purchase'] }) });
    client.events.track({ key: 'other' });
    await settle();
    expect(sentEventKeys(transport)).toEqual([]);
    expect(contentRequests(transport).length).toBe(baseline);
  });

  it('applies only while the app wants the content zone', async () => {
    const { client, transport } = await start({ sbs: answer({ e: ['purchase'] }) }, {}, { inZone: false });
    client.events.track({ key: 'purchase' });
    await settle();
    expect(contentRequests(transport)).toHaveLength(0);
    expect(sentEventKeys(transport)).toEqual([]);
  });

  it('when no content comes, asks again 1 second later, up to 3 content requests in a round', async () => {
    const { client, transport, baseline } = await start({ sbs: answer({ e: ['purchase'] }) });
    const scBefore = transport.sent.filter((r) => r.payload.method === 'sc').length;
    client.events.track({ key: 'purchase' });
    await vi.advanceTimersByTimeAsync(5000);
    const asked = contentRequests(transport).slice(baseline);
    expect(asked).toHaveLength(3);
    expect(asked[1].at - asked[0].at).toBeGreaterThanOrEqual(1000);
    expect(asked[2].at - asked[1].at).toBeGreaterThanOrEqual(1000);
    expect(transport.sent.filter((r) => r.payload.method === 'sc').length).toBe(scBefore);
    expect(sentEventKeys(transport)).toEqual(['purchase']);
  });

  it('displays the content that arrives and asks for nothing while it is displayed', async () => {
    const state = { sbs: answer({ e: ['purchase', 'again'] }) };
    const { client, transport, baseline } = await start(state);
    state.content = true;
    client.events.track({ key: 'purchase' });
    await settle();
    expect(document.getElementById(IFRAME)).not.toBeNull();
    expect(contentRequests(transport).length).toBe(baseline + 1);
    client.events.track({ key: 'again' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(contentRequests(transport).length).toBe(baseline + 1);
  });

  it('a view is a trigger when it starts and when it ends, by its whole name from "v"', async () => {
    const { client, transport, baseline } = await start({ sbs: answer({ v: ['Checkout'] }) });
    client.views.startAutoStoppedView('Checkout page');
    await settle();
    expect(contentRequests(transport).length).toBe(baseline);
    client.views.startAutoStoppedView('Checkout');
    await settle();
    expect(contentRequests(transport).length).toBe(baseline + 1);
    await vi.advanceTimersByTimeAsync(3000);
    const afterStart = contentRequests(transport).length;
    client.views.stop();
    await settle();
    expect(contentRequests(transport).length).toBe(afterStart + 1);
  });

  it('compares the view name as the app passed it, before the key length limit cuts it', async () => {
    const { client, transport, baseline } = await start({ sbs: answer({ v: ['Checkout'] }) }, { maxKeyLength: 5 });
    client.views.startAutoStoppedView('Checkout');
    await settle();
    expect(contentRequests(transport).length).toBe(baseline + 1);
  });

  it('"[CLY]_view" in "e" makes a view of any name a trigger', async () => {
    const { client, transport, baseline } = await start({ sbs: answer({ e: ['[CLY]_view'] }) });
    client.views.startAutoStoppedView('Any');
    await settle();
    expect(contentRequests(transport).length).toBe(baseline + 1);
  });

  it('a new session, a sent user property, a recorded error and a consent change are triggers', async () => {
    const jt = { e: ['[CLY]_session', '[CLY]_crash', '[CLY]_consent'], p: ['custom.plan', 'email'] };
    const { client, transport, baseline } = await start({ sbs: answer(jt) }, { requireConsent: true, consent: ['sessions', 'events', 'users', 'crashes', 'content'] });
    let expected = baseline;
    // a profile update goes out right away; its round asks for content once it was sent, as in countly-sdk-js
    const expectRound = async (wait = 50) => {
      await vi.advanceTimersByTimeAsync(wait);
      expected += 1;
      expect(contentRequests(transport).length).toBe(expected);
      await vi.advanceTimersByTimeAsync(3000);
      expected = contentRequests(transport).length;
    };
    client.sessions.begin();
    await expectRound();
    client.users.setProperty('plan', 'pro');
    client.users.save();
    await expectRound(600);
    client.users.setProperty('other', 'x');
    client.users.save();
    await settle();
    expect(contentRequests(transport).length).toBe(expected);
    client.users.set({ email: 'a@example.com' });
    client.users.save();
    await expectRound(600);
    client.crashes.report(new Error('handled'), undefined, { nonfatal: true });
    await expectRound();
    client.giveConsent(['views']);
    // the consent request goes out after its 1 s batching, right away, and the round asks once it was sent
    await vi.advanceTimersByTimeAsync(1600);
    expected += 1;
    expect(contentRequests(transport).length).toBe(expected);
  });

  it('"[CLY]_property_update" makes a user property of any name a trigger', async () => {
    const { client, transport, baseline } = await start({ sbs: answer({ e: ['[CLY]_property_update'] }) });
    client.users.setProperty('anything', 1);
    client.users.save();
    // the profile update goes out first, and the round asks for content once it was sent
    await vi.advanceTimersByTimeAsync(600);
    expect(contentRequests(transport).length).toBe(baseline + 1);
  });

  it('the same trigger starts another round only after its gap: 10 seconds for a listed event, 60 for any view', async () => {
    const storage = memoryStorage();
    const { client, transport, baseline } = await start({ sbs: answer({ e: ['purchase', '[CLY]_view'] }) }, { storage });
    client.events.track({ key: 'purchase' });
    await vi.advanceTimersByTimeAsync(4000);
    const afterFirst = contentRequests(transport).length;
    expect(afterFirst).toBe(baseline + 3);
    client.events.track({ key: 'purchase' });
    await vi.advanceTimersByTimeAsync(4000);
    expect(contentRequests(transport).length).toBe(afterFirst);
    expect(sentEventKeys(transport)).toEqual(['purchase']);
    await vi.advanceTimersByTimeAsync(2100);
    client.events.track({ key: 'purchase' });
    await vi.advanceTimersByTimeAsync(4000);
    const afterSecond = contentRequests(transport).length;
    expect(afterSecond).toBe(afterFirst + 3);

    client.views.startAutoStoppedView('A');
    await vi.advanceTimersByTimeAsync(4000);
    const afterView = contentRequests(transport).length;
    expect(afterView).toBe(afterSecond + 3);
    await vi.advanceTimersByTimeAsync(20000);
    const beforeNext = contentRequests(transport).length;
    client.views.startAutoStoppedView('B');
    await settle();
    expect(contentRequests(transport).filter((r) => r.at >= Date.now() - 60).length).toBe(1);
    expect(contentRequests(transport).length).toBe(beforeNext + 1);
    expect(JSON.parse(await storage.get('countly:TEST_KEY:ct_gaps'))).toMatchObject({ purchase: expect.any(Number), '[CLY]_view': expect.any(Number) });
  });

  it('keeps the gap in storage, so it holds on the next page', async () => {
    const storage = memoryStorage();
    const state = { sbs: answer({ e: ['purchase'] }) };
    const first = await start(state, { storage });
    first.client.events.track({ key: 'purchase' });
    await vi.advanceTimersByTimeAsync(3000);

    const second = await start(state, { storage, transport: routed(state) });
    second.client.events.track({ key: 'purchase' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(contentRequests(second.transport).length).toBe(second.baseline);
  });

  it('asks for nothing after exitContentZone and without the content consent, and does not send the queue early', async () => {
    const left = await start({ sbs: answer({ e: ['purchase'] }) });
    left.client.content.exitContentZone();
    left.client.events.track({ key: 'purchase' });
    await settle();
    expect(contentRequests(left.transport).length).toBe(left.baseline);
    expect(sentEventKeys(left.transport)).toEqual([]);
    await left.client.destroy();

    const noConsent = await start({ sbs: answer(undefined, { jte: ['purchase'] }) }, { requireConsent: true, consent: ['events'] }, { inZone: false });
    noConsent.client.events.track({ key: 'purchase' });
    await settle();
    expect(contentRequests(noConsent.transport)).toHaveLength(0);
    expect(sentEventKeys(noConsent.transport)).toEqual([]);
  });

  it('checks again what was recorded before the first behavior settings answer of the run', async () => {
    const state = { sbs: answer({ e: ['[CLY]_session'] }), holdSbs: true };
    const transport = routed(state);
    const client = createTestClient({ transport, disableSBSUpdates: false, behaviorSettings: { c: { ecz: true } } })
      .use(sessions()).use(events()).use(content());
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(4100);
    const baseline = contentRequests(transport).length;
    expect(baseline).toBe(1);
    transport.releaseSbs();
    await settle();
    expect(contentRequests(transport).length).toBe(baseline + 1);
  });

  it('stores the content triggers with the answer and follows them at the next init, before the fetch answers', async () => {
    const storage = memoryStorage();
    const first = await start({ sbs: answer({ e: ['purchase'] }) }, { storage }, { inZone: false });
    expect(JSON.parse(await storage.get('countly:TEST_KEY:sbs')).rawResponse.jt).toEqual({ e: ['purchase'] });
    expect(first.client.appKey).toBe('TEST_KEY');

    const state = { sbs: answer({ e: ['purchase'] }), holdSbs: true };
    const second = await start(state, { storage, transport: routed(state) });
    second.client.events.track({ key: 'purchase' });
    await settle();
    expect(contentRequests(second.transport).length).toBe(second.baseline + 1);
  });

  it('follows content triggers given with the behavior settings at init', async () => {
    const { client, transport, baseline } = await start({}, { disableSBSUpdates: true, behaviorSettings: { c: {}, jt: { e: ['purchase'] } } });
    client.events.track({ key: 'purchase' });
    await settle();
    expect(contentRequests(transport).length).toBe(baseline + 1);
  });

  it('ignores a value of the wrong type with a warning', async () => {
    const { client, transport, logs, baseline } = await start({ sbs: answer({ e: 'purchase', v: [7, '', 'Home'] }) });
    expect(logs.some(([l, m]) => l === 'warn' && /content triggers/i.test(m) && /\[e\]/.test(m))).toBe(true);
    client.events.track({ key: 'purchase' });
    await settle();
    expect(contentRequests(transport).length).toBe(baseline);
    client.views.startAutoStoppedView('Home');
    await settle();
    expect(contentRequests(transport).length).toBe(baseline + 1);
  });

  it('a trigger recorded while a round is going on starts one more round after it, and a newer round replaces the retries of the older one', async () => {
    const { client, transport, baseline } = await start({ sbs: answer({ e: ['first', 'second'] }) });
    client.events.track({ key: 'first' });
    await settle();
    expect(contentRequests(transport).length).toBe(baseline + 1);
    client.events.track({ key: 'second' });
    await settle();
    expect(sentEventKeys(transport)).toEqual(['first', 'second']);
    expect(contentRequests(transport).length).toBe(baseline + 2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(contentRequests(transport).length).toBe(baseline + 4);
  });

  it('after halt, recording a listed event neither throws nor sends', async () => {
    const { client, transport } = await start({ sbs: answer({ e: ['purchase'] }) });
    client.halt();
    const sentBefore = transport.sent.length;
    expect(() => client.events.track({ key: 'purchase' })).not.toThrow();
    await settle();
    expect(transport.sent.length).toBe(sentBefore);
  });
});

describe('disableAutoContentTriggers', () => {
  it('does not ask for the content triggers and ignores them; the journey trigger events apply', async () => {
    const { client, transport } = await start({ sbs: answer({ e: ['purchase'] }, { jte: ['legacy_event'] }) }, { disableAutoContentTriggers: true }, { inZone: false });
    expect(transport.sent.find((r) => r.payload.method === 'sc').payload.jt).toBeUndefined();
    client.events.track({ key: 'purchase' });
    await settle();
    expect(contentRequests(transport)).toHaveLength(0);
    client.events.track({ key: 'legacy_event' });
    await settle();
    expect(contentRequests(transport)).toHaveLength(1);
  });
});

describe('journey trigger events and views (jte, jtv), deprecated', () => {
  it('apply while the answer has no content triggers, also while the content zone is not wanted, for custom events and for views', async () => {
    const { client, transport } = await start({ sbs: answer(undefined, { jte: ['purchase', '[CLY]_star_rating'], jtv: ['Checkout'] }) }, {}, { inZone: false });
    client.events.track({ key: 'purchase' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(contentRequests(transport)).toHaveLength(3);
    client.events.track({ key: '[CLY]_star_rating', segmentation: { rating: 5, widget_id: 'w' } }, { recordedBySdk: true });
    await vi.advanceTimersByTimeAsync(3000);
    expect(contentRequests(transport)).toHaveLength(3);
    client.views.startAutoStoppedView('Checkout');
    await vi.advanceTimersByTimeAsync(3000);
    expect(contentRequests(transport)).toHaveLength(6);
    client.views.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(contentRequests(transport)).toHaveLength(9);
  });

  it('are ignored once an answer has content triggers, even empty ones', async () => {
    const { client, transport, baseline } = await start({ sbs: answer({}, { jte: ['purchase'], jtv: ['Checkout'] }) });
    client.events.track({ key: 'purchase' });
    client.views.startAutoStoppedView('Checkout');
    await settle();
    expect(contentRequests(transport).length).toBe(baseline);
  });
});

describe('ecz decides only the content zone entry at init (guide § Content Zone, Server Settings)', () => {
  it('enters at init when the settings in use have ecz on, and a later answer that turns it off does not exit', async () => {
    const state = { sbs: answer({}, { ecz: false }) };
    const transport = routed(state);
    const client = createTestClient({ transport, disableSBSUpdates: false, behaviorSettings: { c: { ecz: true } } }).use(events()).use(content());
    await client.ready;
    await vi.advanceTimersByTimeAsync(4100);
    expect(contentRequests(transport)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30000);
    expect(contentRequests(transport)).toHaveLength(2);
  });

  it('a later answer that turns ecz on does not enter the content zone', async () => {
    const storage = memoryStorage();
    await storage.set('countly:TEST_KEY:sbs', JSON.stringify({ fetchedAt: T, rawResponse: { v: 1, t: 1, c: { ecz: false } } }));
    const transport = routed({ sbs: answer({}, { ecz: true }) });
    const client = createTestClient({ transport, storage, disableSBSUpdates: false }).use(events()).use(content());
    await client.ready;
    await vi.advanceTimersByTimeAsync(40000);
    expect(contentRequests(transport)).toHaveLength(0);
    expect(client._internals.behaviorSettings.get('ecz')).toBe(true);
  });

  it('on a first start, with no settings stored at init, the first answer decides', async () => {
    const transport = routed({ sbs: answer({}, { ecz: true }) });
    const client = createTestClient({ transport, disableSBSUpdates: false }).use(events()).use(content());
    await client.ready;
    await vi.advanceTimersByTimeAsync(4100);
    expect(contentRequests(transport)).toHaveLength(1);
  });

  it('on a first start, does not enter after the app left the content zone', async () => {
    const state = { sbs: answer({}, { ecz: true }), holdSbs: true };
    const transport = routed(state);
    const client = createTestClient({ transport, disableSBSUpdates: false }).use(events()).use(content());
    await client.ready;
    client.content.enterContentZone();
    client.content.exitContentZone();
    transport.releaseSbs();
    await vi.advanceTimersByTimeAsync(4100);
    expect(contentRequests(transport)).toHaveLength(0);
  });
});
