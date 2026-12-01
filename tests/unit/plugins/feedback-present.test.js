import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';

const setup = () => createTestClient().use(events()).use(feedback());
// Simulate an iframe -> host message with a matching source (the source check
// requires messageEvent.source === iframe.contentWindow).
const msg = (iframe, data) => new MessageEvent('message', { data, source: iframe.contentWindow });

beforeEach(() => { document.body.innerHTML = ''; document.head.innerHTML = ''; });
afterEach(() => vi.restoreAllMocks());

describe('feedback present (faithful port)', () => {
  it('builds the type-specific wrapper + #csbg overlay + iframe, and loads CSS', async () => {
    const client = setup(); await client.flush();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    const wrapper = document.getElementById('countly-surveys-wrapper-W1');
    expect(wrapper).not.toBeNull();
    expect(wrapper.className).toContain('countly-surveys-wrapper--nps');
    expect(document.getElementById('csbg')).not.toBeNull();
    const iframe = wrapper.querySelector('iframe#countly-surveys-iframe');
    expect(iframe).not.toBeNull();
    expect(iframe.src).toContain('/feedback/nps?widget_id=W1');
    expect(iframe.src).toContain('widget_v=web');
    expect(document.head.querySelector('link[href*="countly-surveys.css"]')).not.toBeNull();
  });

  it('rating type uses the ratings family + overlay + feedback-web CSS', async () => {
    const client = setup(); await client.flush();
    client.feedback.presentWidget({ _id: 'R1', type: 'rating' });
    expect(document.getElementById('countly-ratings-wrapper-R1')).not.toBeNull();
    expect(document.getElementById('countly-ratings-overlay-R1')).not.toBeNull();
    expect(document.head.querySelector('link[href*="countly-feedback-web.css"]')).not.toBeNull();
  });

  it('shows nothing in offline mode, so the widget page never gets the placeholder device ID', async () => {
    const client = createTestClient({ offlineMode: true }).use(events()).use(feedback());
    await client.ready;
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('encodes the parameter values of the widget URL', async () => {
    const client = createTestClient({ deviceId: 'jane@example.com&x=1' }).use(events()).use(feedback());
    await client.ready;
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' }, { campaign: 'a&b' });
    const params = new URL(document.querySelector('iframe').getAttribute('src')).searchParams;
    expect(params.get('device_id')).toBe('jane@example.com&x=1');
    expect(params.get('x')).toBeNull();
    expect(JSON.parse(params.get('custom')).sg).toEqual({ campaign: 'a&b' });
  });

  it('an invalid widget type aborts without injecting DOM', async () => {
    const client = setup(); await client.flush();
    client.feedback.presentWidget({ _id: 'X1', type: 'bogus' });
    expect(document.querySelector('[id^="countly-"]')).toBeNull();
  });

  it('a resize_me message from the iframe repositions the wrapper + iframe', async () => {
    const client = setup(); await client.flush();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    const iframe = document.getElementById('countly-surveys-iframe');
    const box = { x: 10, y: 20, w: 300, h: 400 };
    window.dispatchEvent(msg(iframe, { resize_me: { l: box, p: box } }));
    expect(iframe.style.width).toBe('300px');
    expect(iframe.style.top).toBe('20px');
  });

  it('a close message hides the widget and records NOTHING (no auto-report)', async () => {
    const client = setup(); await client.flush();
    client.feedback.presentWidget({ _id: 'W1', type: 'survey' });
    const iframe = document.getElementById('countly-surveys-iframe');
    window.dispatchEvent(msg(iframe, { close: 1 }));
    await client.flush();
    expect(document.getElementById('csbg').style.display).toBe('none');
    expect(client.config.transport.sent.filter((r) => r.payload && r.payload.events)).toHaveLength(0);
  });

  it('ignores messages from an unknown source (source check)', async () => {
    const client = setup(); await client.flush();
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    const iframe = document.getElementById('countly-surveys-iframe');
    const before = iframe.style.width;
    window.dispatchEvent(new MessageEvent('message', { source: window, data: { resize_me: { l: { x: 1, y: 1, w: 9, h: 9 }, p: { x: 1, y: 1, w: 9, h: 9 } } } }));
    expect(iframe.style.width).toBe(before); // unchanged — foreign source ignored
  });

  it('survey with showPolicy afterConstantDelay shows only after 10s', async () => {
    const client = setup(); await client.flush();
    vi.useFakeTimers();
    client.feedback.presentWidget({ _id: 'S1', type: 'survey', showPolicy: 'afterConstantDelay' });
    const wrapper = document.getElementById('countly-surveys-wrapper-S1');
    expect(wrapper.style.display).not.toBe('block');
    vi.advanceTimersByTime(10000);
    expect(wrapper.style.display).toBe('block');
    vi.useRealTimers();
  });

  it('rating with hideS=false renders a clickable sticker that opens the wrapper', async () => {
    const client = setup(); await client.flush();
    client.feedback.presentWidget({ _id: 'R2', type: 'rating', appearance: { hideS: false, position: 'mleft', size: 'l', text: 'Feedback', text_color: 'FFFFFF', bg_color: '000000' } });
    const sticker = document.getElementById('countly-feedback-sticker-R2');
    expect(sticker).not.toBeNull();
    expect(sticker.innerText).toBe('Feedback');
    sticker.dispatchEvent(new Event('click'));
    expect(document.getElementById('countly-ratings-wrapper-R2').style.display).toBe('flex');
  });

  it('showNPS fetches widgets and presents the first NPS widget', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [
      { _id: 'A', type: 'survey' }, { _id: 'B', type: 'nps', name: 'promoters' },
    ] } }] });
    const client = createTestClient({ transport }).use(events()).use(feedback());
    await client.flush();
    client.feedback.showNPS();
    await new Promise((r) => setTimeout(r, 0)); // let the fetch promise resolve
    expect(document.getElementById('countly-surveys-wrapper-B')).not.toBeNull();
  });

  it('showRating matches by name/id/tag', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: [
      { _id: 'R1', type: 'rating', name: 'first' }, { _id: 'R2', type: 'rating', name: 'target', tg: ['home'] },
    ] } }] });
    const client = createTestClient({ transport }).use(events()).use(feedback());
    await client.flush();
    client.feedback.showRating('home');
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById('countly-ratings-wrapper-R2')).not.toBeNull();
  });
});
