// The scroll depth is recorded once per view: when the next view starts and when the page is left (guide § Heatmaps).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createClient, events, views, scrolls } from '../../../../src/entries/browser.js';
import Countly from '../../../../src/legacy/index.js';
import { getViewportHeight } from '../../../../src/plugins/browser/dom-dims.js';

const APP = 'LEFT_PAGE_KEY';
let depth = 0;
const scrollTo = (y) => { depth = y; window.dispatchEvent(new Event('scroll')); };
const leave = () => window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
const comeBack = () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
/**
 * The scroll events in the storage that the next page of the site reads, also in another tab.
 * @returns {Array<any>} the events
 */
const handedOver = () => Object.keys(localStorage).filter((key) => /queue$/.test(key))
  .flatMap((key) => JSON.parse(localStorage.getItem(key)))
  .flatMap((request) => { const list = request.events ?? request.payload?.events ?? []; return typeof list === 'string' ? JSON.parse(list) : list; })
  .filter((event) => event.key === '[CLY]_action');
const depths = () => handedOver().map((event) => event.segmentation.y - getViewportHeight());

const dropIn = async (extra) => {
  const instance = Countly.init({ app_key: APP, url: 'https://sdk.test.invalid', test_mode: true, disable_sdk_behavior_settings_updates: true, ...extra });
  await instance.ready;
  Countly.track_sessions();
  Countly.track_pageview('/home');
  Countly.track_scrolls();
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  depth = 0;
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => depth });
});
afterEach(() => {
  Countly.halt();
  delete window.scrollY;
  localStorage.clear();
  sessionStorage.clear();
});

describe('the scroll depth of a page that is left without beforeunload, as phones do', () => {
  it('is handed over with the rest of the queue by the drop-in build', async () => {
    await dropIn();
    scrollTo(900);
    leave();
    expect(depths()).toEqual([900]);
    leave();
    expect(depths()).toEqual([900]);
  });

  it('is handed over with the rest of the queue by the npm client', async () => {
    const client = createClient({ appKey: APP, url: 'https://sdk.test.invalid', testMode: true, disableSBSUpdates: true, disableHealthCheck: true })
      .use(events()).use(views()).use(scrolls());
    await client.ready;
    client.views.startAutoStoppedView('/home');
    scrollTo(900);
    leave();
    expect(depths()).toEqual([900]);
    await client.destroy();
  });
});

describe('a page of a single-page app that track_pageview ignores', () => {
  it('ends the scroll depth of the page before it, and has none itself', async () => {
    await dropIn();
    scrollTo(500);
    Countly.track_pageview('/internal', ['internal']);
    scrollTo(3000);
    Countly.track_pageview('/next');
    scrollTo(200);
    leave();
    expect(depths()).toEqual([500, 200]);
  });
});

describe('a page that is shown again', () => {
  it('starts a new scroll depth with its next view, after the back button', async () => {
    await dropIn();
    scrollTo(900);
    leave();
    comeBack();
    Countly.track_pageview('/home');
    scrollTo(300);
    leave();
    expect(depths()).toEqual([900, 300]);
  });

  it('records no second scroll depth for the same view', async () => {
    await dropIn();
    scrollTo(900);
    leave();
    comeBack();
    scrollTo(1200);
    leave();
    expect(depths()).toEqual([900]);
  });

  it('goes on with the views after the visitor stayed on the page', async () => {
    await dropIn();
    scrollTo(900);
    window.dispatchEvent(new Event('beforeunload'));
    Countly.track_pageview('/next');
    scrollTo(300);
    Countly.track_pageview('/last');
    leave();
    expect(depths()).toEqual([900, 300, 0]);
  });
});
