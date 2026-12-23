import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { spaViews } from '../../../src/plugins/browser/spa-views/index.js';
import { browserStorage, memoryBackend } from '../../../src/adapters/browser/storage.js';

const SECOND = 1000;
let hidden;
let focused;
let client;

const show = (visible) => {
  hidden = !visible;
  document.dispatchEvent(new Event('visibilitychange'));
};
const focus = (has) => {
  focused = has;
  window.dispatchEvent(new Event(has ? 'focus' : 'blur'));
};
const pageEvent = (name, persisted) => {
  const event = new Event(name);
  Object.defineProperty(event, 'persisted', { value: persisted });
  window.dispatchEvent(event);
};
const viewEvents = () => {
  const { eq, rq } = client.snapshotQueues();
  return [...rq.flatMap((envelope) => envelope.payload.events ?? []), ...eq].filter((event) => event.key === '[CLY]_view');
};
const starts = () => viewEvents().filter((e) => e.segmentation.visit === 1).map((e) => e.segmentation.name + (e.segmentation.start ? ' start' : ''));
const ends = () => viewEvents().filter((e) => e.dur !== undefined).map((e) => [e.segmentation.name, e.dur]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1797900000000);
  hidden = false;
  focused = true;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
});
afterEach(async () => {
  await client.destroy();
  delete document.hidden;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const start = async (config, ...plugins) => {
  client = createTestClient({ appKey: 'K', url: 'https://t.example', testMode: true, testModeEq: true, manualSessionControl: true, ...config });
  client.use(events());
  const sessionOptions = plugins.find((plugin) => typeof plugin === 'object');
  if (sessionOptions || plugins.includes('sessions')) client.use(sessions(sessionOptions));
  client.use(views());
  if (plugins.includes('spa')) client.use(spaViews({ initialView: true, nameExtractor: () => 'page' }));
  await vi.advanceTimersByTimeAsync(0);
  await client.ready;
};

describe('the time of a view', () => {
  it('does not count while the page is hidden, for every running view', async () => {
    await start();
    const manual = client.views.start('manual');
    client.views.startAutoStoppedView('auto');
    vi.advanceTimersByTime(2 * SECOND);
    show(false);
    vi.advanceTimersByTime(60 * SECOND);
    show(true);
    vi.advanceTimersByTime(3 * SECOND);
    client.views.stopAllViews();
    expect(ends()).toEqual([['manual', 5], ['auto', 5]]);
    expect(starts()).toEqual(['manual', 'auto']);
    expect(manual).toBeTypeOf('string');
  });

  it('is what it was when the page got hidden for a view that ends in the meantime, and nothing for one that starts then', async () => {
    await start();
    client.views.startAutoStoppedView('first');
    vi.advanceTimersByTime(4 * SECOND);
    show(false);
    vi.advanceTimersByTime(60 * SECOND);
    client.views.startAutoStoppedView('second');
    vi.advanceTimersByTime(60 * SECOND);
    client.views.startAutoStoppedView('third');
    show(true);
    vi.advanceTimersByTime(2 * SECOND);
    client.views.stopAllViews();
    expect(ends()).toEqual([['first', 4], ['second', 0], ['third', 2]]);
  });

  it('starts when a page that opened hidden is shown', async () => {
    hidden = true;
    await start();
    client.views.startAutoStoppedView('page');
    vi.advanceTimersByTime(30 * SECOND);
    show(true);
    vi.advanceTimersByTime(6 * SECOND);
    client.views.stopAllViews();
    expect(ends()).toEqual([['page', 6]]);
  });

  it('counts for a page without the focus, unless the classic SDK tracks the sessions, which counts neither then', async () => {
    await start();
    client.views.startAutoStoppedView('page');
    focus(false);
    vi.advanceTimersByTime(5 * SECOND);
    client.views.stopAllViews();
    expect(ends()).toEqual([['page', 5]]);
    await client.destroy();
    focused = true;
    await start({ webSdkRules: true }, 'sessions');
    client.sessions._startAutomatic();
    client.views.startAutoStoppedView('page');
    vi.advanceTimersByTime(2 * SECOND);
    focus(false);
    vi.advanceTimersByTime(5 * SECOND);
    focus(true);
    vi.advanceTimersByTime(1 * SECOND);
    client.views.stopAllViews();
    expect(ends()).toEqual([['page', 3]]);
  });

  it('is reported for every running view when the page is left', async () => {
    await start();
    client.views.start('manual');
    client.views.startAutoStoppedView('auto');
    vi.advanceTimersByTime(3 * SECOND);
    pageEvent('pagehide', false);
    expect(ends()).toEqual([['manual', 3], ['auto', 3]]);
  });

  it('is reported also when the browser keeps the page for the back button, as it may never show it again', async () => {
    await start();
    client.views.start('manual');
    client.views.startAutoStoppedView('auto');
    vi.advanceTimersByTime(3 * SECOND);
    pageEvent('pagehide', true);
    expect(ends()).toEqual([['manual', 3], ['auto', 3]]);
    pageEvent('pageshow', true);
    vi.advanceTimersByTime(5 * SECOND);
    client.views.stopAllViews();
    expect(ends()).toHaveLength(2);
  });
});

describe('the session time of a page that is left', () => {
  const requests = () => client.snapshotQueues().rq.map(({ payload: p }) => (p.begin_session ? 'begin' : p.end_session ? 'end ' + p.session_duration : p.session_duration !== undefined ? 'update ' + p.session_duration : null)).filter(Boolean);

  it('is sent also when the browser keeps the page, and the session goes on when the page comes back', async () => {
    await start({ manualSessionControl: false }, 'sessions');
    vi.advanceTimersByTime(4 * SECOND);
    pageEvent('pagehide', true);
    expect(requests()).toEqual(['begin', 'update 4']);
    vi.advanceTimersByTime(100 * SECOND);
    pageEvent('pageshow', true);
    vi.advanceTimersByTime(3 * SECOND);
    pageEvent('pagehide', true);
    expect(requests(), 'without the time in between').toEqual(['begin', 'update 4', 'update 3']);
    vi.advanceTimersByTime(31 * 60 * SECOND);
    pageEvent('pageshow', true);
    expect(requests(), 'a new session after the earlier one expired').toEqual(['begin', 'update 4', 'update 3', 'begin']);
  });

  it('goes on after a long time when the later pages of the visit extended it, and begins anew when one of them ended it', async () => {
    const stored = memoryBackend();
    await start({ storage: browserStorage(stored), manualSessionControl: false }, 'sessions');
    const begins = () => client.snapshotQueues().rq.filter((envelope) => envelope.payload.begin_session).length;
    expect(begins()).toBe(1);
    pageEvent('pagehide', true);
    vi.advanceTimersByTime(40 * 60 * SECOND);
    stored.setItem('countly:K:cly_session', String(Math.floor(Date.now() / 1000) + 20 * 60));
    pageEvent('pageshow', true);
    expect(begins()).toBe(1);
    pageEvent('pagehide', true);
    stored.removeItem('countly:K:cly_session');
    pageEvent('pageshow', true);
    expect(begins()).toBe(2);
  });

  it('is sent for a session that the app began, which goes on too but is not begun anew', async () => {
    await start(undefined, 'sessions');
    client.sessions.begin();
    vi.advanceTimersByTime(4 * SECOND);
    pageEvent('pagehide', true);
    pageEvent('pageshow', true);
    vi.advanceTimersByTime(2 * SECOND);
    client.sessions.end();
    expect(requests()).toEqual(['begin', 'update 4', 'end 2']);
    client.sessions.begin();
    pageEvent('pagehide', true);
    vi.advanceTimersByTime(31 * 60 * SECOND);
    pageEvent('pageshow', true);
    expect(requests().filter((r) => r === 'begin')).toHaveLength(2);
  });

  it('ends a session without a session cookie, and the page that comes back begins a new one', async () => {
    await start({ manualSessionControl: false }, { sessionCookie: false });
    vi.advanceTimersByTime(4 * SECOND);
    pageEvent('pagehide', true);
    pageEvent('pageshow', true);
    expect(requests()).toEqual(['begin', 'end 4', 'begin']);
  });
});

describe('a page that comes back with the back button', () => {
  it('starts its automatic view again', async () => {
    await start(undefined, 'spa');
    vi.advanceTimersByTime(3 * SECOND);
    pageEvent('pagehide', true);
    vi.advanceTimersByTime(100 * SECOND);
    pageEvent('pageshow', true);
    expect(starts()).toEqual(['page', 'page']);
    expect(ends()).toEqual([['page', 3]]);
  });
});

describe('the first view of a session', () => {
  const now = () => Math.floor(Date.now() / 1000);

  it('is the view that a page of the classic SDK recorded before the session began, also long before', async () => {
    await start({ webSdkRules: true, testModeEq: false }, 'sessions');
    client.views.startAutoStoppedView('first');
    client.events.flush();
    vi.advanceTimersByTime(30 * SECOND);
    client.sessions._startAutomatic();
    client.views.startAutoStoppedView('second');
    expect(starts()).toEqual(['first start', 'second']);
  });

  it('is not the view of a page whose session goes on, whether it was recorded before or after the page took it up', async () => {
    for (const config of [{ webSdkRules: true }, { manualSessionControl: false }]) {
      client = createTestClient({ appKey: 'K', url: 'https://t.example', testMode: true, testModeEq: true, initialSessionExpiry: now() + 600, ...config });
      client.use(sessions({ sessionCookie: true })).use(events()).use(views());
      client.views.startAutoStoppedView('before');
      await client.ready;
      if (config.webSdkRules) client.sessions._startAutomatic();
      client.views.startAutoStoppedView('after');
      expect(starts()).toEqual(['before', 'after']);
      await client.destroy();
    }
  });

  it('is told by the referrer on a classic site without a session cookie, where each page is a session of its own', async () => {
    for (const [from, expected] of [['https://search.example/?q=a', ['page start']], [window.location.href, ['page']], ['', ['page']]]) {
      Object.defineProperty(document, 'referrer', { configurable: true, value: from });
      await start({ webSdkRules: true }, { sessionCookie: false });
      client.sessions._startAutomatic();
      client.views.startAutoStoppedView('page');
      expect(starts(), from).toEqual(expected);
      await client.destroy();
    }
    delete document.referrer;
  });

  it('is one view for each visitor of a classic site that tracks no sessions, and none for one that left them to its own calls', async () => {
    const flags = async (config) => {
      await start({ webSdkRules: true, ...config }, 'sessions');
      client.views.startAutoStoppedView('first');
      client.views.startAutoStoppedView('second');
      const seen = [starts(), await client.config.storage.get('countly:K:cly_session')];
      await client.destroy();
      return seen;
    };
    expect(await flags({ initialSessionExpiry: now() - 60 })).toEqual([['first start', 'second'], '0']);
    expect(await flags({ initialSessionExpiry: 0 }), 'the next page').toEqual([['first', 'second'], null]);
    expect(await flags({ sessionsLeftToSite: true })).toEqual([['first', 'second'], null]);
    expect(await flags({ webSdkRules: false }), 'the modular client').toEqual([['first', 'second'], null]);
  });
});
