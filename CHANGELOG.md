## XX.XX.XX

* ! Minor Breaking Change ! With a server that sends content triggers (`jt`) and the content zone in use, the SDK now sends its queue right away and asks for content when it records a listed trigger, so requests go out at those moments instead of in the next batch. One such round runs at a time: a trigger recorded while one runs is sent with the next round, and a newer round's content requests replace the retries of an older one. The same trigger does this again only after a gap: 60 seconds for one that can happen often (any view, any user property change, any error), 10 seconds for a listed event, view name or user property. The gap is kept in storage (`cly_ct_gaps`), so it holds across the pages of a website. The start and the end of a view are separate triggers, each with its own gap. This applies to the journey trigger events (`jte`) too, which now apply only to the events of the app, not to the `[CLY]_` events of the SDK. `disable_auto_content_triggers` turns the content triggers off. Once the server sends content triggers, the journey trigger events (`jte`) are ignored. Journey trigger events no longer send the queue early when content can't be shown (without the content consent, or after `exitContentZone`).
* ! Minor Breaking Change ! The `ecz` behavior settings key now only decides whether the SDK enters the content zone at init: with the settings stored or given at init, with the first behavior settings answer on a first start, or when offline mode ends. A later answer that turns `ecz` on, also one that another tab fetched, no longer enters the content zone; the change takes effect at the next page load.
* ! Minor Breaking Change ! The SDK's functions now exist before init. In a page or a web worker, a call made before init waits in `Countly.q` and runs at the end of init, in order and ahead of the calls made after init, where it threw a TypeError before; the events it records carry the time of the call. With `require_consent`, they get the consent the app gives before init or right after it, and those still without consent are dropped, except that a session and the page view start once consent is given, as for calls made after init. At most 1000 such calls wait, and init logs how many more were ignored. Elsewhere, for example during server-side rendering, it is ignored. Calls pushed to `Countly.q` before init, as the async loader does, now also run at the end of init instead of right after it. Before init, `get_device_id`, `get_device_id_type` and `get_remote_config` return `undefined`, `check_consent`, `check_any_consent` and `cancel_event` return `false`, and `enable_push_notifications` and `disable_push_notifications` return a promise that settles once the call has run. Code that used `typeof Countly.add_event` to tell whether the SDK was initialized needs another check, such as `Countly.i`.
* ! Minor Breaking Change ! In a page or a web worker, the SDK now sets the global `Countly` also when it is imported from npm, as its script-tag build does, so that `countly-sdk-web/loader` and a direct import of the SDK share one Countly whichever loads first. Two copies of the SDK on one page, for example in two bundles, then share one Countly too, as the script tag and a bundle did.
* ! Minor Breaking Change ! On pages with zone.js, as in Angular apps, the SDK's own timers and event listeners now run outside Angular's zone, so they no longer run change detection or keep the app from becoming stable. Callbacks the SDK calls from them, such as `log_listener` and the content zone filter, run outside the zone too: to change what Angular shows from them, use a signal or `NgZone.run`. Angular unit tests that run the real SDK inside `fakeAsync` no longer control its timers with `tick()`.
* ! Minor Breaking Change ! The TypeScript definitions now type every init option in `Countly.InitConfig`, with its meaning and default, so editors list them as you type. A misspelled option or a value of the wrong type in `init` no longer compiles, where it was accepted before.
* ! Minor Breaking Change ! The TypeScript definitions now include the values the SDK gives in some states, so code that does not check for them no longer compiles: `get_device_id`, `get_device_id_type` and `get_remote_config` can return `undefined` before init, `get_device_id` also for a visitor the SDK does not record, `get_device_id_type` can return `-1`, `getSearchQuery` returns `undefined` in a web worker, and the callbacks of `get_available_feedback_widgets` and `getFeedbackWidgetData` get `null` in place of the list or the data on an error.
* ! Minor Breaking Change ! With `require_consent`, the device metrics (such as the screen size, the language, the browser and the app version) now need the new `metrics` consent: a session start carries them only with both the `sessions` and the `metrics` consent, a remote config fetch only with the `metrics` consent (it needed `sessions` before), and the health check carries the app version only with it. Without it, these requests carry only the user agent (`_ua`). A site that requires consent and wants the device details gives `metrics`, for example with `add_consent("metrics")` or in a consent group; `add_all_consents` and `give_all_consents` include it. `Countly.features` lists it, and the consent requests report it.
* ! Minor Breaking Change ! `rc_automatic_optin_for_ab` now defaults to `false`: remote config downloads no longer enroll the visitor in A/B tests unless the option is set to `true` or `enrollUserToAb` is called. The legacy remote config API (`use_explicit_rc_api: false`) still enrolls on every download.
* ! Minor Breaking Change ! With a missing app key, or the placeholder `YOUR_APP_KEY` from the integration snippet, the SDK now logs an error and does not start, instead of recording data that the server refuses.
* ! Minor Breaking Change ! In a page, the SDK now tracks sessions automatically from init, as if `track_sessions` was called, also when the site does not call it. The new `manual_session_control` init option leaves the sessions to the site's `begin_session`, `session_duration` and `end_session` calls instead; while the sessions are automatic, those three calls are ignored with a warning (`w740`). A site that calls `begin_session` and `end_session` itself sets `manual_session_control: true` to keep its own sessions. The server's behavior settings (`ast`) still decide over both.
* ! Minor Breaking Change ! With manual sessions (`manual_session_control`), `end_session` now always ends the session with an `end_session` request and clears the stored session, so the next `begin_session` begins a new session. Before, with the session cookie (the default) and without `force`, it sent only the session time and kept the session, and on an expired stored session it even began a new one. `force` is no longer needed. A site that calls `end_session` on every page leave to continue the session on the next page now gets one session per page. `session_duration` is now ignored with a warning (`w740`) for a session begun without `noHeartBeat`, as the SDK then sends the session updates itself and the time was counted twice; `begin_session(true)` leaves the updates to the site.
* ! Minor Breaking Change ! `user_details` no longer sends right away: its fields wait with the other pending user property changes of `userData`, and both go out together in one `user_details` request. The SDK now also saves them on its heartbeat and when the page is left, besides `userData.save`, events, session requests, a device ID change and the user property cache limit (`upcl`). The same modifier called again for a key is combined (increments add up, multiplications multiply, `max` keeps the highest value and `min` the lowest, `set_once` keeps the first value, `push`, `push_unique` and `pull` collect the values), where a second call replaced the first before, and a different change for a key with a pending one saves the pending changes first.
* ! Minor Breaking Change ! The SDK now applies the `ast`, `acr` and `upcl` SDK behavior settings, so an app whose behavior settings contain them behaves as they say with this version. While the settings contain `ast`, it decides over `track_sessions`: on, the SDK tracks sessions by itself also without the call; off, it ends the automatic session with an `end_session` request and ignores `track_sessions` with a warning, so sessions follow `begin_session` and `end_session`. `acr` decides over `track_errors` in the same way for the automatic reporting of uncaught errors. Without these keys the app's calls decide, as before. The pending changes of `userData` are now saved by themselves once there are as many as `upcl` (default 100), without waiting for `save`.

* Added the first part of In-App Guides for web pages. When the Guides switch of the server's SDK behavior settings (`eg`) is on, and the content consent is given, the SDK gets the guides the user may see with the behavior settings answer, which it asks for on every page load (it adds `gd=tour` to that request while the content consent is given; the list is never stored), or from `/o/sdk/guides` when that answer has none and after a guide ends, and follows the page changes of single-page apps (`history.pushState`, `history.replaceState`, the back and forward buttons and hash changes). It matches each guide's trigger in the page: the first guide list of a page load (app start), the page the visitor is on (is, starts with or contains, by the page rule the server uses: the path, or the hash route when the hash starts with `#/`, without the query string, one trailing slash or letter case), a custom event the site records, and the new `content.startGuide(guideId)` call for a guide with a manual trigger. A new guide starts only on the page of its first Step: when its trigger matches on another page, it waits until the visitor is on that page, in the same page load. A guide the user is in the middle of resumes at its Step when the visitor is on that Step's page. When a new guide is due, the SDK claims it (`/o/sdk/guides/claim`) and shows its Steps only when the server confirms the claim, in the same frame as content, with the guide's own placement. It sends the Step progress (`/o/sdk/guides/progress`) and the close (`/o/sdk/guides/close`) that the guide frame reports. Each guide call waits 5 seconds for its answer: a guide shows only after its claim is confirmed, and a progress or a close that gets no answer or a server error is sent again before a later guide list, at the latest on the next page load; one cut off by leaving the page too. One guide shows at a time, and a guide and a content item never show together: the SDK asks for no content while a guide is claimed or shown and asks for it once the guide ends, and a guide waits while content is open or a content request is on its way. When the next Step is on another page, the SDK waits for the progress answer and goes there: with the new `guides: { navigate }` init option, a function of the site's own router that gets the page, or else by loading the page (a hash route only changes the hash), always on the site itself; the guide goes on there without a new claim. When `navigate` returns `false` or throws, the visitor stays and the guide goes on once they open that page. When the visitor leaves the page of a Step by themselves, the Step closes and shows again when they are back, or, for a guide set to end on leaving, the guide is closed (`left page`): at once in a single-page app, and otherwise on the next page of the site, as a reload must not close it. The SDK forwards the events the guide frame records (`[CLY]_guide_started`, `[CLY]_guide_engaged`, `[CLY]_guide_completed` and `[CLY]_guide_closed`) as it does content events, Engaged once per Step also after a reload or when the visitor is back on the page. It records one event itself, as the frame can not see the visitor leave: `[CLY]_guide_closed` with the reason `left page` and the number of the Step, for a guide set to end on leaving. When the page went away, that event is recorded on the next page of the site, with the time the visitor left. While the switch is off, which is the default, the SDK sends no guide request and adds no listener.
* Added `enable_automatic_view_tracking` init option (default `false`). The SDK records a view for the page at init and a new one each time a single-page app moves to another page: `history.pushState` and `history.replaceState` calls, the back and forward buttons and hash changes. `automatic_view_tracking_mode` says how pages are told apart and named: `"history"` by the page path, `"hash"` by the route after `#`, and `"auto"` (default) by that route when it starts with `/`, as a hash router's does, and by the page path otherwise, so a new query string or a link to an anchor records no view. `getViewUrl` and `getViewName`, when the app gives them, win over it. `automatic_view_tracking_exclusions` leaves out the pages that match any of its strings or regular expressions. The server's behavior settings (`avt`) turn it on or off over the init option, so an app whose behavior settings already turn `avt` on gets automatic view tracking with this version, and its `track_pageview` calls are then ignored; a page whose view is open when they turn it on is not recorded again. While the option is on, `track_pageview` and `track_view` calls are ignored with a warning, and a device ID change without merge starts a view for the page shown under the new ID.
* Added `consents` and `give_all_consents` init options, which give consent for the listed features, or for all of them, at init while `require_consent` is on, or once the server's behavior settings start requiring consent. The calls made before init then get that consent.
* Added `countly-sdk-web/loader`, a module of about 1.7 kB (gzip) that has all of the SDK's functions and loads the SDK itself only when `init` is called, so that a page can leave the SDK out of its first download. The calls made before the SDK loads wait as calls made before init do. A bundler names the file it loads after the SDK, such as `countly-[hash].js`, which some content blockers stop.
* Added SDK method usage and log codes to the health check.
* Added `change_server_url` to change the server URL after init.
* Added `change_app_key` to change the app key after init.
* Added `flush_queues` to clear the event and request queues.
* Added `replace_all_app_keys_in_queue_with_current_app_key` to give queued requests the current app key.
* Added `remove_different_app_keys_from_queue` to drop queued requests with another app key.
* Added `enable_request_compression` init option. Request bodies between 1 KB and 1 MB are then sent gzip-compressed, once the server's SDK behavior settings answer says it reads them. Browsers without `CompressionStream` keep sending plain bodies.
* Added `log_listener` init option, a function that receives every log message of the SDK and its level ("error", "warning", "info", "debug" or "verbose"), also while `debug` is off. It is called inside the SDK's own calls, so it should return quickly and must not call the SDK.
* Added support for content triggers (`jt`), which the SDK asks for in its behavior settings request (`jt=1`) and the server fills from the app's journeys and campaigns, also while behavior settings are off: while the app is in the content zone (`enterContentZone` or the `ecz` setting), when the SDK records a listed event, the start or the end of a view with a listed name, a new session, a listed user property or any user property change (as the server lists them), an error or a consent change, it sends what it holds right away and asks for content, without waiting for the content zone timer.
* Added support for the journey trigger views (`jtv`) of the behavior settings: while the server sends no content triggers, the start and the end of a view whose whole name the list has send the queue right away and ask for content, like the journey trigger events.
* Added `disable_auto_content_triggers` init option, which stops the SDK from asking for the content triggers (`jt`) and ignores them (default `false`). The journey trigger events (`jte`) then apply.
* Added support for the compact layout of the NPS widget: the SDK tells the widget page that it supports it (`cm` in the `custom` parameter of the widget address). With a server that supports it, an NPS widget in a window 480 px wide or narrower, such as a phone or a narrow embedded panel, shows its score buttons in two rows and fits its height to its content, so its Next button stays visible.
* Improved internal logging.
* Improved health check send count. It is now sent once per visit, when a new session begins, and once per page load only on pages that track no session.
* Added the ID of the previous custom event (`peid`) to every custom event, so that the server can follow the order of a visitor's custom events.
* Added `request_drop_age_hours` init option: a request that could not be sent for that many hours is dropped instead of sent (default 0, which keeps every request). The server's behavior settings (`dort`) decide over it.
* Added `location` init option for the visitor's GPS coordinates ("latitude,longitude"), sent with the other location values.
* Added `disable_location` init option, which starts the SDK with location turned off: requests carry an empty `location` and none of the location values, unless the server's behavior settings turn location tracking on (`lt`).
* Added `user_properties` init option, whose user properties the SDK sends right after init, as `user_details` does.
* Added `max_value_size_picture` init option, the longest the `picture` value of `user_details` can be (default 4096).
* Added `remoteConfig` with `exitABTestsForKeys`, which removes the user from the A/B tests of the given keys or from all of them, `registerDownloadCallback` and `removeDownloadCallback` for callbacks that run after every remote config download (with the result, the error, whether all values were replaced and the downloaded values), `clearAll`, which deletes the stored values, and the A/B testing helpers `testingDownloadVariantInformation`, `testingDownloadExperimentInformation`, `testingEnrollIntoVariant`, `testingGetAllVariants`, `testingGetVariantsForKey` and `testingGetAllExperimentInfo`.
* Added `request_timeout_duration` init option, the seconds the SDK waits for the server's answer before it counts the request as failed (default 30).
* Added `clear_crash_breadcrumbs`, which removes the breadcrumbs recorded so far, so that the next error report starts with an empty trail.
* Added `set_consent`, which gives consent for the given features with `true` and removes it with `false`, `add_all_consents` and `remove_all_consents`, which give or remove the consent of every feature, and `check_all_consents`, which logs whether consent is required and the consent of every feature.
* Added `set_location` and `disable_location_tracking` to change the location after init. `set_location` replaces the location values and turns location back on; while a session runs, they go in a request of their own. `disable_location_tracking` clears them and sends a location erase request, unless the server's behavior settings keep location tracking on (`lt`). Called before init, they run after the automatic session began, so for the first session use the location init options or `disable_location`.
* Added `add_custom_network_request_headers`, which adds HTTP headers to every request sent from then on, also to the queued requests, for example to rotate a token. A header value that browsers do not send, such as one with characters above U+00FF, is left out with a warning. Header values are not logged.
* Added frustration clicks to `track_clicks`. With its new second argument, as in `track_clicks(null, { rage: true, dead: true, error: true })`, the SDK also records 4 clicks in a row within 1 second and 30 pixels (`rage_click`), a click on a link or a button after which the page does not respond for 2 seconds (`dead_click`), and a click that an uncaught error or an unhandled promise rejection follows within 2 seconds (`error_click`). Each is a `[CLY]_action` event under the `clicks` consent, with the position of the click, the page and the tag, ID and classes of the clicked element, never its text. All three are off by default, and at most 10 of each are recorded until the visitor clicks on another page. A dead click is a hint and not a proof: a page that changes all the time hides it, and the SDK can not see every response. Clicks inside an element with the `cly_frustration_ignore` class are left out, for controls that visitors click fast on purpose, or whose response the SDK can not see: a sound, text copied to the clipboard, a response in an embedded page, or one the browser itself shows, such as a date picker. While a `canvas` is in view, no dead clicks are looked for. Update the Countly server first: a server from 26.01 on that does not show frustration clicks yet adds the names of the clicked elements to the segments of Views.
* Improved the health check log codes: a second `init` for the same app key (`w110`), each request dropped for its age (`w330`, now logged as a warning), a failing storage write (`e501`, once per run of failures), a stored queue that can not be read and is reset (`e503`), an error text cut to the stack trace limits (`w205`, now logged as a warning) and a page view call that automatic view tracking ignores (`w740`). The views that automatic view tracking starts are counted as `start:a`.

* Mitigated an issue where the TypeScript definitions required the `merge` argument of `change_id`, which is optional.
* Mitigated an issue where the TypeScript definitions refused calls the SDK takes: `init` without options and the instance it returns, `begin_session` and `end_session` without arguments, `fetch_remote_config` with only a callback, regular expressions in the ignore list of `track_pageview` and `track_view`, any thrown value in `log_error` and `recordError`, `recordError` without `nonfatal`, `null` for the optional arguments of `present_feedback_widget`, boolean values in `userData.set`, `set_once`, `push`, `push_unique` and `pull`, and `Countly.i`, `Countly.features` and `Countly.loadAPMScriptsAsync`.
* Mitigated an issue where the TypeScript definitions accepted calls the SDK can not use: `report_trace` with `app_metrics`, which the SDK dropped because it reads `apm_metrics`, `enrollUserToAb` without keys, which did nothing, and a `parent` of `track_clicks`, `track_scrolls`, `track_links`, `track_forms` or `collect_from_forms` that is not a DOM node, which threw an error.
* Mitigated an issue where health check counters restarted even when it was not delivered, and what was counted while it was on its way was lost when it was.
* Mitigated an issue where a journey trigger event (`jte`) recorded while another request was on its way did not ask for content until the content zone timer, when the regular sending delivered the event first.
* Mitigated an issue where content was shown while its page was still loading, and a page that never loaded stayed on the site and stopped further content. Content now appears once its page has loaded, and it is closed when its page has not loaded within 60 seconds.
* Mitigated an issue where content was placed from the top of the page instead of the screen, so a visitor who had scrolled down could get it above the visible part of the page and never see it. Content now stays where the server places it on the screen while the page is scrolled, as surveys from journeys already did.
* Mitigated an issue where, after `halt`, recording an event listed in the journey trigger events (`jte`) threw an error until the SDK was initialized again.
* Mitigated an issue where two copies of the SDK on one page that share one Countly, as the script tag and a bundle do, handled each storage change from another tab twice.
* Mitigated an issue where the heatmap overlay did not open when the dashboard passed its data in the page address (`#cly:`).
* Mitigated an issue where the scroll depth of a page could be lost on phones, whose browsers often leave a page without `beforeunload`.
* Mitigated an issue where, with automatic sessions, the session time since the last update was lost when a page was left without `beforeunload`, as phone browsers often leave a page, so each such visit could lose up to a minute. The SDK now also sends it on `pagehide`, once, except when the page is kept for the back and forward buttons.
* Mitigated an issue where, in a single-page app, the scroll depth of a page was recorded under the address and the size of the page that the app moved to.
* Mitigated an issue where calling `track_clicks` again for the same element recorded every click once more.
* Mitigated an issue where a browser that had opened a heatmap before could keep using the old heatmap script of the server for up to a year. The script is now loaded with the SDK version in its address, so each SDK version loads it anew.
* Mitigated an issue where a request the server answered with an empty `result` was sent again.
* Mitigated an issue where the request queue kept one request more than `queue_size`, and a queue far over a lowered limit shrank by only one request at a time.
* Mitigated an issue where `queue_size`, `max_events`, `session_update` and `fail_timeout` were used as given, so a 0 kept no request in the queue or sent empty event requests on every heartbeat. A value that is not a whole number of at least 1 is now ignored with a warning, and the default applies.
* Mitigated an issue where the remaining request count (`rr`) sent with a request was one too high.
* Mitigated an issue where a rating or NPS score that was not a whole number in its range was rounded or moved into the range and recorded, instead of being ignored with a warning.
* Mitigated an issue where `feedback.showNPS`, `showSurvey` and `showRating` could show another widget than the one named: another widget of the type when nothing matched, or a name or tag match before the ID match. A widget without tags no longer stops the search.
* Mitigated an issue where crash reports had no `_name`, `_type` or `_cvid`, so a crash had no error type and could not be linked to the page view where it happened. A crash report now carries the error's message as `_name`, cut to the stack trace line length limit, its type as `_type`, and the ID of the current view as `_cvid`, where they exist.
* Mitigated an issue where an event recorded with a negative count kept it, instead of counting once, and a negative duration was sent as given.
* Mitigated an issue where only one trailing `/` was removed from the server URL given at init.
* Mitigated an issue where an SDK behavior setting with an invalid value, for example a request queue size of 0, was used as given, instead of being ignored with a warning in favor of the init option or the default.
* Mitigated an issue where an SDK behavior setting that must be true or false was used with any other value, for example a `tracking` of 0 turned tracking off, and `ast`, `acr` and `avt` read any value but `true` as `false`. Such a value, and a filter or journey trigger list that is not a list, is now ignored with a warning (`w121`), as if the setting were missing.
* Mitigated an issue where a server config update interval (`scui`) below 4 hours was raised to 4 hours.
* Mitigated an issue where a `content_zone_timer_interval` below 15 was raised to 15 instead of being ignored with a warning.
* Mitigated an issue where the size limits did not apply to the metrics of `report_trace`.
* Mitigated an issue where an error text that was short in total kept more lines, or longer lines, than the stack trace limits allow.
* Mitigated an issue where a `crash_filter_callback` that threw an error, or gave back a crash that JSON cannot encode, threw that error into the site's code, for example out of its `log_error` call, so the rest of that code did not run. The SDK now drops that crash and logs why.
* Mitigated an issue where, after an init with `offline_mode`, the device ID that `disable_offline_mode` made was sent as a temporary ID until the next page load.
* Mitigated an issue where offline mode started with `enable_offline_mode` ended at the next page load, so what was recorded meanwhile went to the previous user. It now lasts until it is ended, also in the site's other tabs, and `disable_offline_mode` without an ID returns to the device ID from before.
* Mitigated an issue where `enable_offline_mode` kept the session, the view and the push token of the user who left. It now closes them, as a device ID change without merge does.
* Mitigated an issue where remote config downloads, A/B test enrollments, content requests and feedback widgets went out in offline mode under the temporary device ID.
* Mitigated an issue where, after a device ID change, `get_remote_config` gave the previous user's values until the next download, unless remote config was downloaded automatically (`remote_config` at init), and a download running at the time of the change stored its values for the new user. The stored values are now deleted at every device ID change, with or without merge, and an answer for the previous device ID is ignored and its callback gets an error.
* Mitigated an issue where the callbacks of `get_available_feedback_widgets` and `getFeedbackWidgetData` got `true` instead of an `Error` when the request failed, and did not run in offline mode, while the SDK behavior settings turned networking off, or for a widget without a known type.
* Mitigated an issue where, with a custom storage object, the SDK stored values without `serialize` but read them through `deserialize`, so a custom `serialize` and `deserialize`, such as an encryption, did not work with it.
* Mitigated an issue where, with a custom `serialize`, the device ID was stored encoded but read back as stored, so it could change on the next page.
* Mitigated an issue where calling `track_sessions` more than once counted the visitor's inactivity more than once a minute, so the session time stopped counting early.
* Mitigated an issue where every view recorded while no session ran was marked as the first view of a session (`start`), and a session that began later in the same page, for example after a device ID change, gave none of its views that mark.
* Mitigated an issue where `start_event` started a timed event without the events consent, so that the event was recorded once consent was given later.
* Mitigated an issue where a `[CLY]_star_rating` event that the app records itself needed the star-rating consent only. The feedback consent, which covers the rating widget, now allows it too; the legacy rating calls still need the star-rating consent.
* Mitigated an issue where a visitor who blocked notifications after the push token was registered stayed in the push audience, and the messages sent to them counted as sent. When the notification permission is no longer granted, the SDK now takes the token away once at the next page load (`BLACKLISTED`).
* Mitigated an issue where a timed event kept running after the events consent was removed, so it was recorded with its full time once the consent was given again.
* Mitigated an issue where consent changes were sent to the server while consent was not required.
* Mitigated an issue where removing a consent left what the feature held: the running session and view did not end, a feedback widget stayed open, and the crash breadcrumbs and the location stayed and went out again once the consent came back. Removing the location consent now also sends a location erase request.
* Mitigated an issue where, with the `remote_config` init option, remote config was not downloaded when the visitor gave the `remote-config` consent after init, so a page that requires consent got no remote config once the visitor accepted, or when offline mode ended. The SDK now downloads it in both cases.
* Mitigated an issue where an NPS, survey or rating result waited in the event queue for the next batch. Recording one now moves the event queue into a request right away, as a push action already did, so the server can stop offering an answered widget.
* Mitigated an issue where pending user property changes saved together with a session request or an event went out before the events recorded before them.
* Mitigated an issue where a limit option below 1, such as `max_key_length: 0`, was used as given. It is now ignored with a warning and the default applies.
* Mitigated an issue where log gathering had no size limit beyond its 500 lines, so one batch of gathered lines could reach about 2 MB. The gathered lines now hold at most 128 KB: when they reach it, the SDK sends them as a smaller batch, and while it can not send them yet, it drops the oldest lines and counts them.
* Mitigated an issue where the debug log showed the values of the request headers given at init. It now shows only their names.
* Mitigated an issue where the event queue had no upper limit while its events were not sent: once it holds 1,000 events, they are moved into a request, also when `max_events` is higher. No event is dropped.
* Mitigated an issue where a backoff started only when the server's answer took longer than `bom_at` in whole seconds and less than the accepted share of the queue was left. It now starts at `bom_at`, measured in milliseconds, and at the accepted share.
* Mitigated an issue where a modifier call, such as `increment` or `push`, for a custom property with an unsaved value from `set` threw an error, and a modifier call after an unsaved `unset` replaced the deletion, so the property stayed.
* Mitigated an issue where some calls threw an error into the site's code when a value was missing or of the wrong type: `add_event`, `user_details`, `report_trace`, `recordRatingWidgetWithID`, `enableRatingWidgets` and `getFeedbackWidgetData` without their object, `track_clicks`, `track_scrolls`, `track_links`, `track_forms` and `collect_from_forms` with a parent that is not a DOM element, and `get_available_feedback_widgets` and `getFeedbackWidgetData` with a callback that is not a function. Such a call is now ignored with a warning, and a callback that is not a function is left out with a warning.
* Mitigated an issue where two different modifier calls for one custom property before a save, such as `push` and then `pull`, went out in one request that the server could not apply, so all profile changes of that request were lost.
* Mitigated an issue where `userData.set` and `userData.unset`, which also record the UTM tags at init, worked without the "users" consent, so their values were sent once it was given. Pending changes are now also dropped when the consent is removed. The UTM tags get the consent of the `consents` init option.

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
