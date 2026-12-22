import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'COLLECT_KEY';

describe('legacy collect_from_forms and collect_from_facebook', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    delete window.FB;
    globalThis.fetch = originalFetch;
    localStorage.clear();
    document.body.innerHTML = '';
  });

  const init = () => Countly.init({
    app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true,
    disable_sdk_behavior_settings_updates: true,
  });
  const details = () => Countly._internals.getLocalQueues().requestQ
    .filter((r) => r.user_details).map((r) => JSON.parse(r.user_details));

  it('collect_from_forms records what a submitted form holds as user details', async () => {
    const inst = init();
    await inst.ready;
    const container = document.createElement('div');
    container.innerHTML = '<form><input name="email" value="ada@example.com"><input name="username" value="ada"></form>';
    document.body.appendChild(container);
    Countly.collect_from_forms(container);
    container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(details()).toEqual([{ email: 'ada@example.com', username: 'ada' }]);
  });

  it("collect_from_facebook records the visitor's Facebook profile, with custom keys read by dotted paths", async () => {
    const asked = [];
    window.FB = {
      api: (path, callback) => {
        asked.push(path);
        callback({ name: 'Ada Lovelace', email: 'ada@example.com', gender: 'female', birthday: '12/10/1815', work: [{ employer: { name: 'Analytical Engines' } }], location: { name: 'London' }, timezone: 0 });
      },
    };
    const inst = init();
    await inst.ready;
    Countly.collect_from_facebook({ city: 'location.name', tz: 'timezone', hometown: 'hometown.name' });
    expect(asked).toEqual(['/me']);
    Countly.userData.save();
    const [profile] = details();
    expect(profile).toMatchObject({ name: 'Ada Lovelace', email: 'ada@example.com', gender: 'F', organization: 'Analytical Engines' });
    expect(String(profile.byear)).toBe('1815');
    expect(profile.custom).toEqual({ city: 'London', tz: 0 });
  });

  it('collect_from_facebook records nothing when the Facebook SDK is not on the page', async () => {
    const inst = init();
    await inst.ready;
    Countly.collect_from_facebook();
    expect(details()).toEqual([]);
  });
});
