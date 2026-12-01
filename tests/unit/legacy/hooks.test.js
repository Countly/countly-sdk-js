import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { clicks } from '../../../src/plugins/browser/clicks/index.js';

const buildClient = (init) => createTestClient(init).use(events()).use(views()).use(crashes()).use(clicks({ autoAttach: false }));

beforeEach(() => { vi.useFakeTimers(); delete globalThis.Countly; localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); delete globalThis.Countly; localStorage.clear(); });

const shim = () => { const C = wireLegacyShim({ buildClient }); C.noHeartBeat = true; return C; };
const viewEvents = (inst) => inst.snapshotQueues().eq.filter(e => e.key === '[CLY]_view');
const crashPayloads = (inst) => inst.snapshotQueues().rq.map(e => e.payload).filter(p => p.crash);

describe('legacy hook functions', () => {
  it('exist with their legacy defaults on the global and on the instance', () => {
    const Countly = shim();
    for (const name of ['getViewName', 'getViewUrl', 'getSearchQuery', 'serialize', 'deserialize']) {
      expect(typeof Countly[name], name).toBe('function');
    }
    expect(Countly.getViewName()).toBe(window.location.pathname);
    expect(Countly.getViewUrl()).toBe(window.location.pathname);
    expect(Countly.getSearchQuery()).toBe(window.location.search);
    expect(Countly.serialize({ a: 1 })).toBe('{"a":1}');
    expect(Countly.serialize('plain')).toBe('plain');
    expect(Countly.deserialize('{"a":1}')).toEqual({ a: 1 });
    expect(Countly.deserialize('')).toBe('');
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    for (const name of ['getViewName', 'getViewUrl', 'getSearchQuery', 'serialize', 'deserialize', 'remove_consent_internal']) {
      expect(typeof inst[name], name).toBe('function');
    }
    Countly.halt();
  });

  it('a global getViewName override names the view when track_pageview() gets no name', async () => {
    const Countly = shim();
    Countly.getViewName = () => '#/dashboard';
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await inst.ready;
    Countly.track_pageview();
    expect(viewEvents(inst)[0].segmentation.name).toBe('#/dashboard');
    Countly.halt();
  });

  it('a global getViewUrl override feeds the view segment of views and clicks', async () => {
    const Countly = shim();
    Countly.getViewUrl = () => '/custom-url';
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await inst.ready;
    Countly.track_pageview('named');
    expect(viewEvents(inst)[0].segmentation.view).toBe('/custom-url');
    inst.clicks.track(document.body);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));
    const action = inst.snapshotQueues().eq.find(e => e.key === '[CLY]_action');
    expect(action.segmentation.view).toBe('/custom-url');
    Countly.halt();
  });

  it('a global getViewName override is reported as the crash view', async () => {
    const Countly = shim();
    Countly.getViewName = () => '#/crash-screen';
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await inst.ready;
    Countly.log_error(new Error('boom'));
    expect(crashPayloads(inst)[0].crash._view).toBe('#/crash-screen');
    Countly.halt();
  });

  it('an init-key hook wins over the global one', async () => {
    const Countly = shim();
    Countly.getViewName = () => 'from-global';
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true, getViewName: () => 'from-init' });
    await inst.ready;
    Countly.track_pageview();
    expect(viewEvents(inst)[0].segmentation.name).toBe('from-init');
    expect(inst.getViewName()).toBe('from-init');
    Countly.halt();
  });

  it('custom serialize/deserialize drive the _internals storage helpers', () => {
    const Countly = shim();
    Countly.serialize = (v) => 'enc:' + JSON.stringify(v);
    Countly.deserialize = (d) => JSON.parse(String(d).slice(4));
    Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    Countly._internals.setValueInStorage('thing', { n: 1 });
    expect(localStorage.getItem('K/thing')).toBe('enc:{"n":1}');
    expect(Countly._internals.getValueFromStorage('thing')).toEqual({ n: 1 });
    Countly.halt();
  });

  it('remove_consent_internal removes consent like remove_consent', async () => {
    const Countly = shim();
    const inst = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, require_consent: true });
    await inst.ready;
    Countly.add_consent('events');
    expect(Countly.check_consent('events')).toBe(true);
    Countly.remove_consent_internal('events', true);
    expect(Countly.check_consent('events')).toBe(false);
    Countly.halt();
  });
});
