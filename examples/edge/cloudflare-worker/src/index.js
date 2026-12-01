/**
 * Cloudflare Worker edge feature tour — one route per feature group, an index
 * route ('/') listing them. Storage is backed by Workers KV via a small custom
 * adapter (more durable than the default in-memory `edgeStorage`).
 *
 * Run locally:
 *   $ npx wrangler kv:namespace create "COUNTLY_KV"   # one-time
 *   $ npx wrangler dev
 *
 * Then visit http://localhost:8787/ for the route list. Routes that need a
 * real Countly server (remote-config, ab-testing) return their error in the
 * JSON body when running with placeholder credentials.
 */

import {
  createClient,
  events, users, crashes, remoteConfig, abTesting,
  attribution, location, metrics, bulk,
} from 'countly-sdk-javascript/edge';

/**
 * Adapter that conforms to the Countly Storage contract
 *   { get(key), set(key, value), remove(key), keys(prefix?) }
 * and persists to a Cloudflare KV namespace.
 */
function kvStorage(kv) {
  return {
    async get(key)        { return await kv.get(key); },
    async set(key, value) { await kv.put(key, String(value)); },
    async remove(key)     { await kv.delete(key); },
    async keys(prefix)    {
      const list = await kv.list({ prefix: prefix ?? '' });
      return list.keys.map((k) => k.name);
    },
  };
}

// One demo per feature group available in the edge entry. Each receives the
// per-request client and returns a JSON-serializable result.
const demos = {
  '/events': (client, request) => {
    const url = new URL(request.url);
    client.events.track({
      key: 'edge_request',
      count: 1,
      segmentation: { path: url.pathname, method: request.method, colo: request.cf?.colo ?? 'unknown' },
    });
    client.events.startEvent('edge_op');
    client.events.endEvent({ key: 'edge_op', segmentation: { ok: true } });
    return 'tracked edge_request + timed edge_op';
  },
  '/users': (client) => {
    client.users.set({ username: 'edge-bot' });
    client.users.inc('edge_hits');
    client.users.setProperty('runtime', 'workers');
    return 'sent user_details + $inc + custom property';
  },
  '/crashes': (client) => {
    try { throw new Error('handled edge error'); }
    catch (err) { client.crashes.report(err, { runtime: 'workers' }, { nonfatal: true }); }
    return 'reported nonfatal error';
  },
  '/remote-config': async (client) => {
    // Needs a reachable server — the error is surfaced in the response body.
    return await client.remoteConfig.fetch();
  },
  '/ab-testing': async (client) => {
    const info = await client.abTesting.getAllExperimentInfo();
    return Object.fromEntries(info);
  },
  '/attribution': (client) => {
    client.attribution.recordCampaign({ campaign_id: 'edge-campaign' });
    return 'recorded campaign';
  },
  '/location': (client) => {
    // Location is INIT-CONFIG ONLY (createClient({ location })) — it rides each
    // begin_session; there is no runtime setter.
    return { configuredLocation: client.config?.location ?? null };
  },
  '/metrics': (client) => {
    client.metrics.override({ custom: { runtime: 'workers' } });
    client.metrics.record();
    return client.metrics.snapshot();
  },
  '/bulk': async (client) => {
    // Server-side multi-device ingestion: buffer under a fixed device_id.
    const batch = client.bulk.batch({ deviceId: 'imported-user-1' });
    batch.events.track({ key: 'historic_event', count: 1 });
    batch.users.set({ username: 'imported-user-1' });
    await batch.flush();
    return 'bulk batch flushed for imported-user-1';
  },
};

export default {
  /** @param {Request} request @param {{ COUNTLY_KV: KVNamespace }} env */
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const demo = demos[url.pathname];

    if (!demo) {
      return new Response(JSON.stringify({ routes: Object.keys(demos) }, null, 2), {
        headers: { 'content-type': 'application/json' },
      });
    }

    // Per-request client. For high-traffic workers, hoist to module scope and
    // reuse across requests within the same isolate.
    const client = createClient({
      // NOTE: replace appKey and url with your own Countly server credentials.
      appKey:    'YOUR_APP_KEY',
      url:       'https://api.count.ly',
      location:  { country: 'DE', city: 'Berlin' }, // INIT-CONFIG ONLY; rides begin_session (no runtime setter)
      // edge createClient defaults to edgeTransport(); only storage is custom here.
      storage:   kvStorage(env.COUNTLY_KV),
      enableConsoleLogging: true,
      logLevel:  'info',
    })
      .use(events())
      .use(users())
      .use(crashes())
      .use(remoteConfig())
      .use(abTesting())
      .use(attribution())
      .use(location())
      .use(metrics())
      .use(bulk());

    await client.ready;

    let result;
    let error;
    try {
      result = await demo(client, request);
    } catch (err) {
      error = err.message;
    }

    // ctx.waitUntil keeps the isolate alive long enough to flush after the
    // response has been returned to the client.
    ctx.waitUntil((async () => {
      await client.flush();
      await client.destroy();
    })());

    return new Response(JSON.stringify({ route: url.pathname, result, error }, null, 2), {
      headers: { 'content-type': 'application/json' },
    });
  },
};
