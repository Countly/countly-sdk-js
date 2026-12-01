import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { events } from '../../../../src/plugins/events/index.js';
import { views } from '../../../../src/plugins/views/index.js';
import { spaViews } from '../../../../src/plugins/browser/spa-views/index.js';

/**
 * A window stand-in whose address the test controls: history.pushState and
 * history.replaceState change `location`, and `go` changes it as the back
 * button or a hash link does, with the event the browser fires.
 */
class FakeWindow extends EventTarget {
  constructor(address = '/') {
    super();
    this.location = { pathname: '/', search: '', hash: '' };
    this.setAddress(address);
    const move = (state, title, url) => { this.setAddress(url); };
    this.history = { pushState: move, replaceState: move };
  }

  setAddress(address) {
    const hashAt = address.indexOf('#');
    const beforeHash = hashAt === -1 ? address : address.slice(0, hashAt);
    const queryAt = beforeHash.indexOf('?');
    this.location.hash = hashAt === -1 ? '' : address.slice(hashAt);
    this.location.search = queryAt === -1 ? '' : beforeHash.slice(queryAt);
    this.location.pathname = (queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt)) || this.location.pathname;
  }

  go(address, eventName) {
    this.setAddress(address);
    this.dispatchEvent(new Event(eventName));
  }
}

const T = 1716800000000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(T)); });
afterEach(() => vi.useRealTimers());

const start = async (address, opts = {}, cfg = {}) => {
  const target = address instanceof FakeWindow ? address : new FakeWindow(address);
  const logs = [];
  const client = createTestClient({ testMode: true, testModeEq: true, logger: (msg, level) => logs.push([level, msg]), logLevel: 'verbose', ...cfg })
    .use(events()).use(views()).use(spaViews({ target, initialView: true, ...opts }));
  await client.ready;
  return { client, target, logs };
};
const viewEvents = (client) => client.snapshotQueues().eq.filter((e) => e.key === '[CLY]_view');
const starts = (client) => viewEvents(client).filter((e) => e.segmentation.visit === 1).map((e) => [e.segmentation.name, e.segmentation.view]);
const tick = () => vi.advanceTimersByTimeAsync(0);

describe('automatic view tracking: the pages of a single-page app', () => {
  it('records a view for the page at the start and one for each page change', async () => {
    const { client, target } = await start('/home');
    expect(starts(client)).toEqual([['/home', '/home']]);
    target.history.pushState({}, '', '/pricing');
    await tick();
    target.history.replaceState({}, '', '/pricing/teams');
    await tick();
    target.go('/home', 'popstate');
    await tick();
    expect(starts(client)).toEqual([['/home', '/home'], ['/pricing', '/pricing'], ['/pricing/teams', '/pricing/teams'], ['/home', '/home']]);
    const ends = viewEvents(client).filter((e) => e.dur !== undefined).map((e) => e.segmentation.name);
    expect(ends).toEqual(['/home', '/pricing', '/pricing/teams']);
  });

  it('records a page change once the code that changed the address has finished, so a redirect records only the last page', async () => {
    const { client, target } = await start('/home');
    target.history.pushState({}, '', '/old-link');
    target.history.replaceState({}, '', '/new-place');
    expect(starts(client)).toHaveLength(1);
    await tick();
    expect(starts(client)).toEqual([['/home', '/home'], ['/new-place', '/new-place']]);
  });

  it('a new query string or a link to an anchor on the page records no view', async () => {
    const { client, target } = await start('/list');
    target.history.pushState({}, '', '/list?page=2');
    await tick();
    target.go('/list?page=2#details', 'hashchange');
    await tick();
    expect(starts(client)).toEqual([['/list', '/list']]);
  });

  it('mode "auto" names a hash router page by its route, without the query of the route', async () => {
    const { client, target } = await start('/app#/inbox');
    target.go('/app#/inbox/42?reply=1', 'hashchange');
    await tick();
    target.go('/app#!/settings', 'hashchange');
    await tick();
    expect(starts(client)).toEqual([['/inbox', '/app#/inbox'], ['/inbox/42', '/app#/inbox/42'], ['/settings', '/app#!/settings']]);
  });

  it('mode "history" tells pages apart by the page path only', async () => {
    const { client, target } = await start('/app#/inbox', { mode: 'history' });
    target.go('/app#/sent', 'hashchange');
    await tick();
    target.history.pushState({}, '', '/other#/sent');
    await tick();
    expect(starts(client)).toEqual([['/app', '/app'], ['/other', '/other']]);
  });

  it('mode "hash" takes the route after #, also when it does not start with /', async () => {
    const { client, target } = await start('/app', { mode: 'hash' });
    target.go('/app#inbox', 'hashchange');
    await tick();
    expect(starts(client)).toEqual([['/', '/app#/'], ['inbox', '/app#inbox']]);
  });

  it('an unknown mode is replaced by "auto" with a warning', async () => {
    const { client, logs } = await start('/app#/inbox', { mode: 'router' });
    expect(logs.some(([l, m]) => l === 'warn' && /mode/.test(m) && /auto/.test(m))).toBe(true);
    expect(starts(client)).toEqual([['/inbox', '/app#/inbox']]);
  });

  it('the name and the address the app gives win over the mode', async () => {
    const target = new FakeWindow('/app#/inbox');
    const { client } = await start(target, {
      nameExtractor: () => `Page ${target.location.hash}`,
      urlExtractor: () => `custom:${target.location.hash}`,
    });
    target.go('/app#/sent', 'hashchange');
    await tick();
    expect(starts(client)).toEqual([['Page #/inbox', 'custom:#/inbox'], ['Page #/sent', 'custom:#/sent']]);
  });

  it('leaves out the pages that match an exclusion, a string or a regular expression, and ends the view of the page before', async () => {
    const { client, target } = await start('/home', { exclusions: ['^/admin', /secret$/] });
    target.history.pushState({}, '', '/admin/users');
    await tick();
    expect(starts(client)).toEqual([['/home', '/home']]);
    expect(viewEvents(client).filter((e) => e.dur !== undefined).map((e) => e.segmentation.name)).toEqual(['/home']);
    target.history.pushState({}, '', '/my/secret');
    await tick();
    target.history.pushState({}, '', '/home');
    await tick();
    expect(starts(client)).toEqual([['/home', '/home'], ['/home', '/home']]);
  });

  it('a device ID change without merge starts a view for the page that is shown, under the new ID', async () => {
    const { client, target } = await start('/app#/inbox');
    expect(target.location.hash).toBe('#/inbox');
    client.changeDeviceID('other-user');
    await tick();
    expect(starts(client).at(-1)).toEqual(['/inbox', '/app#/inbox']);
    expect(starts(client)).toHaveLength(1);
    const queued = client.snapshotQueues().rq.flatMap((r) => r.payload.events || []).filter((e) => e.key === '[CLY]_view');
    expect(queued.map((e) => [e.segmentation.name, e.dur !== undefined])).toEqual([['/inbox', false], ['/inbox', true]]);
  });

  it('stops recording after halt', async () => {
    const { client, target } = await start('/home');
    client.halt();
    target.history.pushState({}, '', '/pricing');
    await tick();
    expect(viewEvents(client)).toEqual([]);
  });
});

describe('automatic view tracking and the server setting avt', () => {
  it('avt turns it on over the app\'s choice, and a page whose view is open is not recorded again', async () => {
    const state = { sbs: { v: 1, t: 1, c: {} } };
    const transport = {
      send(req) {
        const body = req.payload && req.payload.method === 'sc' ? JSON.stringify(state.sbs) : '{"result":"Success"}';
        return Promise.resolve({ ok: true, status: 200, body, durationMs: 1 });
      },
    };
    const target = new FakeWindow('/home');
    const { client } = await start(target, { automatic: false }, { transport, disableSBSUpdates: false, getViewUrl: () => target.location.pathname });
    await vi.advanceTimersByTimeAsync(10);
    expect(starts(client)).toEqual([]);
    client.views.startAutoStoppedView('Home by the app');
    expect(starts(client)).toEqual([['Home by the app', '/home']]);

    state.sbs = { v: 1, t: 2, c: { avt: true } };
    await client._internals.behaviorSettings.fetchNow();
    await tick();
    expect(starts(client)).toEqual([['Home by the app', '/home']]);
    target.history.pushState({}, '', '/pricing');
    await tick();
    expect(starts(client)).toEqual([['Home by the app', '/home'], ['/pricing', '/pricing']]);

    state.sbs = { v: 1, t: 3, c: { avt: false } };
    await client._internals.behaviorSettings.fetchNow();
    target.history.pushState({}, '', '/docs');
    await tick();
    expect(starts(client)).toHaveLength(2);
  });
});
