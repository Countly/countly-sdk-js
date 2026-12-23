import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClient, users, events } from '../../../src/entries/browser.js';
import Countly from '../../../src/legacy/index.js';

const APP = 'PICTURE_KEY';
const picture = () => new Uint8Array([137, 80, 78, 71, 13, 10]);
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
const answers = (ok) => ({ send: vi.fn(async () => (ok() ? { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 } : { ok: false, status: 0, body: '', durationMs: 0 })) });

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { Countly.halt(); localStorage.clear(); sessionStorage.clear(); });

describe('a profile picture that waits to be sent', () => {
  it('stays in memory in the npm client, and goes out once the server can be reached', async () => {
    let reachable = false;
    const transport = answers(() => reachable);
    const client = createClient({ appKey: APP, url: 'https://try.count.ly', transport, failTimeoutMs: 1000, disableSBSUpdates: true, disableHealthCheck: true }).use(users()).use(events());
    await client.ready;
    await client.users.uploadUserProfilePicture(picture(), { name: 'me.png', type: 'image/png' });
    client.events.track({ key: 'stored' });
    await new Promise((resolve) => setTimeout(resolve, 700));
    client._persistQueuesNow();
    expect(stored()).toContain('stored');
    expect(stored()).not.toContain('me.png');
    expect(stored()).not.toContain('iVBORw0K');
    expect(client.snapshotQueues().rq.filter((request) => request.upload)).toHaveLength(1);
    reachable = true;
    await vi.waitFor(() => expect(transport.send.mock.calls.some(([request]) => request.upload?.name === 'me.png' && request.queued)).toBe(true), { timeout: 4000 });
    await vi.waitFor(() => expect(client.snapshotQueues().rq.filter((request) => request.upload)).toEqual([]), { timeout: 4000 });
    await client.destroy();
  });

  it('is stored by the classic API, as the next page of the site sends it', async () => {
    const instance = Countly.init({ app_key: APP, url: 'https://try.count.ly', test_mode: true });
    await instance.ready;
    Countly.uploadUserProfilePicture(new Blob([picture()], { type: 'image/png' }));
    await vi.waitFor(() => expect(stored()).toContain('iVBORw0K'), { timeout: 2000 });
  });
});
