import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'FORM_VALUES_KEY';

describe('legacy track_form_values option (countly-sdk-web 26.8.0 parity)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1716800000000));
    localStorage.clear();
  });
  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    vi.useRealTimers();
    localStorage.clear();
    document.body.innerHTML = '';
  });

  const submitForm = () => {
    const form = document.createElement('form');
    form.setAttribute('id', 'signup');
    form.innerHTML = '<input name="email" value="a@b.c"><input name="plan" value="pro">';
    document.body.appendChild(form);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  };
  const formEvents = () => {
    const { eventQ, requestQ } = Countly._internals.getLocalQueues();
    const fromRequests = requestQ.flatMap((r) => (typeof r.events === 'string' ? JSON.parse(r.events) : []));
    return [...fromRequests, ...eventQ].filter((e) => e.key === 'formSubmit');
  };

  const fakeRequestHandler = () => ({ status: 200, responseText: '{"result":"Success"}' });
  const init = (extra) => Countly.init({
    app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true,
    disable_sdk_behavior_settings_updates: true, disable_health_check: true, fake_request_handler: fakeRequestHandler, ...extra,
  });

  it('track_form_values: false records the form identity without the field values', async () => {
    const instance = init({ track_form_values: false });
    await instance.ready;
    Countly.track_forms();
    submitForm();
    const [event] = formEvents();
    expect(event.segmentation.id).toBe('signup');
    expect(Object.keys(event.segmentation).filter((k) => k.indexOf('input:') === 0)).toEqual([]);
  });

  it('field values are recorded by default', async () => {
    const instance = init({});
    await instance.ready;
    Countly.track_forms();
    submitForm();
    const [event] = formEvents();
    expect(event.segmentation['input:email']).toBe('a@b.c');
    expect(event.segmentation['input:plan']).toBe('pro');
  });
});
