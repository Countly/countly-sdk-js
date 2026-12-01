import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { spaViews } from '../../../src/plugins/browser/spa-views/index.js';

const AVT_ON = { c: { avt: true } };
const viewEvents = (client) => client.snapshotQueues().eq.filter((e) => e.key === '[CLY]_view');

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); });

describe('the server setting avt without an automatic view tracker (guide § View Tracking, SDK Behavior Settings)', () => {
  it('the app\'s own view calls keep working when no automatic tracker is installed', async () => {
    const client = createTestClient({ behaviorSettings: AVT_ON }).use(events()).use(views());
    await client.ready;
    const id = client.views.start('Home');
    expect(typeof id).toBe('string');
    expect(viewEvents(client).map((e) => e.segmentation.name)).toEqual(['Home']);
    expect(client.views.isAutomatic()).toBe(false);
  });

  it('with the automatic tracker installed (off by the app), avt turns automatic view tracking on', async () => {
    const client = createTestClient({ behaviorSettings: AVT_ON }).use(events()).use(views()).use(spaViews({ automatic: false }));
    await client.ready;
    expect(client.views.isAutomatic()).toBe(true);
    expect(client.views.start('Manual')).toBeUndefined();
  });
});
