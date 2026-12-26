import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClient, events } from '../../../src/entries/browser.js';
import Countly from '../../../src/legacy/index.js';

const APP = 'SERVER_ADDRESS_KEY';
let sentTo;
let originalFetch;
let logs;

beforeEach(() => {
  sentTo = [];
  logs = [];
  originalFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (url) => {
    sentTo.push(String(url));
    return { ok: true, status: 200, text: async () => '{"result":"Success"}' };
  });
  vi.stubGlobal('XMLHttpRequest', undefined);
  localStorage.clear();
});
afterEach(() => {
  Countly.halt();
  vi.unstubAllGlobals();
  globalThis.fetch = originalFetch;
  localStorage.clear();
});

const start = (url) => createClient({ appKey: APP, url, logger: (message, level) => logs.push(`${level} ${message}`) }).use(events());
const errors = () => logs.filter((line) => line.startsWith('error'));

describe('the server address', () => {
  const page = window.location;
  const accepted = {
    'https://your.domain.count.ly/': 'https://your.domain.count.ly',
    ' https://your.domain.count.ly ': 'https://your.domain.count.ly',
    '//your.domain.count.ly': `${page.protocol}//your.domain.count.ly`,
    '/countly/': `${page.origin}/countly`,
    '/': page.origin,
  };

  it.each(Object.entries(accepted))('[%s] is taken as [%s]', async (given, used) => {
    const client = start(given);
    await client.ready;
    client.events.track({ key: 'a' });
    await vi.waitFor(() => expect(sentTo).toContain(`${used}/o/sdk`));
    expect(client.config.url).toBe(used);
    expect(errors()).toEqual([]);
    await client.destroy();
  });

  it('may be a URL object', async () => {
    const client = start(new URL('https://your.domain.count.ly/countly/'));
    expect(client.config.url).toBe('https://your.domain.count.ly/countly');
    await client.destroy();
  });

  it.each(['your.domain.count.ly', 'countly', 'ftp://your.domain.count.ly', 'https://', '', null, undefined, 42])('[%s] is an error and the SDK does not start', async (given) => {
    const client = start(given);
    client.events.track({ key: 'a' });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(sentTo).toEqual([]);
    expect(errors()).toHaveLength(1);
    await client.destroy();
  });

  it('can be changed to the same addresses', async () => {
    const client = start('https://a.count.ly');
    client.changeServerUrl('//b.count.ly/');
    expect(client.config.url).toBe(`${page.protocol}//b.count.ly`);
    client.changeServerUrl('/countly');
    expect(client.config.url).toBe(`${page.origin}/countly`);
    client.changeServerUrl('c.count.ly');
    expect(client.config.url).toBe(`${page.origin}/countly`);
    expect(errors()).toHaveLength(1);
    await client.destroy();
  });

  it('of the classic API may start with // too', async () => {
    Countly.init({ app_key: APP, url: '//your.domain.count.ly' });
    await vi.waitFor(() => expect(sentTo).toContain(`${page.protocol}//your.domain.count.ly/o/sdk`));
  });

  describe('of the classic API without a protocol', () => {
    const base = document.createElement('base');
    const startClassic = (url) => Countly.init({ app_key: APP, url, log_listener: (message, level) => logs.push(`${level} ${message}`) });
    const warnings = () => logs.filter((line) => line.startsWith('warning') && line.includes('used as a path of this page'));
    afterEach(() => { base.remove(); });

    it.each([
      ['countly', '/shop/', '/shop/countly', 1],
      ['./countly/', '/shop/item', '/shop/countly', 1],
      ['../countly', '/shop/a/', '/shop/countly', 1],
      ['your.domain.count.ly', '/', '/your.domain.count.ly', 1],
      ['/countly', '/shop/', '/countly', 0],
    ])('[%s] is read as a link on the page or its base element at %s', async (given, at, path, warned) => {
      base.href = page.origin + at;
      document.head.appendChild(base);
      startClassic(given);
      const used = page.origin + path;
      await vi.waitFor(() => expect(sentTo).toContain(`${used}/o/sdk`));
      expect(Countly.i[APP].client.config.url).toBe(used);
      expect([warnings().length, errors().length]).toEqual([warned, 0]);
    });

    it.each(['localhost:3000', 'ftp://your.domain.count.ly', '', '  '])('[%s] is an error and the SDK does not start', async (given) => {
      startClassic(given);
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(sentTo).toEqual([]);
      expect(errors()).toHaveLength(1);
    });
  });
});
