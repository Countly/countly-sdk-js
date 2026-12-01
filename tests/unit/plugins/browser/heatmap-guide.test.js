import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../../src/testing/index.js';
import { freezeTime } from '../../../../src/testing/freeze-time.js';
import { events } from '../../../../src/plugins/events/index.js';
import { clicks } from '../../../../src/plugins/browser/clicks/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

const clickEvents = (client) => client.snapshotQueues().eq.filter((e) => e.key === '[CLY]_action');
const clickOn = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));

describe('click heatmaps (guide § Heatmaps, trackClicks)', () => {
  it('after a recorded click, clicks anywhere are ignored for 1 second', async () => {
    const client = createTestClient({ testMode: true, testModeEq: true }).use(events()).use(clicks());
    await client.ready;
    const a = document.createElement('button');
    const b = document.createElement('a');
    document.body.append(a, b);
    clickOn(a);
    vi.advanceTimersByTime(500);
    clickOn(b);
    expect(clickEvents(client)).toHaveLength(1);
    vi.advanceTimersByTime(600);
    clickOn(b);
    expect(clickEvents(client)).toHaveLength(2);
  });

  it('a click event carries type, x, y, width, height, view and domain only', async () => {
    const client = createTestClient({ testMode: true, testModeEq: true }).use(events()).use(clicks());
    await client.ready;
    clickOn(document.body);
    const [click] = clickEvents(client);
    expect(Object.keys(click.segmentation).sort()).toEqual(['domain', 'height', 'type', 'view', 'width', 'x', 'y']);
  });

  it('tracking the same element again adds no second listener', async () => {
    const client = createTestClient({ testMode: true, testModeEq: true }).use(events()).use(clicks({ autoAttach: false }));
    await client.ready;
    const area = document.createElement('div');
    document.body.append(area);
    client.clicks.track(area);
    client.clicks.track(area);
    clickOn(area);
    expect(clickEvents(client)).toHaveLength(1);
  });
});
