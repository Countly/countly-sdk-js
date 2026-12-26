import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'LATER_SETTINGS_KEY';
let settings;
let sent;
const start = (extra) => Countly.init({
  app_key: APP, url: 'https://try.count.ly', device_id: 'user', enable_orientation_tracking: false, disable_health_check: true,
  fake_request_handler: (request) => {
    sent.push(request.params);
    return { status: 200, responseText: request.params.method === 'sc' ? JSON.stringify({ v: 2, t: 1, c: settings }) : '{"result":"Success"}' };
  },
  ...extra,
});
const queued = (field) => sent.concat(Countly._internals.getLocalQueues().requestQ).filter((request) => request[field]);
/** A device ID change with merge fetches the settings again, once the server knows the new ID. */
const answerNow = async (c) => {
  settings = c;
  const fetched = sent.filter((request) => request.method === 'sc').length;
  Countly.change_id(`user-${fetched}`, true);
  await vi.waitFor(() => expect(sent.filter((request) => request.method === 'sc').length).toBeGreaterThan(fetched), { timeout: 3000 });
  await new Promise((resolve) => setTimeout(resolve, 20));
};

beforeEach(() => { settings = {}; sent = []; localStorage.clear(); sessionStorage.clear(); });
afterEach(async () => { await Countly.halt(); localStorage.clear(); sessionStorage.clear(); });

describe('settings that the server sends later (guide § SDK Behavior Settings)', () => {
  it('ast off ends the automatic session that track_sessions began, and taking ast out lets it begin again', async () => {
    await start({ use_session_cookie: false }).ready;
    Countly.track_sessions();
    await vi.waitFor(() => expect(queued('begin_session')).toHaveLength(1));
    await answerNow({ ast: false });
    await vi.waitFor(() => expect(queued('end_session')).toHaveLength(1));
    await answerNow({});
    await vi.waitFor(() => expect(queued('begin_session')).toHaveLength(2));
  });

  it('acr off stops the error capture that track_errors began, and taking acr out starts it again', async () => {
    await start().ready;
    Countly.track_errors();
    const crash = () => window.dispatchEvent(Object.assign(new Event('error'), { error: new Error('uncaught'), message: 'uncaught' }));
    crash();
    expect(queued('crash')).toHaveLength(1);
    await answerNow({ acr: false });
    crash();
    expect(queued('crash')).toHaveLength(1);
    await answerNow({});
    crash();
    expect(queued('crash')).toHaveLength(2);
  });
});
