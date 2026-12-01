import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { links } from '../../../src/plugins/browser/links/index.js';

const keys = (client) => {
  const { rq, eq } = client.snapshotQueues();
  return [...rq.flatMap((r) => r.payload.events || []), ...eq].map((e) => e.key);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('consent of SDK-recorded events (guide § Events, Internal Events)', () => {
  it('linkClick events need the clicks consent, not the events consent', async () => {
    const client = createTestClient({ testMode: true, requireConsent: true, consent: ['clicks'] }).use(events()).use(links());
    await client.ready;
    const a = document.createElement('a');
    a.href = 'https://example.com/dest';
    document.body.appendChild(a);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(keys(client)).toEqual(['linkClick']);
  });

  it('[CLY]_star_rating is recorded with the feedback consent', async () => {
    const client = createTestClient({ testMode: true, requireConsent: true, consent: ['feedback'] }).use(events());
    await client.ready;
    client.events.track({ key: '[CLY]_star_rating', segmentation: { rating: 4, widget_id: 'w', platform: 'web', app_version: '1' } });
    expect(keys(client)).toEqual(['[CLY]_star_rating']);
  });

  it('[CLY]_push_action belongs to the push feature (guide § Push Notifications, Consent)', async () => {
    const eventsOnly = createTestClient({ testMode: true, requireConsent: true, consent: ['events'] }).use(events());
    const pushOnly = createTestClient({ testMode: true, requireConsent: true, consent: ['push'] }).use(events());
    await Promise.all([eventsOnly.ready, pushOnly.ready]);
    for (const client of [eventsOnly, pushOnly]) client.events.track({ key: '[CLY]_push_action', segmentation: { i: 'm1', b: 0, p: 'w' } });
    expect(keys(eventsOnly)).toEqual([]);
    expect(keys(pushOnly)).toEqual(['[CLY]_push_action']);
  });
});

describe('content page events (guide § Content Zone, Messages FROM Content TO SDK)', () => {
  it('[CLY]_content_shown and [CLY]_content_interacted need the content consent, not the events consent', async () => {
    const contentOnly = createTestClient({ testMode: true, requireConsent: true, consent: ['content'] }).use(events());
    const eventsOnly = createTestClient({ testMode: true, requireConsent: true, consent: ['events'] }).use(events());
    await Promise.all([contentOnly.ready, eventsOnly.ready]);
    for (const client of [contentOnly, eventsOnly]) {
      client.events.track({ key: '[CLY]_content_shown', segmentation: { content_id: 'c1' } }, { recordedBySdk: true });
      client.events.track({ key: '[CLY]_content_interacted', segmentation: { content_id: 'c1' } }, { recordedBySdk: true });
    }
    expect(keys(contentOnly)).toEqual(['[CLY]_content_shown', '[CLY]_content_interacted']);
    expect(keys(eventsOnly)).toEqual([]);
  });
});
