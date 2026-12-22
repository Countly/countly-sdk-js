import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => {
  vi.useRealTimers();
  // Drop any widget DOM a test left mounted so injected iframes (and their
  // happy-dom resource fetches) don't leak into later tests / hang teardown.
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

// Helper: present a widget and return the parsed URL object of the injected iframe.
// The faithful present_feedback_widget port injects a single
// `#countly-{surveys|ratings}-iframe` at a time.
const presentAndGetUrl = async (widget, client) => {
  await client.flush();
  client.feedback.presentWidget(widget);
  const iframe = document.querySelector('iframe');
  expect(iframe).not.toBeNull();
  return new URL(iframe.src);
};

describe('feedback widget iframe URL parity', () => {
  it('uses the type-specific path /feedback/nps for an nps widget', async () => {
    const client = createTestClient().use(feedback());
    const url = await presentAndGetUrl({ _id: 'W1', type: 'nps' }, client);
    expect(url.pathname).toBe('/feedback/nps');
  });

  it('uses /feedback/survey and /feedback/rating for the other two types', async () => {
    const client = createTestClient().use(feedback());

    const surveyUrl = await presentAndGetUrl({ _id: 'S1', type: 'survey' }, client);
    expect(surveyUrl.pathname).toBe('/feedback/survey');
    client.feedback.hideWidget();

    const ratingUrl = await presentAndGetUrl({ _id: 'R1', type: 'rating' }, client);
    expect(ratingUrl.pathname).toBe('/feedback/rating');
  });

  it('emits the legacy param set and never latest_app_version/av', async () => {
    const client = createTestClient({ appVersion: '3.1' }).use(feedback());
    const url = await presentAndGetUrl({ _id: 'W1', type: 'nps' }, client);
    const p = url.searchParams;

    expect(p.get('widget_id')).toBe('W1');
    expect(p.get('app_key')).toBe('TEST_KEY');
    expect(p.get('device_id')).not.toBeNull();          // sdk-generated id present
    expect(p.get('sdk_name')).toBe('javascript_native_web');
    expect(p.get('sdk_version')).toBe('__SDK_VERSION__'); // build-time placeholder in unit tests
    expect(p.get('platform')).toBe('Web');               // cfg.platform unset → the name the widget pages use for a site
    expect(p.get('app_version')).toBe('3.1');            // LONG key on the iframe URL
    expect(p.get('widget_v')).toBe('web');

    // The two wrong keys the old build emitted must be gone.
    expect(p.has('latest_app_version')).toBe(false);
    expect(p.has('av')).toBe(false);
  });

  it('honours a configured platform over the web default', async () => {
    const client = createTestClient({ platform: 'iOS' }).use(feedback());
    const url = await presentAndGetUrl({ _id: 'W1', type: 'nps' }, client);
    expect(url.searchParams.get('platform')).toBe('iOS');
  });

  it('stamps app_version="0.0" on the iframe URL by default (appVersion default)', async () => {
    const client = createTestClient().use(feedback());
    const url = await presentAndGetUrl({ _id: 'W1', type: 'nps' }, client);
    // appVersion now defaults to "0.0" in the core, so the widget URL carries it
    // (legacy parity — the legacy iframe URL always included app_version).
    expect(url.searchParams.get('app_version')).toBe('0.0');
  });

  it('sends a `custom` JSON blob with tc:1 plus width/height (no sg by default)', async () => {
    const client = createTestClient().use(feedback());
    const url = await presentAndGetUrl({ _id: 'W1', type: 'nps' }, client);
    const custom = JSON.parse(url.searchParams.get('custom'));
    expect(custom.tc).toBe(1);
    // happy-dom: screen 1024x768, documentElement.clientWidth/Height 0 →
    // legacy #getResolution(true) falls back to screen dims.
    expect(custom.width).toBe(1024);
    expect(custom.height).toBe(768);
    expect(custom).not.toHaveProperty('sg');
  });

  it('includes `sg` in the custom blob when a segmentation object is passed', async () => {
    const client = createTestClient().use(feedback());
    await client.flush();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' }, { source: 'homepage' });
    const iframe = document.querySelector('iframe');
    const custom = JSON.parse(new URL(iframe.src).searchParams.get('custom'));
    expect(custom.sg).toEqual({ source: 'homepage' });
  });

  it('drops an empty-object segmentation (no sg)', async () => {
    const client = createTestClient().use(feedback());
    await client.flush();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' }, {});
    const iframe = document.querySelector('iframe');
    const custom = JSON.parse(new URL(iframe.src).searchParams.get('custom'));
    expect(custom).not.toHaveProperty('sg');
  });

  it('passes an `origin` param', async () => {
    const client = createTestClient().use(feedback());
    const url = await presentAndGetUrl({ _id: 'W1', type: 'nps' }, client);
    // happy-dom: window.origin is undefined, window.location.origin is the
    // doc origin — assert the resolved value (the || fallback path).
    expect(url.searchParams.get('origin')).toBe(window.location.origin);
  });

  it('does NOT present (no iframe) for a widget with an invalid/missing type', async () => {
    const client = createTestClient().use(feedback());
    await client.flush();
    client.feedback.presentWidget({ _id: 'BAD', type: 'banner' });
    expect(document.querySelector('iframe')).toBeNull();

    client.feedback.presentWidget({ _id: 'NOTYPE' });
    expect(document.querySelector('iframe')).toBeNull();
  });
});

describe('postMessage close parity', () => {
  // The faithful port HIDES the widget (display:none) on close and requires the
  // message to come from the presented iframe's own contentWindow.
  it('hides the widget on { close: true } (source-checked)', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.flush();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    const iframe = document.querySelector('iframe');
    const wrapper = document.getElementById('countly-surveys-wrapper-W1');
    expect(wrapper.style.display).toBe('block');

    window.dispatchEvent(new MessageEvent('message', { source: iframe.contentWindow, data: { close: true } }));
    expect(wrapper.style.display).toBe('none');
  });

  it('hides the widget on { close: 1 } (source-checked)', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.flush();
    client.feedback.presentWidget({ _id: 'W2', type: 'nps' });
    const iframe = document.querySelector('iframe');
    const wrapper = document.getElementById('countly-surveys-wrapper-W2');

    window.dispatchEvent(new MessageEvent('message', { source: iframe.contentWindow, data: { close: 1 } }));
    expect(wrapper.style.display).toBe('none');
  });

  it('does NOT close on { close: false } or { close: 0 }', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.flush();
    client.feedback.presentWidget({ _id: 'W3', type: 'nps' });
    const iframe = document.querySelector('iframe');
    const wrapper = document.getElementById('countly-surveys-wrapper-W3');

    window.dispatchEvent(new MessageEvent('message', { source: iframe.contentWindow, data: { close: false } }));
    expect(wrapper.style.display).toBe('block');
    window.dispatchEvent(new MessageEvent('message', { source: iframe.contentWindow, data: { close: 0 } }));
    expect(wrapper.style.display).toBe('block');
  });
});
