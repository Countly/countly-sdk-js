import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const viewEvents = (client) => inspectRequests(client.config.transport).sent
    .flatMap((r) => r.payload.events ?? [])
    .filter((e) => e.key === '[CLY]_view');

// Init-time set-and-forget views({ ignoreList }) — modern equivalent of the
// legacy per-call track_view(name, ignoreList). Semantics: RegExp/string patterns
// matched against the view NAME suppress the OPEN (pure no-op; the running view is
// NOT closed — same as the consent/SBS gate).
describe('views plugin — init-time ignoreList', () => {
    it('suppresses views whose name matches a RegExp; tracks non-matches', async () => {
        const client = createTestClient().use(events()).use(views({ ignoreList: [/admin/] }));
        await client.flush();
        expect(client.views.track('/admin/secret')).toBeUndefined();
        await client.flush();
        expect(viewEvents(client)).toHaveLength(0);
        client.views.track('/public/home');
        await client.flush();
        const evs = viewEvents(client);
        expect(evs).toHaveLength(1);
        expect(evs[0].segmentation.name).toBe('/public/home');
    });

    it('compiles string patterns identically to RegExp instances', async () => {
        const client = createTestClient().use(events()).use(views({ ignoreList: ['admin'] }));
        await client.flush();
        client.views.track('/admin/x');
        await client.flush();
        expect(viewEvents(client)).toHaveLength(0);
    });

    it('gates start()/startAutoStoppedView() too (shared startTimedView site)', async () => {
        const client = createTestClient().use(events()).use(views({ ignoreList: [/admin/] }));
        await client.flush();
        expect(client.views.start('/admin/a')).toBeUndefined();
        expect(client.views.startAutoStoppedView('/admin/b')).toBeUndefined();
        await client.flush();
        expect(viewEvents(client)).toHaveLength(0);
    });

    it('logs and skips a bad string pattern without throwing; other patterns still apply', async () => {
        // '(' is an invalid RegExp — install must not throw; /ok/ still matches.
        const client = createTestClient().use(events()).use(views({ ignoreList: ['(', /ok/] }));
        await client.flush();
        client.views.track('/ok/page'); // matched by /ok/ -> ignored
        client.views.track('/fine');    // tracked
        await client.flush();
        const evs = viewEvents(client);
        expect(evs).toHaveLength(1);
        expect(evs[0].segmentation.name).toBe('/fine');
    });

    it('suppress-open-only: an ignored track does NOT close a running auto-stopped view', async () => {
        const client = createTestClient().use(events()).use(views({ ignoreList: [/admin/] }));
        await client.flush();
        client.views.startAutoStoppedView('/real'); // open a live view
        await client.flush();
        const before = viewEvents(client).length;   // 1 open, no close
        client.views.track('/admin/x');              // ignored -> pure no-op
        await client.flush();
        expect(viewEvents(client).length).toBe(before); // no close emitted
    });

    it('is inert when no ignoreList is supplied', async () => {
        const client = createTestClient().use(events()).use(views());
        await client.flush();
        client.views.track('/admin/whatever');
        await client.flush();
        expect(viewEvents(client)).toHaveLength(1);
    });
});
