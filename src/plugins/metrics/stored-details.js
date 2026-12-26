import { currentUserAgentString } from '../../adapters/browser/user-agent.js';

const NAMES = ['platform', 'platformVersion', 'model', 'browserName', 'browserVersion', 'windowsVersion'];

/**
 * Keeps what the browser says about itself (user agent client hints) for the
 * next pages, so that only the first page of a visitor waits for it (guide §
 * Device Metrics). It is kept with the user agent string it belongs to, with
 * the metrics consent only, and not in a cookie, which the browser would send
 * to the site with every request.
 * @param {any} client
 * @param {any} ctx - the context of the plugin
 * @returns {{ read: () => (Record<string, any> | null), keep: (hints: Record<string, any>) => void }} `read` gives what
 *   an earlier page kept for this browser version, `keep` replaces it
 */
export function storedBrowserDetails(client, ctx) {
  const key = `countly:${client.storageAppKey}:browser`;
  const { tabStorage, storageMode } = client.config;
  const usable = typeof ctx.storage?.getSync === 'function' && storageMode !== 'cookie' && (!!tabStorage || storageMode === 'custom');
  /** @type {string | null} */
  let current = null;

  const readText = () => {
    try { return usable ? ctx.storage.getSync(key) : null; } catch { return null; }
  };
  const change = (action) => { Promise.resolve(action).catch(() => { /* the next page waits again */ }); };
  const write = () => {
    if (usable && current && !ctx.tracking.blocked() && current !== readText()) change(ctx.storage.set(key, current));
  };

  ctx.onConsentChanged(({ before, after }) => {
    if (after.includes('metrics')) write();
    else if (usable && before.includes('metrics')) change(ctx.storage.remove(key));
  });

  return {
    read() {
      try {
        const stored = JSON.parse(readText());
        return stored.of === currentUserAgentString() ? stored.hints : null;
      } catch { return null; }
    },
    keep(hints) {
      const kept = {};
      for (const name of NAMES) kept[name] = hints[name];
      current = JSON.stringify({ of: currentUserAgentString(), hints: kept });
      if (ctx.consent.has('metrics')) write();
    },
  };
}
