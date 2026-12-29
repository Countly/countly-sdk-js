// Calls that the TypeScript definitions must accept, as plain lines, and calls they must refuse, each under a line
// with a ts-expect-error directive that says why. public-api.test.mjs compiles this file with --strict; it never runs.
import Countly from "countly-sdk-web";
import CountlyLoader from "../../types/loader";

const base = { app_key: "abc", url: "https://example.invalid" };

// init gives the instance of its app key; the options can come from Countly.app_key and Countly.url instead
const second = Countly.init({ app_key: "second", url: "https://example.invalid" });
second?.add_event({ key: "second_app" });
second?.userData.set("signed_in", true);
Countly.init();
const instances: { [appKey: string]: Countly.CountlyInstance } | undefined = Countly.i;
const featureNames: string[] = Countly.features;
Countly.loadAPMScriptsAsync = true;
Countly.init({ ...base, onload: [function (instance) { instance.track_sessions(); }] });

// init option values the SDK takes
Countly.init({ ...base, device_id: 12345 });
Countly.init({ ...base, device_id: null });
Countly.init({ ...base, metrics: { _density: 2 } });
Countly.init({ ...base, utm: { source: true, partner: true } });
Countly.init({ ...base, getSearchQuery: () => undefined });
Countly.init({ ...base, content_theme: false });
Countly.init({ ...base, behavior_settings: { c: { tracking: false } } });
Countly.init({ ...base, recording: { enabled: true, masking_level: "partial", shown_part: "end", masked_screens: [{ screen: "/account/*", level: "strict" }], blocked_screens: ["/pin"] } });
// @ts-expect-error a masking level the recorder does not know hides every text
Countly.init({ ...base, recording: { masking_level: "none" } });
// @ts-expect-error on a screen this level would hide nothing more
Countly.init({ ...base, recording: { masked_screens: [{ screen: "/account/*", level: "inputs" }] } });
Countly.init({ ...base, deserialize: (stored) => (typeof stored === "string" ? JSON.parse(stored) : stored) });
// @ts-expect-error the SDK reads behavior settings only under c, so this one would be ignored
Countly.init({ ...base, behavior_settings: { tracking: false } });
// @ts-expect-error deserialize also gets null for a key with nothing stored
Countly.init({ ...base, deserialize: (text: string) => JSON.parse(text) });

// optional arguments
Countly.begin_session();
Countly.end_session();
Countly.end_session(null, true);
Countly.fetch_remote_config((error, config) => { });
Countly.fetch_remote_config(["a"], (error, config) => { });
Countly.fetch_remote_config(null, ["a"], (error, config) => { });
Countly.track_pageview(undefined, [/^\/admin/]);
Countly.track_pageview(["/admin"]);
Countly.track_view(null, null, { a: 1 });
Countly.present_feedback_widget({ _id: "w", type: "nps" }, null, null, { a: 1 });
// @ts-expect-error enrollUserToAb does nothing without keys
Countly.enrollUserToAb();
// @ts-expect-error a selector text is not an element, the SDK would throw
Countly.track_clicks("#main");
Countly.track_clicks(document.body);
Countly.track_clicks(null, { rage: true, dead: true, error: true });
// @ts-expect-error each kind of frustration click is on or off, its rule has no settings
Countly.track_clicks(null, { rage: 4 });
Countly.track_forms(document);

// values the SDK records
Countly.userData.set("signed_in", true);
Countly.userData.set_once("first_visit", false);
Countly.userData.push("flags", true);
Countly.userData.push_unique("flags", false);
Countly.userData.pull("flags", true);
try {
    JSON.parse("{");
}
catch (err) {
    Countly.log_error(err);
    Countly.recordError(err);
    Countly.recordError("a text", true);
}
Countly.report_trace({ type: "device", name: "home", stz: 1, etz: 2, apm_metrics: { duration: 1 } });
// @ts-expect-error a trace without apm_metrics is dropped
Countly.report_trace({ type: "device", name: "home", stz: 1, etz: 2, app_metrics: { duration: 1 } });

Countly.recordMetrics();
Countly.recordMetrics({ _locale: "de", _density: 2 });
// @ts-expect-error a metric is a text or a number
Countly.recordMetrics({ _store: { own: "shop" } });

// values that are missing before init, or in some states
if (Countly.get_remote_config("flag") === true) { }
// @ts-expect-error get_device_id gives undefined before init and for a visitor the SDK does not record
const deviceId: string = Countly.get_device_id();
// @ts-expect-error get_device_id_type gives undefined before init and -1 for an unknown type
const deviceIdType: Countly.DeviceIdType = Countly.get_device_id_type();
// @ts-expect-error get_remote_config gives undefined before init
const remoteConfigs: object = Countly.get_remote_config();
// @ts-expect-error getSearchQuery gives undefined in a web worker
const searchQuery: string = Countly.getSearchQuery();
// @ts-expect-error testingGetAllVariants gives undefined before init
const variants: { [key: string]: string[] } = Countly.remoteConfig.testingGetAllVariants();

// feedback widget callbacks get null on an error
Countly.get_available_feedback_widgets((widgets, error) => { if (widgets) { widgets.forEach((widget) => widget._id); } });
Countly.getFeedbackWidgetData({ _id: "w", type: "nps" }, (data, error) => { if (data) { data.questions; } });
// @ts-expect-error the list is null on an error
Countly.get_available_feedback_widgets((widgets) => widgets.forEach((widget) => widget._id));

// the loader before the SDK has loaded
CountlyLoader.add_event({ key: "early" });
const loaderInit: void = CountlyLoader.init(base);
// @ts-expect-error DeviceIdType arrives with the SDK
const temporaryType = CountlyLoader.DeviceIdType.TEMPORARY_ID;
