import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { spaViews } from '../../../src/plugins/browser/spa-views/index.js';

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
  if (plugins.includes('sessions')) client.use(sessions());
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

  it('pauses while the browser keeps the page for the back button', async () => {
    await start();
    client.views.start('manual');
    vi.advanceTimersByTime(3 * SECOND);
    pageEvent('pagehide', true);
    vi.advanceTimersByTime(100 * SECOND);
    pageEvent('pageshow', true);
    vi.advanceTimersByTime(1 * SECOND);
    client.views.stopAllViews();
    expect(ends()).toEqual([['manual', 4]]);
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

describe('the first view of a session of the classic SDK', () => {
  it('is the view the page recorded just before the session began', async () => {
    await start({ webSdkRules: true }, 'sessions');
    client.views.startAutoStoppedView('first');
    client.sessions.begin();
    client.views.startAutoStoppedView('second');
    expect(starts()).toEqual(['first start', 'second']);
  });

  it('is the next view when no view is open', async () => {
    await start({ webSdkRules: true }, 'sessions');
    client.views.startAutoStoppedView('first');
    client.views.stopAllViews();
    client.sessions.begin();
    client.views.startAutoStoppedView('second');
    expect(starts()).toEqual(['first', 'second start']);
  });
});
