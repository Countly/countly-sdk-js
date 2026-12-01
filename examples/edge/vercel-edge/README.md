# edge/vercel-edge

Vercel Edge Function example. Tracks one event per request.

## What it shows

- `createClient` from `countly-sdk-javascript/edge`
- Default `edgeStorage()` — in-memory `Map`, acceptable for stateless edge
  handlers
- `export const config = { runtime: 'edge' }` to opt the function into the
  Edge runtime
- Synchronous `await client.flush()` before returning the response (the Edge
  runtime is strict about post-response work)

## Setup

```bash
npm install
```

Replace `YOUR_APP_KEY` and `url` in `api/track.js`.

## Run locally

```bash
npx vercel dev
```

Then visit <http://localhost:3000/api/track>.

## Deploy

```bash
npx vercel deploy
```

## Storage on edge

The default `edgeStorage()` is an in-memory `Map` — each request gets a
fresh isolate (or one shared with a few other requests), so persistence
across invocations is not guaranteed. For stateful needs (e.g. preserving
the SDK's deviceId between requests for the same end-user), provide your
own Storage adapter that reads/writes to a real persistence layer (Vercel
KV, Upstash, Redis, etc.). See `../cloudflare-worker/` for a worked example.

## Expected output

- `{"tracked": true, "path": "/api/track"}` per request
- A `/i` request to `https://api.count.ly` per invocation (visible in
  `vercel logs` after deploy)
