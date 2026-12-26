import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createJsStorageLayout, toJsRequests, fromJsRequests } from '../../../src/legacy/js-storage.js';

const APP = 'LAYOUT_KEY';
const core = (name) => `countly:${APP}:${name}`;
const clearCookies = () => {
  for (const c of document.cookie.split(';')) {
    const name = c.split('=')[0].trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
};

describe('legacy storage in the countly-sdk-js layout', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); clearCookies(); });
  afterEach(() => { localStorage.clear(); sessionStorage.clear(); clearCookies(); });

  it('keeps the device ID as cly_id, read as it is, and its type as the countly-sdk-js number', () => {
    const { kv } = createJsStorageLayout({ appKey: APP });
    kv.setItem(core('deviceId'), JSON.stringify({ id: '12345', type: 'developer-supplied' }));
    expect(localStorage.getItem(`${APP}/cly_id`)).toBe('12345');
    expect(localStorage.getItem(`${APP}/cly_id_type`)).toBe('0');
    expect(JSON.parse(kv.getItem(core('deviceId')))).toEqual({ id: '12345', type: 'developer-supplied' });
    localStorage.setItem(`${APP}/cly_id`, '[CLY]_temp_id');
    localStorage.removeItem(`${APP}/cly_id_type`);
    expect(JSON.parse(kv.getItem(core('deviceId')))).toEqual({ id: '[CLY]_temp_id', type: 'temporary-id' });
    kv.removeItem(core('deviceId'));
    expect(localStorage.getItem(`${APP}/cly_id`)).toBeNull();
    expect(localStorage.getItem(`${APP}/cly_id_type`)).toBeNull();
  });

  it('keeps the tab requests in sessionStorage and the shared list in localStorage, both as request lists', () => {
    const { kv, tabKv } = createJsStorageLayout({ appKey: APP });
    const envelope = { id: 'e1', url: '/i', method: 'POST', enqueuedAt: 5, validator: 'strict', payload: { app_key: APP, timestamp: 5, events: [{ key: 'a' }], metrics: { _ua: 'x' } } };
    tabKv.setItem(core('queue'), JSON.stringify([envelope]));
    kv.setItem(core('queue'), JSON.stringify([{ ...envelope, payload: { ...envelope.payload, timestamp: 6 } }]));
    expect(JSON.parse(sessionStorage.getItem(`${APP}/cly_queue`))).toEqual([{ app_key: APP, timestamp: 5, events: '[{"key":"a"}]', metrics: '{"_ua":"x"}' }]);
    expect(JSON.parse(localStorage.getItem(`${APP}/cly_queue`))[0].timestamp).toBe(6);
    const [back] = JSON.parse(tabKv.getItem(core('queue')));
    expect(back).toMatchObject({ url: '/i', method: 'POST', enqueuedAt: 5, validator: 'strict', payload: { events: [{ key: 'a' }], metrics: { _ua: 'x' } } });
    expect(typeof back.id).toBe('string');
  });

  it('turns an image upload into the countly-sdk-js request and back', () => {
    const [request] = toJsRequests([{ id: 'u', payload: { user_details: {} }, upload: { base64: 'AAAA', name: 'me.png', type: 'image/png' } }]);
    expect(request).toEqual({ user_details: '{}', __imageUpload: true, imageData: 'AAAA', imageName: 'me.png', imageType: 'image/png' });
    const [envelope] = fromJsRequests([request]);
    expect(envelope.upload).toEqual({ base64: 'AAAA', name: 'me.png', type: 'image/png' });
    expect(envelope.payload).toEqual({ user_details: {} });
  });

  it('keeps the events of a tab in sessionStorage and takes over, once, the events an older version left in the shared storage', () => {
    localStorage.setItem(`${APP}/cly_event`, JSON.stringify([{ key: 'left' }]));
    sessionStorage.setItem(`${APP}/cly_event`, JSON.stringify([{ key: 'own' }]));
    const { kv } = createJsStorageLayout({ appKey: APP });
    expect(JSON.parse(kv.getItem(core('eventQueue'))).map((e) => e.key)).toEqual(['left', 'own']);
    expect(localStorage.getItem(`${APP}/cly_event`)).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(`${APP}/cly_event`)).map((e) => e.key)).toEqual(['left', 'own']);
    expect(JSON.parse(kv.getItem(core('eventQueue'))).map((e) => e.key)).toEqual(['left', 'own']);
  });

  it('keeps the opt-out as cly_ignore', () => {
    const { kv } = createJsStorageLayout({ appKey: APP });
    kv.setItem(core('optout'), 'true');
    expect(localStorage.getItem(`${APP}/cly_ignore`)).toBe('true');
    expect(kv.getItem(core('optout'))).toBe('true');
    localStorage.setItem(`${APP}/cly_ignore`, 'false');
    expect(kv.getItem(core('optout'))).toBeNull();
  });

  it('keeps remote config values as countly-sdk-js does, with the cached ones listed beside them', () => {
    const { kv } = createJsStorageLayout({ appKey: APP });
    kv.setItem(core('remote-config'), JSON.stringify({ color: { v: 'red', c: 1 }, size: { v: 3, c: 0 } }));
    expect(JSON.parse(localStorage.getItem(`${APP}/cly_remote_configs`))).toEqual({ color: 'red', size: 3 });
    expect(JSON.parse(localStorage.getItem(`${APP}/cly_remote_configs_cached`))).toEqual(['size']);
    expect(JSON.parse(kv.getItem(core('remote-config')))).toEqual({ color: { v: 'red', c: 1 }, size: { v: 3, c: 0 } });
  });

  it('keeps the behavior settings answer as cly_config and the time it was fetched beside it', () => {
    const { kv } = createJsStorageLayout({ appKey: APP });
    kv.setItem(core('sbs'), JSON.stringify({ fetchedAt: 42, rawResponse: { v: 1, t: 2, c: { tracking: true } } }));
    expect(JSON.parse(localStorage.getItem(`${APP}/cly_config`))).toEqual({ v: 1, t: 2, c: { tracking: true } });
    expect(JSON.parse(kv.getItem(core('sbs')))).toEqual({ fetchedAt: 42, rawResponse: { v: 1, t: 2, c: { tracking: true } } });
  });

  it('keeps the health check counters under the countly-sdk-js keys', () => {
    const { kv } = createJsStorageLayout({ appKey: APP });
    const record = { LErr: 2, LWar: 3, RStatC: 500, REMsg: 'down', BReq: 1, CBReq: 1, MU: { events: { record: 4 } }, LC: { w720: 1 } };
    kv.setItem(core('healthCheck'), JSON.stringify(record));
    expect(localStorage.getItem(`${APP}/cly_hc_error_count`)).toBe('2');
    expect(localStorage.getItem(`${APP}/cly_hc_error_message`)).toBe('down');
    expect(JSON.parse(localStorage.getItem(`${APP}/cly_hc_log_codes`))).toEqual({ w720: 1 });
    expect(JSON.parse(kv.getItem(core('healthCheck')))).toEqual(record);
  });

  it('keeps the web push records as cly_push_* values and lists every key under the core names', () => {
    const { kv } = createJsStorageLayout({ appKey: APP });
    kv.setItem(core('push:mergedIds'), JSON.stringify(['a', 'b']));
    kv.setItem(core('cly_session'), '1716800060');
    expect(JSON.parse(localStorage.getItem(`${APP}/cly_push_merged_ids`))).toEqual(['a', 'b']);
    expect(localStorage.getItem(`${APP}/cly_session`)).toBe('1716800060');
    localStorage.setItem(`${APP}/cly_handover`, '{"at":1}');
    expect(kv.keys().sort()).toEqual([core('cly_session'), core('handover'), core('push:mergedIds')].sort());
    kv.removeItem(core('handover'));
    expect(localStorage.getItem(`${APP}/cly_handover`)).toBeNull();
  });

  it('keeps the texts of the web push records as they are, and gives them back as the values they were', () => {
    const { kv } = createJsStorageLayout({ appKey: APP });
    kv.setItem(core('push:endpoint'), JSON.stringify('https://push.example/1'));
    expect(localStorage.getItem(`${APP}/cly_push_endpoint`)).toBe('https://push.example/1');
    localStorage.setItem(`${APP}/cly_push_opt_out`, 'true');
    localStorage.setItem(`${APP}/cly_push_merged_ids`, '[["a","b"]]');
    const read = (name) => JSON.parse(kv.getItem(core(`push:${name}`)));
    expect([read('endpoint'), read('optOut'), read('mergedIds'), read('scope')]).toEqual(['https://push.example/1', true, [['a', 'b']], null]);
  });

  it('puts the namespace in front of the app key', () => {
    const { kv } = createJsStorageLayout({ appKey: APP, namespace: 'shop/' });
    kv.setItem(core('deviceId'), JSON.stringify({ id: 'n1', type: 'sdk-generated' }));
    expect(localStorage.getItem(`shop/${APP}/cly_id`)).toBe('n1');
    expect(localStorage.getItem(`shop/${APP}/cly_id_type`)).toBe('1');
  });

  it('writes cookies as countly-sdk-js does in cookie mode, and still keeps the tab queues in sessionStorage', () => {
    const { kv, tabKv } = createJsStorageLayout({ appKey: APP, mode: 'cookie' });
    kv.setItem(core('cmp_id'), 'spring; sale');
    kv.setItem(core('deviceId'), JSON.stringify({ id: 'cookie-user', type: 'developer-supplied' }));
    expect(document.cookie).toContain(`${APP}/cly_cmp_id=~cly~spring%3B%20sale`);
    expect(document.cookie).toContain(`${APP}/cly_id=cookie-user`);
    expect(kv.getItem(core('cmp_id'))).toBe('spring; sale');
    expect(tabKv).not.toBeNull();
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it('gives a storage object of the app the values as text, as every other storage', () => {
    const store = {};
    const custom = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
    const { kv, tabKv } = createJsStorageLayout({ appKey: APP, mode: custom });
    kv.setItem(core('eventQueue'), JSON.stringify([{ key: 'obj' }]));
    expect(store[`${APP}/cly_event`]).toBe('[{"key":"obj"}]');
    store[`${APP}/cly_event`] = [{ key: 'from_26_8_1' }];
    expect(JSON.parse(kv.getItem(core('eventQueue')))).toEqual([{ key: 'from_26_8_1' }]);
    expect(tabKv).toBeNull();
  });

  it('moves the values of versions that kept no app key in the key', () => {
    document.cookie = 'cly_id=very-old; path=/';
    document.cookie = 'cly_id_type=1; path=/';
    document.cookie = 'cly_queue=[{"app_key":"LAYOUT_KEY","n":1},{"app_key":"OTHER","n":2}]; path=/';
    const layout = createJsStorageLayout({ appKey: APP });
    layout.migrate();
    expect(localStorage.getItem(`${APP}/cly_id`)).toBe('very-old');
    expect(localStorage.getItem(`${APP}/cly_id_type`)).toBe('1');
    expect(JSON.parse(localStorage.getItem(`${APP}/cly_queue`))).toEqual([{ app_key: APP, n: 1 }]);
    expect(document.cookie).not.toContain('cly_id=very-old');
  });
});
