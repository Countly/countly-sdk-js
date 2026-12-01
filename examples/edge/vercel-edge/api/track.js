/**
 * Vercel Edge Function — tracks one event per request.
 *
 *   GET  /api/track          → tracks `edge_request`
 *   POST /api/track          → tracks `edge_request` with body segmentation
 *
 * Edge runtime uses Web Fetch APIs only — no Node built-ins, no fs.
 */

import { createClient, events } from 'countly-sdk-javascript/edge';

// Tell Vercel to run this function on the Edge runtime.
export const config = { runtime: 'edge' };

export default async function handler(request) {
  // The default `edgeStorage()` (in-memory Map) is fine for stateless edge
  // functions — the isolate lives only for the duration of the request, so
  // there is nothing meaningful to persist between invocations.
  //
  // For a longer-lived setup with persistence, supply your own Storage
  // adapter (see ../cloudflare-worker/ for a KV-backed example).
  const client = createClient({
    // NOTE: replace appKey and url with your own Countly server credentials.
    appKey:   'YOUR_APP_KEY',
    url:      'https://api.count.ly',
    enableConsoleLogging: true,   // print SDK logs to the function console
    logLevel: 'info',
  }).use(events());

  await client.ready;

  const url = new URL(request.url);
  client.events.track({
    key: 'edge_request',
    count: 1,
    segmentation: {
      path:    url.pathname,
      method:  request.method,
      region:  process.env.VERCEL_REGION ?? 'unknown',
    },
  });

  // Flush + destroy before returning. The Edge runtime is strict about
  // hanging promises — better to await synchronously than to rely on
  // best-effort post-response work.
  await client.flush();
  await client.destroy();

  return new Response(JSON.stringify({ tracked: true, path: url.pathname }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}
