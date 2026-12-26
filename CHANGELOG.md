# Changelog

## 27.1.0

First release of `countly-sdk-javascript`, the successor of `countly-sdk-web` (last version 26.8.1).

* Added `countly-sdk-javascript/legacy`, a drop-in replacement for `countly-sdk-web` with the same `Countly` functions, init options and stored data. Its script-tag file is `dist/legacy/index.umd.min.js`.
* Added `createClient`, a modular API with plugins, so that an app bundles only the features it uses.
* Added `countly-sdk-javascript/edge` for edge runtimes, such as Cloudflare Workers, Vercel Edge, Deno and Bun.
* Added `countly-sdk-javascript/loader`, a small module that loads the SDK only when `init` is called.
* Added `countly-sdk-javascript/legacy-ie11`, a build with polyfills for old browsers, such as Internet Explorer 11.
* Added `countly-sdk-javascript/testing` with helpers for the tests of an app.
* Added the `migrateLegacyData` option of `createClient` for taking over the unsent requests and events of `countly-sdk-web`. Its device ID is taken over without the option.

New for the users of `countly-sdk-web`:

* Added content triggers. While the content zone is entered, whatever starts a journey or campaign with content, such as an event or a view, requests that content right away. `disable_auto_content_triggers` turns them off.
* Added `enable_automatic_view_tracking` init option for recording a view for every page of a single-page app, with `automatic_view_tracking_mode` and `automatic_view_tracking_exclusions`.
* Added `consents` and `give_all_consents` init options for giving consent at init.
* Added `enable_temp_consent_mode` init option (in `createClient`, pass the exported `enableTempConsentMode`). Until the visitor decides about consent, the SDK records in memory only; accepting sends the data, refusing or leaving the page deletes it.
* Added `set_consent`, `add_all_consents`, `remove_all_consents` and `check_all_consents`.
* Added the `metrics` consent for device details such as the screen size, the language and the browser. Until a site uses it, the `sessions` consent covers them.
* Added `change_server_url`, `change_app_key`, `flush_queues`, `replace_all_app_keys_in_queue_with_current_app_key` and `remove_different_app_keys_from_queue`.
* Added `add_custom_network_request_headers` for adding HTTP headers to requests after init.
* Added `enable_request_compression` init option for sending requests gzip-compressed to servers that support it.
* Added `request_timeout_duration`, `request_drop_age_hours`, `user_properties` and `max_value_size_picture` init options.
* Added `log_listener` init option for receiving the SDK's log messages, also while `debug` is off.
* Added `set_location`, `disable_location_tracking` and the `location` and `disable_location` init options.
* Added `remoteConfig` with `registerDownloadCallback`, `removeDownloadCallback`, `clearAll`, `exitABTestsForKeys` and methods for testing A/B tests.
* Added `clear_crash_breadcrumbs` for removing the breadcrumbs recorded so far.
* Added `allowed_link_schemes` and `content_url_handler` init options for the links in content.
* Added support for the compact layout of the NPS widget in narrow windows, such as on phones (requires a Countly server with support for it).
* Added `global_content_callback`, `content_reload_on_stall`, `content_disable_rotation` and `disable_web_view` init options, and `content.previewContent`.

Changes for the users of `countly-sdk-web`:

* ! Minor Breaking Change ! Every request is sent with POST; `force_post` has no effect.
* ! Minor Breaking Change ! The builds for bundlers use ES2020 syntax. Transpile them if your site supports older browsers.
* ! Minor Breaking Change ! The script-tag file uses ES2019 syntax, not ES5. For a build tool that reads only ES5, transpile it or use `countly-sdk-javascript/legacy-ie11`.
* ! Minor Breaking Change ! The SDK's functions exist before `init`, and earlier calls run once the SDK starts. To see whether it was initialized, check `Countly.i` instead of `typeof Countly.add_event`.
* ! Minor Breaking Change ! The npm package also sets the global `Countly`, as the script tag does, so two copies of the SDK on a page share one `Countly`.
* ! Minor Breaking Change ! In Angular apps, the SDK runs outside Angular's zone and does not trigger change detection. To update the view from an SDK callback, use a signal or `NgZone.run`.
* ! Minor Breaking Change ! The TypeScript definitions are stricter: they check the `init` options, and say which functions can return `undefined` or `null`, so some code may need a change to compile.
* ! Minor Breaking Change ! `track_links` needs only the `clicks` consent and `track_forms` only the `forms` consent. Before, both also needed `events`.
* ! Minor Breaking Change ! `rc_automatic_optin_for_ab` defaults to `false`, so downloading remote config does not enroll the visitor in A/B tests.
* ! Minor Breaking Change ! Without an app key or a valid server URL, the SDK logs an error and does not start.
* ! Minor Breaking Change ! `end_session` always ends the session, so the next `begin_session` starts a new one.
* ! Minor Breaking Change ! `user_details` does not send right away. It goes out together with the pending `userData` changes, which the SDK also saves by itself, for example when the page is left.
* ! Minor Breaking Change ! The SDK follows the SDK behavior settings for automatic session tracking, view tracking and crash reporting. They win over `track_sessions`, `track_pageview` and `track_errors`.
* ! Minor Breaking Change ! The "enter content zone" SDK behavior setting applies only when the SDK starts.
* ! Minor Breaking Change ! Unhandled promise rejections are reported as fatal crashes, so the crash-free numbers can go down.
* ! Minor Breaking Change ! A page that the browser prerenders is counted only when the visitor opens it.
* ! Minor Breaking Change ! `get_device_id_type` returns `Countly.DeviceIdType.URL_PROVIDED` (3) for a device ID that came with the page address.
