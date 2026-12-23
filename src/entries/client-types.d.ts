/** The features a visitor can give consent for; `ConsentFeature` has them as constants. */
export type ConsentFeatureName =
  | 'sessions' | 'events' | 'views' | 'users' | 'crashes' | 'location' | 'star-rating' | 'apm' | 'feedback'
  | 'remote-config' | 'attribution' | 'metrics' | 'clicks' | 'scrolls' | 'forms' | 'content' | 'push';

export type DeviceIdTypeName = 'developer-supplied' | 'sdk-generated' | 'temporary-id' | 'url-provided';
export type LogLevelName = 'error' | 'warn' | 'info' | 'debug' | 'verbose';

/** A value of the segmentation of events, views and crashes. */
export type SegmentationValue = string | number | boolean | Array<string | number | boolean>;
export type Segmentation = Record<string, SegmentationValue>;

/** A storage object of the page, as localStorage has it. */
export interface StorageObject {
  getItem(key: string): any;
  setItem(key: string, value: any): any;
  removeItem(key: string): any;
}

/** The options of `createClient`. Only `appKey` and `url` are required. */
export interface CountlyConfig {
  /** The key of the app, from Management > Applications. */
  appKey: string;
  /** The address of the Countly server, or a path of the site behind which the server is. */
  url: string;

  /** The ID of a visitor the site knows. Without it the SDK makes one. */
  deviceId?: string;
  /** Start with a new or the given device ID and forget the stored one. */
  clearStoredID?: boolean;
  /** Start in offline mode: record everything and send nothing until `disableOfflineMode`. */
  offlineMode?: boolean;
  /** The version of the site or app. */
  appVersion?: string;
  /** Values that replace the device details the SDK finds, by their request names, for example `_os`. */
  metricOverride?: Record<string, string>;

  /** Record nothing until consent is given with `giveConsent`. */
  requireConsent?: boolean;
  /** The features that have consent from the start, while consent is required. */
  consent?: ConsentFeatureName[];
  /** Give every feature consent from the start, while consent is required. */
  giveAllConsents?: boolean;
  /** Until the visitor accepts or refuses, record in memory and send nothing; consent is then given or removed for all features at once. */
  enableTempConsentMode?: boolean;

  /** Where the SDK keeps its data: `localStorage` with cookies as a fallback, one of both, nowhere, or an object of the site. */
  storage?: 'default' | 'localstorage' | 'cookie' | 'none' | StorageObject | import('../core/types.js').Storage;
  /** Keeps the data of several setups with the same app key apart. */
  namespace?: string;
  /** Take over what the classic SDK stored: pass the `migrateLegacyData` function of this package. */
  migrateLegacyData?: (options: any) => void;

  /** Start sessions with `client.sessions.begin()` only. By default they are tracked automatically in a browser. */
  manualSessionControl?: boolean;
  /** With `manualSessionControl`: the site begins and ends the sessions, and the SDK sends their updates. */
  manualSessionControlHybridMode?: boolean;
  /** Seconds between two updates of a running session, 60 by default. */
  sessionUpdateSeconds?: number;

  /** Print the log to the console. */
  enableConsoleLogging?: boolean;
  /** The lowest level that is logged, `debug` by default. */
  logLevel?: LogLevelName;
  /** Receives every line of the log. */
  logger?: (message: string, level: LogLevelName, data: any, appKey: string, moduleTag: string | null) => void;

  /** The secret of the server for the checksum of requests. */
  salt?: string;
  /** Headers that go with every request. */
  headers?: Record<string, string>;
  /** Compress large requests with gzip, when the server supports it. */
  enableRequestCompression?: boolean;
  /** Milliseconds until a request counts as failed, 30,000 by default. */
  requestTimeoutMs?: number;
  /** Milliseconds without sending after a request failed, 60,000 by default. */
  failTimeoutMs?: number;
  /** Requests that can wait at the same time, 1,000 by default; the oldest go first. */
  maxQueueSize?: number;
  /** Events that go into one request, 100 by default. */
  maxEventBatchSize?: number;
  /** Shorten a queue that is over its limit in one step, and not by 100 requests at a time. */
  disableGradualRequestCleaner?: boolean;
  /** Hours after which a waiting request is dropped. */
  maxRequestAgeHours?: number;
  /** Do not slow down when the server is slow. */
  disableBackoff?: boolean;
  /** Use `navigator.sendBeacon` for what is sent while the page is left; on by default. */
  useSendBeacon?: boolean;

  /** The longest key of an event, a segmentation or a user property. */
  maxKeyLength?: number;
  /** The longest text value. */
  maxValueSize?: number;
  /** The most segmentation values of an event. */
  maxSegmentationValues?: number;
  /** The most breadcrumbs of a crash. */
  maxBreadcrumbCount?: number;
  /** The most lines of a stack trace. */
  maxStackTraceLinesPerThread?: number;
  /** The longest line of a stack trace. */
  maxStackTraceLineLength?: number;

  /** Behavior settings to start with, as the server sends them. */
  behaviorSettings?: string | Record<string, any>;
  /** Do not ask the server for its behavior settings. */
  disableSBSUpdates?: boolean;
  /** Do not send the health check of the SDK. */
  disableHealthCheck?: boolean;

  /** Record nothing for this visitor, for example for the site's own team. */
  ignoreVisitor?: boolean;
  /** Leave out visitors that look like a bot; on by default. */
  botDetection?: boolean;
  /** Tells a bot by its user agent, in place of the built-in list. */
  botRegex?: RegExp;
  /** Do not count a page the browser only prepares in advance; on by default. */
  ignorePrefetch?: boolean;

  /** Properties of the visitor that are sent once after the start. */
  userProperties?: Record<string, any>;
  /** The location of the visitor. */
  location?: { country?: string; city?: string; gps?: string; latitude?: number; longitude?: number; ip?: string };
  /** Send no location, also not the one the server finds by the IP address. */
  disableLocation?: boolean;

  /** Segmentation for every view. */
  globalViewSegmentation?: Segmentation;
  /** Referrers that are not recorded. */
  ignoreReferrers?: Array<string | RegExp>;
  /** Add the domain to views and clicks; on by default. */
  trackDomains?: boolean;
  /** Gives the name of a view, in place of the path of the page. */
  getViewName?: () => string;
  /** Gives the address of a view for the heatmaps, in place of the path of the page. */
  getViewUrl?: () => string;
  /** Gives the query part of the address, in place of `location.search`. */
  getSearchQuery?: () => string;
  /** Domains from which the heatmaps of the server may be loaded. */
  heatmapWhitelist?: string[];
  /** Do not record changes of the screen orientation. */
  disableOrientationTracking?: boolean;

  /** Segmentation for every crash. */
  customCrashSegmentation?: Segmentation;
  /** Gets each crash before it is sent, may change it, and returns true to drop it. */
  crashFilter?: (crash: {
    name: string; description: string; stackTrace: string; fatal: boolean;
    breadcrumbs: string[]; crashSegmentation: Segmentation; crashMetrics: Record<string, any>;
  }) => boolean | void;

  /** Download the remote config values at the start and after a change of the device ID. */
  enableRemoteConfigAutomaticTriggers?: boolean;
  /** Keep the values of the previous visitor until new ones arrive. */
  enableRemoteConfigValueCaching?: boolean;
  /** Take the visitor into the A/B tests of the downloaded keys. */
  enrollABonRCDownload?: boolean;
  /** Hears every download of remote config values. */
  remoteConfigGlobalCallback?: import('../plugins/remote-config/index.js').RCDownloadCallback;

  /** Hears when the visitor closes content. */
  globalContentCallback?: (status: string, data: any) => void;
  /** Gets each link a visitor opens in content; returns true when the site handles it. */
  contentUrlHandler?: (url: string) => boolean;
  /** Schemes of links that content may open, besides http and https. */
  allowedLinkSchemes?: string[];
  /** The theme of content and feedback widgets; the theme of the page by default. */
  contentTheme?: 'dark' | 'light' | false;
  /** Segmentation for the events of content and feedback widgets. */
  globalContentSegmentation?: Segmentation;
  /** Seconds between two questions for new content. */
  contentZoneTimerInterval?: number;
  /** Do not let events and views of the site open content. */
  disableAutoContentTriggers?: boolean;
  /** Load content again that does not appear in time. */
  contentReloadOnStall?: boolean;
  /** Milliseconds until content counts as stalled, 1,000 by default. */
  contentReloadOnStallTimeout?: number;
  /** Keep content in its portrait layout when the screen turns. */
  contentDisableRotation?: boolean;
  /** Show no content and no feedback widget. */
  disableWebView?: boolean;

  /** The public VAPID key for web push. */
  pushVapidPublicKey?: string;
  /** The path of the push worker on the site, `/countly_sw.js` by default. */
  pushServiceWorkerPath?: string;
  /** The scope of the push worker. */
  pushServiceWorkerScope?: string;
  /** A service worker of the site that imports the push worker. */
  pushServiceWorkerRegistration?: any;
  /** Renew the push token without a question once the visitor allowed notifications; on by default. */
  pushAutoRegister?: boolean;
  /** Milliseconds to wait for the browser when it subscribes to push. */
  pushSubscribeTimeout?: number;
  /** Hears received, clicked and closed notifications. */
  pushNotificationListener?: (notification: any) => void;

  /** The name and version the SDK reports, for an SDK that is built on this one. */
  sdkName?: string;
  sdkVersion?: string;
  /** Sends the requests in place of the browser. */
  transport?: import('../core/types.js').Transport;
  /** Record as usual, but send nothing. */
  testMode?: boolean;
  /** Milliseconds between two looks at the queues, 500 by default. */
  heartbeatMs?: number;
}

/** What the plugin functions of this package return, for example `sessions()`. */
export interface CountlyPlugin<Name extends string = string, Api = any> {
  name: Name;
  consentFeatures?: string[];
  requires?: string[];
  install(client: any, ctx: any): Api;
}

type CamelCase<Name extends string> = Name extends `${infer Head}-${infer Tail}` ? `${Head}${Capitalize<CamelCase<Tail>>}` : Name;
type PublicFunctions<Api> = { [Key in keyof Api as Key extends `_${string}` ? never : Key]: Api[Key] };
type Installed<Plugin> = Plugin extends { name: infer Name; install(...args: any[]): infer Api }
  ? Name extends string ? (string extends Name ? unknown : { readonly [Key in Name | CamelCase<Name>]: PublicFunctions<Api> }) : unknown
  : unknown;

/** The functions of every client, whatever plugins it uses. */
export interface CountlyClientBase<Plugins> {
  /** Adds a plugin; its functions are at `client.<name of the plugin>`. */
  use<Plugin extends CountlyPlugin>(plugin: Plugin): CountlyClient<Plugins & Installed<Plugin>>;
  /** Whether a plugin is in use, by its name. */
  has(name: string): boolean;
  /** The functions of a plugin, by its name. */
  get(name: string): any;

  /** Resolves once the stored data is read and the SDK runs. */
  readonly ready: Promise<void>;
  readonly appKey: string;
  /** The device ID in use. Empty where a server renders the page without a `deviceId`, as only the browser of the visitor knows it. */
  readonly deviceId: string;
  readonly deviceIdType: DeviceIdTypeName;
  /** The options in use. */
  readonly config: Readonly<CountlyConfig>;

  giveConsent(features: ConsentFeatureName | ConsentFeatureName[] | string): void;
  removeConsent(features: ConsentFeatureName | ConsentFeatureName[] | string): void;
  setConsent(features: ConsentFeatureName | ConsentFeatureName[] | string, given: boolean): void;
  hasConsent(feature: ConsentFeatureName | string): boolean;
  getConsent(): ConsentFeatureName[];
  getConsent(feature: ConsentFeatureName | string): boolean;
  giveAllConsents(): void;
  removeAllConsents(): void;
  /** Logs whether consent is required and the consent of every feature. */
  checkAllConsents(): void;
  /** Names a group of features for the consent calls. */
  createFeatureGroup(name: string, features: ConsentFeatureName[]): void;
  setConsentFeatureGroup(name: string, given: boolean): void;

  /** Gives the visitor an ID, for example after a login. The data recorded before stays with the visitor. */
  setID(deviceId: string): void;
  /** Changes the device ID; with `merge: false` a new visitor begins. */
  changeDeviceID(deviceId: string, options: { merge: boolean }): Promise<void> | void;
  /** Record everything and send nothing, until `disableOfflineMode`. */
  enableOfflineMode(): void;
  /** Send again, for the given device ID or the one before. */
  disableOfflineMode(deviceId?: string): Promise<void>;

  /** Record and send nothing for this visitor, also on the next pages. */
  optOut(): void;
  /** Record again after `optOut`. */
  optIn(): void;
  readonly isOptedOut: boolean;

  changeServerUrl(url: string): void;
  changeAppKey(appKey: string): void;
  addCustomNetworkRequestHeaders(headers: Record<string, string>): void;
  /** Adds a request with parameters of the site. */
  addDirectRequest(parameters: Record<string, any>): void;

  /** Sends what waits, for example before a worker ends. */
  flush(): Promise<void>;
  /** Drops the events and requests that wait. */
  flushQueues(): void;
  replaceAllAppKeysInQueueWithCurrentAppKey(): void;
  removeDifferentAppKeysFromQueue(): void;

  /** Hears an event of the SDK, see `ClientEvent`. */
  on(event: string, handler: (payload: any) => void): any;
  off(event: string, handler: (payload: any) => void): void;
  /** Stops the client for good and stores what waits. */
  destroy(): Promise<void>;
  /** For tests: stops the client and deletes what it stored. */
  halt(): void;

  /** @internal */
  _internals: any;
}

/** A client with the functions of the plugins it uses. */
export type CountlyClient<Plugins = unknown> = CountlyClientBase<Plugins> & Plugins;
