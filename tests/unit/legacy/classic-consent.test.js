import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';
import { createClient, sessions, events, metrics } from '../../../src/entries/browser.js';

const APP = 'CLASSIC_CONSENT_KEY';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts the classic SDK with consent required and everything it records kept in its queues. */
function start(consents, extra) {
  return Countly.init({
    app_key: APP, url: 'https://try.count.ly', device_id: 'user', test_mode: true, require_consent: true, consents, enable_orientation_tracking: false,
    fake_request_handler: () => ({ status: 200, responseText: '{"result":"Success"}' }), ...extra,
  });
}
const requests = () => Countly._internals.getLocalQueues().requestQ;
const metricKeys = (request) => Object.keys(JSON.parse(request.metrics ?? '{}')).sort();
const consentRequests = () => requests().filter((r) => r.consent).map((r) => JSON.parse(r.consent));

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => {
  Countly.halt();
  delete navigator.userAgentData;
  localStorage.clear();
  sessionStorage.clear();
});

describe('the metrics consent of the classic SDK', () => {
  it('follows the sessions consent while the site has not named it', async () => {
    start([]);
    expect(Countly.check_consent('metrics')).toBe(false);
    Countly.add_consent(['sessions', 'events']);
    expect(Countly.check_consent('metrics')).toBe(true);
    Countly.begin_session();
    await vi.waitFor(() => expect(requests().some((r) => r.begin_session)).toBe(true));
    expect(metricKeys(requests().find((r) => r.begin_session))).toEqual(expect.arrayContaining(['_app_version', '_locale', '_ua']));
    await vi.waitFor(() => expect(consentRequests().pop()).toMatchObject({ sessions: true, events: true, metrics: true, views: false }), { timeout: 2000 });
    Countly.remove_consent('sessions');
    expect(Countly.check_consent('metrics')).toBe(false);
  });

  it('is the site\'s own decision once it names it, in a call, an init option or a group', async () => {
    const instance = start(['sessions']);
    await instance.ready;
    expect(Countly.check_consent('metrics')).toBe(true);
    Countly.remove_consent('metrics');
    Countly.remove_consent('sessions');
    Countly.add_consent('sessions');
    expect(Countly.check_consent('metrics')).toBe(false);
    Countly.halt();
    await start(['sessions', 'metrics']).ready;
    Countly.remove_consent('sessions');
    expect(Countly.check_consent('metrics')).toBe(true);
    Countly.halt();
    await start(['sessions']).ready;
    Countly.group_features({ details: ['metrics', 'location'] });
    expect(Countly.check_consent('metrics')).toBe(false);
    Countly.add_consent('sessions');
    expect(Countly.check_consent('metrics')).toBe(false);
    Countly.add_consent('details');
    expect(Countly.check_consent('metrics')).toBe(true);
  });

  it('is not named by a call with every feature, so it goes on with the sessions consent after it', async () => {
    await start([]).ready;
    const known = Countly.features.filter((feature) => feature !== 'metrics');
    Countly.add_consent(Countly.features);
    Countly.remove_consent(known);
    expect([Countly.check_consent('metrics'), Countly.check_any_consent()]).toEqual([false, false]);
    Countly.remove_consent(Countly.features);
    Countly.add_consent(known);
    expect(Countly.check_consent('metrics')).toBe(true);
    Countly.halt();
    await start(Countly.features).ready;
    Countly.remove_consent(known);
    expect(Countly.check_consent('metrics')).toBe(false);
  });

  it('follows the sessions consent of the next user too', async () => {
    await start(['sessions']).ready;
    Countly.change_id('next_user', false);
    expect(Countly.check_consent('metrics')).toBe(false);
    Countly.add_consent('sessions');
    expect(Countly.check_consent('metrics')).toBe(true);
  });
});

describe('the consent state of the classic SDK', () => {
  it('is sent when a site gives or removes consent, not when it has not yet, so that a late banner changes nothing on the server', async () => {
    await start(undefined).ready;
    await sleep(1300);
    expect(consentRequests()).toEqual([]);
    Countly.add_consent('events');
    await vi.waitFor(() => expect(consentRequests()).toHaveLength(1), { timeout: 2000 });
    expect(consentRequests()[0]).toMatchObject({ events: true, sessions: false });
  });

  const requiresItLater = {
    require_consent: false,
    fake_request_handler: (req) => ({ status: 200, responseText: req.functionName === 'server_config' ? '{"v":1,"t":1,"c":{"cr":true}}' : '{"result":"Success"}' }),
  };

  it.each([
    ['by a call', undefined, () => Countly.add_consent(['sessions', 'events'])],
    ['with the init option', ['sessions', 'events'], () => {}],
  ])('remembers the consent given %s while consent is not required, for a server that starts to require it', async (_, consents, give) => {
    start(consents, requiresItLater);
    give();
    Countly.remove_consent('events');
    expect(Countly.check_consent('events'), 'while it is not required').toBe(true);
    await vi.waitFor(() => expect(Countly.check_consent('events')).toBe(false));
    expect(Countly.check_consent('sessions')).toBe(true);
  });

  it('does not give the remembered consent of a user to the next one', async () => {
    start(['sessions', 'events'], requiresItLater);
    Countly.change_id('next_user', false);
    Countly.add_consent('views');
    await vi.waitFor(() => expect(Countly.check_consent('events')).toBe(false));
    expect([Countly.check_consent('sessions'), Countly.check_consent('views')]).toEqual([false, true]);
  });
});

describe('the user agent client hints', () => {
  const hints = { platform: 'Windows', platformVersion: '15.0.0', fullVersionList: [{ brand: 'Chrome', version: '158.0.1' }], model: '' };
  const withHints = () => {
    Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [], getHighEntropyValues: () => new Promise((resolve) => { setTimeout(() => resolve(hints), 50); }) } });
  };
  const beginMetrics = (client) => client.snapshotQueues().rq.filter((e) => e.payload.begin_session).map((e) => Object.keys(e.payload.metrics ?? {}).sort());

  it('are added to a waiting session only with the metrics consent', async () => {
    withHints();
    const run = async (consent) => {
      const client = createClient({ appKey: APP, url: 'https://try.count.ly', testMode: true, manualSessionControl: true, requireConsent: true, consent })
        .use(sessions()).use(events()).use(metrics());
      await client.ready;
      client.sessions.begin({ force: true });
      await sleep(120);
      const result = beginMetrics(client);
      await client.destroy();
      localStorage.clear();
      sessionStorage.clear();
      return result;
    };
    expect(await run(['sessions'])).toEqual([['_ua']]);
    expect((await run(['sessions', 'metrics']))[0]).toEqual(expect.arrayContaining(['_os', '_os_version', '_browser', '_ua']));
  });
});
