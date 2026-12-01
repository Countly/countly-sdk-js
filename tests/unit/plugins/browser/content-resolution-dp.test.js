import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { fakeTransport } from '../../../../src/testing/fake-transport.js';
import { events } from '../../../../src/plugins/events/index.js';
import { content } from '../../../../src/plugins/browser/content/index.js';

const GEO = { l: { x: 1, y: 2, w: 300, h: 100 }, p: { x: 3, y: 4, w: 100, h: 300 } };
const isContentReq = (r) => /\/o\/sdk\/content/.test(r.url);

const setViewport = (w, h) => {
  window.innerWidth = w;
  window.innerHeight = h;
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: w });
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: h });
};

let platformSpy;
beforeEach(() => {
  vi.useFakeTimers();
  platformSpy = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('iPhone');
  window.devicePixelRatio = 3;
});
afterEach(() => {
  vi.useRealTimers();
  platformSpy.mockRestore();
  window.devicePixelRatio = 1;
  document.body.innerHTML = '';
  window.innerWidth = 1024;
  window.innerHeight = 768;
  delete document.documentElement.clientWidth;
  delete document.documentElement.clientHeight;
});

describe('content zone sizes are CSS pixels on every device (guide § Content Zone, Networking and Params)', () => {
  it('an iPhone with a pixel ratio of 3 sends its viewport size, not the physical pixels', async () => {
    setViewport(390, 844);
    const transport = fakeTransport({ responses: [{ status: 200, body: { html: 'https://test.count.ly/c?cid=7', geo: GEO } }] });
    const client = createTestClient({ transport }).use(events()).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    await client.flush();
    const res = JSON.parse(transport.sent.filter(isContentReq)[0].payload.resolution);
    expect(res).toEqual({ l: { w: 844, h: 390 }, p: { w: 390, h: 844 } });
    const iframe = document.getElementById('cly-content-iframe');
    expect([iframe.style.left, iframe.style.width, iframe.style.height]).toEqual(['3px', '100px', '300px']);
    await client.destroy();
  });
});
