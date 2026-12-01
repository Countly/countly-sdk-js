# Cloudflare Worker — edge feature tour

One route per plugin available from the edge entry, plus an index route
listing them. Storage is backed by Workers KV through a small adapter
implementing the SDK Storage contract (`get`/`set`/`remove`/`keys`).

## Run

```bash
# once, from the repo root: npm install && npm run build
npm install
npx wrangler kv:namespace create "COUNTLY_KV"   # one-time; put the id in wrangler.toml
npx wrangler dev                                # http://localhost:8787/
```

## Routes

| Route            | Demonstrates                                          |
| ---------------- | ----------------------------------------------------- |
| `/`              | index — lists all routes                              |
| `/events`        | `events.track` + timed `startEvent`/`endEvent`        |
| `/users`         | `users.set` + `inc` + `setProperty`                   |
| `/crashes`       | nonfatal `crashes.report`                             |
| `/remote-config` | `remoteConfig.fetch` (needs a real server)            |
| `/ab-testing`    | `abTesting.getAllExperimentInfo` (needs a real server)|
| `/attribution`   | `attribution.recordCampaign`                          |
| `/location`      | `location.set`                                        |
| `/metrics`       | `metrics.override` + `record` + `snapshot`            |
| `/bulk`          | `bulk.batch` ingestion under a fixed device id        |

## Caveats

Ships placeholder credentials; routes that need a real server return the error
in the JSON body. `ctx.waitUntil` keeps the isolate alive for the post-response
`flush()`/`destroy()`.
