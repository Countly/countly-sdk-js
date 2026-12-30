declare module "countly-sdk-web" {
  namespace Countly {
    /**
     * The options of init. Only app_key and url are required.
     */
    interface InitConfig {
      /** App key of your app, from the Countly dashboard. */
      app_key: string;
      /**
       * Address of your Countly server, such as "https://example.count.ly". A server that the site reaches through its
       * own domain can be given as a path that starts with "/". With an address that no page can reach, such as
       * "localhost:3000" without "http://", the SDK does not start.
       */
      url: string;

      /**
       * Your own ID for this device or user. Without it, the SDK makes one and keeps it. A device ID kept from an earlier
       * visit wins over it unless clear_stored_id is set, and so does one in the page address (cly_device_id). A number is
       * used as text, and null is the same as no value.
       */
      device_id?: string | number | null;
      /** Forgets the device ID kept from an earlier visit, so the one given here, or a new one, is used. (default: false) */
      clear_stored_id?: boolean;
      /**
       * Starts without a device ID: requests wait until disable_offline_mode gives one. Ignored when a device ID kept from
       * an earlier visit, one in the page address or device_id is used. (default: false)
       */
      offline_mode?: boolean;
      /** Version of your app. (default: "0.0") */
      app_version?: string;
      /** Device details to send instead of the ones the SDK detects, such as _os or _app_version. (default: {}) */
      metrics?: Record<string, string | number>;
      /** Country of the visitor, as a two-letter code. */
      country_code?: string | null;
      /** City of the visitor. */
      city?: string | null;
      /** IP address of the visitor, to find their location from. */
      ip_address?: string | null;
      /**
       * GPS coordinates of the visitor: latitude and longitude in decimal degrees, separated by a comma, for example
       * "52.52001,13.40495". Other values are ignored with a warning.
       */
      location?: string | null;
      /**
       * Starts with location turned off: requests carry an empty location and none of the location values, until the
       * server's behavior settings turn location tracking on (lt). (default: false)
       */
      disable_location?: boolean;
      /**
       * User properties that the SDK sends right after init, as user_details does: name, username, email, organization,
       * phone, picture, gender and byear as they are, every other key as a custom property. An empty object is ignored
       * with a warning.
       */
      user_properties?: Record<string, string | number | boolean>;

      /** Prints the SDK's logs in the browser console. (default: false) */
      debug?: boolean;
      /**
       * Receives every log message of the SDK and its level, also while debug is off. It is called inside the SDK's own
       * calls, so it should return quickly and must not call the SDK.
       */
      log_listener?: ((message: string, level: "error" | "warning" | "info" | "debug" | "verbose") => void) | null;

      /** Records nothing until consent is given with add_consent. (default: false) */
      require_consent?: boolean;
      /**
       * Gives consent for these features at init while consent is required, or once the server's behavior settings start
       * requiring it; the features not listed start without it. The SDK does not store consent, so give it on every page load. (default: [])
       */
      consents?: string[];
      /** Gives consent for every feature at init while consent is required, as consents does for a list. (default: false) */
      give_all_consents?: boolean;
      /**
       * With require_consent: records from the start, but keeps everything in memory and sends nothing until the visitor
       * decides. add_all_consents stores and sends it, remove_all_consents deletes it. With this option consent is given
       * and removed for all features at once only. (default: false)
       */
      enable_temp_consent_mode?: boolean;
      /** Records nothing for this visitor. (default: false) */
      ignore_visitor?: boolean;
      /** Records nothing for known bots and crawlers. (default: true) */
      ignore_bots?: boolean;
      /** Records nothing while the browser only prefetches or prerenders the page. (default: true) */
      ignore_prefetch?: boolean;
      /** Records nothing from a visit that shows automation or an AI agent driving it. Only the request for the SDK behavior settings and a device ID merge are still sent. The server's behavior settings ("iga") can turn it on or off. (default: false) */
      ignore_agents?: boolean;
      /** Sends what the page shows about automation or an AI agent driving it, and the label given with set_agent, in each request's "_agent" metric. The server's behavior settings ("ags") can turn it on or off. (default: true) */
      agent_signals?: boolean;
      /** Adds "sb" to the "_agent" metric once the page's input shows what only software makes: mouse clicks at three places with no pointer movement, and text that arrived in one piece without a key. A key press, pointer movement, a touch, a pen or an input method ends the check, and pages in a frame or on a touch device are never checked. Sent only while agent_signals is on; ignore_agents does not act on it. (default: false) */
      agent_behavior?: boolean;
      /** A referrer that contains any of these texts is not recorded as where the visitor came from. (default: []) */
      ignore_referrers?: string[];
      /** Records the values entered in the forms track_forms records; false records the submissions without them. (default: true) */
      track_form_values?: boolean;
      /** Secret the SDK adds a checksum of each request with, so that the server can refuse a changed request. */
      salt?: string | null;

      /** Seconds between the session's duration updates. (default: 60) */
      session_update?: number;
      /** Continues a session over the page loads of a site. (default: true) */
      use_session_cookie?: boolean;
      /** Minutes a session continues after the visitor's last action, with use_session_cookie. (default: 30) */
      session_cookie_timeout?: number;
      /** Minutes without the visitor's activity after which the session pauses. (default: 20) */
      inactivity_time?: number;
      /**
       * With false, the SDK tracks the sessions by itself from init, without a track_sessions call; the session then begins
       * at the end of init, before the calls made before init run. Otherwise the sessions follow begin_session,
       * session_duration and end_session until track_sessions is called. While the sessions are automatic, those three
       * calls are ignored with a warning. (default: true)
       */
      manual_session_control?: boolean;
      /** Milliseconds between the SDK's checks for what to send. (default: 500) */
      interval?: number;
      /** Seconds the SDK waits after a failed request before it tries again. (default: 60) */
      fail_timeout?: number;

      /** Sends every request with POST. (default: true) */
      force_post?: boolean;
      /** HTTP headers to add to every request. (default: {}) */
      headers?: Record<string, string>;
      /**
       * Seconds the SDK waits for the server's answer before it counts the request as failed and tries it again later;
       * a whole number of at least 1. (default: 30)
       */
      request_timeout_duration?: number;
      /** The most requests the SDK keeps while it cannot send them; the oldest ones go first. (default: 1000) */
      queue_size?: number;
      /** The most events the SDK sends in one request. (default: 100) */
      max_events?: number;
      /**
       * Hours after which a request that could not be sent yet is dropped instead of sent; 0 keeps every request. The
       * server's behavior settings (dort) decide over it. (default: 0)
       */
      request_drop_age_hours?: number;
      /** Keeps sending at the usual pace when the server answers slowly. (default: false) */
      disable_backoff_mechanism?: boolean;
      /**
       * Sends request bodies between 1 KB and 1 MB gzip-compressed, once the server's behavior settings answer says it
       * reads them. Browsers without CompressionStream keep sending plain bodies. (default: false)
       */
      enable_request_compression?: boolean;
      /**
       * Settings of the Session Replay recording module (countly_recording.js). A value of the server's SDK behavior
       * settings (rec_*) wins over the one here, and one that is not valid is ignored with a warning. Nothing records until
       * the server or `enabled` turns it on. Needs the "session-replay" consent, the clicks of a recording also "clicks", and
       * its changed fields and sent forms "forms".
       * (default: null, the module's defaults)
       */
      recording?: {
        /** Records when a trigger fires. (default: false) */
        enabled?: boolean;
        /**
         * What is hidden of the texts: only what is typed ("inputs"), also emails, card numbers, IBANs and phone numbers
         * ("sensitive"), all but a part of each text ("partial"), or every text ("strict"). Any other value hides every
         * text. (default: "sensitive")
         */
        masking_level?: "inputs" | "sensitive" | "partial" | "strict";
        /** The part of a text that shows where only a part does. (default: "start") */
        shown_part?: "start" | "end";
        /**
         * Screens that hide more, by the path of the page or its route after the #; "*" stands for anything. The server's list
         * of screens replaces this one and blocked_screens. (default: [])
         */
        masked_screens?: Array<{ screen: string; level: "sensitive" | "partial" | "strict" }>;
        /** Screens that are not recorded, named like those of masked_screens. (default: []) */
        blocked_screens?: string[];
        /** Seconds before a trigger a triggered recording keeps, from 5 to 600. (default: 40) */
        window?: number;
        /** Seconds after a trigger a triggered recording goes on, from 0 to 600. (default: 10) */
        after?: number;
        /** Longest recording, in seconds, from 10 to 3600. (default: 300) */
        max_duration?: number;
        /** Largest recording, in bytes, from 100000 to 50000000. (default: 2000000) */
        max_bytes?: number;
        /** Triggered recordings a device sends a day, from 1 to 1000. (default: 10) */
        max_per_day?: number;
        /** Seconds between full snapshots of the page, from 1 to 3600. (default: 8) */
        keyframe_interval?: number;
        /** Share of devices that keep the buffer, from 0 to 1. (default: 1) */
        sample_rate?: number;
        /**
         * The recorder: "wire" (built in) or "rrweb" (plugin/rrweb/countly_rrweb.js), which knows only the masking levels
         * "inputs" and "strict" and no masked or blocked screens: with others "wire" records. (default: "wire")
         */
        recorder?: "wire" | "rrweb";
        /**
         * What starts a triggered recording: crashes, events (keys, or keys with segment rules) and views (names).
         * (default: every crash)
         */
        triggers?: {
          crash?: { fatal?: boolean; nonfatal?: boolean };
          events?: Array<string | { key: string; sg?: Record<string, unknown> }>;
          views?: string[];
        };
      } | null;
      /**
       * Where the SDK keeps its data: "localstorage", "cookie", "none" (memory only, gone with the page), "default"
       * (localStorage, or cookies where it is missing), or your own object with getItem, setItem and removeItem, which gets
       * the values serialize makes and the device ID as it is. (default: "default")
       */
      storage?: "default" | "localstorage" | "cookie" | "none" | { getItem(key: string): unknown; setItem(key: string, value: unknown): void; removeItem(key: string): void };
      /** Prefix of the keys the SDK stores, so that several setups on one site keep their data apart. (default: "") */
      namespace?: string;
      /** Turns a value the SDK stores into text. (default: JSON.stringify for objects, other values as they are) */
      serialize?: (value: unknown) => string;
      /**
       * Turns a stored value back into the value the SDK stored: usually the text serialize made, null when nothing is
       * stored under the key, or what a custom storage object gives back. (default: JSON.parse, which keeps a value it
       * cannot parse as it is)
       */
      deserialize?: (stored: unknown) => unknown;

      /** The longest an event key, segmentation key or other name can be; longer ones are cut. (default: 128) */
      max_key_length?: number;
      /** The longest a segmentation or user property value can be; longer ones are cut. (default: 256) */
      max_value_size?: number;
      /** The longest the picture value of user_details can be; longer ones are cut. (default: 4096) */
      max_value_size_picture?: number;
      /** The most segmentation keys an event or view can have. (default: 100) */
      max_segmentation_values?: number;
      /** The most logs add_log keeps for the next crash report. (default: 100) */
      max_breadcrumb_count?: number;
      /** The most stack trace lines a crash report keeps. (default: 30) */
      max_stack_trace_lines_per_thread?: number;
      /** The longest a stack trace line can be; longer ones are cut. (default: 200) */
      max_stack_trace_line_length?: number;

      /**
       * Records a view for the page at init and a new one each time a single-page app moves to another page. track_pageview
       * and track_view calls are ignored while it is on. The server's behavior settings (avt) can turn it on or off. (default: false)
       */
      enable_automatic_view_tracking?: boolean;
      /**
       * How automatic view tracking tells pages apart and names them: "history" by the page path, "hash" by the route after #
       * (for an app with addresses like /#/products/42), "auto" by that route when there is one and by the page path
       * otherwise. getViewUrl and getViewName, when given, win over it. (default: "auto")
       */
      automatic_view_tracking_mode?: "auto" | "history" | "hash";
      /** Pages automatic view tracking leaves out: a view name matching any of these is not recorded. (default: []) */
      automatic_view_tracking_exclusions?: (string | RegExp)[];
      /** Gives the name of the page the visitor is on, such as a route pattern. (default: the page path) */
      getViewName?: () => string;
      /** Gives the address views and heatmaps tell the page by. (default: the page path) */
      getViewUrl?: () => string;
      /** Gives the search query of the page, which is not recorded with the view. (default: the page's query string) */
      getSearchQuery?: () => string | undefined;
      /** Adds the site's domain to every view, to tell sites apart in one app. (default: true) */
      track_domains?: boolean;
      /** Records the orientation of the device and its changes. (default: true) */
      enable_orientation_tracking?: boolean;
      /**
       * Which UTM tags of the address the visitor arrived with the SDK records; another key adds a tag of your own, as
       * utm_<key> in the address. (default: source, medium, campaign, term and content)
       */
      utm?: { source?: boolean; medium?: boolean; campaign?: boolean; term?: boolean; content?: boolean; [tag: string]: boolean | undefined };
      /** Other Countly addresses this site may show heatmaps from; the server's is always allowed. (default: []) */
      heatmap_whitelist?: string[];

      /** Fetches remote config at init; a function is called with the values when they arrive. (default: false) */
      remote_config?: boolean | ((error: unknown, configs: Record<string, unknown>) => void);
      /** Enrolls the visitor in the A/B tests of the values remote config fetches. The legacy API (`use_explicit_rc_api: false`) always enrolls. (default: false) */
      rc_automatic_optin_for_ab?: boolean;
      /** Uses the current remote config API; false keeps the legacy one. (default: true) */
      use_explicit_rc_api?: boolean;

      /** Other origins the content the SDK shows may come from; the server's is always allowed. (default: []) */
      content_whitelist?: string[];
      /** Seconds between a content zone's checks for new content, a whole number of at least 15; other values are ignored with a warning. (default: 30) */
      content_zone_timer_interval?: number;
      /** Theme of the content the SDK shows, or false for no theme at all. (default: the page's theme) */
      content_theme?: "light" | "dark" | false | null;
      /** Segmentation recorded with every content and feedback widget event, as content.setGlobalContentSegmentation sets it. */
      global_content_segmentation?: { [key: string]: string | number | boolean | Array<string | number | boolean> } | null;
      /**
       * Stops the SDK from asking for the content triggers (jt) of the server's journeys, and ignores them; the journey
       * trigger events (jte) then apply. (default: false)
       */
      disable_auto_content_triggers?: boolean;

      /**
       * Changes a crash report before it is recorded and gives back the one to record. Anything else drops it: nothing,
       * false, or true as in the filters of the other Countly SDKs.
       */
      crash_filter_callback?: ((crash: Record<string, unknown>) => Record<string, unknown> | boolean | null | undefined) | null;

      /**
       * Behavior settings to use until the server's arrive, in the form the server sends them, with the settings in c.
       * Used only while no settings from an earlier visit are stored. (default: {})
       */
      behavior_settings?: { v?: number; t?: number; c?: Record<string, unknown>; jt?: unknown };
      /**
       * Uses the behavior settings given here and does not fetch the server's. Settings stored on an earlier visit still
       * win over behavior_settings. (default: false)
       */
      disable_sdk_behavior_settings_updates?: boolean;
      /** Sends no health check to the server. (default: false) */
      disable_health_check?: boolean;

      /** Base64-URL VAPID public key from Management > Applications > Push Notifications > Web (VAPID). Required for web push. */
      push_vapid_public_key?: string | null;
      /** URL of the Countly service worker on your origin. (default: "/countly_sw.js") */
      push_service_worker_path?: string;
      /** Scope the worker is registered under. (default: the folder countly-push/ next to the worker file) */
      push_service_worker_scope?: string | null;
      /**
       * An existing ServiceWorkerRegistration, or the promise register() returns for it, to subscribe through instead of
       * registering countly_sw.js. Use it when your own worker imports countly_sw.js.
       */
      push_service_worker_registration?: ServiceWorkerRegistration | Promise<ServiceWorkerRegistration> | null;
      /** Re-registers the push subscription silently on every load once notification permission is granted. Never prompts. (default: true) */
      push_auto_register?: boolean;
      /**
       * Milliseconds to wait for the browser to create the push subscription before enable_push_notifications gives up on
       * that attempt with reason "timeout". (default: 30000)
       */
      push_subscribe_timeout?: number;
      /** Called with a PushNotificationEvent when a notification is received, clicked or closed. Same as set_push_notification_listener. */
      push_notification_listener?: ((event: PushNotificationEvent) => void) | null;

      /** Functions the SDK calls with the new instance during init, before the calls made before init run. (default: []) */
      onload?: ((countly: CountlyInstance) => void)[];
      /** Name the SDK reports, for an SDK built on this one. */
      sdk_name?: string;
      /** Version the SDK reports, for an SDK built on this one. */
      sdk_version?: string;

      /** For the SDK's own tests: keeps the requests instead of sending them. (default: false) */
      test_mode?: boolean;
      /** For the SDK's own tests: keeps the events in their queue. (default: false) */
      test_mode_eq?: boolean;
      /** For the SDK's own tests: the time the requests carry. */
      test_mode_time?: number;
      /** For the SDK's own tests: answers the requests instead of the server. */
      fake_request_handler?: ((request: { functionName: string; url: string; params: Record<string, unknown> }) => { status: number; responseText: string } | false | undefined) | null;
    }

    /**
     * Initializes the SDK and exposes it to the window object. In a page or a web worker, the calls made before it wait
     * and run once it is done.
     * @param {InitConfig} [config] - the options; only app_key and url are required. For more about them, see
     * https://support.count.ly/hc/en-us/articles/360037441932-Web-analytics-JavaScript#h_01HABTQ439HZN7Y6A6F07Y6G0K
     * @returns {CountlyInstance|undefined} the instance of the app key, also when an earlier init made it; undefined
     * while loadAPMScriptsAsync makes init wait for the APM scripts
     */
    function init(config?: InitConfig): CountlyInstance | undefined;

    /** An initialized instance of the SDK, as init returns it and Countly.i keeps it by app key. */
    type CountlyInstance = Omit<typeof Countly, "init" | "q" | "features" | "i" | "loadAPMScriptsAsync" | "customSourceBoomerang" | "customSourceCountlyBoomerang">;

    /**
     * Modify feature groups for consent management. Allows you to group multiple features under one feature group
     * @param {object} features - object to define feature name as key and core features as value
     * @example <caption>Adding all features under one group</caption>
     * Countly.group_features({all:["sessions","events","views","scrolls","clicks","forms","crashes","attribution","users"]});
     * //After this call Countly.add_consent("all") to allow all features
     * @example <caption>Grouping features</caption>
     * Countly.group_features({
     *    activity:["sessions","events","views"],
     *    interaction:["scrolls","clicks","forms"]
     * });
     * //After this call Countly.add_consent("activity") to allow "sessions","events","views"
     * //or call Countly.add_consent("interaction") to allow "scrolls","clicks","forms"
     * //or call Countly.add_consent("crashes") to allow some separate feature
     */
    function group_features(features: object): void;

    /**
     * Check if consent is given for specific feature (either core feature of from custom feature group)
     * @param {string} feature - name of the feature: "sessions", "events", "views", "scrolls", "clicks", "forms", "crashes", "attribution", "users", "star-rating", "location", "apm", "feedback", "remote-config", "push", "content", "metrics" or "session-replay", or a group made with {@link Countly.group_features}
     * @returns {Boolean} true if consent was given for the feature or false if it was not
     */
    function check_consent(feature: string): boolean;

    /**
     * Check if any consent is given, for some cases, when crucial parts are like device_id are needed for any request
     * @returns {Boolean} true is has any consent given, false if no consents given
     */
    function check_any_consent(): boolean;

    enum DeviceIdType {
      DEVELOPER_SUPPLIED,
      SDK_GENERATED,
      TEMPORARY_ID,
      /** The ID came with the page address, in its cly_device_id parameter. */
      URL_PROVIDED,
    }

    /**
     * Countly SDK async queue
     * You can push methods here to be executed after Countly SDK is fully loaded
     * @example
     * Countly.q.push(['track_sessions']);
     * Countly.q.push(['add_event',{
     *   "key": "click",
     *   "count": 1,
     *   "sum": 1.5,
     *   "dur": 30,
     *   "segmentation": {
     *     "key1": "value1",
     *     "key2": "value2"
     *   }
     * }]);
     * @type {Array}
     */
    let q: any[];

    /** The features consent can be given for, in alphabetical order. */
    const features: string[];

    /** The initialized instances by app key, undefined until the first init; the SDK has started once it is set. */
    let i: { [appKey: string]: CountlyInstance } | undefined;

    /** Set it to true before init to load the APM scripts first: init then waits for them and returns undefined. */
    let loadAPMScriptsAsync: boolean | undefined;

    /** With loadAPMScriptsAsync: the address to load the boomerang script from, instead of the Countly CDN. */
    let customSourceBoomerang: string | undefined;

    /** With loadAPMScriptsAsync: the address to load Countly's boomerang plugin from, instead of the Countly CDN. */
    let customSourceCountlyBoomerang: string | undefined;

    /**
     * Checks and return the current device id type
     * @returns {DeviceIdType|number|undefined} a number that indicates the device id type, -1 when the type is not
     * known, or undefined before init
     */
    function get_device_id_type(): DeviceIdType | -1 | undefined;

    /**
     * Gives the current device id (of the CountlyClass instance)
     * @returns {string|undefined} device id; undefined before init, after an init that found no app key, and for a
     * visitor the SDK does not record, such as a bot or an opted-out visitor
     */
    function get_device_id(): string | undefined;

    /**
     * Returns the SDK version string currently in use
     * @returns {string} sdk version
     */
    function sdk_version(): string;

    /**
     * Returns the SDK name string currently in use
     * @returns {string} sdk name
     */
    function sdk_name(): string;

    /**
     * Add consent for specific feature, meaning, user allowed to track that data (either core feature or from custom feature group).
     * Until the site names "metrics" (the device metrics) in a consent call, a consent init option or a group, the consent for
     * "sessions" gives and removes it too
     * @param {string | string[]} feature - name of the feature, possible values: "sessions", "events", "views", "scrolls", "clicks", "forms", "crashes", "attribution", "users", etc. or custom provided through {@link Countly.group_features}
     */
    function add_consent(feature: string | string[]): void;

    /**
     * Remove consent for specific feature, meaning, user opted out to track that data (either core feature or from custom feature group)
     * @param {string | string[]} feature - name of the feature, possible values: "sessions", "events", "views", "scrolls", "clicks", "forms", "crashes", "attribution", "users", etc. or custom provided through {@link Countly.group_features}
     */
    function remove_consent(feature: string | string[]): void;

    /**
     * Gives consent for the given features with true and removes it with false, as add_consent and remove_consent do.
     * A consent value that is not true or false is ignored with a warning.
     * @param {string | string[]} feature - name of the feature or feature group, or an array of them
     * @param {boolean} given - true to give the consent, false to remove it
     */
    function set_consent(feature: string | string[], given: boolean): void;

    /**
     * Gives consent for every feature, as add_consent does.
     */
    function add_all_consents(): void;

    /**
     * Removes consent for every feature, as remove_consent does.
     */
    function remove_all_consents(): void;

    /**
     * Logs whether consent is required and whether each feature may collect data. It changes nothing.
     */
    function check_all_consents(): void;

    /**
     * Replaces the location values: a value that is not given clears the stored one, and a call with at least one value
     * turns location back on after disable_location_tracking. While a session runs, or no session can begin, the values
     * go in a request of their own right away; otherwise they go with the next begin_session. A value in a wrong form is
     * not used, with a warning. Ignored while the server's behavior settings turn location tracking off. A session
     * that begins at init does not carry the values of a call made before init; the country_code, city, location and
     * ip_address init options are there for it.
     * @param {string | null} [country_code] - country of the user, a two-letter ISO 3166-1 code in upper case, for example "DE"
     * @param {string | null} [city] - city of the user, given together with its country
     * @param {string | null} [gps_coordinates] - latitude and longitude in decimal degrees, separated by a comma, for example "52.52,13.40"
     * @param {string | null} [ip_address] - IPv4 or IPv6 address of the user
     */
    function set_location(country_code?: string | null, city?: string | null, gps_coordinates?: string | null, ip_address?: string | null): void;

    /**
     * Turns location off until set_location is called with a value: clears the location values and sends a location erase
     * request (location=), unless the server's behavior settings keep location tracking on (lt). Applies whether or not the
     * location consent is given. Kept for this page only; the disable_location init option turns location off from init.
     * For a session that begins at init, a call made before init comes too late, and the server ignores a separate erase
     * request for that session, so use the disable_location init option to keep the location out of it.
     */
    function disable_location_tracking(): void;

    /**
     * Enable offline mode: the SDK keeps recording, but holds the requests under a temporary device ID until
     * disable_offline_mode gives them a device ID.
     */
    function enable_offline_mode(): void;

    /**
     * Disable offline mode: the held requests get the device ID and are sent.
     * @param {string} [device_id] - Optional new device ID to use when disabling offline mode. If not provided, the stored
     * device ID is used, or a new one is generated when none is stored.
     */
    function disable_offline_mode(device_id?: string): void;

    /**
     * Opts in user for tracking, if complies with other user ignore rules like bot useragent and prefetch settings
     * @deprecated use the consent functions, such as add_consent, instead
     */
    function opt_in(): void;

    /**
     * Opts out user of any metric tracking, and takes Countly's push subscription off the browser
     * @deprecated use the consent functions, such as remove_consent, instead
     */
    function opt_out(): void;

    /**
     * Attempt to send stored requests
     */
    function attempt_to_send_stored_requests(): void;

    /**
     * Change the server URL. Queued and later requests go to the new URL, a request already on its way finishes at the
     * previous one; the app key, salt and headers stay. The new server gets the push token and, while consent is required,
     * the consent state, and the behavior settings and, with automatic remote config, remote config are fetched from it.
     * An invalid URL is ignored with an error log. Kept in memory only: on each page, call it before track_sessions.
     * @param {string} url - http or https URL of the server, or a path of the site that starts with "/"; trailing "/"
     * characters are removed
     */
    function change_server_url(url: string): void;

    /**
     * Adds HTTP headers to every request sent from now on, also to the requests that already wait in the queue, for example
     * to rotate a token. A header with the name of an earlier one, also one of the headers init option, replaces its value.
     * A header with an invalid name, or a value that a browser does not send (not text on one line, or with a character
     * above U+00FF), is left out with a warning. Header values are never logged. Kept in memory only: on each page, call
     * it again after init.
     * @param {Record<string, string>} headers - header names and their text values
     */
    function add_custom_network_request_headers(headers: Record<string, string>): void;

    /**
     * Send the device metrics without starting a session, for example after the visitor changed the language, so that the
     * user profile gets the new values. While consent is required, it needs the "metrics" consent.
     * @param {Record<string, string | number>} metricOverride - metrics that win over the ones of the browser and of the
     * metrics init option, in this call only, for example `{ _locale: "de" }`. One without a name or a value is left out
     * with a warning.
     */
    function recordMetrics(metricOverride?: Record<string, string | number> | null): void;

    /**
     * Change the app key. First the running view and session are ended and the pending events and user profile changes
     * are queued, all with the previous key. Then a session begins for the new app if one was running, and the new app
     * gets what a new server gets after change_server_url, without the previous app's remote config values. Queued
     * requests keep their key; the device ID, consent and server URL stay. An invalid key is ignored with an error log.
     * Kept in memory only: on each page, call it before track_sessions.
     * @param {string} appKey - app key of the new app, not empty and not "YOUR_APP_KEY"
     */
    function change_app_key(appKey: string): void;

    /**
     * Discard the events and requests waiting to be sent. A request already on its way is not stopped. Timed events,
     * the running view and pending user profile changes stay.
     */
    function flush_queues(): void;

    /**
     * Give every queued request the current app key, so the requests queued before change_app_key go to the new app
     */
    function replace_all_app_keys_in_queue_with_current_app_key(): void;

    /**
     * Remove the queued requests that have another app key than the current one, so the requests queued before
     * change_app_key are not sent
     */
    function remove_different_app_keys_from_queue(): void;

    /**
     * Enable web push notifications: asks for notification permission, registers the Countly service worker,
     * subscribes with the configured VAPID public key and registers the subscription with the server.
     * Call it directly from a user gesture (a click handler), not through Countly.q — Firefox and Safari
     * refuse the permission prompt otherwise. Idempotent; re-subscribes when the VAPID key changed. Called before init,
     * it gives a promise that settles once the call runs at the end of init, outside the click.
     * @param {object} [opts] - per-call overrides: push_vapid_public_key, push_service_worker_path, push_service_worker_scope, push_service_worker_registration
     * @return {Promise<{subscribed: boolean, endpoint?: string, reason?: string, error?: string}>} reason is one of "unsupported", "no_consent", "missing_vapid_key", "invalid_vapid_key", "denied", "default", "service_worker_conflict", "service_worker_redundant", "service_worker_missing", "timeout", "subscription_conflict", "disabled", "error"
     */
    function enable_push_notifications(opts?: {
      push_vapid_public_key?: string;
      push_service_worker_path?: string;
      push_service_worker_scope?: string;
      push_service_worker_registration?: ServiceWorkerRegistration | Promise<ServiceWorkerRegistration>;
    }): Promise<{ subscribed: boolean; endpoint?: string; reason?: string; error?: string }>;

    /**
     * Disable web push notifications: unsubscribes in the browser and blacklists the token on the server.
     * Remembered across page loads, so the automatic re-registration never undoes it; only another
     * enable_push_notifications call subscribes again. Not gated on consent. Called before init, it gives a promise that
     * settles once the call runs at the end of init.
     * @param {object} [opts] - per-call override: push_service_worker_scope
     * @return {Promise<{unsubscribed: boolean, reason?: string, error?: string}>}
     */
    function disable_push_notifications(opts?: {
      push_service_worker_scope?: string;
    }): Promise<{ unsubscribed: boolean; reason?: string; error?: string }>;

    /**
     * Record a push notification click as a [CLY]_push_action event. The Countly service worker relay
     * calls this for you; call it yourself only from a custom worker integration.
     * @param {string} messageId - 24 character id of the Countly message that produced the notification
     * @param {number} [buttonIndex=0] - 0 for the notification body, 1 or 2 for an action button
     */
    function record_push_action(messageId: string, buttonIndex?: number): void;

    /**
     * What the push notification listener is told about one notification.
     * type "received": the worker got the push and showed the notification; "clicked": the body
     * (buttonIndex 0) or an action button (1 or 2, with its buttonTitle and url) was clicked;
     * "closed": the notification was dismissed. payload is the whole message as the server sent it,
     * including any custom key/values. Only pages open at the time hear "received" and "closed"; a
     * click made while no page was open is recorded by the worker itself and reported to the next
     * page that loads.
     * "closed" is best effort and differs by browser and OS: dismissals mostly go unreported on
     * Windows, macOS Chrome and Firefox report Notification Center removals, Safari does not; Firefox
     * (and Safari for Notification Center clicks) also reports "closed" right after "clicked".
     * Safari shows no action buttons, and neither does desktop Firefox before version 152 (buttonIndex
     * is always 0 there; Firefox for Android always showed them).
     */
    interface PushNotificationEvent {
      type: "received" | "clicked" | "closed";
      messageId: string;
      title: string;
      message: string;
      url: string;
      buttons: { title: string; url: string }[];
      payload: Record<string, any> | null;
      buttonIndex?: number;
      buttonTitle?: string;
    }

    /**
     * Set the function told when a push notification is received, clicked or closed. The
     * [CLY]_push_action event is recorded whether or not a listener is set, and a listener that
     * throws does not affect it. Pass null to remove the listener.
     * @param {function|null} listener - called with a PushNotificationEvent
     */
    function set_push_notification_listener(listener: ((event: PushNotificationEvent) => void) | null): void;

    /**
     * Start session. Ignored with a warning while the sessions are tracked automatically: after track_sessions, with the
     * manual_session_control init option set to false, or with the server's ast
     * @param {boolean} [noHeartBeat] - true if you don't want to use internal heartbeat to manage session
     * @param {boolean} [force] - force begin session request even if session cookie is enabled
     */
    function begin_session(noHeartBeat?: boolean, force?: boolean): void;

    /**
     * Report session duration. Ignored with a warning while the sessions are tracked automatically; see begin_session.
     * Also ignored with a warning for a session begun without noHeartBeat, as the SDK then sends the session updates
     * itself
     * @param {number} sec - amount of seconds to report for current session
     */
    function session_duration(sec: number): void;

    /**
     * End current session with an end_session request and clear the stored session, so the next begin_session begins a
     * new session. Ignored with a warning while the sessions are tracked automatically; see begin_session. A device ID
     * change without merge ends the automatic session, for example on logout
     * @param {number|null} [sec] - amount of seconds to report for current session, before ending it; by default the
     * seconds since the last session update
     * @param {boolean} [force] - no longer needed, as the call always ends the session
     */
    function end_session(sec?: number | null, force?: boolean): void;

    /**
     * USING set_id INSTEAD IS RECOMMENDED
     * Change current user/device id (use set_id instead if you are not sure about the merge operation)
     * @param {string} newId - new user/device ID to use. Must be a non-empty string value. Invalid values (like null, empty string or undefined) will be rejected
     * @param {boolean} [merge] - move data from old ID to new ID on server (default: false)
     */
    function change_id(newId: string, merge?: boolean): void;

    /**
     * Reports the site's own verdict that an AI agent drives this visit, such as the label its bot manager gives. It is sent in the "_agent" metric of the following requests and, when called before init or right after it, with the start of the automatic session.
     * @param {string|null} label - the agent or its operator, such as "chatgpt-agent"; null clears it
     */
    function set_agent(label: string | null): void;

    /**
     * Changes the current device ID according to the device ID type (the preffered method)
     * @param {string} newId - new user/device ID to use. Must be a non-empty string value. Invalid values (like null, empty string or undefined) will be rejected
     */
    function set_id(newId: string): void;

    /**
     * Report custom event
     * @param {Object} event - Countly {@link Event} object
     * @param {string} event.key - name or id of the event
     * @param {number} [event.count=1] - how many times did event occur
     * @param {number} [event.sum] - sum to report with event (if any)
     * @param {number} [event.dur] - duration to report with event (if any)
     * @param {Object} [event.segmentation] - object with segments key/values
     */
    function add_event(event: {
      key: string;
      count?: number;
      sum?: number;
      dur?: number;
      segmentation?: { [key: string]: any };
    }): void;

    /**
     * Start timed event, which will fill in duration property upon ending automatically
     * This works basically as a timer and does not create an event till end_event is called
     * @param {string} key - event name that will be used as key property
     */
    function start_event(key: string): void;

    /**
     * Cancel timed event, cancels a timed event if it exists
     * @param {string} key - event name that will be canceled
     * @returns {boolean} - returns true if the event was canceled and false if no event with that key was found
     */
    function cancel_event(key: string): boolean;

    /**
     * End timed event
     * @param {string | Object} event - event key if string or Countly event same as passed to {@link Countly.add_event}
     */
    function end_event(
      event:
        | string
        | {
            key: string;
            count?: number;
            sum?: number;
            dur?: number;
            segmentation?: { [key: string]: any };
          }
    ): void;

    /**
     * Report user conversion to the server (when user signup or made a purchase, or whatever your conversion is), if there is no campaign data, user will be reported as organic
     * @param {string} [campaign_id] - id of campaign, or will use the one that is stored after campaign link click
     * @param {string} [campaign_user_id] - id of user's click on campaign, or will use the one that is stored after campaign link click
     */
    function recordDirectAttribution(
      campaign_id?: string,
      campaign_user_id?: string
    ): void;

    /**
     * Provide information about user. The details wait with the other pending user property changes and go out with
     * userData.save or the next automatic save: the heartbeat, an event, a session request, a device ID change, the
     * user property cache limit or leaving the page.
     * @param {Object} user - Countly {@link UserDetails} object
     * @param {string} [user.name] - user's full name
     * @param {string} [user.username] - user's username or nickname
     * @param {string} [user.email] - user's email address
     * @param {string} [user.organization] - user's organization or company
     * @param {string} [user.phone] - user's phone number
     * @param {string} [user.picture] - url to user's picture
     * @param {string} [user.gender] - M value for male and F value for female
     * @param {number} [user.byear] - user's birth year used to calculate current age
     * @param {Object} [user.custom] - object with custom key value properties you want to save with user
     */
    function user_details(user: {
      name?: string;
      username?: string;
      email?: string;
      organization?: string;
      phone?: string;
      picture?: string;
      gender?: string;
      byear?: number;
      custom?: { [key: string]: any };
    }): void;

    /**
     * Upload user profile picture (image) to the server.
     * @param {File|Blob} imageFile - The image file or blob to upload
     */
    function uploadUserProfilePicture(imageFile: File | Blob): void;

    namespace userData {
      /**
       * Sets user's custom property value
       * @param {string} key - name of the property to attach to user
       * @param {string|number|boolean} value - value to store under provided property
       */
      function set(key: string, value: string | number | boolean): void;

      /**
       * Unset/deletes user's custom property
       * @param {string} key - name of the property to delete
       */
      function unset(key: string): void;

      /**
       * Sets user's custom property value only if it was not set before
       * @param {string} key - name of the property to attach to user
       * @param {string|number|boolean} value - value to store under provided property
       */
      function set_once(key: string, value: string | number | boolean): void;

      /**
       * Increment value under the key of this user's custom properties by one
       * @param {string} key - name of the property to attach to user
       */
      function increment(key: string): void;

      /**
       * Increment value under the key of this user's custom properties by provided value
       * @param {string} key - name of the property to attach to user
       * @param {number} value - value by which to increment server value
       */
      function increment_by(key: string, value: number): void;

      /**
       * Multiply value under the key of this user's custom properties by provided value
       * @param {string} key - name of the property to attach to user
       * @param {number} value - value by which to multiply server value
       */
      function multiply(key: string, value: number): void;

      /**
       * Save maximal value under the key of this user's custom properties
       * @param {string} key - name of the property to attach to user
       * @param {number} value - value which to compare to server's value and store maximal value of both provided
       */
      function max(key: string, value: number): void;

      /**
       * Save minimal value under the key of this user's custom properties
       * @param {string} key - name of the property to attach to user
       * @param {number} value - value which to compare to server's value and store minimal value of both provided
       */
      function min(key: string, value: number): void;

      /**
       * Add value to array under the key of this user's custom properties. If property is not an array, it will be converted to array
       * @param {string} key - name of the property to attach to user
       * @param {string|number|boolean} value - value which to add to array
       */
      function push(key: string, value: string | number | boolean): void;

      /**
       * Add value to array under the key of this user's custom properties, storing only unique values. If property is not an array, it will be converted to array
       * @param {string} key - name of the property to attach to user
       * @param {string|number|boolean} value - value which to add to array
       */
      function push_unique(key: string, value: string | number | boolean): void;

      /**
       * Remove value from array under the key of this user's custom properties
       * @param {string} key - name of the property
       * @param {string|number|boolean} value - value which to remove from array
       */
      function pull(key: string, value: string | number | boolean): void;

      /**
       * Save changes made to user's custom properties object and the pending user_details, and send them to server in
       * one request. The SDK also saves them by itself: on its heartbeat, before an event or a session request, before a
       * device ID change, when the page is left, and once there are as many as the user property cache limit of the
       * server's behavior settings (`upcl`, default 100). The same modifier called again for a key is combined, and a
       * different change for a key with a pending one saves the pending changes first. While consent is required, the
       * user property calls need the "users" consent: without it they are ignored, and pending changes are dropped when
       * the consent is removed or a save finds it missing.
       */
      function save(): void;
    }

    /**
     * Report performance trace
     * @param {Object} trace - apm trace object
     * @param {string} trace.type - device or network
     * @param {string} trace.name - url or view of the trace
     * @param {number} trace.stz - start timestamp
     * @param {number} trace.etz - end timestamp
     * @param {Object} trace.apm_metrics - key/value metrics like duration, to report with trace where value is number
     * @param {Object} [trace.apm_attr] - object profiling attributes (not yet supported)
     */
    function report_trace(trace: {
      type: string;
      name: string;
      stz: number;
      etz: number;
      apm_metrics: { [key: string]: number };
      apm_attr?: { [key: string]: any };
    }): void;

    /**
     * Automatically track JavaScript errors that happen on the website and report them to the server.
     * While the server's behavior settings contain `acr`, they turn this on or off over this call: on, uncaught errors are
     * reported also without the call; off, this call is ignored with a warning.
     * @param {Object} [segments] - additional key-value pairs you want to provide with error report, like versions of libraries used, etc.
     */
    function track_errors(segments?: Object): void;

    /**
     * Log an exception that you caught through try and catch block and handled yourself and just want to report it to server
     * @param {*} err - error exception object provided in catch block, or any other value thrown
     * @param {Object} [segments] - additional key-value pairs you want to provide with error report, like versions of libraries used, etc.
     */
    function log_error(err: unknown, segments?: Object): void;

    /**
     * Record and report error, this is were tracked errors are modified and send to the request queue
     * @param {*} err - Error object, or any other value thrown
     * @param {Boolean} [nonfatal] - nonfatal if true, fatal if false or not given
     * @param {Object} [segments] - custom crash segments
     */
    function recordError(err: unknown, nonfatal?: boolean, segments?: Object): void;

    /**
     * Add new line in the log of breadcrumbs of what user did, will be included together with error report
     * @param {string} record - any text describing what user did
     */
    function add_log(record: string): void;

    /**
     * Removes the breadcrumbs recorded so far, so that the next error report starts with an empty trail, for example after
     * a logout. Does nothing when there are no breadcrumbs.
     */
    function clear_crash_breadcrumbs(): void;

    /**
     * Fetch all remote config values from the server
     * @param {Function} [callback] - Callback to notify with first param error and second param remote config object
     */
    function fetch_remote_config(callback?: (error: any, config: any) => void): void;
    /**
     * Fetch remote config from the server
     * @param {string[]} [keys] - Array of keys to fetch, if not provided will fetch all keys
     * @param {Function} [callback] - Callback to notify with first param error and second param remote config object
     */
    function fetch_remote_config(keys: string[] | null | undefined, callback?: (error: any, config: any) => void): void;
    /**
     * Fetch remote config from the server
     * @param {string[]} [keys] - Array of keys to fetch, if not provided will fetch all keys
     * @param {string[]} [omit_keys] - Array of keys to omit, if provided will fetch all keys except provided ones
     * @param {Function} [callback] - Callback to notify with first param error and second param remote config object
     */
    function fetch_remote_config(keys: string[] | null | undefined, omit_keys: string[] | null | undefined, callback?: (error: any, config: any) => void): void;

    /**
     * AB testing key provider, opts the user in for the selected keys
     * @param {string[]} keys - Array of keys opt in FOR; a call without keys is ignored with a warning
     */
    function enrollUserToAb(keys: string[]): void;

    /**
     * Gets the remote config object (all key/value pairs) from the storage
     * @returns {Object|undefined} remote configs; undefined before init
     */
    function get_remote_config(): Record<string, unknown> | undefined;
    /**
     * Gets the value of a remote config key from the storage
     * @param {string} key - the remote config key
     * @returns {*} the value, or undefined when the key has none and before init
     */
    function get_remote_config(key: string): unknown;

    /**
     * Track user sessions automatically, including time user spent on your website. With the manual_session_control init
     * option set to false, the SDK does this from init without the call.
     * While the server's behavior settings contain `ast`, they turn automatic session tracking on or off over this call:
     * on, sessions are tracked also without the call; off, the automatic session ends, this call is ignored with a
     * warning, and sessions follow begin_session and end_session.
     */
    function track_sessions(): void;

    /**
     * Track page views user visits
     * @param {string} [page] - optional name of the page, by default uses current url path
     * @param {Array<string|RegExp>} [ignoreList] - optional array of strings or regexps to test for the url/view name to ignore and not report
     * @param {object} [viewSegments] - optional key value object with segments to report with the view
     */
    function track_pageview(page?: string | null, ignoreList?: (string | RegExp)[] | null, viewSegments?: object | null): void;
    /**
     * Track a view of the current url path, unless the ignore list matches it
     * @param {Array<string|RegExp>} ignoreList - array of strings or regexps to test for the url/view name to ignore and not report
     */
    function track_pageview(ignoreList: (string | RegExp)[]): void;

    /**
     * Track page views user visits. Alias of {@link track_pageview} method for compatibility with NodeJS SDK
     * @param {string} [page] - optional name of the page, by default uses current url path
     * @param {Array<string|RegExp>} [ignoreList] - optional array of strings or regexps to test for the url/view name to ignore and not report
     * @param {object} [segments] - optional view segments to track with the view
     */
    function track_view(page?: string | null, ignoreList?: (string | RegExp)[] | null, segments?: object | null): void;
    /**
     * Track a view of the current url path, unless the ignore list matches it. Alias of {@link track_pageview}
     * @param {Array<string|RegExp>} ignoreList - array of strings or regexps to test for the url/view name to ignore and not report
     */
    function track_view(ignoreList: (string | RegExp)[]): void;

    /**
     * Track all clicks on this page. A second call for the same parent adds its options and records no click twice.
     * @param {EventTarget} [parent] - DOM object whose children to track, by default it is the document
     * @param {Object} [options] - frustration clicks to record too, each one off by default. Clicks inside an element with the cly_frustration_ignore class are never one
     * @param {boolean} [options.rage] - record a rage click: 4 clicks in a row within 1 second and 30 pixels
     * @param {boolean} [options.dead] - record a dead click: a click on a link or a button after which the page does not respond for 2 seconds. It is a hint and not a proof. The SDK can not see a sound, text copied to the clipboard, a response in an embedded page or one the browser itself shows, such as a date picker, so give such a control the class. On a page that changes all the time it finds none, and while a canvas is in view it checks no click
     * @param {boolean} [options.error] - record an error click: a click that an uncaught error or an unhandled promise rejection follows within 2 seconds. An error that a framework handles itself, as Angular and Vue do, is not seen, and most browsers do not tell a page about an error in a script from another domain
     */
    function track_clicks(parent?: EventTarget | null, options?: { rage?: boolean; dead?: boolean; error?: boolean } | null): void;

    /**
     * Track all scrolls on this page
     * @param {EventTarget} [parent] - DOM object to listen to scrolls on, by default it is the window
     */
    function track_scrolls(parent?: EventTarget | null): void;

    /**
     * Generate custom event for all links that were clicked on this page
     * @param {EventTarget} [parent] - DOM object whose children to track, by default it is the document
     */
    function track_links(parent?: EventTarget | null): void;

    /**
     * Generate custom event for all forms that were submitted on this page
     * @param {Document|Element} [parent] - DOM object whose children to track, by default it is the document
     * @param {boolean} [trackHidden] - provide true to also track hidden inputs, default false
     */
    function track_forms(parent?: Document | Element | null, trackHidden?: boolean): void;

    /**
     * Collect possible user data from submitted forms. Add cly_user_ignore class to ignore inputs in forms or cly_user_{key} to collect data from this input as specified key, as cly_user_username to save collected value from this input as username property. If no class is provided, Countly SDK will try to determine type of information automatically.
     * @param {Document|Element} [parent] - DOM object whose children to track, by default it is the document
     * @param {boolean} [useCustom=false] - submit collected data as custom user properties, by default collects as main user properties
     */
    function collect_from_forms(parent?: Document | Element | null, useCustom?: boolean): void;

    /**
     * Collect information about user from Facebook, if your website integrates Facebook SDK. Call this method after Facebook SDK is loaded and user is authenticated.
     * @param {Object} [custom] - Custom keys to collect from Facebook, key will be used to store as key in custom user properties and value as key in Facebook graph object. For example, {"tz":"timezone"} will collect Facebook's timezone property, if it is available and store it in custom user's property under "tz" key. If you want to get value from some sub-object properties, then use dot as delimiter, for example, {"location":"location.name"} will collect data from Facebook's {"location":{"name":"MyLocation"}} object and store it in user's custom property "location" key.
     */
    function collect_from_facebook(custom?: { [key: string]: string }): void;

    /**
     * Report information about survey, NPS, or rating widget answers/results
     * @param {Object} CountlyFeedbackWidget - it is the widget object retrieved from get_available_feedback_widgets
     * @param {Object} CountlyWidgetData - it is the widget data object retrieved from getFeedbackWidgetData
     * @param {Object|null} widgetResult - it is the widget results that need to be reported, different for all widgets, if provided as null it means the widget was closed
     * widgetResult For NPS
     * Should include rating and comment from the NPS. Example:
     * widgetResult = {rating: 3, comment: "comment"}
     *
     * widgetResult For Survey
     * Should include questions ids and their answers as key/value pairs. Keys should be formed as “answ-”+[question.id]. Example:
     * widgetResult = {
     *   "answ-1602694029-0": "Some text field long answer", //for text fields
     *   "answ-1602694029-1": 7, //for rating
     *   "answ-1602694029-2": "ch1602694029-0", //There is a question with choices like multi or radio. It is a choice key.
     *   "answ-1602694029-3": "ch1602694030-0,ch1602694030-1" //In case 2 selected
     *   }
     *
     * widgetResult For Rating Widget
     * Should include rating, email, comment and contact consent information. Example:
     * widgetResult = {
     *   rating: 2,
     *   email: "email@mail.com",
     *   contactMe: true,
     *   comment: "comment"
     *   }
     */
    function reportFeedbackWidgetManually(
      CountlyFeedbackWidget: { _id: string; type: string },
      CountlyWidgetData: object,
      widgetResult:
        | { rating: number; comment?: string }
        | { [key: string]: string | number }
        | {
            rating: number;
            email?: string;
            contactMe?: boolean;
            comment?: string;
          }
        | null
    ): void;

    /**
     * Report a rating widget result, given by the user in your own interface
     * @param {Object} ratingWidget - object with rating widget properties
     * @param {string} ratingWidget.widget_id - id of the widget in the dashboard
     * @param {boolean} [ratingWidget.contactMe] - did user give consent to contact him
     * @param {string} [ratingWidget.platform] - user's platform
     * @param {string} [ratingWidget.app_version] - app's app version (will be filled if not provided)
     * @param {number} ratingWidget.rating - user's rating from 1 to 5
     * @param {string} [ratingWidget.email] - user's email
     * @param {string} [ratingWidget.comment] - user's comment
     */
    function recordRatingWidgetWithID(ratingWidget: {
      widget_id: string;
      rating: number;
      contactMe?: boolean;
      platform?: string;
      app_version?: string;
      email?: string;
      comment?: string;
    }): void;

    /**
     * Feedback interface with convenience methods for feedback widgets:
     * - showNPS([nameIDorTag]) - shows an NPS widget by name, id, or tag, or the first NPS widget if not provided
     * - showSurvey([nameIDorTag]) - shows a Survey widget by name, id, or tag, or the first Survey widget if not provided
     * - showRating([nameIDorTag]) - shows a Rating widget by name, id, or tag, or the first Rating widget if not provided
     */
    const feedback: Feedback;
    interface Feedback {
      /**
       * Displays the first available NPS widget or the one with the provided name, id, or tag.
       * @param nameIDorTag - Optional name, id, or tag of the NPS widget to display.
       */
      showNPS(nameIDorTag?: string): void;

      /**
       * Displays the first available Survey widget or the one with the provided name, id, or tag.
       * @param nameIDorTag - Optional name, id, or tag of the Survey widget to display.
       */
      showSurvey(nameIDorTag?: string): void;

      /**
       * Displays the first available Rating widget or the one with the provided name, id, or tag.
       * @param nameIDorTag - Optional name, id, or tag of the Rating widget to display.
       */
      showRating(nameIDorTag?: string): void;
    }

    /**
     * Content interface with convenience methods for content zones:
     * - enterContentZone(contentFilterCallback) - enters a content zone
     * - refreshContentZone() - refreshes the content zone
     * - exitContentZone() - exits a content zone
     * - setGlobalContentSegmentation(segmentation) - sets the segmentation recorded with every content and feedback widget event
     * - setTheme(theme) - sets the theme content and feedback widgets are shown in
     */
    const content: Content;
    interface Content {
      /**
       * Enters content zone and checks and displays available content regularly
       * @param {Function} [contentFilterCallback] - Optional callback function to filter content based on URL parameters. Should return true to display content, false to ignore.
       */
      enterContentZone(contentFilterCallback?: (contentURLParams: object) => boolean): void;
      /**
       * Refreshes content zone
       */
      refreshContentZone(): void;
      /**
       * Exits content zone
       */
      exitContentZone(): void;
      /**
       * Sets the segmentation recorded with every content and feedback widget event and given to the feedback widgets
       * the SDK opens, in place of the one set before. An event's own keys win over it. Keys the server reads on these
       * events, such as "rating", "closed", "campaign_id" or keys starting with "answ", are left out, as are values
       * other than strings, numbers, booleans and lists of those. It stays when the device ID changes.
       * @param {Object|null} segmentation - the segmentation; null or an empty object clears it
       */
      setGlobalContentSegmentation(segmentation: { [key: string]: string | number | boolean | Array<string | number | boolean> } | null): void;
      /**
       * Sets the theme content and feedback widgets are shown in. By default they follow the page: the color-scheme
       * it declares in its CSS or its color-scheme meta tag when it names only one, otherwise the browser's light or
       * dark setting. Content already on the screen keeps the theme it opened with.
       * @param {"dark"|"light"|false|null} theme - the theme, false to tell them no theme at all, or null to follow the page again
       */
      setTheme(theme: "dark" | "light" | false | null): void;
    }

    /**
     * Remote config and A/B testing tools:
     * - exitABTestsForKeys(keys) - removes the user from the A/B tests of the keys, or from every A/B test without keys
     * - registerDownloadCallback(callback) / removeDownloadCallback(callback) - callbacks for every remote config download
     * - clearAll() - deletes the stored remote config values
     * - testingDownloadVariantInformation, testingDownloadExperimentInformation, testingEnrollIntoVariant,
     *   testingGetAllVariants, testingGetVariantsForKey, testingGetAllExperimentInfo - A/B testing helpers for testing
     */
    const remoteConfig: RemoteConfig;
    /** The result an A/B testing call or a remote config download gives its callback */
    type ABTestingResult = "Success" | "NetworkIssue" | "Error";
    /** A remote config value, as the download callbacks get it */
    interface RCData {
      value: unknown;
      /** Whether the value was downloaded for the current user */
      isCurrentUsersData: boolean;
    }
    /**
     * A callback registered with registerDownloadCallback: the result, the error message or null, whether the download
     * replaced all values, and the values the download returned
     */
    type RCDownloadCallback = (requestResult: ABTestingResult, error: string | null, fullValueUpdate: boolean, downloadedValues: { [key: string]: RCData }) => void;
    /** A running A/B test, as testingDownloadExperimentInformation downloads it */
    interface ExperimentInformation {
      experimentID: string;
      experimentName: string;
      experimentDescription: string;
      /** The user's variant, or null when the user is not enrolled */
      currentVariant: string | null;
      /** The remote config values each variant sets, by variant name */
      variants: { [variant: string]: { [key: string]: unknown } };
    }
    interface RemoteConfig {
      /**
       * Removes the user from the A/B tests of the given keys, or from every A/B test without keys or with an empty
       * list. Keys that are not non-empty strings are left out with a warning; when keys are given but none is valid,
       * the call is ignored with a warning. The request goes through the request queue. Needs the remote-config
       * consent; omitted while the device ID is temporary.
       * @param {string[]} [keys] - the remote config keys of the tests to leave
       */
      exitABTestsForKeys(keys?: string[]): void;
      /**
       * Adds a callback that runs after every remote config download, with the result, the error message or null,
       * whether the download replaced all values, and the values the download returned
       * @param {Function} callback - called with (requestResult, error, fullValueUpdate, downloadedValues)
       */
      registerDownloadCallback(callback: RCDownloadCallback): void;
      /**
       * Removes a callback added with registerDownloadCallback
       * @param {Function} callback - the callback to remove
       */
      removeDownloadCallback(callback: RCDownloadCallback): void;
      /**
       * Deletes all stored remote config values
       */
      clearAll(): void;
      /**
       * Downloads the variants of all running A/B tests, which replace the stored ones. Sent right away.
       * @param {Function} [callback] - called with the result and an error message, or null
       */
      testingDownloadVariantInformation(callback?: (result: ABTestingResult, error: string | null) => void): void;
      /**
       * Downloads information about all running A/B tests, including the user's variant in each. Sent right away.
       * @param {Function} [callback] - called with the result and an error message, or null
       */
      testingDownloadExperimentInformation(callback?: (result: ABTestingResult, error: string | null) => void): void;
      /**
       * Puts the user into a variant of the A/B test of a key, for testing. Sent right away. On success the stored
       * remote config values are deleted, as they no longer match the variant, and downloaded again when the
       * remote_config init option downloads them by itself.
       * @param {string} key - the remote config key of the test
       * @param {string} variant - the variant name
       * @param {Function} [callback] - called with the result and an error message, or null
       */
      testingEnrollIntoVariant(key: string, variant: string, callback?: (result: ABTestingResult, error: string | null) => void): void;
      /**
       * The downloaded variant names, by remote config key; undefined before init
       */
      testingGetAllVariants(): { [key: string]: string[] } | undefined;
      /**
       * The downloaded variant names of one remote config key, or null when none were downloaded for it
       * @param {string} key - the remote config key
       */
      testingGetVariantsForKey(key: string): string[] | null;
      /**
       * The downloaded experiment information, by experiment ID; undefined before init
       */
      testingGetAllExperimentInfo(): { [experimentID: string]: ExperimentInformation } | undefined;
    }
    /**
     * This function retrieves all associated widget information (IDs, type, name etc in an array/list of objects) of your app
     * @param {Function} callback - Callback function with two parameters, 1st for returned list (null on an error), 2nd for error
     * @returns {void}
     */
    function get_available_feedback_widgets(
      callback: (
        widgets: Array<{ _id: string; type: string; name: string }> | null,
        error: Error | null
      ) => void
    ): void;

    /**
     * Get feedback (nps, survey or rating) widget data, like questions, message etc.
     * @param {Object} CountlyFeedbackWidget - Widget object, retrieved from 'get_available_feedback_widgets'
     * @param {string} CountlyFeedbackWidget._id - The unique identifier of the widget
     * @param {string} CountlyFeedbackWidget.type - The type of the widget (nps, survey, rating)
     * @param {string} [CountlyFeedbackWidget.name] - The name of the widget
     * @param {Function} callback - Callback function with two parameters, 1st for returned widget data (null on an error), 2nd for error
     * @returns {void}
     */
    function getFeedbackWidgetData(
      CountlyFeedbackWidget: { _id: string; type: string; name?: string },
      callback: (widgetData: { [key: string]: any } | null, error: Error | null) => void
    ): void;

    /**
     * Present the feedback widget in webview
     * @param {Object} presentableFeedback - Current presentable feedback
     * @param {string|null} [id] - DOM id to append the feedback widget (optional, in case not used pass undefined or null)
     * @param {string|null} [className] - Class name to append the feedback widget (optional, in case not used pass undefined or null)
     * @param {Object} [feedbackWidgetSegmentation] - Segmentation object to be passed to the feedback widget, which the global content segmentation is added behind (optional)
     */
    function present_feedback_widget(
      presentableFeedback: object,
      id?: string | null,
      className?: string | null,
      feedbackWidgetSegmentation?: object | null
    ): void;

    /**
     * Gives the view name, "web_worker" in a web worker. To use your own, set it before init or give the getViewName init
     * option: init takes the function once.
     * @return {string} view name
     */
    function getViewName(): string;

    /**
     * Gives the view url, "web_worker" in a web worker. To use your own, set it before init or give the getViewUrl init
     * option: init takes the function once.
     * @return {string} view url
     */
    function getViewUrl(): string;

    /**
     * Gives the search query, undefined in a web worker. To use your own, set it before init or give the getSearchQuery
     * init option: init takes the function once.
     * @return {string|undefined} search query
     */
    function getSearchQuery(): string | undefined;
  }

  export default Countly;
}

interface Window {
  Countly: any;
}
