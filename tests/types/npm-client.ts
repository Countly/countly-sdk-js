// Compile-only fixture for the types of the npm client (src/entries/client-types.d.ts). `npm run type-check` compiles
// this file; a wrong call that is no longer refused, or a right one that is, fails the check.
import {
  createClient, sessions, events, views, users, crashes, remoteConfig, webPush, spaViews, connectionTest, metrics, DeviceIdType,
  type CountlyClient, type CountlyConfig, type CountlyPlugin, type Segmentation,
} from '../../src/entries/browser.js';
import { createClient as createEdgeClient, events as edgeEvents } from '../../src/entries/edge.js';

const config: CountlyConfig = {
  manualSessionControl: true, manualSessionControlHybridMode: true, disableGradualRequestCleaner: true, sdkName: 'wrapper', sdkVersion: '1.0.0',
  appKey: 'APP_KEY', url: 'https://try.count.ly', requireConsent: true, consent: ['sessions', 'events'], storage: 'cookie',
  remoteConfigGlobalCallback: (result, error, fullUpdate, values) => { const color: any = values.color?.value; void [result, error, fullUpdate, color]; },
  crashFilter: (crash) => crash.stackTrace.includes('extension://'),
};
const client = createClient(config)
  .use(sessions({ inactivityMin: 10 })).use(events()).use(views()).use(users()).use(crashes()).use(metrics())
  .use(remoteConfig()).use(webPush()).use(spaViews()).use(connectionTest());

client.sessions.begin({ force: true });
client.events.track({ key: 'purchase', count: 1, sum: 9.99, segmentation: { plan: 'pro', tags: ['a', 'b'] } });
client.users.set({ name: 'Jane', custom: { tier: 'gold' } });
client.remoteConfig.fetch({ keys: ['color'] });
client['remote-config'].fetch({});
void client.webPush.enable();
client.giveConsent(['views', 'crashes']);
client.giveAllConsents();
const given: boolean = client.getConsent('views');
const features: string[] = client.getConsent();
const id: string = client.deviceId;
const isGenerated: boolean = client.deviceIdType === DeviceIdType.SDK_GENERATED;
void [given, features, id, isGenerated];
void client.ready.then(() => client.flush());

// @ts-expect-error the server address is missing
createClient({ appKey: 'APP_KEY' });
// @ts-expect-error a name that is no option
createClient({ appKey: 'APP_KEY', url: 'https://try.count.ly', app_key: 'x' });
// @ts-expect-error a name that is no feature
createClient({ appKey: 'APP_KEY', url: 'https://try.count.ly', consent: ['session'] });
// @ts-expect-error an event key is text
client.events.track({ key: 5 });
// @ts-expect-error a function that the plugin does not have
client.events.nope();
// @ts-expect-error a plugin that the client does not use
client.content.enterContentZone();
// @ts-expect-error an option of the wrong type
sessions({ inactivityMin: 'ten' });
// @ts-expect-error functions with an underscore are for the SDK itself
client.sessions._startAutomatic();

/** A plugin of the site, and a function that takes any client with events. */
const pings: CountlyPlugin<'pings', { ping(): number }> = { name: 'pings', install: () => ({ ping: () => 1 }) };
const count: number = client.use(pings).pings.ping();
function record(from: CountlyClient<{ events: { track(event: { key: string }): void } }>, segmentation: Segmentation) { from.events.track({ key: 'x' }); void segmentation; }
record(client, { a: [1, 2] });
void count;

const edge = createEdgeClient({ appKey: 'APP_KEY', url: 'https://try.count.ly' }).use(edgeEvents());
edge.events.track({ key: 'request' });
// @ts-expect-error the edge entry has no sessions
void import('../../src/entries/edge.js').then((entry) => entry.sessions());

export {};
