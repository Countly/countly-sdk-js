import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { fakeTransport } from '../../../../src/testing/fake-transport.js';
import { events } from '../../../../src/plugins/events/index.js';
import { content } from '../../../../src/plugins/browser/content/index.js';

const GEO = { l: { x: 1, y: 2, w: 300, h: 100 }, p: { x: 3, y: 4, w: 100, h: 300 } };
// Server returns a full URL on a FOREIGN origin/path, as if unaware of the proxy.
const proxied = () => ({
  status: 200,
  body: { html: 'http://test/_external/content?id=111&uid=tester&app_id=222', geo: GEO },
});
const PROXY_URL = 'https://your.domain.count.ly/reverse-proxy/countly';

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

async function displayProxiedContent() {
  vi.useFakeTimers();
  const transport = fakeTransport({ responses: [proxied()] });
  const client = createTestClient({ transport, url: PROXY_URL, contentTheme: false }).use(events()).use(content());
  await client.flush();
  client.content.enterContentZone();
  await vi.advanceTimersByTimeAsync(4001);
  await client.flush();
  const iframe = document.getElementById('cly-content-iframe');
  return { client, iframe };
}

describe('content proxy — iframe URL rebasing', () => {
  it('rebases response.html onto cfg.url and appends the encoded provided_url path', async () => {
    const { iframe } = await displayProxiedContent();
    expect(iframe).not.toBeNull();
    expect(iframe.getAttribute('src')).toBe(
      'https://your.domain.count.ly/reverse-proxy/countly/_external/content'
      + '?id=111&uid=tester&app_id=222&provided_url=%2Freverse-proxy%2Fcountly'
    );
  });
});

describe('content proxy — origin-based postMessage whitelist', () => {
  it('accepts a message from the origin-only form of a path-prefixed cfg.url', async () => {
    const { iframe } = await displayProxiedContent();
    expect(iframe).not.toBeNull();
    // messageEvent.origin is always origin-only; cfg.url carries /reverse-proxy/countly.
    // Pre-fix (indexOf) this origin is NOT in the whitelist and the close is dropped.
    window.dispatchEvent(new MessageEvent('message', {
      data: { close: 1 },
      origin: 'https://your.domain.count.ly',
      source: iframe.contentWindow,
    }));
    // Close honored => the message passed the origin whitelist => iframe removed.
    expect(document.getElementById('cly-content-iframe')).toBeNull();
  });
});
