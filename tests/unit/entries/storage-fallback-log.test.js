import { describe, it, expect, vi, afterEach } from 'vitest';
import { createClient } from '../../../src/entries/browser.js';

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

const start = (cfg) => {
  const logs = [];
  const client = createClient({
    appKey: 'K', url: 'https://t.example', disableSBSUpdates: true, disableHealthCheck: true, disableHeartbeat: true,
    logger: (msg, level) => logs.push([level, msg]),
    ...cfg,
  });
  return { client, logs };
};

describe('storage fallbacks are logged (guide § Platform Specifics, Storage Modes)', () => {
  it('a blocked localStorage falls back to cookies with a warning', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const { client, logs } = start({});
    expect(logs.some(([level, msg]) => level === 'warn' && /cookies/.test(msg))).toBe(true);
    await client.destroy();
  });

  it('a mode whose storage is not available keeps the data in memory, with a warning', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const { client, logs } = start({ storage: 'localstorage' });
    expect(logs.some(([level, msg]) => level === 'warn' && /memory/.test(msg))).toBe(true);
    await client.destroy();
  });

  it('a working localStorage logs no storage warning', async () => {
    const { client, logs } = start({});
    expect(logs.some(([level, msg]) => level === 'warn' && /storage/.test(msg))).toBe(false);
    await client.destroy();
  });
});
