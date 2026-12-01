import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { events } from '../../../../src/plugins/events/index.js';
import { views } from '../../../../src/plugins/views/index.js';
import { feedback } from '../../../../src/plugins/feedback/index.js';
import { content, ContentStatus } from '../../../../src/plugins/browser/content/index.js';
import { wireLegacyShim } from '../../../../src/legacy/shim.js';

const GEO = { l: { x: 1, y: 2, w: 300, h: 100 }, p: { x: 3, y: 4, w: 100, h: 300 } };
const IFRAME = 'cly-content-iframe';
const PREVIEW_ID = '0123456789abcdef01234567';
const CONTENT = () => ({ html: 'https://test.count.ly/c?cid=7', geo: GEO });
const NO_CONTENT = () => ({ result: 'No content block found!' });

const routed = (answer = CONTENT) => {
  const sent = [];
  return {
    sent,
    async send(req) {
      sent.push(structuredClone(req));
      if (/\/o\/sdk\/content/.test(req.url)) return { ok: true, status: 200, body: JSON.stringify(answer(req)), durationMs: 0 };
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
    },
    destroy() {},
  };
};
const isContent = (r) => /\/o\/sdk\/content/.test(r.url);
const contentRequests = (transport) => transport.sent.filter(isContent);
const shown = () => document.getElementById(IFRAME);
const msg = (iframe, data) => new MessageEvent('message', { data, origin: 'https://test.count.ly', source: iframe.contentWindow });
const loaded = (iframe) => iframe.dispatchEvent(new Event('load'));
const place = (iframe) => [iframe.style.left, iframe.style.top, iframe.style.width, iframe.style.height];
const eventKeys = (req) => {
  const evs = req.payload && req.payload.events;
  if (!evs) return [];
  return (typeof evs === 'string' ? JSON.parse(evs) : evs).map((e) => e.key);
};
const logged = (logs, level, pattern) => logs.some((args) => args.includes(level)
  && args.some((a) => typeof a === 'string' && pattern.test(a)));

const setViewport = (w, h) => {
  window.innerWidth = w;
  window.innerHeight = h;
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: w });
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: h });
};

async function enter(cfg = {}, transport = routed()) {
  const client = createTestClient({ transport, ...cfg }).use(events()).use(views()).use(feedback()).use(content());
  await client.flush();
  client.content.enterContentZone();
  await vi.advanceTimersByTimeAsync(4001);
  await client.flush();
  return { client, transport };
}

beforeEach(() => {
  vi.useFakeTimers();
  window.happyDOM.settings.disableIframePageLoading = true;
  setViewport(1024, 768);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.happyDOM.settings.disableIframePageLoading = false;
  document.body.innerHTML = '';
  delete document.documentElement.clientWidth;
  delete document.documentElement.clientHeight;
});

describe('previewContent (guide § Content Zone, previewContent)', () => {
  it('fetches the given content once with content_id and preview=true, shows it, and starts no zone timer', async () => {
    const transport = routed();
    const client = createTestClient({ transport }).use(events()).use(content());
    await client.flush();
    client.content.previewContent(PREVIEW_ID);
    await vi.advanceTimersByTimeAsync(10);
    const sent = contentRequests(transport);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.content_id).toBe(PREVIEW_ID);
    expect(String(sent[0].payload.preview)).toBe('true');
    expect(shown()).not.toBeNull();
    window.dispatchEvent(msg(shown(), { close: 1 }));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(contentRequests(transport)).toHaveLength(1);
  });

  it('an ID that is not 24 hexadecimal characters is ignored with a warning', async () => {
    const logs = [];
    const transport = routed();
    const client = createTestClient({ transport, logger: (...a) => logs.push(a), logLevel: 'verbose' }).use(events()).use(content());
    await client.flush();
    for (const id of ['', 'abc', 'g123456789abcdef01234567', '0123456789abcdef012345678', 123, null, undefined]) {
      client.content.previewContent(id);
    }
    await vi.advanceTimersByTimeAsync(10);
    expect(contentRequests(transport)).toHaveLength(0);
    expect(logged(logs, 'warn', /^previewContent/)).toBe(true);
  });

  it('is omitted while content is displayed', async () => {
    const { client, transport } = await enter();
    expect(shown()).not.toBeNull();
    const before = contentRequests(transport).length;
    client.content.previewContent(PREVIEW_ID);
    await vi.advanceTimersByTimeAsync(10);
    expect(contentRequests(transport)).toHaveLength(before);
  });
});

describe('the global content callback (guide § Content Zone, setGlobalContentCallback)', () => {
  it('gets CLOSED with the content data when the user closes the content', async () => {
    const calls = [];
    await enter({ globalContentCallback: (status, data) => calls.push([status, data]) });
    window.dispatchEvent(msg(shown(), { close: 1 }));
    expect(ContentStatus).toEqual({ COMPLETED: 'COMPLETED', CLOSED: 'CLOSED' });
    expect(calls).toEqual([[ContentStatus.CLOSED, { close: 1 }]]);
  });

  it('is not called when the SDK removes the content because the zone was left', async () => {
    const calls = [];
    const { client } = await enter({ globalContentCallback: (status) => calls.push(status) });
    client.content.exitContentZone();
    expect(shown()).toBeNull();
    expect(calls).toEqual([]);
  });

  it('an error thrown by the callback is logged and the content still closes', async () => {
    const logs = [];
    await enter({ globalContentCallback: () => { throw new Error('app bug'); }, logger: (...a) => logs.push(a), logLevel: 'verbose' });
    window.dispatchEvent(msg(shown(), { close: 1 }));
    expect(shown()).toBeNull();
    expect(logged(logs, 'error', /app bug/)).toBe(true);
  });
});

describe('content loading (guide § Content Zone, Display Behavior)', () => {
  it('content stays hidden, without blocking the page, until its page has loaded', async () => {
    await enter();
    const iframe = shown();
    expect(iframe.style.visibility).toBe('hidden');
    loaded(iframe);
    expect(iframe.style.visibility).not.toBe('hidden');
  });

  it('content whose page has not loaded within 60 seconds is closed, and fetching continues', async () => {
    const calls = [];
    const { transport } = await enter({ globalContentCallback: (status) => calls.push(status) });
    const before = contentRequests(transport).length;
    await vi.advanceTimersByTimeAsync(59_000);
    expect(shown()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(shown()).toBeNull();
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(contentRequests(transport).length).toBeGreaterThan(before);
  });

  it('content whose page loaded is not closed by the 60 second limit', async () => {
    await enter();
    loaded(shown());
    await vi.advanceTimersByTimeAsync(120_000);
    expect(shown()).not.toBeNull();
  });
});

describe('reload on stall (guide § Content Zone, enableReloadOnStall and setReloadOnStallTimeout)', () => {
  it('a page that has not appeared within 1 second is reloaded, again on every stall, until it appears', async () => {
    const srcSet = vi.spyOn(window.HTMLIFrameElement.prototype, 'src', 'set');
    await enter({ contentReloadOnStall: true });
    const iframe = shown();
    const url = srcSet.mock.calls[0][0];
    expect(srcSet).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(srcSet).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(srcSet).toHaveBeenCalledTimes(2);
    expect(srcSet.mock.calls[1][0]).toBe(url);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(srcSet).toHaveBeenCalledTimes(3);
    loaded(iframe);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(srcSet).toHaveBeenCalledTimes(3);
    expect(shown()).not.toBeNull();
  });

  it('reloads do not restart the 60 second limit', async () => {
    await enter({ contentReloadOnStall: true });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(shown()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(shown()).toBeNull();
  });

  it('setReloadOnStallTimeout sets the stall time, and has no effect without enableReloadOnStall', async () => {
    const srcSet = vi.spyOn(window.HTMLIFrameElement.prototype, 'src', 'set');
    const first = await enter({ contentReloadOnStall: true, contentReloadOnStallTimeout: 2500 });
    await vi.advanceTimersByTimeAsync(2_499);
    expect(srcSet).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(srcSet).toHaveBeenCalledTimes(2);
    await first.client.destroy();
    document.body.innerHTML = '';
    srcSet.mockClear();

    await enter({ contentReloadOnStallTimeout: 2500 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(srcSet).toHaveBeenCalledTimes(1);
  });

  it('a stall time that is not a whole number of at least 1 is ignored with a warning (1 second is used)', async () => {
    for (const bad of [0, -5, 1.5, '2000']) {
      const logs = [];
      const srcSet = vi.spyOn(window.HTMLIFrameElement.prototype, 'src', 'set');
      const { client } = await enter({ contentReloadOnStall: true, contentReloadOnStallTimeout: bad, logger: (...a) => logs.push(a), logLevel: 'verbose' });
      expect(logged(logs, 'warn', /contentReloadOnStallTimeout/)).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(srcSet).toHaveBeenCalledTimes(2);
      await client.destroy();
      document.body.innerHTML = '';
      srcSet.mockRestore();
    }
  });
});

describe('orientation (guide § Content Zone, disableRotation and Display Behavior)', () => {
  it('by default content is placed with the layout of the current orientation, and placed again when it changes', async () => {
    await enter();
    const iframe = shown();
    expect(place(iframe)).toEqual(['1px', '2px', '300px', '100px']);
    setViewport(768, 1024);
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(200);
    expect(place(iframe)).toEqual(['3px', '4px', '100px', '300px']);
  });

  it('a resize_me layout is the one placed again when the orientation changes', async () => {
    await enter();
    const iframe = shown();
    window.dispatchEvent(msg(iframe, { resize_me: { l: { x: 5, y: 6, w: 500, h: 50 }, p: { x: 7, y: 8, w: 50, h: 500 } } }));
    expect(place(iframe)).toEqual(['5px', '6px', '500px', '50px']);
    setViewport(768, 1024);
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(200);
    expect(place(iframe)).toEqual(['7px', '8px', '50px', '500px']);
  });

  it('with disableRotation content always gets the portrait layout and is not placed again', async () => {
    await enter({ contentDisableRotation: true });
    const iframe = shown();
    expect(place(iframe)).toEqual(['3px', '4px', '100px', '300px']);
    window.dispatchEvent(msg(iframe, { resize_me: { l: { x: 5, y: 6, w: 500, h: 50 }, p: { x: 7, y: 8, w: 50, h: 500 } } }));
    expect(place(iframe)).toEqual(['7px', '8px', '50px', '500px']);
    setViewport(768, 1024);
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(200);
    setViewport(1024, 768);
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(200);
    expect(place(iframe)).toEqual(['7px', '8px', '50px', '500px']);
  });
});

describe('journey trigger views (guide § SDK Behavior Settings, jtv)', () => {
  it('a view whose name is listed sends the queued events, then fetches content; other views do not', async () => {
    const transport = routed();
    const client = createTestClient({ transport, behaviorSettings: { c: { jtv: ['Checkout'] } } }).use(events()).use(views()).use(content());
    await client.flush();
    client.views.track('Home');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(contentRequests(transport)).toHaveLength(0);

    client.views.track('Checkout');
    await vi.advanceTimersByTimeAsync(3_000);
    const kinds = transport.sent.map((r) => (isContent(r) ? 'content' : eventKeys(r).join(',')));
    const firstContent = kinds.indexOf('content');
    expect(firstContent).toBeGreaterThan(-1);
    expect(kinds.slice(0, firstContent).some((k) => k.includes('[CLY]_view'))).toBe(true);
  });
});

describe('answers without content (guide § Content Zone, Networking and Params)', () => {
  it('are logged, nothing is shown, and the timer keeps running', async () => {
    const logs = [];
    const { transport } = await enter({ logger: (...a) => logs.push(a), logLevel: 'verbose' }, routed(NO_CONTENT));
    expect(shown()).toBeNull();
    expect(logs.some((args) => args.some((a) => typeof a === 'string' && /No content block found!/.test(a)))).toBe(true);
    const before = contentRequests(transport).length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(contentRequests(transport)).toHaveLength(before + 1);
  });
});

describe('refreshContentZone (guide § Content Zone, refreshContentZone)', () => {
  it('sends the stored requests first, then fetches content', async () => {
    const { client, transport } = await enter({}, routed(NO_CONTENT));
    const before = transport.sent.length;
    client.events.track({ key: 'buy' });
    client.content.refreshContentZone();
    await vi.advanceTimersByTimeAsync(1_500);
    const after = transport.sent.slice(before).map((r) => (isContent(r) ? 'content' : eventKeys(r).join(',')));
    expect(after).toEqual(['buy', 'content']);
  });

  it('does not enter the zone again when the zone is left while the stored requests are sent', async () => {
    const { client, transport } = await enter({}, routed(NO_CONTENT));
    const before = contentRequests(transport).length;
    client.events.track({ key: 'buy' });
    client.content.refreshContentZone();
    client.content.exitContentZone();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(contentRequests(transport)).toHaveLength(before);
  });
});

describe('disableWebView (guide § Init Configuration and Content Zone)', () => {
  it('enterContentZone, refreshContentZone and previewContent are ignored with a warning, and ecz has no effect', async () => {
    const logs = [];
    const transport = routed();
    const client = createTestClient({ transport, disableWebView: true, behaviorSettings: { c: { ecz: true } }, logger: (...a) => logs.push(a), logLevel: 'verbose' })
      .use(events()).use(content());
    await client.ready;
    client.content.enterContentZone();
    client.content.refreshContentZone();
    client.content.previewContent(PREVIEW_ID);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(contentRequests(transport)).toHaveLength(0);
    expect(shown()).toBeNull();
    for (const name of ['enterContentZone', 'refreshContentZone', 'previewContent']) {
      expect(logged(logs, 'warn', new RegExp('^' + name + ', .*disableWebView'))).toBe(true);
    }
  });
});

describe('legacy API (guide § Content Zone)', () => {
  it('Countly.content.previewContent and the new init keys are mapped', async () => {
    const callback = () => {};
    const Countly = wireLegacyShim({ buildClient: (init) => createTestClient(init).use(events()).use(content()) });
    Countly.noHeartBeat = true;
    const client = Countly.init({
      app_key: 'K', url: 'https://t', global_content_callback: callback, content_reload_on_stall: true,
      content_reload_on_stall_timeout: 1500, content_disable_rotation: true, disable_web_view: true,
    });
    expect(client.config).toMatchObject({
      globalContentCallback: callback, contentReloadOnStall: true, contentReloadOnStallTimeout: 1500,
      contentDisableRotation: true, disableWebView: true,
    });
    expect(typeof Countly.content.previewContent).toBe('function');
  });
});
