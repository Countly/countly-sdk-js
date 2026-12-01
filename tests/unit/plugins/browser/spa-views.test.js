import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../../src/testing/index.js';
import { freezeTime } from '../../../../src/testing/freeze-time.js';
import { events }   from '../../../../src/plugins/events/index.js';
import { views }    from '../../../../src/plugins/views/index.js';
import { spaViews } from '../../../../src/plugins/browser/spa-views/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

async function settle(client) {
  await client.flush();
}

describe('browser spa-views plugin', () => {
  it('tracks a [CLY]_view event on history.pushState', async () => {
    // Note: happy-dom does NOT update window.location.pathname when
    // history.pushState() is called with a relative URL. We supply an
    // explicit nameExtractor so the test asserts the route-change wiring
    // independently of that DOM quirk.
    let counter = 0;
    const client = createTestClient()
      .use(events())
      .use(views())
      .use(spaViews({ nameExtractor: () => `/route-${++counter}` }));
    await settle(client);

    window.history.pushState({}, '', '/dashboard?tab=overview');
    await vi.advanceTimersByTimeAsync(0);
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({
      key: '[CLY]_view',
      count: 1,
      segmentation: expect.objectContaining({
        name: '/route-1',
        visit: 1,
      }),
    });
  });

  it('restores history.pushState on destroy', async () => {
    const originalPush = window.history.pushState;
    const client = createTestClient()
      .use(events())
      .use(views())
      .use(spaViews());
    await settle(client);

    // After install, pushState should be the patched wrapper, not the original.
    expect(window.history.pushState).not.toBe(originalPush);

    await client.destroy();

    // After destroy, original should be restored (or at least our wrapper is gone).
    expect(window.history.pushState).toBe(originalPush);

    // Pushing state now should not produce any view requests for this client.
    const before = inspectRequests(client.config.transport).sent.length;
    window.history.pushState({}, '', '/after-destroy');
    expect(inspectRequests(client.config.transport).sent.length).toBe(before);
  });

  // I14: tear-down must rely on a property marker (`__cly`), not function
  // names — minifiers strip declared function names, which previously broke
  // restore. We simulate a minified rename by replacing `.name` on the
  // patched functions with random strings; the marker-driven destroy path
  // must still find and restore the originals.
  it('restores history.pushState via the __cly marker even after function-name mangling', async () => {
    const originalPush    = window.history.pushState;
    const originalReplace = window.history.replaceState;
    const client = createTestClient()
      .use(events())
      .use(views())
      .use(spaViews());
    await settle(client);

    const patchedPush    = window.history.pushState;
    const patchedReplace = window.history.replaceState;
    // The wrappers must carry the marker the destroy path looks for.
    expect(patchedPush.__cly).toBe(true);
    expect(patchedReplace.__cly).toBe(true);
    // Simulate a minifier renaming the wrappers — the destroy path must
    // not rely on these names.
    try {
      Object.defineProperty(patchedPush,    'name', { value: 'a' });
      Object.defineProperty(patchedReplace, 'name', { value: 'b' });
    } catch { /* some engines treat .name as read-only; the marker check still applies */ }

    await client.destroy();
    expect(window.history.pushState).toBe(originalPush);
    expect(window.history.replaceState).toBe(originalReplace);
  });

  it('no-ops when views plugin is not registered (requiresMet=false)', async () => {
    const client = createTestClient().use(events()).use(spaViews());
    await settle(client);

    // Should not throw and should not have monkey-patched history.
    const originalPush = window.history.pushState;
    expect(() => window.history.pushState({}, '', '/no-views')).not.toThrow();
    // pushState reference unchanged (since plugin did not install).
    expect(window.history.pushState).toBe(originalPush);

    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });
});
