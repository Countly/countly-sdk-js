# Feature showcase & manual tester (vanilla ESM + Vite)

A dashboard-style page that exercises **every public method** of the modern
SDK — one control per method, grouped by feature, with a persistent live log
panel showing each call, its result, and the SDK's internal bus traffic. A
built-in **configuration form** lets you set **any `createClient()` option
(including `appKey` / `url`) from the UI** and (re-)initialize the client
without editing code — so anyone can smoke-test a configuration and confirm
nothing is broken.

## Run

```bash
# once, from the repo root: npm install && npm run build
npm install
npm run dev        # http://localhost:5173
```

## Configure

The **Client configuration** card at the top exposes every UI-editable
`createClient()` option, grouped (Connection, Core, Identity, Privacy, Session,
Consent, Networking, Storage, Metrics, Logging). Edit `appKey` / `url` (both
required) and any other option, then click **Initialize / Re-initialize
client** — the current client is destroyed and a fresh one is built with the new
config (a new session begins), and every method section re-binds to it. The
page boots with sensible defaults so it's usable immediately. Function/adapter
options (`logger`, `transport`, `storage`, `getSearchQuery`) are wired in code
(`client.js`); the on-page logger always mirrors SDK logs into the live panel.

## What it demonstrates

- **Core client** — `flush`, `flushQueues`, `snapshotQueues`, `sendHealthCheck`,
  `halt`/`resume`, `changeServerUrl`, `addDirectRequest`, app-key queue utilities, `destroy`
- **Consent** — `giveConsent`, `removeConsent`, `hasConsent`, `getConsent`
- **Device ID & modes** — `setID`, `changeDeviceID` (with and without merge),
  `enableOfflineMode`/`disableOfflineMode`, `setTestMode`
- **Events** — `track`, timed events (`startEvent`/`endEvent`/`cancelEvent`), `flush`
- **Sessions** — `begin`, `update`, `end`, `recordActivity`, `isActive`
- **Views** — `track`, `start`/`stop`, `startAutoStoppedView`,
  `addSegmentationToView`, `getViewName`
- **Users** — `set`, `setOnce`, `inc`, `mul`, `max`, `min`, `push`, `pull`,
  `pushUnique`, `setProperty`, `save`
- **Crashes** — fatal + nonfatal `report`, `addBreadcrumb`,
  `enableCrashReporting`/`disableCrashReporting`
- **Feedback & ratings** — `getWidgets`, `getWidgetData`, `presentWidget`
  (+ NPS/survey/rating variants), `reportFeedback`, `hideWidget`,
  star-rating `show`/`hide`/`recordRating`
- **Remote config & A/B** — `fetch`, `downloadSpecificKeys`,
  `downloadOmittingKeys`, `downloadAllKeys`, `get`/`getAll`/`getValue`/`getValues`,
  `registerDownloadCallback`, `clear`/`clearAll`, `isCurrentUsersData`,
  `enrollIntoABTestsForKeys`, `exitABTestsForKeys`, `getAllExperimentInfo`,
  `enrollIntoVariant`, `getValueAndEnroll`
- **APM** — `recordCustomTrace`, `startTrace`/`endTrace`/`cancelTrace`,
  `recordNetworkTrace`, `startNetworkRequest`/`endNetworkRequest`
- **Location & attribution** — location is **init-config only**
  (`createClient({ location })`, rides `begin_session`; `beginSessionFields()`
  shows the wire fields), `recordCampaign`/`recordDirectAttribution`
- **Metrics** — `snapshot`, `override`, `record`
- **Web auto-trackers** — clicks, scrolls (`flushNow`), forms, links, heatmap
  (`recordClick`/`recordScroll`/`setEnabled`/`isEnabled`), orientation
  (`recordNow`), spa-views (`trackCurrent`, `setNameExtractor`), plus manual
  `clicks/scrolls/forms/links.track()`
- **Content zones** — `enterContentZone` (with optional filter),
  `refreshContentZone`, `exitContentZone`, `closeContent`
- **UTM** — `freshTags` (parsed from the URL query at init)
- **APM** — also `recordNavigationTiming`
- **Core** — also `has`/`get` (plugin registry)

## Caveats

The config form's defaults point at a demo server; server-dependent calls
(feedback widgets, remote-config, A/B, health check, content) fail and log the
failure to the live panel — which still demonstrates each API's shape. Enter
your own `appKey` / `url` in the configuration card and re-initialize to see
real round-trips. Location is init-config only in the modern SDK (there is no
runtime `location.set`).
