## XX.XX.XX

* ! Minor Breaking Change ! The SDK's functions now exist before `init`, and earlier calls run once the SDK starts. To see whether it was initialized, check `Countly.i` instead of `typeof Countly.add_event`.
* ! Minor Breaking Change ! The npm package now also sets the global `Countly`, as the script tag does, so two copies of the SDK on a page share one `Countly`.
* ! Minor Breaking Change ! In Angular apps, the SDK now runs outside Angular's zone and no longer triggers change detection. To update the view from an SDK callback, use a signal or `NgZone.run`.
* ! Minor Breaking Change ! The TypeScript definitions are stricter: they check the `init` options, and say which functions can return `undefined` or `null`, so some code may need a change to compile.
* ! Minor Breaking Change ! `rc_automatic_optin_for_ab` now defaults to `false`, so downloading remote config no longer enrolls the visitor in A/B tests.
* ! Minor Breaking Change ! `get_device_id_type` now returns `Countly.DeviceIdType.URL_PROVIDED` (3) for a device ID that came with the page address.
* ! Minor Breaking Change ! Without an app key, or with the placeholder `YOUR_APP_KEY`, the SDK now logs an error and does not start.
* ! Minor Breaking Change ! While the SDK tracks the sessions by itself, after `track_sessions` or by the SDK behavior setting, `begin_session`, `session_duration` and `end_session` are now ignored.
* ! Minor Breaking Change ! With manual sessions, `end_session` now always ends the session, so the next `begin_session` starts a new one.
* ! Minor Breaking Change ! `user_details` no longer sends right away. It goes out together with the pending `userData` changes, which the SDK now also saves by itself, for example when the page is left.
* ! Minor Breaking Change ! The SDK now follows the SDK behavior settings for automatic session tracking, view tracking and crash reporting. They win over `track_sessions`, `track_pageview` and `track_errors`.
* ! Minor Breaking Change ! Unhandled promise rejections are now reported as fatal crashes, so the crash-free numbers can go down.
* ! Minor Breaking Change ! The "enter content zone" SDK behavior setting now applies only when the SDK starts.
* ! Minor Breaking Change ! Requests from a page that software drives, such as an end-to-end test run, now carry an `_agent` key in their `metrics`.

* Added content triggers. While the content zone is entered, whatever starts a journey or campaign with content, such as an event or a view, now requests that content right away. `disable_auto_content_triggers` turns them off.
* Added support for journey trigger views set in SDK behavior settings.
* Added rage, dead and error clicks to `track_clicks`, as in `track_clicks(null, { rage: true, dead: true, error: true })`. An element with the `cly_frustration_ignore` class is left out. Update the Countly server first.
* Added `enable_automatic_view_tracking` init option (default `false`) for recording a view for every page of a single-page app, with `automatic_view_tracking_mode` and `automatic_view_tracking_exclusions`.
* Added `consents` and `give_all_consents` init options for giving consent at init.
* Added `manual_session_control` init option (default `true`). Set it to `false` to track sessions from `init` without calling `track_sessions`.
* Added `set_consent`, `add_all_consents`, `remove_all_consents` and `check_all_consents`.
* Added the `metrics` consent for device details such as the screen size, the language and the browser. Until a site uses it, the `sessions` consent covers them.
* Added `countly-sdk-web/loader`, a small module that loads the SDK only when `init` is called.
* Added `enable_temp_consent_mode` init option. Until the visitor decides about consent, the SDK records in memory only. `add_all_consents` then sends the data; `remove_all_consents` or leaving the page deletes it.
* Added the `_agent` metric, which tells the server that software or an AI agent drives the page (requires a Countly server with support for it). The `agent_signals` init option (default `true`) turns it off.
* Added `set_agent` for labeling a visit as an AI agent's, for example with the name that your bot manager gives.
* Added `ignore_agents` init option (default `false`) for sending nothing from a visit that shows automation or an AI agent, except the request for the SDK behavior settings and a device ID merge.
* Added `agent_behavior` init option (default `false`) for marking a visit as a suspected agent when its clicks and text come as only software makes them. It needs the `clicks` and `sessions` consents.
* Added SDK method usage and log codes to the health check.
* Added `change_server_url` to change the server URL after init.
* Added `change_app_key` to change the app key after init.
* Added `flush_queues` to clear the event and request queues.
* Added `replace_all_app_keys_in_queue_with_current_app_key` to give queued requests the current app key.
* Added `remove_different_app_keys_from_queue` to drop queued requests with another app key.
* Added `add_custom_network_request_headers` for adding HTTP headers to requests after init.
* Added `recordMetrics` for sending the device metrics, such as the language, without starting a session.
* Added `enable_request_compression` init option for sending requests gzip-compressed to servers that support it.
* Added `request_timeout_duration` init option for how many seconds the SDK waits for the server's answer (default `30`).
* Added `request_drop_age_hours` init option for dropping unsent requests older than the given number of hours (default `0`, which keeps them).
* Added `log_listener` init option for receiving the SDK's log messages, also while `debug` is off.
* Added `location` init option for the visitor's GPS coordinates, and `disable_location` for starting with location turned off.
* Added `set_location` and `disable_location_tracking` for changing the location or turning it off after init.
* Added `user_properties` init option for sending user properties at init.
* Added `max_value_size_picture` init option for the maximum length of the `picture` user property (default `4096`).
* Added `remoteConfig` with `registerDownloadCallback`, `removeDownloadCallback`, `clearAll`, `exitABTestsForKeys` and methods for testing A/B tests.
* Added `clear_crash_breadcrumbs` for removing the breadcrumbs recorded so far.
* Added the previous event ID to custom events.
* Added support for the compact layout of the NPS widget in narrow windows, such as on phones (requires a Countly server with support for it).
* Improved the sending on later pages: the browser and device details are now stored (`cly_browser`), so only the first page of a visitor waits for them.
* Added `session_replay` consent feature for Session Replay. It always needs an explicit `add_consent("session_replay")`, also when `require_consent` is off.
* Added `track_inputs`, which records the fields users change and the forms they submit, never their values, as `[CLY]_action` `input` and `submit` events with the field's form (`form`) and type (`itype`) (needs the `forms` consent).
* Added the clicked element (`sel`, `tag`, the visible label `txt` unless masked with `cly-mask` or in a list of suggestions), the viewport size (`vw`, `vh`) and the scroll position (`sx`, `sy`) to `[CLY]_action` clicks. Elements inside `cly-ignore` are not tracked, nor are clicks inside `cly-mask` or `cly-block`, as where they are can tell what is hidden.
* Added `scroll_stop` to `track_scrolls`: a `[CLY]_action` when scrolling settles after moving at least a quarter of the viewport.
* Added the hooks the Session Replay recording module (`countly_recording.js`) uses, and the `rsid` request parameter it sets while recording. Loaded before `init`, the module attaches during `init`, so the page's first requests carry `rsid` too. Loaded before the SDK or the loader (`countly-sdk-web/loader`), it makes the global `Countly` object they take over, and attaches the same way. On pages with zone.js, as in Angular apps, its timers, listeners and DOM observer run outside Angular's zone, like the SDK's own. Each recording says which recording settings it was made with, and when the server gave them. Its uploads carry the `checksum256` of the `salt` init option when one is set. Each upload goes under the app key and device ID it was recorded with, also when the user changes before it is sent; a change with merge moves what waits to the new ID. A recording the server puts off does not hold back the others, and one no server took for a week is dropped. No place of the pointer is recorded over what `cly-mask` or `cly-block` hides, what they hide keeps the look it was first recorded with, as a key that looks pressed can tell what is entered, and while all text is masked, parts of the address that can name a person or a record are recorded as `*`. With `rec_mask` `partial`, for the project or for a screen, only the start of a text shows, or its end with `rec_part` `end`: at most a third of it and ten characters, no digits, and nothing of a text under six characters. `cly-show`, or `Countly.recording.show(element)`, shows an element's text where all text is masked, but not what is typed, nor what `cly-mask`, `cly-block` or a rule for the screen hides; what reads as an email, a card number, an IBAN or a phone number is shown there as what it is. The label of a clicked element with something masked or blocked in it is not sent. On the screens the server names (`rec_scr`, by path, with `*` for anything) all text is masked, or nothing is recorded but an empty box, and no clicks are sent; such projects record with `cly-wire`. With `rec_mask` set to `sensitive`, or `privacy: { maskSensitiveText: true }` in the `recording` init option, an email, a card number, an IBAN or a phone number in the page's texts, the clicked element's label or the address is recorded only as what it is, such as `[email]`; other personal data, such as names, is not found. A stricter masking from the server applies to open pages at once, and what was recorded without it and not sent yet is dropped. While a recording a crash, an event or a view started is open, the same trigger starts no other one.
* Improved internal logging.

* Mitigated an issue where the TypeScript definitions refused some valid calls, such as `init` without options, and accepted some that could not work.
* Mitigated an issue where content was shown before its page had loaded, and content that never loaded blocked further content.
* Mitigated an issue where content could open above the visible part of a scrolled page.
* Mitigated an issue where calling `track_clicks` again for the same element recorded every click twice.
* Mitigated an issue where a browser could keep using an old heatmap script for up to a year.
* Mitigated an issue where the heatmap overlay did not open when the dashboard passed its data in the page address.
* Mitigated an issue where content and the heatmap did not open when the server URL is a path of the site.
* Mitigated an issue where an empty `cly_device_id` in the page address stopped tracking on that page.
* Mitigated an issue where an unusable server URL, such as `localhost:3000`, was accepted silently. The SDK now logs an error and does not start.
* Mitigated an issue where the scroll depth and up to a minute of session time could be lost when a page was left on a phone.
* Mitigated an issue where a page that the browser prerendered was counted although the visitor never opened it.
* Mitigated an issue where the time after a visitor came back with the back or forward button was not counted in the session.
* Mitigated an issue where, in a single-page app, the scroll depth of a page was recorded for the next page.
* Mitigated an issue where a request could be lost when the visitor left the page while it was on its way.
* Mitigated an issue where nothing was sent from a page without `https` when a `salt` was set.
* Mitigated an issue where calling `track_sessions` more than once made the session time stop early.
* Mitigated an issue where, with manual sessions, the session time could be counted twice.
* Mitigated an issue where the landings of views were counted wrong while no session was running, or when a session began later on the page.
* Mitigated an issue where invalid init options and SDK behavior settings, such as a queue size of 0, were used as given instead of the default.
* Mitigated an issue where a server configuration update interval below 4 hours was raised to 4 hours.
* Mitigated an issue where an SDK behavior setting that was removed on the server stayed in use until the next page.
* Mitigated an issue where an event with a negative count or duration was recorded as given.
* Mitigated an issue where `null`, functions and invalid numbers in segmentation were shown as "null" on the dashboard.
* Mitigated an issue where the heatmap of a page with a very long address stayed empty.
* Mitigated an issue where some calls, such as `add_event` or `user_details`, threw an error when a value was missing or of the wrong type.
* Mitigated an issue where crash reports had no error type and no link to the view where the crash happened.
* Mitigated an issue where an error in `crash_filter_callback` was thrown into the site's code.
* Mitigated an issue where a crash was sent empty when `crash_filter_callback` returned `true` to drop it.
* Mitigated an issue where a rating or NPS score out of range was changed and recorded instead of being ignored.
* Mitigated an issue where `feedback.showNPS`, `showSurvey` and `showRating` could show another widget than the one named.
* Mitigated an issue where an NPS, survey or rating result was sent late, so an answered widget could be shown again.
* Mitigated an issue where answers recorded with `reportFeedbackWidgetManually` and `recordRatingWidgetWithID` were listed under the platform "undefined".
* Mitigated an issue where `content.refreshContentZone` could show a second content on the page.
* Mitigated an issue where clicking a notification without a link did not open the site. Update the hosted `countly_sw.js` to get the fix.
* Mitigated an issue where the callbacks of `get_available_feedback_widgets` and `getFeedbackWidgetData` did not get an `Error` when the request failed, or did not run.
* Mitigated an issue where offline mode ended at the next page load, so what was recorded after that went to the previous user.
* Mitigated an issue where `enable_offline_mode` kept the session and the view of the previous user, and some requests, such as remote config, were still sent.
* Mitigated an issue where requests could be sent with the temporary device ID when offline mode ended right after `init`.
* Mitigated an issue where `get_remote_config` could return the previous user's values after a device ID change.
* Mitigated an issue where remote config was not downloaded when its consent was given after init, or when offline mode ended.
* Mitigated an issue where custom `serialize` and `deserialize` functions did not work with a custom storage object, and could change the device ID on the next page.
* Mitigated an issue where timed events could start or go on without the `events` consent.
* Mitigated an issue where removing a consent did not end the session, the view or the feedback widget it had allowed, or delete the breadcrumbs and the location.
* Mitigated an issue where `check_consent` still returned `true` for a feature group after its consent was removed.
* Mitigated an issue where `enrollUserToAb` worked without the `remote-config` consent.
* Mitigated an issue where `userData.set` and `userData.unset` worked without the `users` consent.
* Mitigated an issue where different `userData` calls for one property before a save, such as `push` and `pull`, threw an error or lost the changes.
* Mitigated an issue where visitors who blocked notifications later stayed in the push audience.
* Mitigated an issue where the debug log showed the values of the request headers given at init.

## 26.8.1

* ! Minor Breaking Change ! Remote config is now downloaded with the current remote config API (`method=rc`) by default, as `use_explicit_rc_api` now defaults to `true`. It needs Countly server 22.09 or newer; set `use_explicit_rc_api` to `false` to keep the legacy API. The values and the A/B test enrollment stay the same, except that downloading only some keys now enrolls the user only in the A/B tests that use those keys.

* Added `disable_health_check` init option for turning off the health check request the SDK sends when it starts (default `false`).
* Added support for the drop old request time (`dort`) SDK behavior setting: queued requests older than the set number of hours are dropped instead of sent.

* Mitigated an issue where importing the SDK as an ES module (Vite 8 and other `"type": "module"` projects, Node.js, jsDelivr's `+esm`) or with `require()` gave a wrapper object instead of the SDK, so `Countly.init` was undefined. `Countly.default` keeps working.
* Mitigated an issue where an event or user property holding a value JSON cannot encode, such as a `BigInt` or an object that refers back to itself (a React click event holds the window), stopped sending for the rest of the page. A `BigInt` is now sent as a string, other such values are left out.
* Mitigated an issue where, with `require_consent`, `Countly.init` threw an error in browsers that refuse access to storage, as when the visitor blocks cookies.
* Mitigated an issue where duplicate orientation events could have been recorded in SPAs.
* Mitigated an issue where calls pushed into `Countly.q` through a reference kept from before the SDK started, were never run.
* Mitigated an issue where the health check counted errors and warnings only with `debug` on, and lost the ones logged on pages without automatic sessions. Its counters now restart when it is sent, even if it fails.
* Mitigated an issue where the back-off request age setting (`bom_ra`) never applied, so requests older than it still paused sending while the server was slow.
* Mitigated an issue where building a site with Parcel required the `buffer` package.
* Mitigated an issue where the health check reported the status code and response of a failed request only for queued requests.
* Mitigated an issue where crash reports from Firefox and Safari had no error name or message, and those of unhandled promise rejections had no reason, only a line inside the SDK.

## 26.8.0

* ! Minor Breaking Change ! Form tracking (`track_forms`) and form data collection (`collect_from_forms`) now leave out sensitive data:
  * password fields (also ones revealed as text), fields whose `autocomplete` marks a payment card or one-time code, and card numbers are never recorded
  * fields named or labelled like secrets, payment card, bank or identity data are read only with the new `cly_form_allow` class in `track_forms`, or with a `cly_user_{key}` class in `collect_from_forms`
  * `track_forms` skips values shaped like a social security number unless the field has the `cly_form_allow` class
  * `collect_from_forms` reads hidden fields only with a `cly_user_{key}` class, takes an email or phone number only from a field holding one, and no longer takes a field named like `number` as the phone (use the `cly_user_phone` class)
  * the `cly_user_ignore` class now also works on an element containing fields
* ! Minor Breaking Change ! Added `content` consent for content zone. When consent is required, content now needs the new `content` consent; the content zone waits until it is given.
* ! Minor Breaking Change ! `change_id` and `set_id` without merge now start a session for the new device ID only with `track_sessions`; with manual session calls, call `begin_session` for the new user yourself.
* ! Minor Breaking Change ! While a page is open and sending works, its unsent events and requests are now kept in the tab's sessionStorage instead of localStorage (events instead of a cookie with `storage: "cookie"`). Requests that cannot be sent for now, such as in offline mode, and those of a page being left still wait in localStorage. This does not apply with `storage: "none"` or a custom storage object.

* Added `track_form_values` init option for turning off the field values in the events of `track_forms` (default `true`).
* Added web push notification support (requires a Countly server with web push support):
  * `push` consent feature for gating push notifications behind user consent
  * `enable_push_notifications` method for asking the visitor's permission and subscribing them to push notifications
  * `disable_push_notifications` method for unsubscribing the visitor from push notifications
  * `set_push_notification_listener` method and `push_notification_listener` init option for getting notified when a notification is received, clicked or closed
  * `record_push_action` method for recording a notification click manually
  * `push_vapid_public_key` init option for providing your application's VAPID public key (required)
  * `push_service_worker_path` init option for providing the path of the service worker file (default `/countly_sw.js`)
  * `push_service_worker_scope` init option for registering the service worker under a different scope (default `countly-push/` next to the service worker file)
  * `push_service_worker_registration` init option for providing your own service worker registration that imports `countly_sw.js`, or the promise `register()` returns for it
  * `push_auto_register` init option for turning off the silent registration of visitors who already allowed notifications (default `true`)
  * `push_subscribe_timeout` init option for setting how long `enable_push_notifications` waits for the browser, in milliseconds (default `30000`)
  * `countly_sw.js` service worker file, to be served from your site or imported into your own service worker
  * `opt_out` also unsubscribes the visitor from push notifications; after `opt_in`, call `enable_push_notifications` to subscribe them again
* Added support for server-initiated connection tests, which report which Countly endpoints the browser can reach (requires a Countly server with connection test support).
* Added support for server-requested SDK log gathering, which uploads the SDK's own log lines for the devices the server asks for (requires a Countly server with SDK log gathering support).
* Added `content.setGlobalContentSegmentation` method and `global_content_segmentation` init option for adding a segmentation to every content and feedback widget event, apart from the rating popups of `presentRatingWidgetWithID`, `initializeRatingWidgets` and `enableRatingWidgets`. Keys the server reads on these events, such as `rating`, `closed` or `campaign_id`, are left out.
* Added passing the site's light or dark theme (the `color-scheme` the page declares, otherwise the visitor's browser setting) to content and feedback widgets; content uses it when dark mode is enabled for it in the content builder:
  * `content.setTheme` method and `content_theme` init option for setting the theme instead: `"dark"`, `"light"`, `false` for none, or `null` to follow the site (default `null`)
* Added TypeScript definitions for `attempt_to_send_stored_requests`, `check_any_consent`, `opt_in`, `opt_out`, `recordError`, `recordRatingWidgetWithID` and `track_view`.

* Mitigated an issue where content could open links that run code on the site, such as `javascript:` links, and a page opened from content could redirect the site's tab. Content now opens only web, relative, contact (such as `mailto:` or `tel:`) and `scheme://` app links.
* Mitigated an issue where, with `debug` enabled, methods such as `add_event` or `user_details` threw an error when given an object that cannot be turned into JSON.
* Mitigated an issue where the deprecated `show_feedback_popup` method threw an error instead of showing the widget.
* Mitigated an issue where withdrawing a consent with `remove_consent` was not reported to the server until another consent was given.
* Mitigated an issue where event and segmentation filters of the server configuration could effect the internal events.
* Mitigated an issue where content and feedback widgets on iPhones and iPads were laid out for a screen two to three times its size.
* Mitigated an issue where `add_log` froze the page when the breadcrumb limit (`max_breadcrumb_count` or the server configuration) was 0.
* Mitigated an issue where a `device_id` given as `null` or an empty string left the SDK without a device ID, so nothing was sent.
* Mitigated an issue where a device ID (`cly_device_id`), campaign or UTM value given in the page URL was not percent-decoded or was cut at an `=`, so for example `john%40mail.com` was recorded instead of `john@mail.com`.
* Mitigated an issue where a call in the `Countly.q` queue that threw an error stopped the SDK for the rest of the page.
* Mitigated an issue where sending did not resume on the same page after networking was switched back on in the server configuration.
* Mitigated an issue where a request that could not be made, for example because of an invalid custom header, was never treated as failed, so the callbacks waiting for it were not called and queued requests were not tried again for the rest of the page.
* Mitigated an issue where, with `storage: "cookie"`, unsent requests were lost on every page change.
* Mitigated an issue where, with `storage: "cookie"`, an event key or segmentation value containing `;` could break event recording on the next page.
* Mitigated an issue where an NPS score of 0 reported with `reportFeedbackWidgetManually` was dropped.
* Mitigated an issue where a device ID, app version or segmentation holding characters such as `+`, `&` or `#` reached feedback widgets altered, so answers could be stored for another user.
* Mitigated an issue where `uploadUserProfilePicture` stored the picture for a different user when the device ID held characters such as `@`.
* Mitigated an issue where `uploadUserProfilePicture` uploaded the picture without the `users` consent when consent was required.
* Mitigated an issue where a callback, such as the one of `get_available_feedback_widgets`, could be called twice when its request timed out.
* Mitigated an issue where the remote config callback was not called when fetching failed. It now gets an error and the stored values.
* Mitigated an issue where requests recorded in offline mode were sent with the temporary device ID instead of the real one when a later page, in the same tab or another one, started with a real device ID.
* Mitigated an issue where, with `namespace`, `storage: "cookie"` or a custom `storage` object, the server configuration saved on an earlier page was not applied when the next page started, and with `storage: "none"` it was still saved in localStorage.
* Mitigated an issue where, with `track_sessions`, time the page spent in the background, out of focus or inactive was counted in the session when the page was closed in that state.
* Mitigated an issue where, with `track_sessions`, a view that started while the page was in the background was credited with the previous view's duration.
* Mitigated an issue where `exitContentZone` called in the first seconds after init or right after `refreshContentZone` was undone shortly after.
* Mitigated an issue where `exitContentZone` left the content on screen, or content that arrived after it was still shown. Content, journey content included, now waits for the next `enterContentZone`.
* Mitigated an issue where content messages were handled once for every content shown before on the page, so a click could open a link or record an event several times.
* Mitigated an issue where journey content could stop being requested for the rest of the page after a journey event was sent with the regular event requests.
* Mitigated an issue where a call queued in `Countly.q` for the main instance could run on another instance, for example during that instance's `user_details` call.
* Mitigated an issue where a visitor ignored at init (`ignore_visitor`, an earlier `opt_out` or a detected bot) still sent the health check and remote config, feedback widget or content requests with "undefined" as the device ID, which created such a user on the server. Their callbacks now get an error.
* Mitigated an issue where `set_id` merged a device ID given in the page URL (`cly_device_id`) into the new one, instead of changing it without merge as for any device ID set by the developer.
* Mitigated an issue where, when no session was running, user profile changes not saved yet at a `change_id` without merge, such as those made with `userData.set`, were saved for the new device ID instead of the previous one.
* Mitigated an issue where `change_id` without merge kept the content zone entered and the previous user's content on screen. Call `content.enterContentZone` again to show content to the new user.
* Mitigated an issue where `change_id` without merge sent the duration of the page's last view for the new device ID instead of the previous one.
* Mitigated an issue where a content message carrying a single event instead of a list threw an error, so the event was not recorded.
* Mitigated an issue where, after a device ID change with merge, the health check and the server configuration, remote config, A/B testing, feedback widget and content requests could reach the server under the new device ID before the merge request. The server then combined two users instead of moving the history to the new device ID, which lost some profile totals, and remote config could return the values of a new, empty user.
* Mitigated an issue where, with `storage: "cookie"`, the health check did not report the errors, warnings and failed requests counted on earlier pages.
* Mitigated an issue where, with `storage: "cookie"`, the site's other open tabs kept using the previous device ID after a device ID change until they were reloaded.
* Mitigated an issue where, with several tabs of a site open, events and other requests could be sent more than once or lost.
* Mitigated an issue where, with several tabs of a site open, events one tab recorded right before a device ID change without merge or a profile change in another tab could be sent for the new device ID or stored with the new profile.
* Mitigated an issue where namespaces sharing an app key took over each other's device ID and queued data while open in several tabs.
* Mitigated an issue where, on a page using the quick async loader, calling methods such as `add_consent`, `opt_out` or `track_view` before the SDK loaded threw an error. Replace the loader snippet on your pages to get the fix.

## 26.1.3

* Added support for Feedback Widgets and Content working with certain proxy configurations.

## 26.1.2

* Delayed remote config refresh after merged device ID changes to reduce request ordering races.

## 26.1.1

* Improved device metric detection capabilities.

## 26.1.0

* Added support for SBS flags:
  * Event whitelisting / blacklisting
  * Segmentation whitelisting / blacklisting (global and per-event)
  * User property whitelisting / blacklisting
  * Journey trigger events
* Added support for Feedback Widget resizing logic (will need server update to benefit.)

* Improved testing consistency of queuing system
* Mitigated an issue where an unintended URL was opened when closing a feedback widget after a content block was closed.

## 25.4.4

* Improved user property recording order with respect to sessions and events.

## 25.4.3

* Added filtering capability to `content` interface through `enterContentZone(contentFilterCallback)`.

## 25.4.2

* Mitigated an issue where manual feedback reporting could have failed
* Mitigated a possible issue with request timeouts in IE11
* Non window contexts also now uses POST requests by default
* Added a new method `uploadUserProfilePicture` for uploading user profile images to server

## 25.4.1

* Added automatic backoff mechanism which delays sending requests if server seems busy
* Added `disable_sdk_behavior_settings_updates` init method for disabling Server Configuration sync requests
* Added `disable_backoff_mechanism` init method for disabling backoff mechanism
* Added timezone support for server

## 25.4.0

* ! Minor Breaking Change ! SDK now has Server Configuration feature and it is enabled by default. Changes made on SDK Manager > SDK Configuration on your server will affect SDK behavior directly.

* Mitigated an issue about orientation detection in Safari

* Improved init time Content Zone logic
* Improved error handler to include script loading issues
* Improved the wrapper of Feedback Widgets

* Added `refreshContentZone` method to Content interface for refreshing Content Zone requests
* Added `behavior_settings` init time method for providing server configuration during first initialization
* Added `content_whitelist` init time method that lets you whitelist your other domains for displaying Content

* `max_logs` config option value will not be used anymore (use `max_breadcrumb_count` instead)

## 25.1.0

* Mitigated an issue where content resizing did not work in certain orientations.
* Reduced log verbosity.
* Improved orientation reporting precision.
* Added a new init time config option for filtering crashes:
  * `crash_filter_callback`

## 24.11.4

* Mitigated an issue where `content` and `feedback` interfaces would not work with async multi instances.

## 24.11.3

* Added support for content resizing (Experimental!)
* Mitigated an issue where device ID type was assigned wrongly when SDK was generating an ID after stored device ID was cleared.
* Mitigated an issue where device ID type of initially generated requests were not correctly reassigned after offline mode.

## 24.11.2

* Added a new init method to set the interval of Content Zone's timer (Experimental!):
  * `content_zone_timer_interval` to set the timer interval in `seconds`
* Mitigated an issue about Content's positioning (Experimental!)

## 24.11.1

* Deprecated `initializeRatingWidgets` method, use `feedback.showRating` instead.
* Deprecated `enableRatingWidgets` method, use `feedback.showRating` instead.
* Added an interface `content` for Content feature methods:
  * `enterContentZone`, to start Content checks (Experimental!)
  * `exitContentZone`, to stop Content checks (Experimental!)

## 24.11.0

* Mitigated an issue where SDK could try to send old stored offline mode data during init if `clear_stored_id` was true
* Mitigated an issue where the SDK could stayed on offline mode after the first init with `offline_mode` set to true
* Mitigated an issue where old Rating widget stickers were not cleared when a new one was presented

* Improved view tracking logic
* Default request method is now set to "POST"
* Healtchecks won't be sent in offline mode anymore
* Added a new interface 'feedback' which includes convenience methods to show feedback widgets:
  * showNPS([String nameIDorTag]) - for displaying the first available NPS widget or one with the given name, Tag or ID value
  * showSurvey([String nameIDorTag]) - for displaying the first available Survey widget or one with the given name, Tag or ID value
  * showRating([String nameIDorTag]) - for displaying the first available Rating widget or one with the given name, Tag or ID value

## 24.4.1

* Added a new method `set_id(newDeviceId)` for managing device id changes according to the device ID Type.

## 24.4.0

! Minor breaking change ! For implementations using `salt` the browser compatibility is tied to SubtleCrypto's `digest` method support

* Added the `salt` init config flag to add checksums to requests (for secure contexts only)
* Added support for Feedback Widgets' terms and conditions

## 23.12.6

* Mitigated an issue where error tracking could prevent SDK initialization in async mode

## 23.12.5

* Mitigated an issue where the SDK was not emptying the async queue explicity when closing a browser

## 23.12.4

* Enhanced userAgentData detection for bot filtering

## 23.12.3

* Added bot detection for workers
* Added the ability to clear stored device IDs in the workers
* Mitigated an issue where utm naming could have been affected if 'searchQuery' did not return '?'

## 23.12.2

* Added Google Lighthouse to bot detection

## 23.12.1

* Added methods for bridged SDK usage

## 23.12.0

* Modularized the Web SDK
