# countly-sdk-javascript Examples

This directory contains runnable, self-contained examples for the
`countly-sdk-javascript` SDK (v26.6.0+) across browser and edge runtimes.

Each example lives in its own folder with its own `package.json` and depends on
the SDK via a relative path:

```json
"countly-sdk-javascript": "file:../../.."
```

That means every example consumes the **local** SDK build in this repo — no
publish step required.

## Prerequisites

1. Install the SDK's own dependencies and build it once:
   ```bash
   cd ../   # repo root
   npm install
   npm run build
   ```
2. Replace the placeholder `appKey` and `url` in each example with your own
   Countly server credentials before running. The examples ship with
   `YOUR_APP_KEY` / `https://api.count.ly` placeholders that will not send
   data to any real server you control.

## Examples

| Example                      | Run                                                            | Demonstrates                                                                                                                                                          |
| ---------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `browser/vanilla-esm`        | `cd examples/browser/vanilla-esm && npm install && npm run dev` | **Full feature showcase** — every public method: core client (consent, device ID, offline/test mode, queues, health check), events, sessions, views, users, crashes, feedback + star-rating, remote-config + A/B testing, APM, location, attribution, metrics, and the web auto-trackers (clicks, scrolls, forms, heatmap, orientation, spa-views) |
| `browser/react`              | `cd examples/browser/react && npm install && npm run dev`       | React context/provider integration: sessions, events, users, spa-views, crashes via ErrorBoundary, `changeDeviceID` merge                                              |
| `browser/vue`                | `cd examples/browser/vue && npm install && npm run dev`         | Vue 3 composable integration: sessions, events, views, users, crashes, `changeDeviceID` merge                                                                          |
| `browser/vanilla-script-tag` | `npm run build` at repo root, then open `index.html`            | Legacy global API (`Countly.q`, `add_event`, `track_pageview`, `log_error`) for `countly-sdk-web` migration                                                            |
| `edge/cloudflare-worker`     | `cd examples/edge/cloudflare-worker && npm install && npx wrangler dev` | **Edge feature tour** — one route per edge-entry plugin: events, users, crashes, remote-config, ab-testing, attribution, location, metrics, bulk; KV storage adapter   |
| `edge/vercel-edge`           | `cd examples/edge/vercel-edge && npm install && npx vercel dev` | Minimal stateless Edge Function: events + flush/destroy per invocation                                                                                                 |

## Layout

```
examples/
  browser/
    vanilla-script-tag/   UMD <script> tag (legacy global API, migration aid)
    vanilla-esm/          FULL feature showcase (every public method) via Vite
    react/                React 18 + Vite + provider pattern
    vue/                  Vue 3 + Vite + composable
  edge/
    cloudflare-worker/    edge feature tour (route per plugin) + KV storage adapter
    vercel-edge/          minimal Edge Function with in-memory storage
```

## Modern API recap

All examples use the **modern** API:

```js
import { createClient, events, metrics, sessions, views } from 'countly-sdk-javascript';

const client = createClient({ appKey: 'YOUR_APP_KEY', url: 'https://api.count.ly' })
  .use(metrics())
  .use(sessions())
  .use(events())
  .use(views());

client.events.track({ key: 'login' });
client.views.track('/home');
await client.flush();
await client.destroy();
```

In a browser the sessions are tracked automatically. Where a framework renders the pages on a server, the same code
runs there too: the client has every function but records and sends nothing. To record from a server or an edge
function, import the client from `countly-sdk-javascript/edge`.

Sub-path imports work too:
```js
import { createClient } from 'countly-sdk-javascript/browser';
import { createClient } from 'countly-sdk-javascript/edge';
```

The only example using the legacy global `Countly.q.push(...)` style is
`browser/vanilla-script-tag/`, which exists to ease migration from
`countly-sdk-web`.
