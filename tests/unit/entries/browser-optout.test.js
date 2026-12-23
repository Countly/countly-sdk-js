import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createClient as createEntryClient, events } from '../../../src/entries/browser.js';
import { fakeTransport } from '../../../src/testing/index.js';

// A running client for the same app key and namespace is returned instead of a new one,
// so every test destroys the clients it created.
const liveClients = [];
const createClient = (...args) => { const client = createEntryClient(...args); liveClients.push(client); return client; };
afterEach(async () => { for (const client of liveClients.splice(0)) await client.destroy(); });


const APP = 'K';
const build = () => createClient({
  appKey: APP, url: 'https://t', transport: fakeTransport({ alwaysOk: true }),
  botDetection: false, disableSBSUpdates: true, disableHealthCheck: true, heartbeatMs: 1_000_000,
}).use(events());

beforeEach(() => localStorage.clear());

describe('browser entry — a visitor who opted out with countly-sdk-web', () => {
  const recordsOnNextPage = async () => {
    const client = build();
    client.events.track({ key: 'buy' });
    const recorded = client.snapshotQueues().eq.length === 1;
    await client.ready;
    await client.flush();
    const sent = client.config.transport.sent.length > 0;
    await client.destroy();
    return { recorded, sent };
  };

  it('stays opted out on every page, from the first call on, also with consent', async () => {
    localStorage.setItem(`${APP}/cly_ignore`, 'true');
    expect(await recordsOnNextPage()).toEqual({ recorded: false, sent: false });
    expect(await recordsOnNextPage()).toEqual({ recorded: false, sent: false });
    const client = build();
    client.giveConsent('all');
    client.events.track({ key: 'buy' });
    expect(client.snapshotQueues().eq).toHaveLength(0);
  });

  it('is tracked again once the site removed the entry or opt_in() was called', async () => {
    localStorage.setItem(`${APP}/cly_ignore`, 'true');
    expect(await recordsOnNextPage()).toEqual({ recorded: false, sent: false });
    localStorage.removeItem(`${APP}/cly_ignore`);
    expect(await recordsOnNextPage()).toEqual({ recorded: true, sent: true });
    localStorage.setItem(`${APP}/cly_ignore`, 'false');
    expect((await recordsOnNextPage()).recorded).toBe(true);
  });
});
