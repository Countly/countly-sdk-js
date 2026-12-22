# Changelog

All notable changes to `countly-sdk-javascript` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## 26.6.0

Initial release. `countly-sdk-javascript` succeeds the `countly-sdk-web` npm
package (last standalone version 26.1.3). One package now ships a browser
build, an edge-runtime build, and a compatibility layer that keeps the
`Countly.*` / `Countly.q` web API working unchanged. Node.js is not a target:
Node.js services keep using `countly-sdk-nodejs`.

This entry is written for existing `countly-sdk-web` users: what changes when
you switch packages, and what you should expect to behave differently.

### Switching from `countly-sdk-web`

- **Package and import.** Install `countly-sdk-javascript` instead of
  `countly-sdk-web`. The drop-in replacement for
  `import Countly from 'countly-sdk-web'` is

  ```js
  import Countly from 'countly-sdk-javascript/legacy';
  ```

  It exports the same `Countly` object, keeps and completes the `window.Countly`
  object a page created before the script loaded, replays a pre-filled
  `Countly.q`, and accepts the same snake_case `init()` options and method
  names. The classic async snippet works unchanged: settings assigned as
  `Countly.<setting> = ...` before a bare `init()` are read exactly as before.
  For script-tag use ship `dist/legacy/index.umd.min.js`.
- **Browser floor of the script-tag bundle.** `dist/legacy/index.umd.js` and
  its `.min.js` are ES5 syntax, like the old `countly.min.js`, and ship no
  polyfills. They run wherever `Promise`, `Map`/`Set`, `Object.assign`,
  `Object.entries` and either `XMLHttpRequest` or `fetch` exist: roughly
  Chrome 54, Firefox 52, Safari 10.1, iOS 10.3 and Edge 14 onward. Without
  `fetch` the SDK sends through `XMLHttpRequest`, as the old SDK did. The
  build fails if a change raises this floor (`scripts/legacy-bundle-check.mjs`).
  The IE11 bundle (`countly-sdk-javascript/legacy-ie11`) is the polyfilled
  variant for anything older. The modern entries (`/browser`, `/edge`,
  `/legacy` as ESM or CommonJS) stay at ES2020 for bundlers to transpile as
  they see fit.
- **A second, modern API ships alongside.** `createClient({ appKey, url })
  .use(sessions()).use(events())` with camelCase options and per-feature,
  tree-shakable plugins. Moving to it is optional; the legacy entry is a
  supported entry point, not a temporary bridge. See the README.
- **The stored data keeps the `countly-sdk-web` layout.** The legacy entry
  keeps its data where and as `countly-sdk-web` does: under
  `[<namespace>/]<app_key>/cly_*`, in localStorage, in cookies or in the app's
  storage object, with the same `serialize` / `deserialize` rules. Each tab
  keeps its unsent requests and events in sessionStorage, and the requests a
  tab leaves for the others wait in localStorage. So the stored device id and
  its type (`cly_id`, `cly_id_type`), queued requests (`cly_queue`), buffered
  events (`cly_event`), remote config (`cly_remote_configs`), campaign data,
  opt-out (`cly_ignore`) and the running session (`cly_session`) are used as
  they are after an upgrade, without a copy step, and going back to
  `countly-sdk-web` finds them in place too. Cookie values are read as the old
  SDK wrote them: a value stays as it is (a device id such as
  `user%40example.com` keeps its `%40`), and a value written with the `~cly~`
  prefix is decoded. A stored temporary id (`[CLY]_temp_id`) resumes offline
  mode. Values of versions that kept no app key in the key are moved, as
  `countly-sdk-web` does.

### Features of `countly-sdk-web` 26.8

- **Web push:** `enable_push_notifications()`, `disable_push_notifications()`,
  `set_push_notification_listener()`, `record_push_action()`, the `push_*`
  init options and the `push` consent. The service worker ships in the package
  as `countly-sdk-javascript/countly_sw.js`; serve it from your site, by
  default at `/countly_sw.js`. Modern API: the `webPush()` plugin.
- **Connection test:** runs once when the server arms it for the user and
  reports which Countly paths the browser can reach. The probes to the SDK's
  own routes carry the custom `headers`, as its requests do. Modern API: the
  `connectionTest()` plugin.
- **SDK log gathering:** sends the SDK's log lines when the server asks for
  this user's logs, whatever the logging settings are.
- **Content and feedback widgets in the site's theme:** they get the page's
  light or dark theme; `content.setTheme()` and `content_theme` choose one.
- **Global content segmentation:** `content.setGlobalContentSegmentation()`
  and `global_content_segmentation` add a segmentation to content and feedback
  widget events.
- **`collect_from_forms()` and `collect_from_facebook()`** record user
  details. Modern API: `client.forms.collectUserDetails()`.

### Features of `countly-sdk-web` after 26.8.1

- **Content triggers (`jt`):** the SDK asks for them in its behavior settings
  request (`jt=1`) and the server fills them from the app's journeys and
  campaigns. While the app is in the content zone (`enterContentZone` or the
  `ecz` setting), when the SDK records a listed event, the start or the end of
  a view with a listed name, a new session, a listed user property, an error
  or a consent change, it sends what it holds right away and asks for content,
  without waiting for the content zone timer. One such round runs at a time,
  and a round asks for content up to 3 times, 1 second apart. The same
  trigger does this again only after a gap: 60 seconds for one that can happen
  often (any view, any user property change, any error), 10 seconds for a
  listed event, view name or user property. The gap is kept in storage, so it
  holds across the pages of a website. `disable_auto_content_triggers` (modern
  API: `disableAutoContentTriggers`) turns the content triggers off. The
  journey trigger events and views (`jte`, `jtv`) apply only while the server
  sends no content triggers, and only to the events of the app.
- **Request compression:** `enable_request_compression` (modern API:
  `enableRequestCompression`). Request bodies between 1 KB and 1 MB are sent
  gzip-compressed, once the server's behavior settings answer says it reads
  them. Browsers without `CompressionStream` keep sending plain bodies.
- **`log_listener`:** a function that receives every log line of the SDK and
  its level (`"error"`, `"warning"`, `"info"`, `"debug"` or `"verbose"`), also
  while `debug` is off. It is called inside the SDK's own calls, so it should
  return quickly and must not call the SDK.
- **`change_server_url()` and `change_app_key()`** change the server URL and
  the app key after init; **`flush_queues()`**,
  **`replace_all_app_keys_in_queue_with_current_app_key()`** and
  **`remove_different_app_keys_from_queue()`** work on the queued events and
  requests. `change_app_key()` first ends the running views and session and
  queues the pending events and user profile changes with the previous key;
  the stored data stays where it is. Modern API: `changeServerUrl()`,
  `changeAppKey()`, `flushQueues()` and the two queue calls.
- **Automatic view tracking:** `enable_automatic_view_tracking` (default
  `false`). The SDK records a view for the page at init and a new one each
  time a single-page app moves to another page: `history.pushState` and
  `history.replaceState` calls, the back and forward buttons and hash changes.
  `automatic_view_tracking_mode` says how pages are told apart and named:
  `"history"` by the page path, `"hash"` by the route after `#`, and `"auto"`
  (default) by that route when it starts with `/` and by the page path
  otherwise, so a new query string or a link to an anchor records no view.
  `getViewUrl` and `getViewName`, when the app gives them, win over it.
  `automatic_view_tracking_exclusions` leaves out the pages that match any of
  its strings or regular expressions. The server's behavior settings (`avt`)
  turn it on or off over the init option. While it is on, `track_pageview`
  and `track_view` calls are ignored with a warning. Modern API: the
  `spaViews({ mode, exclusions, nameExtractor, urlExtractor })` plugin.
- **`consents` and `give_all_consents`** give consent for the listed
  features, or for all of them, at init while `require_consent` is on, or once
  the server's behavior settings start requiring consent. The consent is in
  force when `init()` returns, so the calls made right after `init()` are
  kept. Modern API: `consent` and `giveAllConsents`.
- **Temporary consent mode:** `enable_temp_consent_mode` (default `false`;
  modern API: `enableTempConsentMode`). While consent is required and the
  visitor has not decided yet, the SDK records as with consent, but keeps
  everything in memory, up to the queue size, and sends nothing; only the
  device ID is stored. `add_all_consents()` stores and sends what was recorded,
  `remove_all_consents()` deletes it, and so does leaving the page without a
  decision. With this option consent is given and removed for all features at
  once: a call for single features is ignored with a warning, and one with
  `Countly.features` counts as all. Features that work with answers of the
  server (remote config, content, feedback and rating widgets, push) start
  with the consent. After a device ID change without merge the next visitor
  decides anew.
- **`countly-sdk-javascript/loader`:** a small module that has all of the
  legacy `Countly.*` functions and loads the SDK itself only when `init` is
  called, so that a page can leave the SDK out of its first download. The
  calls made before the SDK loads wait as calls made before init do.
- **Angular and zone.js:** the SDK's own timers and event listeners run
  outside Angular's zone, so they neither run change detection nor keep the
  app from becoming stable. Callbacks the SDK calls from them, such as
  `log_listener` and the content zone filter, run outside the zone too: to
  change what Angular shows from them, use a signal or `NgZone.run`.
- **Typed init options:** the TypeScript definitions type every legacy init
  option in `Countly.InitConfig`, with its meaning and default. A misspelled
  option or a value of the wrong type in `init` does not compile. The `merge`
  argument of `change_id` is optional, and `userData.set`, `set_once`, `push`,
  `push_unique` and `pull` take a boolean value too.
- **One `Countly` per page:** in a page or a web worker the SDK sets the
  global `Countly` also when it is imported from npm. Two copies of the SDK on
  one page, for example the script tag and a bundle, share one `Countly`, and
  a storage change from another tab is handled once.
- **`disable_location`** (default `false`) starts with location tracking off:
  the first session request carries an empty `location` and none of
  `country_code`, `city` and `ip_address`, until the server's behavior
  settings turn location tracking on (`lt`). Modern API: `disableLocation`.

### Behaviour differences (legacy `Countly.*` API)

Visible on the wire:

- **`sdk_version` starts at `26.6.0`.** `sdk_name` stays
  `javascript_native_web`, so server-side filters and dashboards keyed on the
  SDK name keep working.
- **Every request is POST.** `force_post` used to default to `false` (GET
  unless the query string exceeded 2000 characters). Requests now always carry
  their data in the body, never in the URL, so it stays out of server and
  proxy logs. `force_post` has no effect.
- **Requests time out.** A request that receives no response within 30 s is
  aborted and retried later; the old SDK waited indefinitely. This also applies
  to the requests that are answered right away (remote config, widgets,
  content, server settings, health check). After any failed send the queue
  pauses before retrying: `fail_timeout` seconds as before (60 by default); a
  value under 1 second is ignored with a warning.
- **Events link to the previous custom event only.** `peid` is an empty string
  on the first custom event, and view and other internal events neither carry
  it nor break the chain. A `count` below 1 or not a whole number is recorded
  as 1, a negative `dur` or a `sum` that is not a number (such as a `BigInt`)
  as 0, and a `timestamp` of 0 or less as the current time, each with a
  warning; `end_event` checks its values the same way. Segmentation and user
  property values of other types (a `BigInt`, an object that refers back to
  itself) are left out with a warning instead of stopping the sending. Events
  no longer carry their own `tz` (the request carries it). A key that starts
  with `[CLY]_` but is not one of the SDK's own events is recorded as a custom
  event: the key length limit, `peid` and the server's event filters apply.
- **Limits are applied to the app's data only, with a warning per cut.** A
  cut or dropped key or value logs a warning that names it. The SDK's own
  events (`[CLY]_view`, `[CLY]_nps`, …) and keys keep their segmentation, and
  numbers are never cut. View names are cut to the key length limit.
- **`queue_size` is exact.** When the queue is full, the oldest requests are
  dropped a few at a time. The server setting for the request age (`dort`)
  drops requests older than the set number of hours, with a warning.
- **The event queue holds at most 1,000 events**: when it reaches 1,000 the
  events are moved into a request, also when `max_events` is higher. No event
  is dropped.
- **An empty filter list in the server settings is ignored.** The old SDK let
  an empty blacklist (`eb`, `sb`, `esb`, `upb`) switch the matching whitelist
  off, so every event, segmentation key or user property passed.
- **Queued requests keep the app key they were recorded with**, so requests
  stored before an app key change are still sent under their own app.
- **Richer device metrics.** Where the browser exposes User-Agent Client
  Hints, session metrics carry the real browser and OS versions instead of the
  frozen user-agent-string values, and `_device_type`
  (`mobile`/`tablet`/`desktop`) is included. To let the first `begin_session`
  carry them, the request queue may be held for up to 1 s after init.
- **Requests that are answered right away** (remote config, A/B testing,
  feedback and rating widgets, content zone) carry the full set of standard
  parameters, like every other request: `sdk_name`, `sdk_version`, `t`, the
  `hour`/`dow`/`tz` fields and `metrics._ua`. The server settings fetch, and a
  remote config fetch without the `metrics` consent, carry `metrics._ua` too.
- **Custom `headers` also go with profile picture uploads.**
- **Requests are kept per tab**, as in `countly-sdk-web` 26.8 (every storage
  mode except `'none'` and a storage object): each tab keeps its own requests
  in `sessionStorage`. A tab that goes to the background sends them, or leaves
  what it can't send for now (offline mode, networking turned off by the
  server, a failure cool-down or backoff) in `localStorage`; a closed tab
  leaves them there too, and the tab in front takes them over. A profile
  update, a device ID merge and a consent change are sent right away, after
  the requests queued before them. Before one of these or a device ID change,
  the other tabs leave the changing tab their unsent requests, which it sends
  first; after a device ID change they wait 2 s before they send again.
  `countly-sdk-web` before 26.8 shared one stored queue between tabs, so open
  tabs could overwrite each other's requests.
- **`begin_session` carries device metrics only with the `metrics` consent**
  while `require_consent` is on.
- **The health check also reports how the SDK is used**: how often the session,
  event, view and crash methods were called (`fu`, with `:a` for calls the SDK
  made itself) and how often known problems occurred (`lc`, codes such as
  `w720`). These are counts only, never keys, names or values, and each
  feature's counts follow its consent.
- **Content and widget sizes on iPhone and iPad** are sent in CSS pixels; the
  old SDK multiplied them by the pixel ratio, so content was placed too large.
- **Crash titles are cut** to the stack trace line length (200 characters by
  default), with a warning. `recordError()` / `log_error()` without an error
  (`null` or `undefined`) are ignored with a warning instead of recording a
  crash named "null".

Sessions:

- **`begin_session()` lets the SDK send the session updates** (as before), and
  then a `session_duration()` call of the site is ignored with a warning, so
  the time is not counted twice. With `begin_session(true)` the site reports
  the durations itself.
- **The SDK never begins a session the site manages.** The old SDK began a new
  session by itself when the session cookie had expired during a long idle
  time, also after the site's own `begin_session()`. Now it keeps extending the
  site's session; only `track_sessions()` sessions are restarted.
- **Session time comes from the page's own clock**, which only moves forward:
  changing the computer's clock during a visit no longer shortens or lengthens
  the session.
- **`begin_session()` without the `sessions` consent is ignored** with a log
  line; it does not begin the session later when the consent is given. (With
  `track_sessions()`, the session still begins once the consent is given.)

- **`end_session()` always ends the session.** With the session cookie (the
  default) the old SDK sent only the elapsed time unless `force` was passed.
  Now a call, for example on logout, sends a real `end_session`; leaving the
  page still sends only the elapsed time, so the visit continues on the next
  page.
- **A device ID change without merge begins a session for the new user only
  after `track_sessions()`.** With your own `begin_session()` calls, begin the
  new user's session yourself.
- **Removing the `sessions` consent ends the running session** right away.
- **The server can turn automatic sessions on or off** (setting `ast`). While
  they are on, your own `begin_session()` and `session_duration()` calls are
  ignored with a warning.
- Inactivity pauses the session time as before. **`inactivity_time` and
  `session_cookie_timeout`** (minutes, 0 or more) are honoured; other values
  are ignored with a warning and the defaults (20 and 30 minutes) are used.
- **Pre-rendered pages are not tracked** (`ignore_prefetch`, on by default).
- **Giving the `sessions` consent again** after removing it begins a new
  automatic session.
- **A non-merge `change_id()` / `set_id()` closes every open view** under the
  old identity before switching, so the new user cannot inherit the previous
  user's open views. The old SDK left them open.

Init options:

- **The hook functions keep working.** `getViewName`, `getViewUrl`,
  `getSearchQuery`, `serialize` and `deserialize` exist with their old
  defaults on `Countly` and on each instance, and an override set either on
  `Countly` before init or passed as an init option is used: view names and the
  `view` segment of views, clicks, scrolls, links and forms, the crash view,
  the URL query the SDK reads, and the storage codec. A custom
  `serialize`/`deserialize` pair now encodes everything the SDK persists
  (device id, queues, opt-out, session cookie) and decodes data the old SDK
  stored through the same pair.
- **An invalid setup stops the SDK instead of sending broken data.** A `url`
  that is not an `http` or `https` address, an empty `app_key` or the
  placeholder `YOUR_APP_KEY` logs an error, and every later call is ignored
  with a warning. Trailing slashes are removed from `url`; a same-origin path
  such as `/analytics` (a first-party proxy) keeps working.
- **Calling `init()` again with the same `app_key`** returns the running
  instance with a warning instead of starting a second one.
- **`rc_automatic_optin_for_ab` is off by default.** The old SDK enrolled the
  visitor into A/B tests on every remote config download. Pass
  `rc_automatic_optin_for_ab: true` to keep that. `use_explicit_rc_api: false`
  is ignored with a warning: remote config always uses the current API.
- **`disable_health_check: true`** turns off the health check. The health
  check is now sent once per visit (when a new session begins, or once per
  page load without session tracking), keeps its counts across page loads until
  the server accepts them, and carries the app version only with the `metrics`
  consent.
- **`allowed_link_schemes` and `content_url_handler`** (new) control which
  links content may open and let the site handle a link itself.
- **New content and widget options:** `global_content_callback` (called with
  `"CLOSED"` and the close message when the visitor closes content),
  `content_reload_on_stall` with `content_reload_on_stall_timeout` (load a
  content page again when it has not appeared within that many milliseconds,
  1000 by default), `content_disable_rotation` (always the portrait layout) and
  `disable_web_view` (no content zone, no feedback or rating widgets; their
  calls are ignored with a warning).
- **`track_domains: false`** is honoured: views, scrolls and heatmap clicks
  leave out the page's domain.
- **`device_id: null` or an empty `device_id`** counts as not given: the
  stored ID, the one from the page URL or a generated one is used. The old SDK
  could store the text `"null"` as the device ID. A number is used as its
  text; other values are ignored with a warning.
- **`behavior_settings`** may also be given as the JSON text copied from the
  server's answer; a value that is not a valid answer is ignored with a
  warning.
- **`track_form_values: false`** records form submissions (`track_forms`)
  without the field values, as in `countly-sdk-web` 26.8.
- **The six limit keys** (`max_key_length`, `max_value_size`,
  `max_segmentation_values`, `max_breadcrumb_count`,
  `max_stack_trace_lines_per_thread`, `max_stack_trace_line_length`) still
  work but are applied as server-behaviour-settings defaults, so an explicit
  `behavior_settings` value or a value pushed by the server wins over them.
- **`debug: true` prints every level** and the console format changed to
  `[LEVEL] [Countly][Module] method, message:[value]`. With `debug` unset the
  console stays silent, as before.
- **`storage: 'cookie'`, `'none'` and a custom storage object** now hold all
  SDK data: `'cookie'` keeps it in cookies, `'none'` keeps it in memory only
  (a new device ID on every page load) and a custom object receives it all.
  `namespace` separates the data of setups that share an app key. When
  localStorage is blocked and the data falls back to cookies or memory, a
  warning says so.

Consent:

- Giving or removing consent while `require_consent` is off is ignored.
- Removing a consent also stops what that feature has running: timed events
  are cleared (`events`), open views get their end events and are closed
  (`views`), unsaved user properties are dropped (`users`), a feedback widget
  on screen is closed (`feedback`), content on screen is removed (`content`)
  and breadcrumbs are cleared (`crashes`).
- Link clicks (`track_links`) need only the `clicks` consent, and form
  submissions (`track_forms`) only the `forms` consent; the old SDK also
  required `events` for both.
- The events a content page records (`[CLY]_content_shown`,
  `[CLY]_content_interacted`) belong to the `content` feature: they need the
  `content` consent, not `events`, and like the SDK's other events they are not
  cut by the limits, not filtered by the server's event filters and not part
  of the custom event chain (`peid`).
- A call made without its feature's consent is ignored with a log line and is
  not kept for later: `start_event()` (the old SDK started the timer),
  `userData.*` and `user_details()`, `reportFeedbackWidgetManually`,
  `recordDirectAttribution`, `recordMetrics`, rating widget results and push
  taps.
- `check_consent()` of a feature group is true only while every feature of the
  group has consent; the old SDK kept answering true after the group's consent
  was removed. A consent call that names no feature logs a warning.
- While several instances run (`Countly.init()` with different app keys), each
  console line names its instance's app key.

Device ID:

- `get_device_id_type()` returns `3` (`Countly.DeviceIdType.URL_PROVIDED`) for
  an ID taken from the page URL (`cly_device_id`); the old SDK reported `0`.
  `set_id()` changes such an ID, and an ID the site set itself, without
  merging; only an ID the SDK generated is merged into the new one.
- `enable_offline_mode()` works like a change without merge: what was recorded
  so far (events, view ends, the session end) is sent under the current ID
  first. `disable_offline_mode()` without an ID returns to that ID, also after a
  page reload; the old SDK generated a new one.
- Remote config values are deleted on every device ID change. After a merge,
  server settings and remote config are downloaded only once the merge request
  has been sent, and an answer for the previous ID is discarded.
- Running timed events are cleared by a change without merge and by `halt()`.
- **A device ID changed in another tab** of the site reaches the open tabs
  right away, with its type; they no longer keep the previous ID until a
  reload.
- **Values from the page URL are percent-decoded**: `cly_device_id`, the
  campaign `cly_id` / `cly_uid` and the `utm_*` tags, so `john%40mail.com`
  is recorded as `john@mail.com` and a value holding `=` is not cut.

Methods:

- **`opt_out()` blocks more than before.** The old SDK stopped queued data
  (events, sessions, crashes) but still sent remote-config, A/B, feedback
  widget and content-zone requests for an opted-out visitor. Now nothing
  carrying the device id leaves the page until `opt_in()`. The choice is
  persisted (`<app_key>/cly_ignore`) and survives reloads;
  `Countly.ignore_visitor` reflects it, and `init({ ignore_visitor: true })`
  starts opted out. Bot-detected visitors are blocked the same way; `opt_in()`
  does not lift a bot block.
- **`enrollUserToAb()` needs `remote-config` consent** and is skipped in
  offline (temporary id) mode, like the other A/B calls. The old SDK sent it
  unconditionally, even with the `[CLY]_temp_id` placeholder as the device id.
- **`fetch_remote_config(keys, omit_keys, callback)`** keeps its overloads
  (`(callback)`, `(keys, callback)`) and its `(err, configs)` callback. One
  difference: the old SDK never called back on a network error; this SDK calls
  back with the error and the currently cached configs.
- **`track_forms()` leaves out sensitive data:** it never reads password
  fields (also ones revealed as text), payment card and one-time code fields,
  card numbers or fields inside a `cly_user_ignore` element; fields named or
  labelled like secrets, payment card, bank or identity data and values shaped
  like a social security number are skipped unless the field has the
  `cly_form_allow` class.
- **`collect_from_forms()` leaves out sensitive data:** it never reads
  password fields (also ones revealed as text), payment card and one-time code
  fields, card numbers, or fields named or labelled like secrets, bank or
  identity data; it reads hidden fields only with a `cly_user_{key}` class,
  takes an email or phone number only from a field holding one, and honours
  `cly_user_ignore` on an element containing fields.
- **`user_details()` sends right away**, together with the pending `userData.*`
  changes in one request (the old SDK sent them as two). **`userData.*`
  operators** batch into a single `user_details` request on `save()` or the
  next event, as before. Values are
  truncated to the server limits at the time they are set. Two calls of the
  same operator on one property now combine (`increment` adds up, `multiply`
  multiplies, `max`/`min` keep the extreme, `setOnce` keeps the first); the old
  SDK kept only the last call. A different operator on the same property saves
  the pending change first. An empty string deletes a property; `null` is
  ignored with a warning.
- **`crash_filter_callback`** keeps its contract (return the crash, a changed
  copy, or nothing to drop it). Crash reports also carry `_type` (the error
  name), `_cvid` (the open view) and `_ob` (which fields the filter changed),
  and stack traces keep at most 30 lines of 200 characters (server settings
  `ltlpt`/`ltl`).
- **`reportFeedbackWidgetManually`** checks the answers (NPS 0 to 10, rating 1
  to 5), accepts an NPS score of 0, which the old SDK dropped, and sends the
  result right away. An answer out of range is ignored with a warning; the old
  SDK moved it into the range. **`recordRatingWidgetWithID`** likewise ignores
  a rating that is not a whole number from 1 to 5. Widgets are not shown in
  offline mode.
- **Content** never opens links with the schemes the Countly server blocks in
  content (`javascript:`, `vbscript:`, `data:`, `blob:`, `file:`, `about:`,
  browser extension and OS handler schemes, `ftp:`, `ws:`, ...), opens an app
  link only in the form `scheme://`, and opens pages with `noopener`. Web,
  relative and contact links (`mailto:`, `tel:`, `sms:`, ...) open as before.
  `exitContentZone()` also removes
  the content on screen, `refreshContentZone()` is ignored while content is
  shown, the next fetch after a close waits two intervals, and no content is
  fetched while a feedback widget is shown. Content that arrives after the
  zone was left or the device ID changed is not shown, and after
  `exitContentZone()` content triggers and journey events fetch no content
  until the zone is entered again, and they do not send the queue early
  either, also without the `content` consent. Content stays invisible until its page has loaded, and a page
  that has not loaded within 60 seconds is closed (content fetching goes on).
  Content is placed again with its other layout when the page turns between
  portrait and landscape. `refreshContentZone()` sends the stored requests
  first instead of waiting a fixed second. Views named in the server's journey
  settings (`jtv`) fetch content like journey events (`jte`), and an answer
  with no content is logged. `content.previewContent(contentId)` (new) shows
  one content by its ID, once.
- **Feedback widgets:** `feedback.showNPS/showSurvey/showRating(nameIDorTag)`
  look a widget up by ID first, then by name, then by tag, and show nothing
  when none matches (the old SDK showed the first widget of the type). A widget
  is not shown while content is on screen, and one whose page has not loaded
  within 60 seconds is closed. `get_available_feedback_widgets` leaves out
  entries without an ID or with an unknown type, and its entries also carry
  `widgetId`, `tags` and `widgetVersion`.
- **Views are kept by ID:** two open views with the same name each get their
  end event. Segmentation can't replace the SDK's own view keys (`name`,
  `visit`, `start`, `segment`, …), which are removed with a warning; `start: 1`
  goes only on the first view of a running session. When the server turns on
  automatic view tracking (`avt`), the site's own view calls are ignored with a
  warning.
- **Location from the init options** (`country_code`, `city`, `ip_address`) is
  checked: a country code must be two upper-case letters and an IP address an
  IPv4 or IPv6 address; an invalid value is left out with a warning. When no
  session begins to carry it, it is sent in a location request of its own.
- **User properties:** `byear` must be a whole number (a string of digits is
  converted), otherwise it is ignored with a warning. Pending changes are also
  saved by the update timer and when 100 of them are waiting (server setting
  `upcl`).
- **Device metrics** are collected anew for every request that carries them;
  an `_app_version` override replaces the app version (`av`) too, invalid
  override entries are ignored with a warning, and `_os` uses the names the
  server expects (`Windows`, `macOS`, `iOS`, `Android`, `Linux`); other systems
  leave `_os` out, so the server reads it from the user agent. The operating
  system and the browser come only from the user agent client hints, as in
  `countly-sdk-web`: the SDK does not guess them from the user agent string,
  so a browser without client hints sends no `_os`, `_os_version`, `_browser`
  or `_browser_version`, and the server derives them from `_ua`.
- **Heatmaps:** one 1-second pause between all recorded clicks instead of one
  per element, no duplicate listeners, and the preview loads from a `#cly:`
  link too, with a loading indicator.
- **Web push:** the token is sent again after `changeServerUrl()`, a
  permission the visitor withdrew clears the token on the server once, and
  entering offline mode releases the token of the leaving user.
- **Calls before `init()` or after `halt()`** made directly on `Countly`
  (not through `Countly.q`) are queued and run at the end of the next
  `init()`, in order; the events they record carry the time of the call. In a
  page or a web worker at most 1000 such calls wait, and `init()` logs how
  many more were ignored; elsewhere, for example during server-side
  rendering, such a call is ignored. With `require_consent`, they get the
  consent the app gives before init or right after it, and those still
  without consent are dropped. Before init, `get_device_id`,
  `get_device_id_type` and `get_remote_config` return `undefined`, and
  `check_consent`, `check_any_consent` and `cancel_event` return `false`. A
  call in `Countly.q` that throws is skipped with an error log (health check
  code `e901`); the calls queued after it still run.
- **Some log lines changed level** so that the health check counts them: an
  event without a key is a warning (was an error), failed storage writes and a
  corrupt stored queue are errors (were warnings), dropped old requests are a
  warning (was info), and calls ignored because the server turned tracking off
  log a warning (was debug). Wrong parameters are warnings, never errors: an
  invalid `behavior_settings` value, an `addDirectRequest` with nothing to
  send, a manual feedback answer out of range, a widget to present without an
  object, with an unknown type or into a missing element, and rating widgets
  enabled without an ID. A server answer that fails or cannot be read is a
  debug line, like any failed request; only a missing or invalid `url` or
  `app_key`, failed storage writes and exceptions are errors.
- **Server settings are fetched again** when the page becomes visible after
  their refresh interval (`scui`) has passed.
- **Content needs the `content` consent** while `require_consent` is on.
  Nothing is fetched without it: an `enterContentZone()` made before the
  consent and a content zone the server turns on (`ecz`) are entered once the
  consent is given, as in `countly-sdk-web` 26.8. Removing the consent leaves
  the zone, and giving it again enters the zone again.
- **`ecz` only decides whether the SDK enters the content zone at init:** with
  the settings stored or given at init, with the first behavior settings
  answer on a first start, or when offline mode ends. A later answer that
  turns `ecz` on no longer enters the content zone, and one that turns it off
  no longer leaves it; the change takes effect at the next page load.
- **Crash stacks show the page, not the SDK.** An error without an error
  object reports its message and place, a promise rejected with a plain value
  reports that value, and Firefox and Safari stacks get the error's name and
  message as their first line.
- **The older rating widget** (`presentRatingWidgetWithID`) receives the device
  ID and app key unchanged whatever characters they hold, and loads from the
  current server URL.
- **`halt()`** logs a warning and deletes everything the instance stored, also
  the data it has not sent, before it returns: an `init()` right after it
  finds no stored device ID, queue or settings. A test that imitates a page
  reload with `halt()` and `init()` puts the stored values back in between.
- Everything else on the public surface (`add_event`, timed events,
  `track_pageview`/`track_view`, `track_sessions`, `begin_session(noHeartBeat,
  force)`, `track_errors`, `recordError(err, nonfatal, segments)` /
  `log_error`, `report_trace` (sent verbatim, incl. `type` and `apm_attr`),
  `track_clicks`/`track_scrolls`/`track_forms`/`track_links` (still opt-in),
  consent groups, offline mode, remote config, feedback and rating widgets
  incl. stickers, content zones incl. reverse-proxy `url` paths,
  multi-instance `Countly.init()`,
  function items and `feedback.*` / `userData.*` / `content.*` items in
  `Countly.q`) keeps its existing signature and wire shape. `Countly.onload`
  is an array from the start and is cleared after it fires.

### What the modern API adds

Available only through `createClient()` and the plugin imports:

- Per-runtime entries: `countly-sdk-javascript/browser` and `/edge`
  (Cloudflare Workers, Vercel Edge, Deno, Bun), with the package `exports`
  field selecting the right one automatically.
- Hand-written TypeScript declarations for the legacy `Countly.*` API
  (`countly-sdk-javascript/legacy`), carried over from `countly-sdk-web` and
  compile-checked in CI; the modern entries and plugins ship declarations
  inferred from their JSDoc.
- Test helpers from `countly-sdk-javascript/testing`: `memoryStorage`,
  `fakeTransport`, `createTestClient`, and a frozen clock.
- Runtime controls: `changeServerUrl()`, `changeAppKey()`, `flushQueues()`, `addDirectRequest()`,
  `addCustomNetworkRequestHeaders()` (headers for the following requests, for
  example a new token; their values are never logged),
  `enableOfflineMode()` / `disableOfflineMode()`, `optOut()` / `optIn()` with a
  readable `client.isOptedOut` (persisted, blocks every enqueue and every
  direct request), `suspendEventFold()`, and a readable `client.deviceIdType`.
- Instances: a second `createClient()` for an app key and `namespace` that
  already run returns the running client with a warning, and `use()` ignores a
  plugin that is already installed, so setting up twice (for example a
  framework that mounts twice in development) tracks nothing twice. While
  several clients run, each console line names its instance.
- `halt()` (for tests) also clears what the client holds in memory: consent,
  open views and global segmentations, breadcrumbs, pending profile changes,
  download callbacks, the event chain and the health check counts. Calls after
  it are ignored with a warning until `resume()`.
- Consent: `ConsentFeature` names every feature, so apps don't type the
  strings; `giveConsentAll()`, `removeConsentAll()`, `setConsent(features,
  given)`, `getConsent(feature)` (true or false; without a name the list of
  features with consent), `createFeatureGroup()` / `setConsentFeatureGroup()`
  (a group's state is true only while all its features have consent) and
  `checkAllConsent()`, which logs the state of every feature.
- Sessions: the browser entry tracks sessions automatically from init (page
  activity is followed, inactivity pauses the time); `manualSessionControl:
  true` hands the sessions to the app's own `begin()`/`update()`/`end()`, and
  the SDK then sends no session request by itself. With
  `manualSessionControlHybridMode: true` (or `begin({ autoExtend: true })` for
  one session) the SDK sends the updates and the app's `update()` is ignored
  with a warning. `begin({ force })` bypasses a live session cookie. The
  session cookie is on by default in browsers. Session time is measured with
  the page's monotonic clock.
- Crashes: `recordHandledException()`, `recordUnhandledException()`,
  `clearCrashBreadcrumbs()`, global crash segmentation
  (`customCrashSegmentation`) and a `crashFilter` that gets the crash data to
  edit in place and returns `true` to drop it.
- Content links: `allowedLinkSchemes` and `contentUrlHandler`.
- Data of `countly-sdk-web`: a site that moves to `createClient()` from
  `countly-sdk-web` passes the exported `migrateLegacyData`
  (`createClient({ appKey, url, migrateLegacyData })`) to take over the device
  ID, the unsent requests and the buffered events that `countly-sdk-web`
  stored. Without it the client starts with its own device ID, leaves that
  data where it is, and the page carries none of the migration code. A
  `countly-sdk-web` opt-out (`cly_ignore`) is taken over either way.
- Storage: `storage` modes (`'default'`, `'localstorage'`, `'cookie'`,
  `'none'`, or an object with `getItem`/`setItem`/`removeItem`) and
  `namespace`.
- Storage across tabs works the same as in the legacy build (see Behaviour
  differences).
- Device ID: a `deviceId` of `null` or `''` counts as not given; a number is
  used as its text, other values are ignored with a warning.
- Views: `start()` (a view that runs until it is stopped),
  `startAutoStoppedView()`, `stopViewWithID()`, `stopViewWithName()`,
  `stopAllViews()`, `pauseViewWithID()` / `resumeViewWithID()`,
  `addSegmentationToViewWithID()` / `addSegmentationToViewWithName()`, global
  view segmentation (config `globalViewSegmentation`,
  `setGlobalViewSegmentation()`, `updateGlobalViewSegmentation()`), and
  automatic view tracking with the `spa-views` plugin (the server's `avt` can
  turn it on and off; without the plugin, `avt` has no effect and the app's
  own view calls keep working).
- Location: `setLocation()` / `disableLocation()` and a `location` config.
- Device metrics: `metrics.record(override)` with a one-time metric override.
- User profiles: `users.set()` / `setProperty()` and the modifiers wait for
  `save()` (or the next automatic save) and go out together;
  `users.clear()` drops pending changes; config `userProperties` is saved at
  the end of init.
- Content: `enterContentZone()` without the `content` consent enters the zone
  once the consent is given.
- Feedback widgets: `presentWidget(widget, segmentation, { onFinished,
  onClosed })` and `showNPS/showSurvey/showRating(nameIDorTag, callbacks)`;
  `onFinished` gets an error when nothing is shown. The widget list carries
  `widgetId`, `type`, `name`, `tags` and `widgetVersion`.
- Content: `previewContent(contentId)`, `globalContentCallback(status, data)`
  with `ContentStatus`, `contentReloadOnStall` / `contentReloadOnStallTimeout`,
  `contentDisableRotation`, and `disableWebView` (also for feedback and rating
  widgets). `content({ consentGated: false })` runs content zones without the
  `content` consent (the legacy entry keeps the consent).
- Remote config v2: `downloadAllKeys()`, `downloadSpecificKeys()`,
  `downloadOmittingKeys()` with a callback `(requestResult, error,
  fullValueUpdate, downloadedValues)` (`RequestResult` is `Success`,
  `NetworkIssue` or `Error`; `downloadedValues` holds only what this download
  returned) and a promise of the same outcome; `getValue()` / `getValues()`
  return `{ value, isCurrentUsersData }`; `registerDownloadCallback()` /
  `removeDownloadCallback()`, a `remoteConfigGlobalCallback` config,
  `enableRemoteConfigValueCaching` (after a device ID change the previous
  user's values stay readable, marked as not the current user's), and opt-in
  automatic downloads via `enableRemoteConfigAutomaticTriggers`.
  `getValueAndEnroll()` / `getAllValuesAndEnroll()` return the same shape.
- Log listener: config `logger` is called with `(message, level, data,
  appKey, moduleTag)`; a log message can be given as a function, which runs
  only when the console, the listener or log gathering wants the line.
- APM v2: `startTrace` / `endTrace` / `cancelTrace`, `recordNetworkTrace`,
  `startNetworkRequest` / `endNetworkRequest`, and `recordTrace()` for a
  ready-made trace in the legacy `report_trace` shape.
- A/B testing plugin: `enrollIntoABTestsForKeys()`, `exitABTestsForKeys()`,
  `getAllExperimentInfo()`, `enrollIntoVariant()`, and the variant API
  `downloadVariantInformation()`, `getAllVariants()`, `getVariantsForKey()`,
  `getAllValuesAndEnroll()`. Remote config downloads enroll into A/B tests
  only with `enrollABonRCDownload: true`.
- No Promise the SDK returns rejects. `feedback.getWidgets(filters?,
  callback?)` resolves to the widget list (empty when the call could not be
  made or failed) and `feedback.getWidgetData(widget, callback?)` to the data
  (`null` on failure); the callback gets `(value, error)`.
  `abTesting.getAllExperimentInfo(callback?)`,
  `downloadVariantInformation(callback?)` and `enrollIntoVariant(key, variant,
  callback?)` resolve to an empty map, the stored variants and `false` on
  failure, and `remoteConfig.fetch(args?, callback?)` to the stored values;
  their callbacks get `(requestResult, error)` like the remote config download
  callbacks. `uploadUserProfilePicture()` resolves with a warning when the
  image cannot be read.
- Browser auto-tracking plugins (`clicks`, `scrolls`, `forms`, `links`,
  `heatmap`, `orientation`, `spa-views`) that can be composed individually.
- The `bulk` plugin ships on the `edge` entry only. It sends data on behalf
  of many device ids and deliberately bypasses per-feature consent and the
  server behaviour settings, which only holds up for trusted server-side
  ingestion. The browser entry does not export it, the legacy build does not
  register it, and the legacy global has no `Countly.Bulk` — matching
  `countly-sdk-web`, which never had one. Events and requests that carry an
  explicit historical `timestamp` (bulk backfill) derive `hour`/`dow`/`tz`
  from that timestamp, not from ingestion time.
