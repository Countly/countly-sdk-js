import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { events } from '../../../src/plugins/events/index.js';
import { content } from '../../../src/plugins/browser/content/index.js';

const GEO = { l: { x: 1, y: 2, w: 300, h: 100 }, p: { x: 3, y: 4, w: 100, h: 300 } };
const contentResponse = () =>
  ({ status: 200, body: { html: 'https://test.count.ly/some/content?cid=7', geo: GEO } });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

// Boot a client whose FIRST transport response is a content payload, enter
// the content zone, and ride out the 4 s init gate + the
// async salt/send chain so the iframe is on screen.
async function displayContent(extraCfg = {}) {
  const transport = fakeTransport({ responses: [contentResponse()] });
  const client = createTestClient({ transport, ...extraCfg }).use(events()).use(content());
  await client.flush();
  client.content.enterContentZone();
  await vi.advanceTimersByTimeAsync(4001);
  await client.flush();
  const iframe = document.getElementById('cly-content-iframe');
  expect(iframe).not.toBeNull();
  return { client, transport, iframe };
}

// The whitelisted origin: cfg.url of createTestClient is https://test.count.ly.
const msg = (iframe, data, origin = 'https://test.count.ly') =>
  new MessageEvent('message', { data, origin, source: iframe.contentWindow });

describe('content postMessage protocol', () => {
  it('close===1 from a whitelisted origin removes the iframe; the zone fetches again after 2 intervals', async () => {
    const { transport, iframe } = await displayContent();
    const sendsBefore = transport.sent.length;

    window.dispatchEvent(msg(iframe, { close: 1 }));

    expect(document.getElementById('cly-content-iframe')).toBeNull();
    await vi.advanceTimersByTimeAsync(30000);
    expect(transport.sent.length).toBe(sendsBefore);
    await vi.advanceTimersByTimeAsync(30000);
    expect(transport.sent.length).toBeGreaterThan(sendsBefore);
  });

  it('messages from a non-whitelisted origin are silently ignored', async () => {
    const { iframe } = await displayContent();
    window.dispatchEvent(msg(iframe, { close: 1 }, 'https://evil.example'));
    expect(document.getElementById('cly-content-iframe')).not.toBeNull();
  });

  it('non-object data is ignored', async () => {
    const { iframe } = await displayContent();
    window.dispatchEvent(msg(iframe, 'close'));
    window.dispatchEvent(msg(iframe, null));
    expect(document.getElementById('cly-content-iframe')).not.toBeNull();
  });

  it('messages whose source is not the content iframe are ignored', async () => {
    await displayContent();
    window.dispatchEvent(new MessageEvent('message', {
      data: { close: 1 }, origin: 'https://test.count.ly', source: window,
    }));
    expect(document.getElementById('cly-content-iframe')).not.toBeNull();
  });

  it('event action routes through events.track (object AND array shapes) and close:1 also closes', async () => {
    const { client, iframe } = await displayContent();

    window.dispatchEvent(msg(iframe, {
      event: { key: 'contentEvt', segmentation: { a: 1 } },
      close: 1,
    }));
    await client.flush();

    expect(document.getElementById('cly-content-iframe')).toBeNull();
    const withEvents = inspectRequests(client.config.transport)
      .sentExcludingConsent()
      .filter((r) => Array.isArray(r.payload.events) && r.payload.events.length);
    expect(withEvents).toHaveLength(1);
    expect(withEvents[0].payload.events[0].key).toBe('contentEvt');
  });

  it('link action opens a new tab and close:1 closes', async () => {
    const { iframe } = await displayContent();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    window.dispatchEvent(msg(iframe, { link: 'https://example.com/x', close: 1 }));

    expect(openSpy).toHaveBeenCalledWith('https://example.com/x', '_blank', 'noopener');
    expect(document.getElementById('cly-content-iframe')).toBeNull();
    openSpy.mockRestore();
  });

  it('resize_me repositions the iframe from the orientation-matching box', async () => {
    const { iframe } = await displayContent();
    const resize = { l: { x: 11, y: 22, w: 333, h: 111 }, p: { x: 33, y: 44, w: 111, h: 333 } };

    window.dispatchEvent(msg(iframe, { resize_me: resize }));

    // happy-dom's screen is landscape (width >= height) → the `l` box.
    expect(iframe.style.left).toBe('11px');
    expect(iframe.style.top).toBe('22px');
    expect(iframe.style.width).toBe('333px');
    expect(iframe.style.height).toBe('111px');
  });

  it('config content_whitelist entries are honored (trailing slash stripped)', async () => {
    const { iframe } = await displayContent({ content_whitelist: ['https://widgets.count.ly/'] });
    window.dispatchEvent(msg(iframe, { close: 1 }, 'https://widgets.count.ly'));
    expect(document.getElementById('cly-content-iframe')).toBeNull();
  });
});

describe('disable_offline_mode ecz-gated content re-enter', () => {
  it('disableOfflineMode re-enters the content zone when SBS ecz is enabled', async () => {
    const enterSpy = vi.fn();
    const exitSpy = vi.fn();
    const client = createTestClient({ behaviorSettings: { c: { ecz: true } } })
      .use({ name: 'content', install: () => ({ _enterBySdk: enterSpy, exitContentZone: exitSpy }) })
      .use(events());
    await client.ready;

    client.enableOfflineMode();
    expect(exitSpy).toHaveBeenCalledTimes(1);
    // ecz:true now auto-enters at init, so enterContentZone
    // was already called once during `ready`, before offline mode is toggled.
    expect(enterSpy).toHaveBeenCalledTimes(1);

    await client.disableOfflineMode('real-id');
    expect(enterSpy).toHaveBeenCalledTimes(2);   // + the offline-exit re-enter
  });

  it('disableOfflineMode does NOT enter the content zone when ecz is absent', async () => {
    const enterSpy = vi.fn();
    const client = createTestClient()
      .use({ name: 'content', install: () => ({ _enterBySdk: enterSpy, exitContentZone: () => {} }) })
      .use(events());
    await client.ready;

    client.enableOfflineMode();
    await client.disableOfflineMode('real-id');
    expect(enterSpy).not.toHaveBeenCalled();
  });
});
