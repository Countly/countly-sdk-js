import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'TEMP_CONSENT_KEY';
let sent;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const start = (extra) => Countly.init({
  app_key: APP, url: 'https://try.count.ly', require_consent: true, enable_temp_consent_mode: true, remote_config: true,
  fake_request_handler: (request) => {
    sent.push(request.params);
    return { status: 200, responseText: request.params.method === 'sc' ? '{"v":1,"t":1,"c":{}}' : request.params.method === 'rc' ? '{"color":"red"}' : '{"result":"Success"}' };
  },
  ...extra,
});
const visit = () => {
  Countly.track_sessions();
  Countly.track_pageview('/home');
  Countly.add_event({ key: 'before_decision' });
  Countly.user_details({ name: 'Ada' });
  Countly.userData.save();
};
const keysSent = () => sent.filter((p) => p.events).flatMap((p) => (typeof p.events === 'string' ? JSON.parse(p.events) : p.events).map((e) => e.key));
const storedText = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
/** Leave the page for another one of the site, which finds what this one stored. */
const leavePage = () => {
  const stored = [localStorage, sessionStorage].map((storage) => ({ ...storage }));
  Countly.halt();
  [localStorage, sessionStorage].forEach((storage, i) => {
    storage.clear();
    for (const key of Object.keys(stored[i])) storage.setItem(key, stored[i][key]);
  });
};

beforeEach(() => { sent = []; localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { Countly.halt(); localStorage.clear(); sessionStorage.clear(); });

describe('enable_temp_consent_mode', () => {
  it('keeps the visit in memory until the visitor accepts, and then sends it', async () => {
    const instance = start();
    visit();
    await instance.ready;
    await sleep(700);
    expect(sent).toEqual([]);
    expect(Object.keys(localStorage).sort()).toEqual([`${APP}/cly_id`, `${APP}/cly_id_type`]);
    expect(Object.keys(sessionStorage)).toEqual([]);
    expect([Countly.check_consent('events'), Countly.check_any_consent()]).toEqual([false, false]);
    Countly.add_all_consents();
    expect(Countly.check_consent('events')).toBe(true);
    await vi.waitFor(() => expect(keysSent()).toEqual(expect.arrayContaining(['[CLY]_view', 'before_decision'])), { timeout: 3000 });
    expect(sent.filter((p) => p.begin_session)).toHaveLength(1);
    expect(sent.some((p) => String(p.user_details).includes('Ada'))).toBe(true);
    await vi.waitFor(() => expect(sent.some((p) => p.method === 'rc')).toBe(true), { timeout: 3000 });
  });

  it('takes a call with the list Countly.features as a decision, also through the queue', async () => {
    const instance = start();
    visit();
    await instance.ready;
    Countly.q.push(['add_consent', 'events']);
    await sleep(700);
    expect(sent).toEqual([]);
    Countly.q.push(['add_consent', Countly.features]);
    await vi.waitFor(() => expect(keysSent()).toContain('before_decision'), { timeout: 3000 });
  });

  it('deletes the visit when the visitor refuses, and when the page is left without a decision', async () => {
    const instance = start();
    visit();
    await instance.ready;
    window.dispatchEvent(new Event('pagehide'));
    expect(storedText()).not.toContain('before_decision');
    Countly.remove_all_consents();
    await sleep(1800);
    expect(sent.filter((p) => p.events || p.begin_session || p.user_details)).toEqual([]);
    expect(sent.some((p) => p.consent)).toBe(true);
    expect(storedText()).not.toContain('before_decision');
    Countly.add_event({ key: 'after_refusal' });
    await sleep(600);
    expect(keysSent()).toEqual([]);
  });

  it('drops the kept requests of a previous app key with remove_different_app_keys_from_queue', async () => {
    const instance = start();
    visit();
    await instance.ready;
    Countly.change_app_key('OTHER_KEY');
    Countly.add_event({ key: 'for_the_new_app' });
    Countly.remove_different_app_keys_from_queue();
    Countly.add_all_consents();
    await vi.waitFor(() => expect(keysSent()).toContain('for_the_new_app'), { timeout: 3000 });
    expect(keysSent()).not.toContain('before_decision');
    expect(sent.filter((p) => p.app_key === APP)).toEqual([]);
  });

  it('keeps the visitor who turns offline mode on before the decision and off on the next page', async () => {
    await start().ready;
    const id = Countly.get_device_id();
    Countly.enable_offline_mode();
    await sleep(50);
    leavePage();
    await start().ready;
    expect(Countly.get_device_id()).toBe('[CLY]_temp_id');
    Countly.disable_offline_mode();
    await vi.waitFor(() => expect(Countly.get_device_id()).toBe(id));
  });

  it('does nothing without the option: a call before the consent is not kept', async () => {
    const instance = start({ enable_temp_consent_mode: false });
    visit();
    await instance.ready;
    Countly.add_all_consents();
    Countly.add_event({ key: 'with_consent' });
    await vi.waitFor(() => expect(keysSent()).toContain('with_consent'), { timeout: 3000 });
    expect(keysSent()).not.toContain('before_decision');
  });
});
