// The browser gives its version, the version of the operating system and the phone model a moment after the page asks
// for them. Only the first page of a visitor holds its requests for them: they are stored for the pages after it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClient, metrics, sessions } from '../../../src/entries/browser.js';
import Countly from '../../../src/legacy/index.js';
import { fakeTransport } from '../../../src/testing/index.js';

const APP = 'DETAILS';
const PHONE = { platform: 'Android', platformVersion: '16.0.0', model: 'Pixel 10', fullVersionList: [{ brand: 'Google Chrome', version: '159.0.1' }] };
let answer;
let client;

/** Makes the browser give its details only when the test calls `answer`. */
const slowBrowser = () => {
  const details = new Promise((resolve) => { answer = async (values = PHONE) => { resolve(values); await new Promise((r) => setTimeout(r, 0)); }; });
  Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Android', mobile: true, brands: [], getHighEntropyValues: () => details }, configurable: true });
};
const openPage = async (extra) => {
  if (client) await client.destroy();
  slowBrowser();
  client = createClient({
    appKey: APP, url: 'https://t', transport: fakeTransport({ alwaysOk: true }), botDetection: false, manualSessionControl: true,
    disableSBSUpdates: true, disableHealthCheck: true, heartbeatMs: 1_000_000, sessionCookie: false, ...extra,
  }).use(metrics()).use(sessions({ sessionCookie: false }));
  await client.ready;
  return client;
};
/** The device metrics of the session request that was sent, without a wait for the browser, or undefined. */
const sentSession = async () => {
  client.sessions.begin();
  await client._drainQueueOnce();
  return client.config.transport.sent.map((r) => r.payload).filter((p) => p.begin_session).map((p) => p.metrics)[0];
};
const stored = () => JSON.parse(localStorage.getItem(`countly:${APP}:browser`));

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(async () => {
  if (client) await client.destroy();
  client = null;
  delete navigator.userAgentData;
  localStorage.clear();
  sessionStorage.clear();
});

describe('browser details stored for the next pages', () => {
  it('are waited for on the first page only', async () => {
    await openPage();
    expect(await sentSession()).toBeUndefined();
    await answer();
    expect(stored()).toEqual({
      of: navigator.userAgent,
      hints: { platform: 'Android', platformVersion: '16.0.0', model: 'Pixel 10', browserName: 'Google Chrome', browserVersion: '159.0.1', windowsVersion: null },
    });
    await openPage();
    expect(await sentSession()).toMatchObject({ _os: 'Android', _os_version: '16.0.0', _browser_version: '159.0.1' });
  });

  it('are replaced by what the browser says on the next page', async () => {
    await openPage();
    await answer();
    await openPage();
    await answer({ ...PHONE, platformVersion: '17.0.0' });
    expect(stored().hints.platformVersion).toBe('17.0.0');
    expect(await sentSession()).toMatchObject({ _os_version: '17.0.0' });
  });

  it('are not used for another browser version, or when the entry is broken', async () => {
    for (const text of [JSON.stringify({ of: 'Another browser', hints: { platform: 'Android', platformVersion: '1' } }), '{broken', 'null']) {
      localStorage.setItem(`countly:${APP}:browser`, text);
      await openPage();
      expect(await sentSession()).toBeUndefined();
    }
  });

  it('are stored with the metrics consent only, and deleted when it is removed', async () => {
    await openPage({ requireConsent: true });
    await answer();
    expect(stored()).toBeNull();
    client.giveConsent(['sessions', 'metrics']);
    expect(stored().hints.model).toBe('Pixel 10');
    client.removeConsent('metrics');
    expect(stored()).toBeNull();
  });

  it('are not stored for an ignored visitor, nor in a cookie', async () => {
    await openPage({ ignoreVisitor: true });
    await answer();
    expect(stored()).toBeNull();
    await openPage({ storage: 'cookie' });
    await answer();
    expect(document.cookie).not.toContain('browser');
  });

  it('are not in a cookie of the drop-in build either, also when it uses cookies because localStorage is not available', async () => {
    for (const refused of [false, true]) {
      slowBrowser();
      if (refused) vi.stubGlobal('localStorage', { length: 0, key: () => null, getItem: () => null, setItem: () => { throw new Error('denied'); }, removeItem: () => {} });
      const instance = Countly.init({
        app_key: APP, url: 'https://t', disable_sdk_behavior_settings_updates: true, disable_health_check: true, interval: 1_000_000, ...(refused ? {} : { storage: 'cookie' }),
        fake_request_handler: () => ({ status: 200, responseText: '{"result":"Success"}' }),
      });
      await instance.ready;
      await answer();
      vi.unstubAllGlobals();
      expect(document.cookie).toContain(`${APP}/cly_id=`);
      expect(document.cookie).not.toContain('cly_browser');
      Countly.halt();
      for (const cookie of document.cookie.split('; ')) document.cookie = `${cookie.split('=')[0]}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    }
  });

  it('are shared with countly-sdk-web by the drop-in build', async () => {
    slowBrowser();
    const init = () => Countly.init({
      app_key: APP, url: 'https://t', disable_sdk_behavior_settings_updates: true, disable_health_check: true, interval: 1_000_000,
      fake_request_handler: () => ({ status: 200, responseText: '{"result":"Success"}' }),
    });
    await init().ready;
    await answer();
    const entry = localStorage.getItem(`${APP}/cly_browser`);
    expect(JSON.parse(entry)).toMatchObject({ of: navigator.userAgent, hints: { model: 'Pixel 10' } });
    Countly.halt();
    localStorage.setItem(`${APP}/cly_browser`, entry);
    slowBrowser();
    const instance = init();
    expect(instance.metrics.snapshot()).toMatchObject({ osVersion: '16.0.0' });
    Countly.halt();
  });
});
