import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('init options of the web SDK on staging in the legacy entry', () => {
  let originalFetch;
  let logs;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
    logs = [];
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  const init = (extra) => Countly.init({
    app_key: 'INIT_OPTIONS_KEY',
    url: 'https://try.count.ly',
    test_mode: true,
    disable_sdk_behavior_settings_updates: true,
    debug: true,
    log_listener: (message, level) => logs.push([level, message]),
    ...extra,
  });
  const queued = () => Countly._internals.getLocalQueues().requestQ;
  const detailsOf = (request) => (typeof request.user_details === 'string' ? JSON.parse(request.user_details) : request.user_details);

  it('takes request_drop_age_hours and request_timeout_duration (in seconds)', async () => {
    const inst = init({ request_drop_age_hours: 3, request_timeout_duration: 10 });
    await inst.ready;
    expect(inst.config.maxRequestAgeHours).toBe(3);
    expect(inst.config.requestTimeoutMs).toBe(10000);
  });

  it('sends the user properties of user_properties right after init', async () => {
    const inst = init({ user_properties: { name: 'Ada', plan: 'pro' } });
    await inst.ready;
    await vi.waitFor(() => expect(queued().filter((r) => r.user_details)).toHaveLength(1));
    const details = detailsOf(queued().find((r) => r.user_details));
    expect(details.name).toBe('Ada');
    expect(details.custom).toEqual({ plan: 'pro' });
  });

  it('sends the GPS coordinates of the location option with the session start', async () => {
    const inst = init({ location: '52.52,13.40' });
    await inst.ready;
    Countly.begin_session();
    await vi.waitFor(() => expect(queued().filter((r) => r.begin_session)).toHaveLength(1));
    expect(queued().find((r) => r.begin_session).location).toBe('52.52,13.40');
  });

  it('cuts the picture of user_details to max_value_size_picture, and ignores an invalid value with a warning', async () => {
    const inst = init({ max_value_size_picture: 10 });
    await inst.ready;
    Countly.user_details({ picture: 'https://pictures.example/'.padEnd(40, 'x') });
    await vi.waitFor(() => expect(queued().filter((r) => r.user_details)).toHaveLength(1));
    expect(detailsOf(queued().find((r) => r.user_details)).picture).toHaveLength(10);
    await Countly.halt();
    logs = [];
    const second = init({ max_value_size_picture: 0 });
    await second.ready;
    expect(logs.some(([level, message]) => level === 'warning' && message.includes('max_value_size_picture must be a whole number of at least 1'))).toBe(true);
  });

  it('tracks the sessions automatically from init with manual_session_control: false', async () => {
    const inst = init({ manual_session_control: false });
    await inst.ready;
    await pause(50);
    await vi.waitFor(() => expect(queued().filter((r) => r.begin_session)).toHaveLength(1));
  });
});
