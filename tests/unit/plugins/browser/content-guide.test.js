import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { events } from '../../../../src/plugins/events/index.js';
import { feedback } from '../../../../src/plugins/feedback/index.js';
import { content } from '../../../../src/plugins/browser/content/index.js';
import { wireLegacyShim } from '../../../../src/legacy/shim.js';

const GEO = { l: { x: 1, y: 2, w: 300, h: 100 }, p: { x: 3, y: 4, w: 100, h: 300 } };
const IFRAME = 'cly-content-iframe';

const routed = (sbs = { answer: {} }) => {
  const sent = [];
  return {
    sent,
    async send(req) {
      sent.push(structuredClone(req));
      if (/\/o\/sdk\/content/.test(req.url)) {
        return { ok: true, status: 200, body: JSON.stringify({ html: 'https://test.count.ly/c?cid=7', geo: GEO }), durationMs: 0 };
      }
      if (req.payload && req.payload.method === 'sc') {
        return { ok: true, status: 200, body: JSON.stringify(sbs.answer), durationMs: 0 };
      }
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
    },
    destroy() {},
  };
};
const contentRequests = (transport) => transport.sent.filter((r) => /\/o\/sdk\/content/.test(r.url)).length;
const msg = (iframe, data, origin = 'https://test.count.ly') =>
  new MessageEvent('message', { data, origin, source: iframe.contentWindow });
const shown = () => document.getElementById(IFRAME);

async function display(extraCfg = {}, transport = routed()) {
  const client = createTestClient({ transport, ...extraCfg }).use(events()).use(feedback()).use(content());
  await client.flush();
  client.content.enterContentZone();
  await vi.advanceTimersByTimeAsync(4001);
  await client.flush();
  return { client, transport, iframe: shown() };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('content links (guide § Content Zone, Links)', () => {
  it('links with dangerous schemes are never opened', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { iframe } = await display();
    for (const link of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'intent://x', 'jar:file:x!/y', 'zip:x', 'content://x']) {
      window.dispatchEvent(msg(iframe, { link }));
    }
    window.dispatchEvent(msg(iframe, { link: 'https://example.com/ok' }));
    expect(open.mock.calls.map((c) => c[0])).toEqual(['https://example.com/ok']);
  });

  it('the schemes the Countly server blocks and app links without "//" are not opened either; web, contact and relative links are (countly-sdk-web 26.8.0 parity)', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { iframe } = await display();
    for (const link of ['vbscript:x', 'blob:https://x/y', 'about:blank', 'chrome-extension://abc/x', 'moz-extension://abc/x', 'ftp://host/f', 'ws://host', 'filesystem:https://x/y', 'view-source:https://x', 'myapp:screen']) {
      window.dispatchEvent(msg(iframe, { link }));
    }
    for (const link of ['mailto:a@b.c', 'tel:+123', 'sms:+123', '/relative/path', 'myapp://screen/1', 'http://example.com/plain']) {
      window.dispatchEvent(msg(iframe, { link }));
    }
    expect(open.mock.calls.map((c) => c[0])).toEqual(['mailto:a@b.c', 'tel:+123', 'sms:+123', '/relative/path', 'myapp://screen/1', 'http://example.com/plain']);
  });

  it('with allowed schemes set, only those schemes are opened, matched without regard to case', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { iframe } = await display({ allowedLinkSchemes: ['https', 'MyApp'] });
    for (const link of ['http://example.com', 'HTTPS://example.com/a', 'myapp://screen/1']) {
      window.dispatchEvent(msg(iframe, { link }));
    }
    expect(open.mock.calls.map((c) => c[0])).toEqual(['HTTPS://example.com/a', 'myapp://screen/1']);
  });

  it('the URL handler gets the link first, and a true return stops the SDK from opening it', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const handled = [];
    const { iframe } = await display({ contentUrlHandler: (url) => { handled.push(url); return url.startsWith('myapp:'); } });
    window.dispatchEvent(msg(iframe, { link: 'myapp://screen/1' }));
    window.dispatchEvent(msg(iframe, { link: 'https://example.com' }));
    expect(handled).toEqual(['myapp://screen/1', 'https://example.com']);
    expect(open.mock.calls.map((c) => c[0])).toEqual(['https://example.com']);
  });

  it('the legacy init keys allowed_link_schemes and content_url_handler are mapped', async () => {
    const buildClient = (init) => createTestClient(init);
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const handler = () => false;
    const client = Countly.init({ app_key: 'K', url: 'https://t', allowed_link_schemes: ['https'], content_url_handler: handler });
    expect(client.config.allowedLinkSchemes).toEqual(['https']);
    expect(client.config.contentUrlHandler).toBe(handler);
  });
});

describe('content messages (guide § Content Zone, Content Communication Protocol)', () => {
  it('close takes effect after the other actions of the same message', async () => {
    const { client, iframe } = await display();
    const shownWhenTracked = [];
    const track = client.events.track.bind(client.events);
    client.events.track = (e) => { shownWhenTracked.push(!!shown()); return track(e); };
    const shownWhenOpened = [];
    vi.spyOn(window, 'open').mockImplementation(() => { shownWhenOpened.push(!!shown()); return null; });
    window.dispatchEvent(msg(iframe, { event: [{ key: 'tap' }], link: 'https://example.com', close: 1 }));
    expect(shownWhenTracked).toEqual([true]);
    expect(shownWhenOpened).toEqual([true]);
    expect(shown()).toBeNull();
  });

  it('messages from the current server URL are accepted after changeServerUrl', async () => {
    const { client, iframe } = await display();
    client.changeServerUrl('https://moved.count.ly');
    window.dispatchEvent(msg(iframe, { close: 1 }, 'https://moved.count.ly'));
    expect(shown()).toBeNull();
  });
});

describe('content zone timing (guide § Content Zone, enterContentZone)', () => {
  it('after content is closed, the next fetch waits 2 intervals', async () => {
    const { transport, iframe } = await display();
    window.dispatchEvent(msg(iframe, { close: 1 }));
    const before = contentRequests(transport);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(contentRequests(transport)).toBe(before);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(contentRequests(transport)).toBe(before + 1);
  });

  it('refreshContentZone is omitted while content is displayed', async () => {
    const { client, transport } = await display();
    const before = contentRequests(transport);
    client.content.refreshContentZone();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(contentRequests(transport)).toBe(before);
    expect(document.querySelectorAll(`#${IFRAME}`)).toHaveLength(1);
  });

  it('content is not fetched or shown while a feedback widget is displayed', async () => {
    const transport = routed();
    const client = createTestClient({ transport }).use(events()).use(feedback()).use(content());
    await client.flush();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    await client.flush();
    expect(contentRequests(transport)).toBe(0);
    expect(shown()).toBeNull();
  });
});

const heldContent = () => {
  const transport = routed();
  const passThrough = transport.send;
  const held = [];
  transport.send = async (req) => {
    if (!/\/o\/sdk\/content/.test(req.url)) return passThrough(req);
    transport.sent.push(structuredClone(req));
    await new Promise((resolve) => held.push(resolve));
    return { ok: true, status: 200, body: JSON.stringify({ html: 'https://test.count.ly/c?cid=7', geo: GEO }), durationMs: 0 };
  };
  transport.release = () => held.splice(0).forEach((resolve) => resolve());
  return transport;
};

describe('content that arrives too late (guide § Content Zone, exitContentZone and Device ID Change)', () => {
  it('is not shown when the zone was left while its request was on its way', async () => {
    const transport = heldContent();
    const client = createTestClient({ transport }).use(events()).use(feedback()).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    expect(contentRequests(transport)).toBe(1);
    client.content.exitContentZone();
    transport.release();
    await vi.advanceTimersByTimeAsync(10);
    expect(shown()).toBeNull();
  });

  it('is not shown to the next user after a device ID change without merge', async () => {
    const transport = heldContent();
    const client = createTestClient({ transport }).use(events()).use(feedback()).use(content());
    await client.flush();
    client.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    client.changeDeviceID('next-user');
    transport.release();
    await vi.advanceTimersByTimeAsync(10);
    expect(shown()).toBeNull();
  });

  it('after exitContentZone, journey events fetch no content until the zone is entered again', async () => {
    const transport = routed();
    const client = createTestClient({ transport, behaviorSettings: { c: { jte: ['journey_start'] } } })
      .use(events()).use(feedback()).use(content());
    await client.flush();
    client.content.exitContentZone();
    client.events.track({ key: 'journey_start' });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(contentRequests(transport)).toBe(0);
  });
});

describe('leaving the content zone (guide § Content Zone)', () => {
  it('exitContentZone removes the displayed content and stops fetching', async () => {
    const { client, transport } = await display();
    client.content.exitContentZone();
    expect(shown()).toBeNull();
    const before = contentRequests(transport);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(contentRequests(transport)).toBe(before);
  });

  it('removing the content consent exits the zone and removes the displayed content', async () => {
    const { client, transport } = await display({ requireConsent: true, consent: ['content', 'events'] });
    expect(shown()).not.toBeNull();
    client.removeConsent('content');
    expect(shown()).toBeNull();
    const before = contentRequests(transport);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(contentRequests(transport)).toBe(before);
  });

  it('a device ID change without merge exits the zone and removes the content; with merge it stays', async () => {
    const { client } = await display();
    client.changeDeviceID('merged-id', { merge: true });
    expect(shown()).not.toBeNull();
    client.changeDeviceID('other-user');
    expect(shown()).toBeNull();
  });

  it('the server turning ecz off does not exit the zone: ecz decides only the entry at init', async () => {
    const sbs = { answer: { v: 2, t: 1, c: { ecz: true } } };
    const transport = routed(sbs);
    const client = createTestClient({ transport, disableSBSUpdates: false }).use(events()).use(content());
    await client.ready;
    await vi.advanceTimersByTimeAsync(4001);
    await client.flush();
    expect(shown()).not.toBeNull();
    sbs.answer = { v: 2, t: 1, c: { ecz: false } };
    client.changeServerUrl('https://test2.count.ly');
    await vi.advanceTimersByTimeAsync(10);
    expect(client._internals.behaviorSettings.get('ecz')).toBe(false);
    expect(shown()).not.toBeNull();
  });

  it('leaving offline mode enters the zone again when the server setting ecz is on', async () => {
    const transport = routed();
    const client = createTestClient({ transport, behaviorSettings: { c: { ecz: true } } }).use(events()).use(content());
    await client.ready;
    await vi.advanceTimersByTimeAsync(4001);
    client.enableOfflineMode();
    expect(shown()).toBeNull();
    const before = contentRequests(transport);
    await client.disableOfflineMode('real-id');
    await vi.advanceTimersByTimeAsync(10);
    expect(contentRequests(transport)).toBe(before + 1);
  });
});
