import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { fakeTransport } from '../../../../src/testing/fake-transport.js';
import { events } from '../../../../src/plugins/events/index.js';
import { content } from '../../../../src/plugins/browser/content/index.js';

// Parity fixes vs countly-sdk-js content logic:
//  1. viewport-preferring resolution/orientation (legacy #getResolution(true)),
//     not raw window.screen
//  2. journey-trigger jte match against the PRE-truncation event key
//  3. host->iframe window 'resize' postMessage bridge,
//     with proper listener teardown (legacy leaked it)

const GEO = { l: { x: 1, y: 2, w: 300, h: 100 }, p: { x: 3, y: 4, w: 100, h: 300 } };
const ok = () => ({ status: 200, body: { html: 'https://test.count.ly/c?cid=7', geo: GEO } });
const isContentReq = (r) => /\/o\/sdk\/content/.test(r.url);

const msg = (iframe, data, origin = 'https://test.count.ly') =>
  new MessageEvent('message', { data, origin, source: iframe.contentWindow });

// happy-dom default screen is landscape 1024x768; clientWidth/Height default 0.
// Set BOTH innerWidth/Height and documentElement.clientWidth/Height so the
// legacy min(inner, client) viewport formula produces the intended orientation.
const setViewport = (w, h) => {
  window.innerWidth = w;
  window.innerHeight = h;
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: w });
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: h });
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  // restore happy-dom defaults so tests stay order-independent
  window.innerWidth = 1024;
  window.innerHeight = 768;
  delete document.documentElement.clientWidth;
  delete document.documentElement.clientHeight;
});

async function displayContent(extraCfg = {}, responses = [ok()]) {
  const transport = fakeTransport({ responses });
  const client = createTestClient({ transport, ...extraCfg }).use(events()).use(content());
  await client.flush();
  client.content.enterContentZone();
  await vi.advanceTimersByTimeAsync(4001);
  await client.flush();
  const iframe = document.getElementById('cly-content-iframe');
  return { client, transport, iframe };
}

describe('content placement (guide § Content Zone: an overlay on the current screen)', () => {
  it('fixes the content to the screen, so it stays where the server places it when the page is scrolled', async () => {
    const { iframe } = await displayContent();
    expect(iframe).not.toBeNull();
    expect(iframe.style.position).toBe('fixed');
  });
});

describe('content parity — viewport-preferring resolution/orientation', () => {
  it('positions the initial iframe from the VIEWPORT orientation (portrait) not raw screen', async () => {
    setViewport(500, 900); // portrait viewport; screen stays landscape 1024x768
    const { iframe } = await displayContent();
    expect(iframe).not.toBeNull();
    // portrait viewport → the `p` geo box (x:3). Raw-screen (landscape) → `l` (x:1).
    expect(iframe.style.left).toBe('3px');
    expect(iframe.style.width).toBe('100px');
    expect(iframe.style.height).toBe('300px');
  });

  it('resize_me repositions using the VIEWPORT orientation, not raw screen', async () => {
    setViewport(500, 900); // portrait
    const { iframe } = await displayContent();
    const resize = { l: { x: 11, y: 22, w: 333, h: 111 }, p: { x: 33, y: 44, w: 111, h: 333 } };
    window.dispatchEvent(msg(iframe, { resize_me: resize }));
    expect(iframe.style.left).toBe('33px');   // p box
    expect(iframe.style.width).toBe('111px');
    expect(iframe.style.height).toBe('333px');
  });

  it('sends a VIEWPORT-derived resolution param on the content request', async () => {
    setViewport(500, 900);
    const { transport } = await displayContent();
    const req = transport.sent.filter(isContentReq)[0];
    const res = JSON.parse(req.payload.resolution);
    // landscape box = {max, min}; portrait box = {min, max}. Viewport 500x900.
    expect(res.l).toEqual({ w: 900, h: 500 });
    expect(res.p).toEqual({ w: 500, h: 900 });
  });

  it('includes metrics._ua on the content request (legacy #prepareRequest parity)', async () => {
    const transport = fakeTransport();   // alwaysOk → content request sent even without html/geo
    const client = createTestClient({ transport, ua: 'HarnessUA/1.0' }).use(events()).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    await client.flush();
    const req = transport.sent.filter(isContentReq)[0];
    expect(req.payload.metrics).toEqual({ _ua: 'HarnessUA/1.0' });
  });

  it('includes hour/dow/tz on the content request (legacy #prepareRequest parity)', async () => {
    const transport = fakeTransport();
    const client = createTestClient({ transport }).use(events()).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    await client.flush();
    const req = transport.sent.filter(isContentReq)[0];
    expect(typeof req.payload.hour).toBe('number');
    expect(typeof req.payload.dow).toBe('number');
    expect(typeof req.payload.tz).toBe('number');
  });
});

describe('content parity — journey trigger matches the pre-truncation event key', () => {
  it('fires the journey content request for a jte key longer than lkl', async () => {
    const longKey = 'journey_' + 'x'.repeat(200); // 208 chars, well over lkl
    const transport = fakeTransport(); // alwaysOk: /o/sdk/content is SENT even without html/geo
    const client = createTestClient({ transport, behaviorSettings: { c: { jte: [longKey], lkl: 20 } } })
      .use(events()).use(content());
    await client.ready;
    const before = transport.sent.filter(isContentReq).length;
    client.events.track({ key: longKey });
    await vi.advanceTimersByTimeAsync(2000);
    await client.flush();
    expect(transport.sent.filter(isContentReq).length).toBeGreaterThan(before);
  });

  it('does NOT fire for a non-jte long key (control)', async () => {
    const jteKey = 'journey_' + 'x'.repeat(200);
    const otherKey = 'other_' + 'y'.repeat(200);
    const transport = fakeTransport();
    const client = createTestClient({ transport, behaviorSettings: { c: { jte: [jteKey], lkl: 20 } } })
      .use(events()).use(content());
    await client.ready;
    const before = transport.sent.filter(isContentReq).length;
    client.events.track({ key: otherKey });
    await vi.advanceTimersByTimeAsync(2000);
    await client.flush();
    expect(transport.sent.filter(isContentReq).length).toBe(before);
  });
});

describe('content parity — host to iframe resize postMessage bridge', () => {
  it('forwards a debounced window resize into the iframe as {type:resize,...}', async () => {
    const { iframe } = await displayContent();
    expect(iframe).not.toBeNull();
    const postSpy = vi.spyOn(iframe.contentWindow, 'postMessage');
    window.innerWidth = 640;
    window.innerHeight = 480;
    window.dispatchEvent(new Event('resize'));
    expect(postSpy).not.toHaveBeenCalled();          // debounced
    await vi.advanceTimersByTimeAsync(200);
    expect(postSpy).toHaveBeenCalledWith({ type: 'resize', width: 640, height: 480 }, '*');
  });

  it('stops forwarding resize after the content frame is closed (no listener leak)', async () => {
    const { iframe } = await displayContent();
    const postSpy = vi.spyOn(iframe.contentWindow, 'postMessage');
    window.dispatchEvent(msg(iframe, { close: 1 }));  // removes iframe + should detach resize listener
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(300);
    expect(postSpy).not.toHaveBeenCalled();
  });
});
