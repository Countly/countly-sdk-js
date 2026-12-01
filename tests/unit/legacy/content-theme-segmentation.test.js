import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'THEME_KEY';

describe('legacy content theme and global content segmentation', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
    document.body.innerHTML = '';
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    localStorage.clear();
    document.body.innerHTML = '';
  });

  const init = (extra = {}) => Countly.init({
    app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true,
    disable_sdk_behavior_settings_updates: true, ...extra,
  });
  const widgetTheme = () => new URL(document.querySelector('iframe#countly-surveys-iframe').src).searchParams.get('th');
  const queuedEvents = () => {
    const { requestQ, eventQ } = Countly._internals.getLocalQueues();
    return [...requestQ.flatMap((r) => (r.events ? JSON.parse(r.events) : [])), ...eventQ];
  };

  it('takes content_theme and global_content_segmentation at init', async () => {
    const inst = init({ content_theme: 'dark', global_content_segmentation: { campaign: 'spring' } });
    await inst.ready;
    Countly.present_feedback_widget({ _id: 'W1', type: 'nps' });
    expect(widgetTheme()).toBe('d');
    Countly.reportFeedbackWidgetManually({ _id: 'N1', type: 'nps' }, {}, { rating: 9 });
    expect(queuedEvents().find((e) => e.key === '[CLY]_nps').segmentation.campaign).toBe('spring');
  });

  it('Countly.content.setTheme and setGlobalContentSegmentation change them later', async () => {
    const inst = init();
    await inst.ready;
    Countly.content.setTheme('light');
    Countly.content.setGlobalContentSegmentation({ channel: 'web' });
    Countly.present_feedback_widget({ _id: 'W1', type: 'survey' });
    expect(widgetTheme()).toBe('l');
    Countly.reportFeedbackWidgetManually({ _id: 'S1', type: 'survey' }, {}, null);
    expect(queuedEvents().find((e) => e.key === '[CLY]_survey').segmentation.channel).toBe('web');
  });
});
