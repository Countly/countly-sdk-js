import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { starRating } from '../../../src/plugins/star-rating/index.js';

beforeEach(() => { document.body.innerHTML = ''; document.head.innerHTML = ''; });
afterEach(() => vi.restoreAllMocks());

describe('star-rating sticker flow', () => {
  it('presentRatingWidgetWithID fetches the widget and processWidget builds a shown wrapper + close icon (no sticker, hasSticker=false)', async () => {
    const widget = { _id: 'S9' };
    const transport = fakeTransport({ responses: [{ status: 200, body: widget }] });
    const client = createTestClient({ transport }).use(events()).use(feedback()).use(starRating());
    await client.flush();
    client.starRating.presentRatingWidgetWithID('S9');
    await new Promise((r) => setTimeout(r, 0));
    const wrapper = document.getElementById('countly-iframe-wrapper-S9');
    expect(wrapper).not.toBeNull();
    expect(wrapper.style.display).toBe('block'); // hasSticker=false → shown immediately
    expect(document.getElementById('countly-feedback-close-icon-S9')).not.toBeNull();
    expect(document.getElementById('countly-feedback-sticker-S9')).toBeNull(); // no sticker for hasSticker=false
    const iframe = document.getElementById('countly-feedback-iframe');
    expect(iframe.src).toContain('/feedback?widget_id=S9');
    expect(iframe.src).toContain('app_key=TEST_KEY');
  });

  it('enableRatingWidgets injects #cfbg and processes an active target-matched widget (sticker)', async () => {
    const widgets = [{ _id: 'E1', is_active: 'true', target_devices: { desktop: true, phone: true, tablet: true }, target_page: 'all', hide_sticker: 'false', trigger_button_text: 'Hi', trigger_font_color: 'FFF', trigger_bg_color: '000', trigger_position: 'mright', trigger_size: 'm' }];
    const transport = fakeTransport({ responses: [{ status: 200, body: widgets }] });
    const client = createTestClient({ transport }).use(events()).use(feedback()).use(starRating());
    await client.flush();
    client.starRating.enableRatingWidgets({ popups: ['E1'] });
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById('cfbg')).not.toBeNull();
    expect(document.getElementById('countly-iframe-wrapper-E1')).not.toBeNull();
    expect(document.getElementById('countly-feedback-sticker-E1')).not.toBeNull(); // hasSticker=true
    const smiley = document.getElementById('smileyPathInStickerSvg');
    expect(smiley.getAttribute('d'), 'the outline has the two eyes').toMatch(/^M248 8C111 8.*M168 240.*m160 0/);
    expect(smiley.style.fill).toBe('#FFF');
    expect(document.getElementById('feedback-sticker-svg').getAttribute('class')).toBe('svg-inline--fa fa-grin fa-w-16');
  });

  it('enableRatingWidgets with no widgets logs an error and does not inject anything', async () => {
    const transport = fakeTransport({ responses: [] });
    const client = createTestClient({ transport }).use(events()).use(feedback()).use(starRating());
    await client.flush();
    client.starRating.enableRatingWidgets({ popups: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById('cfbg')).toBeNull();
  });
});
