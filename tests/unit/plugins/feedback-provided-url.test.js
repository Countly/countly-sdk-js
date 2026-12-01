import { describe, it, expect, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

// Raw attribute (not iframe.src) so a relative url is not resolved to absolute.
async function presentAndGetRawSrc(url) {
  const client = createTestClient({ url }).use(feedback());
  await client.flush();
  client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
  const iframe = document.querySelector('iframe');
  expect(iframe).not.toBeNull();
  return iframe.getAttribute('src');
}

describe('feedback provided_url (reverse-proxy support)', () => {
  it('sends the path prefix (path only, encoded) when the SDK url has one', async () => {
    const src = await presentAndGetRawSrc('https://your.domain.count.ly/reverse-proxy/countly');
    expect(src).toContain('provided_url=' + encodeURIComponent('/reverse-proxy/countly'));
    expect(src).not.toContain('provided_url=https'); // origin/scheme must never leak
  });

  it('resolves the path prefix for a same-origin (relative) SDK url', async () => {
    const src = await presentAndGetRawSrc('/reverse-proxy/countly');
    expect(src).toContain('provided_url=' + encodeURIComponent('/reverse-proxy/countly'));
  });

  it('omits provided_url entirely when the SDK url has no path prefix', async () => {
    const src = await presentAndGetRawSrc('https://your.domain.count.ly');
    expect(src).not.toContain('provided_url');
  });
});
