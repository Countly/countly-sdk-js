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

describe('browser entry — persisted opt-out', () => {
  it('adopts the modern opt-out flag synchronously at construction', () => {
    localStorage.setItem(`countly:${APP}:optout`, 'true');
    const client = build();
    expect(client.isOptedOut).toBe(true);
    client.events.track({ key: 'buy' });
    expect(client.snapshotQueues().eq).toHaveLength(0);
  });

  it('adopts a legacy cly_ignore opt-out from the previous web SDK', () => {
    localStorage.setItem(`${APP}/cly_ignore`, 'true');
    const client = build();
    expect(client.isOptedOut).toBe(true);
  });

  it('persists optOut() to localStorage under the modern key', async () => {
    const client = build();
    await client.ready;
    client.optOut();
    await Promise.resolve();
    expect(localStorage.getItem(`countly:${APP}:optout`)).toBe('true');
  });
});
