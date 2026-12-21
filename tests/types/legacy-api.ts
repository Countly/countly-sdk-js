// Compile-only fixture for the hand-written legacy declarations
// (src/legacy/countly-legacy.d.ts). `npm run type-check` compiles this file;
// a signature drift in the declarations fails the check.
import Countly from '../../src/legacy/countly-legacy';

Countly.init({ app_key: 'APP_KEY', url: 'https://try.count.ly', debug: false });
Countly.q.push(['track_sessions']);
Countly.q.push(['track_pageview']);
Countly.q.push(function () { /* function items are legal queue entries */ });

Countly.add_event({ key: 'purchase', count: 1, sum: 9.99, segmentation: { plan: 'pro' } });
Countly.start_event('checkout');
Countly.track_pageview('/home', ['^/admin'], { source: 'test' });
Countly.user_details({ name: 'Jane', custom: { tier: 'gold' } });
Countly.userData.set('plan', 'pro');
Countly.userData.set('signed_in', true);
Countly.userData.set_once('first_visit', false);
Countly.userData.push('flags', true);
Countly.userData.push_unique('flags', false);
Countly.userData.pull('flags', true);
// @ts-expect-error a custom property value is a string, number or boolean
Countly.userData.set('profile', { tier: 'gold' });
Countly.userData.increment('visits');
Countly.userData.save();
Countly.add_consent(['sessions', 'events']);
Countly.remove_consent('events');
Countly.begin_session(false, true);
Countly.end_session(10, true);
Countly.change_id('new-id', true);
Countly.log_error(new Error('handled'), { area: 'types' });
Countly.fetch_remote_config(['key'], [], (error: unknown, config: unknown) => { void error; void config; });
Countly.opt_out();
Countly.opt_in();

const deviceId: string = Countly.get_device_id();
const deviceIdType: Countly.DeviceIdType = Countly.get_device_id_type();
const viewName: string = Countly.getViewName();
void deviceId; void deviceIdType; void viewName;

// @ts-expect-error the event must be an object
Countly.add_event('purchase');
// @ts-expect-error consent takes a feature name or a list of them
Countly.add_consent(42);

const fromWindow: typeof Countly = window.Countly;
void fromWindow;

export {};

Countly.init();
Countly.init({
  app_key: 'APP_KEY',
  url: 'https://try.count.ly',
  log_listener: (message: string, level: 'error' | 'warning' | 'info' | 'debug' | 'verbose') => { void message; void level; },
  require_consent: true,
  consents: ['sessions', 'events'],
  give_all_consents: false,
  enable_request_compression: true,
  disable_auto_content_triggers: false,
  enable_automatic_view_tracking: true,
  automatic_view_tracking_mode: 'hash',
  automatic_view_tracking_exclusions: ['^/admin', /secret$/],
  storage: 'localstorage',
});
// @ts-expect-error a misspelled option does not compile
Countly.init({ app_key: 'APP_KEY', url: 'https://try.count.ly', debgu: true });
// @ts-expect-error a value of the wrong type does not compile
Countly.init({ app_key: 'APP_KEY', url: 'https://try.count.ly', automatic_view_tracking_mode: 'router' });
Countly.change_id('new-id');
Countly.change_server_url('https://other.count.ly');
Countly.change_app_key('OTHER_APP_KEY');
Countly.flush_queues();
Countly.replace_all_app_keys_in_queue_with_current_app_key();
Countly.remove_different_app_keys_from_queue();

const anyConsent: boolean = Countly.check_any_consent();
void anyConsent;
Countly.recordRatingWidgetWithID({ widget_id: 'WIDGET_ID', rating: 4, comment: 'Good', email: 'you@example.com', contactMe: true });
// @ts-expect-error a rating widget report needs the widget ID
Countly.recordRatingWidgetWithID({ rating: 4 });

Countly.set_consent(['events', 'views'], true);
// @ts-expect-error the consent value is true or false
Countly.set_consent('events', 'yes');
Countly.add_all_consents();
Countly.remove_all_consents();
Countly.check_all_consents();
Countly.set_location('DE', 'Berlin', '52.52,13.40', null);
Countly.disable_location_tracking();
Countly.add_custom_network_request_headers({ 'X-Token': 'rotated' });
Countly.clear_crash_breadcrumbs();
Countly.remoteConfig.exitABTestsForKeys(['color']);
const onDownload = (result: 'Success' | 'NetworkIssue' | 'Error', error: string | null, fullValueUpdate: boolean, values: { [key: string]: { value: unknown; isCurrentUsersData: boolean } }) => {
  void result; void error; void fullValueUpdate; void values;
};
Countly.remoteConfig.registerDownloadCallback(onDownload);
Countly.remoteConfig.removeDownloadCallback(onDownload);
Countly.remoteConfig.clearAll();
Countly.remoteConfig.testingDownloadVariantInformation((result, error) => { void result; void error; });
Countly.remoteConfig.testingDownloadExperimentInformation();
Countly.remoteConfig.testingEnrollIntoVariant('color', 'blue', (result) => { void result; });
const variants: string[] | null = Countly.remoteConfig.testingGetVariantsForKey('color');
void variants;
const experiment = Countly.remoteConfig.testingGetAllExperimentInfo()?.['exp1'];
const variantOfUser: string | null | undefined = experiment?.currentVariant;
void variantOfUser;

Countly.init({
  app_key: 'APP_KEY',
  url: 'https://try.count.ly',
  location: '52.52001,13.40495',
  user_properties: { name: 'Ada', plan: 'pro' },
  manual_session_control: false,
  request_timeout_duration: 10,
  request_drop_age_hours: 24,
  max_value_size_picture: 2048,
});
