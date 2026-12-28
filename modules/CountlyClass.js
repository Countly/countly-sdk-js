import { DeviceIdTypeInternalEnums, SDK_NAME, SDK_VERSION, agentEvidenceEnums, configurationDefaultValues, contentReservedSegmentationKeys, contentReservedSegmentationPrefix, contentTriggerGaps, contentTriggerKeys, featureEnums, featureList, healthCheckCounterEnum, internalEventKeyEnums, internalEventKeyEnumsArray, keepaliveBytes, leavingPageTime, logGatheringDefaultValues, logLevelEnums, logLevelToListenerName, logLevelToWireChar, logLineConsent, pushConstants, pushMessageTypes, pushStorageKeys, pushWorkerParams, requestCompressionValues, tabHandoverTimes, urlParseRE } from "./Constants.js";
import { runConnectionTest, probeViaFetch, capReport } from "./ConnectionTest.js";
import { FrustrationClicks } from "./FrustrationClicks.js";
import { isPrerendered } from "./Prerender.js";
import {
    isSafeActionUrl,
    isSensitiveFieldName,
    isPhoneFieldName,
    looksLikeCardNumber,
    looksLikeSsn,
    isPhoneShaped,
    isWholeEmail,
    getMultiSelectValues,
    secureRandom,
    generateUUID,
    getTimestamp,
    getMsTimestamp,
    getConfig,
    dispatchErrors,
    prepareParams,
    prepareFormFields,
    absoluteServerUrl,
    stripTrailingSlash,
    isWholeNumberFrom,
    createNewObjectFromProperties,
    addNewProperties,
    makeJsonSafe,
    truncateObject,
    truncateSingleValue,
    get_closest_element,
    sdkSetTimeout,
    sdkClearTimeout,
    sdkSetInterval,
    sdkClearInterval,
    add_event_listener,
    remove_event_listener,
    locationChangeEvent,
    watchHistory,
    get_event_target,
    currentUserAgentString,
    currentUserAgentDataString,
    userAgentDeviceDetection,
    userAgentSearchBotDetection,
    detectAutomationEvidence,
    watchAgentBehavior,
    get_page_coord,
    getDocHeight,
    getDocWidth,
    getViewportHeight,
    getOrientation,
    loadJS,
    loadCSS,
    showLoader,
    checkIfLoggingIsOn,
    hideLoader,
    getUserAgentClientHints,
    calculateChecksum,
    gzipRequestBody,
    base64ToBytes,
    parseUrlParts
} from "./Utils.js";
import { isBrowser, Countly } from "./Platform.js";
import { Guides, guidePageOf, guidePageUrl, isPageOfThisSite, sameGuidePage } from "./Guides.js";
import { changedCrashFields, crashFieldTexts, crashTextLimit } from "./CrashFields.js";

// how long a guide call (claim, progress, close) waits for its answer, as the server's contract says
const GUIDE_CALL_TIMEOUT_MS = 5000;
// how many failed progress and close calls are kept to send again
const GUIDE_RETRIES_MAX = 20;
// how long a guide's frame gets to say that its Step shows, once the frame has loaded: the embed says so within a moment
// of that, also on a slow connection, so a frame that stays silent holds an error page
const GUIDE_SHOW_TIMEOUT_MS = 10000;
// a claim without an answer counts as arrived when a list asked for within this time gives the guide as in progress
const GUIDE_CLAIM_UNSURE_MS = 60000;
// how long a page that took the content frame out gets to change its address, as some routers do that after the new body
const FRAME_TAKEN_WAIT_MS = 100;
// how often guides and content go on after the page replaced its body on one address, each time soon after the frame
// opened: a router does so twice for a page it kept a copy of, and a page that does so without end must not cause
// requests without end
const FRAME_TAKEN_MAX = 10;
const FRAME_TAKEN_SOON_MS = 5000;
// how often and for how long a guide waits for a page that says it is loading (aria-busy on its html element), as Turbo
// does from the new address until the new body is there
const PAGE_BUSY_CHECK_MS = 100;
const PAGE_BUSY_MAX_MS = 10000;

/** The platform of the widget answers a site records, as the server's widget pages name it for a site */
var widgetPlatform = "Web";

class CountlyClass {
    #consentTimer;
    /** The features that work with answers of the server: before the visitor decides about the consent they have nothing to record */
    #serverFeatures = [featureEnums.REMOTE_CONFIG, featureEnums.CONTENT, featureEnums.FEEDBACK, featureEnums.STAR_RATING, featureEnums.PUSH];
    /** Whether enable_temp_consent_mode is on */
    #tempConsentMode = false;
    /** Whether consent was required at the last look at it, see #giveInitialConsents */
    #consentWasRequired = false;
    /** Whether the visitor accepted or refused, in the temporary consent mode */
    #consentDecided = false;
    /** The requests recorded before the visitor decided, which are neither stored nor sent */
    #heldRequests = [];
    /** The metrics recordMetrics got with each of its requests, which win over the ones of the browser */
    #recordedMetrics = new WeakMap();
    /** What was written to the storage before the visitor decided, by key: { value, useLocalStorage }, a value of null for a removed one */
    #heldValues = {};
    #self;
    #global;
    #sessionStarted;
    #apiPath;
    #readPath;
    #logTransportInProgress;
    #beatInterval;
    #requestQueue;
    #eventQueue;
    #remoteConfigs;
    #crashLogs;
    #timedEvents;
    #ignoreReferrers;
    #trackFormValues;
    #crashSegments;
    #autoExtend;
    #autoSessionTracking;
    #developerAutoSessions = false;
    /** Whether the site set manual_session_control, so that no session begins by itself after a view */
    #sessionsLeftToSite = false;
    #serverAutoSessions;
    #autoSessionReady = false;
    #autoSessionListeners = [];
    #inactivityTimer = null;
    #developerAutoCrashes = false;
    #developerCrashSegments;
    #serverAutoCrashes;
    #halted;
    #serverConfigTimer;
    #serverConfigAfterMerge;
    #remoteConfigAfterMerge;
    #remoteConfigWaitsForConsent;
    #tabStore;
    #sendingUpTo;
    #requestOnItsWay;
    #waitingToRetry;
    #collectUntil;
    #collectTimer;
    #pausedUntil;
    #pauseTimer;
    #deferredRequests;
    #lastBeat;
    #storedDuration;
    #lastView;
    #lastViewTime;
    #lastViewStoredDuration;
    #failTimeout;
    #failTimeoutAmount;
    #inactivityTime;
    #inactivityCounter;
    #useSessionCookie;
    #sessionCookieTimeout;
    #readyToProcess;
    #hasPulse;
    #offlineMode;
    #lastParams;
    #trackTime;
    #startTime;
    #lsSupport;
    #firstView;
    #viewStartClaimedBeforeSession;
    #deviceIdType;
    #isScrollRegistryOpen;
    #scrollRegistryTopPosition;
    #scrollRegistryView;
    #scrollRegistryWidth;
    #scrollRegistryHeight;
    #trackingScrolls;
    #previousCustomEventId;
    #currentViewId;
    #previousViewId;
    #freshUTMTags;
    #initialUTMTags;
    #sdkName;
    #sdkVersion;
    #shouldSendHC;
    #disableHealthCheck;
    #consents;
    #metricsConsentNamed = false;
    #generatedRequests;
    #contentEndPoint;
    #inContentZone;
    #contentZoneWanted;
    #contentZoneExited = false;
    #contentZoneTimer;
    #contentLoadTimer;
    #contentPolicyListener = null;
    // the content frame this instance opened: { iframe, page, beside, at, taken } (see #displayContent and
    // #onPageBodyChange), or null. Each instance on the page has one of its own, with the same ID
    #contentFrameOpen = null;
    // the owner mark on the content frames of this instance, which a copy of a frame has too
    #contentFrameOwner = secureRandom();
    #contentFrameObserver = null;
    // the page on which the content frame was taken out last, and how often in a row soon after it opened
    #contentFrameTaken = { page: null, times: 0 };
    // since when the page says that it is loading, in ms, or null (see #isPageBusy)
    #pageBusySince = null;
    // the server URL whose frames the page's content security policy blocks, or null
    #contentFrameBlockedFor = null;
    #contentZoneEntryTimer;
    #contentMessageListener;
    #contentResizeListener;
    #globalContentSegmentation = {};
    #contentTheme = null;
    #contentIframeID;
    // the content request on its way for the current user: { at: when it was sent, in ms, again: whether content was asked
    // for meanwhile }, or null. A guide waits for its answer, as /o/sdk/content marks an item delivered once it answers, so
    // an item held back for a guide would be lost
    #contentRequest = null;
    #crashFilterCallback;
    #logListener = null;
    #autoViewTracking = false;
    #autoViewExclusions = [];
    #autoViewMode = "auto";
    #lastViewUrl = null;
    #autoViewListener = null;
    #autoViewTimer = null;
    #initialConsents = [];
    #giveAllConsents = false;
    #initialConsentsGiven = false;
    #replayTime = null;
    #autoViewReady = false;
    #serverConfigCache;
    #SCNetwork;
    #SCSizeReqQueue;
    #SCSizeEventBatch;
    #SCIntervalSessionUpdate;
    #SCIntervalContent;
    #SCInterval;
    #SCTrackingAll;
    #SCTrackingSession;
    #SCTrackingViews; 
    #SCTrackingCrashes;
    #SCTrackingEvents;
    #SCTrackingLocation;
    #ltGiven = false;
    #gpsCoordinates = null;
    #locationOffByApp = false;
    #limitPictureSize;
    #initialUserProperties = null;
    #storageWriteFailing = false;
    #immediateFlushEvents = [internalEventKeyEnums.NPS, internalEventKeyEnums.SURVEY, internalEventKeyEnums.STAR_RATING, internalEventKeyEnums.PUSH_ACTION];
    #rcDownloadCallbacks = [];
    #abVariants = {};
    #abExperiments = {};
    #SCEnableContent;
    #SCEnableGuides;
    #guides;
    #guidesReady;
    // the guide being claimed or shown in the content frame (see #showGuide), or null
    #guideOnScreen = null;
    // guide calls (claim, progress, close) still on their way, and the guide whose end waits for them
    #guideCalls = 0;
    #guideEndAfterCalls = null;
    // the move to the page of the guide's next Step: { shown, page, from, gone, listAsked, timer }, or null
    #guideMove = null;
    // the claimed runs as last stored (see #guideRuns), for an SDK that can not store them
    #guideRunsKept = [];
    // the progress and close calls that are not answered yet, for storage "none" (see #guideRetries)
    #guideRetriesKept = [];
    #guideNavigationCallback = null;
    // a content request was skipped while a guide was claimed or shown, or while the page was loading: it is sent after that
    #contentWaitsForGuide = false;
    // the stored progress and close calls were sent again, and none failed since then
    #guideRetriesSent = false;
    // a guide list for this device ID in a behavior settings answer whose request was sent before this time (ms) is not
    // used
    #guideListFresh = { deviceId: null, after: 0 };
    #settingsGuidesFor;
    // whether a behavior settings request is on its way: its answer may turn the guides on
    #settingsOnTheWay = false;
    // whether the server may not know yet that the content consent was given, so that its guide list may be empty
    #contentConsentUntold = false;
    #settingsGuides;
    #waitingGuideList;
    #SCEnableConsentRequired;
    #SCEnableRefreshContentZone;
    #SCLimitKeyLength;
    #SCLimitValueSize;
    #SCLimitSegmentationValues;
    #SCLimitBreadcrumbCount;
    #SCLimitStackTraceLinesPerThread;
    #SCLimitStackTraceLineLength;
    #SCBackoffMechanismEnabled;
    #SCBackoffAcceptedTimeout;
    #SCBackoffRQPercentage;
    #SCBackoffRequestAge;
    #SCBackoffDuration;
    #SCDropOldRequestTime;
    #SCUserPropertyCacheLimit;
    #SCEventBlacklist;
    #SCEventWhitelist;
    #SCUserPropertyBlacklist;
    #SCUserPropertyWhitelist;
    #SCSegmentationBlacklist;
    #SCSegmentationWhitelist;
    #SCEventSegmentationBlacklist;
    #SCEventSegmentationWhitelist;
    #SCJourneyTriggerEvents;
    #SCJourneyTriggerViews;
    #SCContentTriggers;
    #SCAgentSignals;
    #SCIgnoreAgents;
    #agentBehaviorEnabled;
    #autoContentTriggersDisabled;
    #liveSettingsSettled;
    #settingsStoredAtInit;
    #contentZoneEnabledAtInit;
    #earlyContentTriggers;
    #contentTriggerGaps;
    #contentTriggerChain;
    #SCLogGathering;
    #logBuffer;
    #logHeld;
    #logBufferDropped;
    #logCaptureInProgress;
    #lastLogFlushTime;
    #initContentSent;
    #initTimestamp;
    #isSCDisabled;
    #requestCompressionEnabled;
    #gzipAcceptingUrl;
    #requestCompressionBlocked;
    #rcAutoOptinTurnedOff;
    #developerSC;
    #connectionTestRunning = false;
    #standingInForAnotherUser = false;
    #lastRequestDuration;
    #backoffEndTime;
    #isInBackoff;
    #backOffLogShown;
    #hcBackoffRun = 0;
    #hcMethodUsage = {};
    #agentEvidence = [];
    #agentLabel = null;
    #webMcpTarget = null;
    #suspectedAgent = false;
    #stopBehaviorWatch = null;
    #agentSignalsStarted = false;
    #behaviorWatchEnded = false;
    #pageRequests = new Set();
    #firstCallsRan = false;
    #healthCheckHeld = false;
    #hcLogCodes = {};
    #hcSent = false;
    #hcDirty = false;
    #hcSavedAt = 0;
    #testModeTime;
    #requestTimeoutDuration;
    #contentFilterCallback;
    #isProcessingAsyncFromUserDataSave;
    #journeyTriggerInProgress;
    #journeyTriggerPending;
    #journeyPendingEventIds;
    #fakeRequestHandler;
    #uaClientHints;
    #uaClientHintsStatus;
    #clientHintsPromise;
    #pendingRequestBuffer;
    #clientHintsBufferTimeoutId;
    #seenPushActionIds;
    #pushMessageHandler;
    #pushEnableInFlight;
    #pushNotificationListener;
    #lastPushToken;
    #pushRegistration;
    #suppliedPushRegistration;
    #pushListeningSince;
    #pushMergedIds;
    #pushConsentWithdrawals = 0;
    #pushRecordInMemory = {};
    #pushWorkerVersionsWarned = [];
    #ignoredByChoice = false;
    #orientationListening = false;
    #hcCountersLoaded = false;
    #idBeforeOfflineMode;
    /** True while the visitor has not opened the page, which the browser only prepares in advance */
    #waitsForVisitor = false;
    /** The device ID generated for such a page, which its start uses, or null */
    #shownId = null;
    #passwordFields = new WeakMap();
    #passwordWatchRoots = new WeakMap();
    #clickParents = new WeakMap();
    #frustrationClicks = null;
    #encodedCookiePrefix = "~cly~";
    /** App key the stored values are kept under: the init key, also after change_app_key */
    #storageAppKey;
    /** When the visitor last started to leave the page, in milliseconds, or null */
    #leftAt = null;
    /** Counts the changes of the queued requests, so a request on its way can tell the queue changed */
    #queueEpoch = 0;

    /**
     * Create a new Countly instance with configuration
     * @param {Object} ob - Configuration object for Countly initialization
     * @param {Boolean} [waits] - true for a page that the visitor has not opened yet: the instance then only answers what a
     * page can ask for, and starts with startForVisitor
     */
    constructor(ob, waits) {
        this.#self = this;
        this.#global = !Countly.i;
        this.#waitsForVisitor = waits === true;
        this.#setUp(ob);
    }

    /**
     * Sets every state to its start value, reads the init options and starts the SDK
     * @param {Object} ob - Configuration object for Countly initialization
     */
    #setUp = (ob) => {
        this.#sessionStarted = false;
        this.#apiPath = "/i";
        this.#readPath = "/o/sdk";
        this.#requestQueue = [];
        this.#eventQueue = [];
        this.#remoteConfigs = {};
        this.#crashLogs = [];
        this.#timedEvents = {};
        this.#crashSegments = null;
        this.#autoExtend = true;
        this.#autoSessionTracking = false;
        this.#halted = false;
        this.#serverConfigTimer = null;
        this.#serverConfigAfterMerge = false;
        this.#remoteConfigAfterMerge = false;
        this.#remoteConfigWaitsForConsent = false;
        this.#tabStore = false;
        this.#sendingUpTo = null;
        this.#requestOnItsWay = null;
        this.#waitingToRetry = false;
        this.#collectUntil = 0;
        this.#collectTimer = null;
        this.#pausedUntil = 0;
        this.#pauseTimer = null;
        this.#deferredRequests = [];
        this.#lastBeat;
        this.#storedDuration = 0;
        this.#lastView = null;
        this.#lastViewUrl = null;
        this.#lastViewTime = 0;
        this.#lastViewStoredDuration = 0;
        this.#failTimeout = 0;
        this.#inactivityCounter = 0;
        this.#readyToProcess = true;
        this.#lastRequestDuration = 0;
        this.#backoffEndTime = 0;
        this.#isInBackoff = false;
        this.#hasPulse = false;
        this.#lastParams = {};
        this.#trackTime = true;
        this.#startTime = getTimestamp();
        this.#lsSupport = true;
        this.#firstView = null;
        this.#viewStartClaimedBeforeSession = false;
        this.#deviceIdType = DeviceIdTypeInternalEnums.SDK_GENERATED;
        this.#isScrollRegistryOpen = false;
        this.#scrollRegistryTopPosition = 0;
        this.#scrollRegistryView = null;
        this.#scrollRegistryWidth = 0;
        this.#scrollRegistryHeight = 0;
        this.#trackingScrolls = false;
        this.#previousCustomEventId = "";
        this.#currentViewId = null; // this is the global variable for tracking the current view's ID. Used in view tracking. Becomes previous view ID at the end.
        this.#previousViewId = null; // this is the global variable for tracking the previous view's ID. Used in view tracking. First view has no previous view ID.
        this.#freshUTMTags = null;
        this.#initialUTMTags = null;
        this.#shouldSendHC = false;
        this.#hcSent = false;
        this.#log.recordLogCode = (code) => this.#HealthCheck.recordLogCode(code);
        this.#generatedRequests = [];
        this.#contentEndPoint = "/o/sdk/content";
        this.#inContentZone = false;
        this.#contentZoneWanted = false;
        this.#contentZoneTimer = null;
        this.#contentLoadTimer = null;
        this.#contentZoneEntryTimer = null;
        this.#contentMessageListener = null;
        this.#contentResizeListener = null;
        this.#contentIframeID = "cly-content-iframe";
        this.#crashFilterCallback = null;
        this.#SCNetwork = true;
        this.#SCSizeReqQueue = this.#limitOrDefault(getConfig("queue_size", ob, configurationDefaultValues.QUEUE_SIZE), configurationDefaultValues.QUEUE_SIZE);
        this.#SCSizeEventBatch = this.#limitOrDefault(getConfig("max_events", ob, configurationDefaultValues.MAX_EVENT_BATCH), configurationDefaultValues.MAX_EVENT_BATCH);
        this.#SCIntervalSessionUpdate = this.#limitOrDefault(getConfig("session_update", ob, configurationDefaultValues.SESSION_UPDATE), configurationDefaultValues.SESSION_UPDATE);
        var contentInterval = getConfig("content_zone_timer_interval", ob, 30);
        this.#SCIntervalContent = (isWholeNumberFrom(contentInterval, 15) ? contentInterval : 30) * 1000;
        this.#SCInterval = 4; // 4 hours
        this.#SCTrackingAll = true;
        this.#SCTrackingSession = true;
        this.#SCTrackingCrashes = true;
        this.#SCTrackingViews = true;
        this.#SCTrackingEvents = true;
        this.#SCTrackingLocation = true;
        this.#SCEnableContent = false;
        this.#SCEnableGuides = false;
        this.#guidesReady = false;
        this.#settingsGuidesFor = null;
        this.#settingsGuides = null;
        this.#waitingGuideList = null;
        this.#guides = this.#createGuides();
        this.#SCEnableRefreshContentZone = true;    
        this.#SCEnableConsentRequired = getConfig("require_consent", ob, false);
        this.#initialConsents = getConfig("consents", ob, []);
        this.#giveAllConsents = getConfig("give_all_consents", ob, false) === true;
        this.#tempConsentMode = getConfig("enable_temp_consent_mode", ob, false) === true;
        this.#SCLimitKeyLength = this.#limitOrDefault(getConfig("max_key_length", ob, configurationDefaultValues.MAX_KEY_LENGTH), configurationDefaultValues.MAX_KEY_LENGTH);
        this.#SCLimitValueSize = this.#limitOrDefault(getConfig("max_value_size", ob, configurationDefaultValues.MAX_VALUE_SIZE), configurationDefaultValues.MAX_VALUE_SIZE);
        this.#SCLimitSegmentationValues = this.#limitOrDefault(getConfig("max_segmentation_values", ob, configurationDefaultValues.MAX_SEGMENTATION_VALUES), configurationDefaultValues.MAX_SEGMENTATION_VALUES);
        this.#SCLimitBreadcrumbCount = this.#limitOrDefault(getConfig("max_breadcrumb_count", ob, configurationDefaultValues.MAX_BREADCRUMB_COUNT), configurationDefaultValues.MAX_BREADCRUMB_COUNT);
        this.#SCLimitStackTraceLinesPerThread = this.#limitOrDefault(getConfig("max_stack_trace_lines_per_thread", ob, configurationDefaultValues.MAX_STACKTRACE_LINES_PER_THREAD), configurationDefaultValues.MAX_STACKTRACE_LINES_PER_THREAD);
        this.#SCLimitStackTraceLineLength = this.#limitOrDefault(getConfig("max_stack_trace_line_length", ob, configurationDefaultValues.MAX_STACKTRACE_LINE_LENGTH), configurationDefaultValues.MAX_STACKTRACE_LINE_LENGTH);
        var pictureSize = getConfig("max_value_size_picture", ob, 4096);
        this.#limitPictureSize = isWholeNumberFrom(pictureSize, 1) ? pictureSize : 4096;
        this.#SCBackoffMechanismEnabled = !getConfig("disable_backoff_mechanism", ob, false);
        this.#disableHealthCheck = !!getConfig("disable_health_check", ob, false);
        this.#autoContentTriggersDisabled = !!getConfig("disable_auto_content_triggers", ob, false);
        this.#SCBackoffAcceptedTimeout = 10; // 10 seconds
        this.#SCBackoffRQPercentage = 0.5; // 50% of the request queue
        this.#SCBackoffRequestAge = 24; // 24 hours
        this.#SCBackoffDuration = 60; // 60 seconds
        var dropAge = getConfig("request_drop_age_hours", ob, 0);
        this.#SCDropOldRequestTime = isWholeNumberFrom(dropAge, 0) ? dropAge : 0; // hours, 0 keeps every request
        this.#SCUserPropertyCacheLimit = 100;
        this.#SCAgentSignals = getConfig("agent_signals", ob, true);
        this.#SCIgnoreAgents = getConfig("ignore_agents", ob, false);
        this.#agentBehaviorEnabled = getConfig("agent_behavior", ob, false);
        this.#developerSC = {
            rqs: this.#SCSizeReqQueue, eqs: this.#SCSizeEventBatch, sui: this.#SCIntervalSessionUpdate, czi: this.#SCIntervalContent / 1000,
            lkl: this.#SCLimitKeyLength, lvs: this.#SCLimitValueSize, lsv: this.#SCLimitSegmentationValues, lbc: this.#SCLimitBreadcrumbCount,
            ltlpt: this.#SCLimitStackTraceLinesPerThread, ltl: this.#SCLimitStackTraceLineLength, scui: this.#SCInterval, dort: this.#SCDropOldRequestTime,
            bom_at: this.#SCBackoffAcceptedTimeout, bom_rqp: this.#SCBackoffRQPercentage, bom_ra: this.#SCBackoffRequestAge, bom_d: this.#SCBackoffDuration,
            upcl: this.#SCUserPropertyCacheLimit, cr: this.#SCEnableConsentRequired, bom: this.#SCBackoffMechanismEnabled,
            avt: getConfig("enable_automatic_view_tracking", ob, false) === true,
            ags: this.#SCAgentSignals, iga: this.#SCIgnoreAgents, agb: this.#agentBehaviorEnabled
        };
        this.#SCEventBlacklist = [];
        this.#SCEventWhitelist = [];
        this.#SCUserPropertyBlacklist = [];
        this.#SCUserPropertyWhitelist = [];
        this.#SCSegmentationBlacklist = [];
        this.#SCSegmentationWhitelist = [];
        this.#SCEventSegmentationBlacklist = {};
        this.#SCEventSegmentationWhitelist = {};
        this.#SCJourneyTriggerEvents = [];
        this.#SCJourneyTriggerViews = [];
        this.#SCContentTriggers = null;
        this.#liveSettingsSettled = false;
        this.#settingsStoredAtInit = false;
        this.#contentZoneEnabledAtInit = false;
        this.#earlyContentTriggers = [];
        this.#contentTriggerGaps = {};
        this.#contentTriggerChain = 0;
        // undecided until the server answers, so the init lines below are captured and adopted or dropped later
        this.#resetLogGathering(false);
        var requestTimeout = getConfig("request_timeout_duration", ob, 30);
        this.#requestTimeoutDuration = (isWholeNumberFrom(requestTimeout, 1) ? requestTimeout : 30) * 1000;
        this.#contentFilterCallback = null;
        this.#isProcessingAsyncFromUserDataSave = false;
        this.#journeyTriggerInProgress = false;
        this.#journeyTriggerPending = false;
        this.#journeyPendingEventIds = new Set();
        this.#fakeRequestHandler = getConfig("fake_request_handler", ob, null);
        this.#uaClientHints = null;
        this.#uaClientHintsStatus = "not_started";
        this.#clientHintsPromise = null;
        this.#pendingRequestBuffer = null;
        this.#clientHintsBufferTimeoutId = null;
        this.app_key = getConfig("app_key", ob, null);
        this.#storageAppKey = this.app_key;
        var configuredUrl = getConfig("url", ob, "");
        var serverUrl = absoluteServerUrl(configuredUrl);
        this.url = serverUrl === null ? configuredUrl : serverUrl;
        this.serialize = getConfig("serialize", ob, Countly.serialize);
        this.deserialize = getConfig("deserialize", ob, Countly.deserialize);
        this.#isSCDisabled = getConfig("disable_sdk_behavior_settings_updates", ob, false);
        this.#requestCompressionEnabled = getConfig("enable_request_compression", ob, false) === true;
        this.#gzipAcceptingUrl = null;
        this.#requestCompressionBlocked = false;
        this.#backOffLogShown = false;
        this.#testModeTime = getConfig("test_mode_time", ob, 0); 
        try {
            localStorage.setItem("cly_testLocal", true);
            // clean up test
            localStorage.removeItem("cly_testLocal");
        }
        catch (e) {
            this.#log(logLevelEnums.WARNING, "Local storage test failed, Halting local storage support: " + e);
            this.#HealthCheck.recordLogCode("w502");
            this.#lsSupport = false;
        }

        // create object to store consents
        this.#consents = {};
        for (var it = 0; it < Countly.features.length; it++) {
            this.#consents[Countly.features[it]] = {};
        }

        if (this.#waitsForVisitor) {
            this.#initialize(ob);
            return;
        }

        this.#initializeClientHints();

        this.#initialize(ob);

        // start SDK
        this.#notifyLoaders();

        sdkSetTimeout(() => {
            if (!Countly.noHeartBeat) {
                this.#heartBeat();
            } else {
                this.#log(logLevelEnums.WARNING, "initialize, Heartbeat disabled. This is for testing purposes only!");
            }
            this.#firstCallsRan = true;
            // runs after the first heartbeat took the calls queued in Countly.q: a page that tracks no session sends the
            // health check of its page load, a page that does sends it when a new session begins
            if (!this.#hcSent && (!this.#sessionStarted || this.#healthCheckHeld) && !this.#halted && !this.ignore_visitor) {
                this.#HealthCheck.sendInstantHCRequest();
            }

            if (this.remote_config) {
                this.fetch_remote_config(this.remote_config);
            }
        }, 1);
        if (isBrowser) {
            document.documentElement.setAttribute("data-countly-useragent", currentUserAgentString());
        }
        this.#initTimestamp = getMsTimestamp();
        if (isBrowser) {
            add_event_listener(window, "pagehide", () => {
                this.userData.save();
                this.#HealthCheck.saveState(true);
                this.#guidePageHidden();
            });
            add_event_listener(document, "visibilitychange", () => {
                if (document.visibilityState === "hidden") {
                    this.#HealthCheck.saveState(true);
                }
            });
        }
        this.#giveInitialConsents();
        this.#saveInitialUTMTags();
        if (this.#contentZoneEnabledAtInit) {
            this.#enterContentZoneInternal();
            this.#initContentSent = true;
        }
        this.#sendInitialUserProperties();
        this.#autoSessionReady = true;
        this.#syncAutomaticSessions();
        this.#startAutomaticViewTracking();
        this.#guidesReady = true;
        this.#syncGuides();
        this.#log(logLevelEnums.INFO, "initialize, Countly initialized");
    };

    /**
     * Starts the instance of a page that the visitor has opened now, as on a normal page load
     * @param {Object} ob - the init options
     */
    #startForVisitor = (ob) => {
        this.#waitsForVisitor = false;
        this.device_id = undefined;
        this.#HealthCheck.resetCounters();
        this.#setUp(ob);
    };

    /**
     * Whether a [CLY]_star_rating event that the app records itself may be recorded: the star-rating consent or the
     * feedback consent allows it, as the rating widget of the feedback widgets records it too. The legacy rating calls
     * need the star-rating consent
     * @returns {Boolean} true when either consent is given
     */
    #hasRatingConsent = () => {
        return this.#mayWork(featureEnums.STAR_RATING) || this.#mayWork(featureEnums.FEEDBACK);
    };

    /**
     * Tells whether a stored queue can not be read: anything stored that is not a list. The caller resets it, and the
     * health check counts e503
     * @param {Varies} stored - the stored value
     * @param {String} key - the storage key
     * @returns {Boolean} true when the stored value can not be read
     */
    #unreadableQueue = (stored, key) => {
        if (Array.isArray(stored) || stored === null || typeof stored === "undefined" || stored === "") {
            return false;
        }
        this.#log(logLevelEnums.ERROR, "storage, The stored [" + key + "] can not be read and is reset");
        this.#HealthCheck.recordLogCode("e503");
        return true;
    };

    /**
     * Reads a limit of the init options: a whole number of at least 1 is used, anything else gives the default.
     * #initialize logs the values it ignores
     * @param {Varies} value - the value of the init option
     * @param {Number} fallback - the default
     * @returns {Number} the limit to use
     */
    #limitOrDefault = (value, fallback) => {
        return isWholeNumberFrom(value, 1) ? value : fallback;
    };

    /**
     * Checks GPS coordinates: the latitude and the longitude in decimal degrees, separated by a comma
     * @param {Varies} value - the coordinates
     * @returns {String|null} the coordinates as "latitude,longitude", or null when they are not valid
     */
    #coordinates = (value) => {
        if (typeof value !== "string") {
            return null;
        }
        var parts = value.split(",");
        if (parts.length !== 2) {
            return null;
        }
        var latitude = parts[0].trim();
        var longitude = parts[1].trim();
        var decimal = /^-?\d+(\.\d+)?$/;
        if (!decimal.test(latitude) || !decimal.test(longitude) || Math.abs(Number(latitude)) > 90 || Math.abs(Number(longitude)) > 180) {
            return null;
        }
        return latitude + "," + longitude;
    };

    /**
     * Sends the user_properties of the init options at the end of init, as user_details does: the standard fields as
     * they are and every other key as a custom property
     */
    #sendInitialUserProperties = () => {
        if (!this.#initialUserProperties) {
            return;
        }
        var standard = ["name", "username", "email", "organization", "phone", "picture", "gender", "byear"];
        var properties = this.#initialUserProperties;
        var details = {};
        var custom = {};
        this.#initialUserProperties = null;
        for (var key in properties) {
            if (Object.prototype.hasOwnProperty.call(properties, key)) {
                if (standard.indexOf(key) !== -1) {
                    details[key] = properties[key];
                }
                else {
                    custom[key] = properties[key];
                }
            }
        }
        if (Object.keys(custom).length) {
            details.custom = custom;
        }
        this.user_details(details);
        this.userData.save();
    };

    /**
     * Records the UTM tags of the page address as user properties at the end of init, after the consent of the init
     * options: the tags in the address get their values, and the other allowed tags are unset. Without the "users"
     * consent the calls are ignored, as for the app's own calls
     */
    #saveInitialUTMTags = () => {
        var utms = this.#initialUTMTags;
        if (!utms) {
            return;
        }
        this.#initialUTMTags = null;
        for (var tag in this.utm) { // this.utm is a filter for allowed tags
            if (utms[tag]) {
                this.userData.set("utm_" + tag, utms[tag]);
            }
            else {
                this.userData.unset("utm_" + tag);
            }
        }
        this.userData.save();
    };

    /**
     * Gives the consent of the consents and give_all_consents init options, once consent is required: at init, or when
     * the server's behavior settings start requiring it later. While consent is not required they have no effect. In the
     * temporary consent mode it also releases what was recorded when the settings stop requiring consent
     */
    #giveInitialConsents = () => {
        if (this.#consentUndecided() && !this.#consentWasRequired && this.#eventQueue.length) {
            if (!this.#agentBlocked()) {
                // recorded with consent on an earlier page, or before the server required consent, so they are sent as usual
                var earlierEvents = { events: JSON.stringify(this.#eventQueue) };
                this.#prepareRequest(earlierEvents);
                // what this page shows about an agent waits for the decision
                earlierEvents.metrics = JSON.stringify({ _ua: this.#getUA() });
                this.#requestQueue.push(earlierEvents);
                this.#saveRequestQueue();
            }
            this.#eventQueue = [];
            this.#saveEventQueue();
        }
        var waitedForVisitor = this.#consentWasRequired && this.#tempConsentMode && !this.#consentDecided;
        this.#consentWasRequired = !!this.#SCEnableConsentRequired;
        if (waitedForVisitor && !this.#consentWasRequired) {
            this.#log(logLevelEnums.INFO, "server_config, Consent is no longer required, so what was recorded before is stored and sent");
            this.#storeWhatWasHeld();
            this.#askWhatWaited();
        }
        var features = this.#giveAllConsents ? Countly.features : this.#initialConsents;
        if (this.#initialConsentsGiven || !features || !features.length) {
            return;
        }
        if (!this.#SCEnableConsentRequired) {
            this.#log(logLevelEnums.INFO, "initialize, Consent is not required, so the consent of the init options has no effect for now");
            return;
        }
        this.#initialConsentsGiven = true;
        this.#log(logLevelEnums.INFO, "initialize, Giving the consent of the init options for [" + features + "]");
        if (!this.#decidesConsent("initialize", features, true)) {
            this.#addConsent(features);
        }
    };

    /**
     * Records a view for the page the visitor is on, and a new one each time a single-page app moves to another page:
     * history.pushState and history.replaceState calls, the back and forward buttons and hash changes. A page is told
     * apart and named as #automaticViewPage says, so a change that keeps the page, such as a new query string, records
     * no view. Pages whose name matches automatic_view_tracking_exclusions are not recorded.
     * A page change is recorded once the code that changed the address has finished, so several changes made in one go,
     * as a redirect makes, record only the page the app ends on.
     */
    #startAutomaticViewTracking = () => {
        this.#autoViewReady = true;
        if (!this.#autoViewTracking || this.#autoViewListener) {
            return;
        }
        this.#log(logLevelEnums.INFO, "initialize, Automatic view tracking is on, recording a view for each page the visitor opens");
        watchHistory();
        this.#autoViewListener = () => {
            if (this.#autoViewTimer !== null) {
                return;
            }
            // routers update the route getViewName reads after the address changes: just after it for a link, a moment after it for the back button
            this.#autoViewTimer = sdkSetTimeout(() => {
                this.#autoViewTimer = null;
                this.#trackAutomaticView();
            }, 0);
        };
        add_event_listener(window, locationChangeEvent, this.#autoViewListener);
        add_event_listener(window, "popstate", this.#autoViewListener);
        add_event_listener(window, "hashchange", this.#autoViewListener);
        this.#trackAutomaticView();
    };

    /**
     * Records the page the visitor is on as an automatic view, unless the open view is already this page's, whether
     * the SDK or a track_pageview call before automatic view tracking turned on recorded it
     */
    #trackAutomaticView = () => {
        if (this.#halted || !this.#autoViewTracking) {
            return;
        }
        var page = this.#automaticViewPage();
        if (page.url === this.#lastViewUrl) {
            return;
        }
        this.#lastViewUrl = page.url;
        this.#HealthCheck.recordUsage("views", "start:a");
        this.#trackPageview(page.name, this.#autoViewExclusions, undefined, page.url);
    };

    /**
     * The address and the name of the page the visitor is on, for automatic view tracking. They come from the getViewUrl
     * and getViewName the app gives, and otherwise from automatic_view_tracking_mode: "history" takes the page path,
     * "hash" the route after # or #! without its query, and "auto" that route when it starts with /, as a hash
     * router's does, and the page path otherwise, so a link to an anchor on the page is not a page
     * @returns {Object} url and name of the page
     */
    #automaticViewPage = () => {
        var hash = window.location.hash;
        var prefix = hash.indexOf("#!") === 0 ? "#!" : "#";
        var route = null;
        if (this.#autoViewMode === "hash" || (this.#autoViewMode === "auto" && hash.indexOf(prefix + "/") === 0)) {
            route = hash.slice(prefix.length).split("?")[0] || "/";
        }
        return {
            url: route && this.getViewUrl.clyDefault ? window.location.pathname + prefix + route : this.getViewUrl(),
            name: route && this.getViewName.clyDefault ? route : this.getViewName()
        };
    };

    /**
     * Turns automatic view tracking on or off as the server's behavior settings say ("avt"), over the init option.
     * While init runs it only sets the option; afterwards it starts or stops recording page changes.
     * @param {boolean} on - whether the SDK records the pages itself
     */
    #setAutomaticViewTracking = (on) => {
        if (!isBrowser) {
            return;
        }
        if (!this.#autoViewReady) {
            this.#autoViewTracking = on;
            return;
        }
        if (on && !this.#autoViewListener) {
            this.#log(logLevelEnums.INFO, "server_config, Behavior settings turned automatic view tracking on");
            this.#autoViewTracking = true;
            this.#startAutomaticViewTracking();
        }
        else if (!on && this.#autoViewListener) {
            this.#log(logLevelEnums.INFO, "server_config, Behavior settings turned automatic view tracking off");
            this.#stopAutomaticViewTracking();
        }
    };

    /**
     * Stops recording a view for each page change
     */
    #stopAutomaticViewTracking = () => {
        if (this.#autoViewListener) {
            remove_event_listener(window, locationChangeEvent, this.#autoViewListener);
            remove_event_listener(window, "popstate", this.#autoViewListener);
            remove_event_listener(window, "hashchange", this.#autoViewListener);
            this.#autoViewListener = null;
        }
        if (this.#autoViewTimer !== null) {
            sdkClearTimeout(this.#autoViewTimer);
            this.#autoViewTimer = null;
        }
        this.#autoViewTracking = false;
    };

    /**
     * Turns automatic session tracking on or off: the server's behavior settings decide while they contain "ast", the
     * app's choice otherwise, which is off until track_sessions is called, or on from init with the manual_session_control
     * init option set to false. Turning it off ends the automatic session, after which the app's own session calls drive the sessions.
     * Until init ends it only keeps the choice
     */
    #syncAutomaticSessions = () => {
        if (!isBrowser || !this.#autoSessionReady || this.#halted) {
            return;
        }
        var on = typeof this.#serverAutoSessions === "boolean" ? this.#serverAutoSessions : this.#developerAutoSessions;
        if (on === this.#autoSessionTracking) {
            return;
        }
        this.#log(logLevelEnums.INFO, "server_config, Automatic session tracking turns " + (on ? "on" : "off") + ", behavior settings ast:[" + this.#serverAutoSessions + "], the app's choice:[" + this.#developerAutoSessions + "]");
        if (on) {
            this.#startAutomaticSessions();
        }
        else {
            this.#stopAutomaticSessions();
        }
    };

    /**
     * Tracks the sessions by itself: begins one now, ends it when the visitor leaves the page, and counts the session
     * time only while the page is visible and the visitor is active. Does nothing while it already runs
     */
    #startAutomaticSessions = () => {
        if (this.#autoSessionTracking) {
            return;
        }
        this.#log(logLevelEnums.INFO, "track_session, Starting tracking user session");
        this.#autoSessionTracking = true;
        // start session
        this.#beginSession(undefined, undefined, true);
        this.#start_time();
        // end session on unload
        var leavePage = () => {
            this.#leftAt = getMsTimestamp();
            // process async queue before sending events
            this.#processAsyncQueue();
            // empty the event queue
            this.#sendEventsForced();
            if (this.#endSession()) {
                this.#HealthCheck.recordUsage("sessions", "end:a");
            }
            this.#HealthCheck.saveState(true);
        };
        this.#listenForAutomaticSessions(window, "beforeunload", leavePage);
        // phones often leave a page without beforeunload; a page that comes back with the back or forward button goes on with the session
        this.#listenForAutomaticSessions(window, "pagehide", () => {
            leavePage();
            // the page has left its other requests to the next one already
            this.#handOver();
        });

        // manage sessions on window visibility events
        var hidden = "hidden";

        /**
         *  Handle visibility change events
         */
        var onchange = () => {
            if (document[hidden] || !document.hasFocus()) {
                this.#stop_time();
            }
            else {
                this.#start_time();
            }
        }

        // add focus handling eventListeners
        this.#listenForAutomaticSessions(window, "focus", onchange);
        this.#listenForAutomaticSessions(window, "blur", onchange);

        // newer mobile compatible way
        this.#listenForAutomaticSessions(window, "pageshow", onchange);
        this.#listenForAutomaticSessions(window, "pagehide", onchange);

        // IE 9 and lower:
        if ("onfocusin" in document) {
            this.#listenForAutomaticSessions(window, "focusin", onchange);
            this.#listenForAutomaticSessions(window, "focusout", onchange);
        }

        // Page Visibility API for changing tabs and minimizing browser
        if (hidden in document) {
            this.#listenForAutomaticSessions(document, "visibilitychange", onchange);
        }
        else if ("mozHidden" in document) {
            hidden = "mozHidden";
            this.#listenForAutomaticSessions(document, "mozvisibilitychange", onchange);
        }
        else if ("webkitHidden" in document) {
            hidden = "webkitHidden";
            this.#listenForAutomaticSessions(document, "webkitvisibilitychange", onchange);
        }
        else if ("msHidden" in document) {
            hidden = "msHidden";
            this.#listenForAutomaticSessions(document, "msvisibilitychange", onchange);
        }

        /**
         *  Reset inactivity counter and time
         */
        var resetInactivity = () => {
            if (this.#inactivityCounter >= this.#inactivityTime) {
                this.#start_time();
            }
            this.#inactivityCounter = 0;
        }

        this.#listenForAutomaticSessions(window, "mousemove", resetInactivity);
        this.#listenForAutomaticSessions(window, "click", resetInactivity);
        this.#listenForAutomaticSessions(window, "keydown", resetInactivity);
        this.#listenForAutomaticSessions(window, "scroll", resetInactivity);

        // track user inactivity
        this.#inactivityTimer = sdkSetInterval(() => {
            this.#inactivityCounter++;
            if (this.#inactivityCounter >= this.#inactivityTime) {
                this.#stop_time();
            }
        }, 60000);
    };

    /**
     * Adds a listener of automatic session tracking and keeps it, so that turning automatic session tracking off removes it
     * @param {Object} target - the window or the document
     * @param {String} type - the event type
     * @param {Function} listener - the listener
     */
    #listenForAutomaticSessions = (target, type, listener) => {
        add_event_listener(target, type, listener);
        this.#autoSessionListeners.push([target, type, listener]);
    };

    /**
     * Removes the listeners and the inactivity timer of automatic session tracking
     */
    #detachAutomaticSessions = () => {
        for (var i = 0; i < this.#autoSessionListeners.length; i++) {
            remove_event_listener(this.#autoSessionListeners[i][0], this.#autoSessionListeners[i][1], this.#autoSessionListeners[i][2]);
        }
        this.#autoSessionListeners = [];
        if (this.#inactivityTimer !== null) {
            sdkClearInterval(this.#inactivityTimer);
            this.#inactivityTimer = null;
        }
    };

    /**
     * Stops automatic session tracking: ends the running session with an end_session request and clears the session
     * cookie, as the visit no longer continues it, drops an automatic session start that waits for consent, and leaves
     * the sessions to the app's begin_session and end_session calls
     */
    #stopAutomaticSessions = () => {
        this.#detachAutomaticSessions();
        this.#autoSessionTracking = false;
        if (this.#lastParams.begin_session && this.#lastParams.begin_session[2]) {
            this.#lastParams.begin_session = null;
        }
        if (this.#endSession(undefined, true)) {
            this.#HealthCheck.recordUsage("sessions", "end:a");
        }
        this.#removeValueFromStorage("cly_session");
    };

    /**
     * Turns the automatic reporting of uncaught errors on or off: the server's behavior settings decide while they
     * contain "acr", the app's track_errors call otherwise
     */
    #syncAutomaticCrashes = () => {
        if (!isBrowser || this.#halted) {
            return;
        }
        var on = typeof this.#serverAutoCrashes === "boolean" ? this.#serverAutoCrashes : this.#developerAutoCrashes;
        if (on === !!this.tracking_crashes) {
            return;
        }
        this.#log(logLevelEnums.INFO, "server_config, Automatic crash reporting turns " + (on ? "on" : "off") + ", behavior settings acr:[" + this.#serverAutoCrashes + "], track_errors called:[" + this.#developerAutoCrashes + "]");
        if (on) {
            this.#startAutomaticCrashes(this.#developerCrashSegments);
        }
        else {
            this.tracking_crashes = false;
        }
    };

    /**
     * Fetch User-Agent Client Hints and cache values for metrics enrichment.
     * @private
     */
    #initializeClientHints = () => {
        if (!isBrowser) {
            this.#uaClientHintsStatus = "unavailable";
            this.#pendingRequestBuffer = null; // no buffering needed
            return;
        }

        var uaRaw = currentUserAgentString();
        var uaDataAvailable = typeof navigator !== "undefined" && !!navigator.userAgentData;
        var getHighEntropyValuesAvailable = uaDataAvailable && typeof navigator.userAgentData.getHighEntropyValues === "function";
        var uaDataPlatform = uaDataAvailable ? navigator.userAgentData.platform : undefined;
        var uaDataBrands = uaDataAvailable ? navigator.userAgentData.brands : undefined;

        this.#log(logLevelEnums.DEBUG, "ua_logic, raw ua string:[" + uaRaw + "]");
        this.#log(logLevelEnums.DEBUG, "ua_logic, userAgentData available:[" + uaDataAvailable + "], getHighEntropyValues available:[" + getHighEntropyValuesAvailable + "]");
        this.#log(logLevelEnums.DEBUG, "ua_logic, userAgentData low-entropy platform:[" + uaDataPlatform + "], brands:[" + JSON.stringify(uaDataBrands) + "]");

        this.#uaClientHintsStatus = "pending";
        this.#pendingRequestBuffer = []; // enable request buffering until hints resolve

        // Safety timeout: flush buffer even if hints never resolve (e.g. API blocked)
        this.#clientHintsBufferTimeoutId = sdkSetTimeout(() => {
            if (this.#pendingRequestBuffer !== null) {
                this.#log(logLevelEnums.WARNING, "ua_logic, client hints resolution timed out after 1s, flushing pending requests with available metrics");
                this.#flushPendingRequestBuffer();
            }
        }, 1000);

        this.#clientHintsPromise = getUserAgentClientHints().then((clientHints) => {
            if (clientHints && typeof clientHints === "object") {
                this.#uaClientHints = clientHints;
                this.#uaClientHintsStatus = "resolved";
                this.#log(logLevelEnums.DEBUG, "ua_logic, high-entropy hints resolved:[" + JSON.stringify(clientHints) + "]");
                if (this.check_consent(featureEnums.METRICS)) {
                    this.#storeClientHints();
                }
            }
            else {
                this.#uaClientHintsStatus = "unavailable";
                this.#log(logLevelEnums.DEBUG, "ua_logic, high-entropy hints unavailable or not returned");
            }
        }).catch((err) => {
            this.#uaClientHintsStatus = "failed";
            this.#log(logLevelEnums.DEBUG, "ua_logic, high-entropy hints fetch failed:[" + err + "]");
        }).finally(() => {
            this.#flushPendingRequestBuffer();
        });
    }

    /**
     * Use the browser details that an earlier page stored, so that the requests of this page do not wait for them.
     * The details of another browser version are not used, and what the browser says now replaces them.
     * @private
     */
    #useStoredClientHints = () => {
        var stored = this.#getValueFromStorage("cly_browser");
        if (this.#uaClientHintsStatus !== "pending" || !stored || !stored.hints || stored.of !== currentUserAgentString()) {
            return;
        }
        this.#log(logLevelEnums.DEBUG, "ua_logic, using the hints stored on an earlier page:[" + JSON.stringify(stored.hints) + "]");
        this.#uaClientHints = stored.hints;
        this.#flushPendingRequestBuffer();
    }

    /**
     * Store the browser details for the next pages. They are not stored for an ignored visitor, nor in a cookie, which
     * would go to the site with every request.
     * @private
     */
    #storeClientHints = () => {
        if (this.#uaClientHintsStatus !== "resolved" || this.ignore_visitor || !(this.#lsSupport || typeof this.storage === "object")) {
            return;
        }
        var hints = {};
        ["platform", "platformVersion", "model", "browserName", "browserVersion", "windowsVersion"].forEach((name) => {
            hints[name] = this.#uaClientHints[name];
        });
        var details = { of: currentUserAgentString(), hints: hints };
        if (JSON.stringify(details) !== JSON.stringify(this.#getValueFromStorage("cly_browser"))) {
            this.#setValueInStorage("cly_browser", details);
        }
    }

    /**
     * Makes the metrics of a session start or of recordMetrics again, now that the client hints are there. Any other
     * request stays as it is, and the agent evidence stays what it was when the request was made
     * @param {Object} request - a request that is not in the queue yet
     */
    #renewMetrics = (request) => {
        var recorded = this.#recordedMetrics.get(request);
        if (!request.begin_session && !recorded) {
            return;
        }
        var agent = JSON.parse(request.metrics)._agent;
        var metrics = Object.assign(this.#getMetrics(), recorded);
        if (agent) {
            metrics._agent = agent;
        }
        request.metrics = JSON.stringify(metrics);
    };

    /**
     * Flush pending request buffer after client hints resolution.
     * Re-computes metrics for any buffered begin_session request, and for
     * the ones of recordMetrics, so that high-entropy Client Hints values
     * are included. All other buffered requests are pushed to the queue
     * unchanged, preserving order.
     * @private
     */
    #flushPendingRequestBuffer = () => {
        // Clear safety timeout
        if (this.#clientHintsBufferTimeoutId) {
            sdkClearTimeout(this.#clientHintsBufferTimeoutId);
            this.#clientHintsBufferTimeoutId = null;
        }

        var buffer = this.#pendingRequestBuffer;
        this.#pendingRequestBuffer = null; // disable buffering — subsequent calls go directly to queue

        // a session that waits for the consent of the visitor gets the hints too
        this.#heldRequests.forEach(this.#renewMetrics);

        if (!buffer || buffer.length === 0) {
            return;
        }

        this.#log(logLevelEnums.DEBUG, "ua_logic, flushing [" + buffer.length + "] pending request(s) after client hints resolution");

        for (var i = 0; i < buffer.length; i++) {
            var request = buffer[i];
            // Re-compute metrics with now-resolved hints
            if (this.#mayWork(featureEnums.METRICS)) {
                this.#renewMetrics(request);
            }
            this.#makeRoomForRequest();
            this.#requestQueue.push(request);
        }
        this.#saveRequestQueue();
    }

    /**
     * Fetch and set server configuration
     * Retrieves server-side settings and behavior configurations
     * @private
     */
    #getAndSetServerConfig = () => {
        if (this.device_id === "[CLY]_temp_id") {
            this.#log(logLevelEnums.INFO, "server_config, Device ID is temporary, not fetching server config");
            this.#resolveProvisionalLogs("device id is temporary so no server config will be fetched");
            return false;
        }
        if (this.#consentUndecided()) {
            this.#log(logLevelEnums.INFO, "server_config, The visitor has not decided about the consent yet, so the server config is fetched later");
            return false;
        }
        if (this.#isSCDisabled) {
            this.#log(logLevelEnums.INFO, "server_config, SDK behavior sync is disabled, not fetching server config");
            this.#resolveProvisionalLogs("SDK behavior settings sync is disabled");
            this.#settleEarlyContentTriggers(false);
            return false;
        }
        this.#log(logLevelEnums.INFO, "server_config, Fetching server config");
        var params = { method: "sc" };
        this.#addBaseParams(params);
        if (this.#requestCompressionEnabled) {
            params.gzip = 1;
        }
        if (!this.#autoContentTriggersDisabled) {
            params.jt = 1;
        }
        // the guides this user may see come with the answer, so they need no request of their own at start. Asked for
        // whenever the content consent allows, as the Guides switch may not be known before this answer
        var asksGuides = this.#visitAllowsGuides();
        if (asksGuides) {
            params.gd = "tour";
            // what the server needs to add each guide's embed, as the guide list request sends it
            Object.assign(params, this.#contentDisplayParams());
            this.#settingsGuidesFor = this.device_id;
        }
        var scStart = Date.now();
        var sentUrl = this.url;
        var gotGuides = false;
        this.#settingsOnTheWay = true;
        this.#makeNetworkRequest("server_config", this.url + this.#readPath, params, (err, params, responseText) => {
            if (err) {
                // error has been logged by the request function
                this.#resolveProvisionalLogs("server config request failed");
                this.#settleEarlyContentTriggers(false);
                this.#settingsGuidesAnswered(asksGuides, params.device_id, gotGuides);
                return;
            }
            if (params.app_key !== this.app_key || sentUrl !== this.url) {
                this.#log(logLevelEnums.DEBUG, "server_config, Ignoring the answer for a previous app key or server URL");
                this.#settingsGuidesAnswered(asksGuides, params.device_id, gotGuides);
                return;
            }
            try {
                var config = JSON.parse(responseText);
                // the guides belong to this user and this moment: kept out of the stored settings
                if (config && typeof config === "object" && Object.prototype.hasOwnProperty.call(config, "guides")) {
                    if (params.device_id === this.#guideListFresh.deviceId && scStart < this.#guideListFresh.after) {
                        // asked before guide calls were sent again: the list that follows them replaces it
                        gotGuides = "old";
                    }
                    else if (asksGuides && Array.isArray(config.guides) && params.device_id === this.device_id) {
                        this.#settingsGuides = { deviceId: params.device_id, guides: config.guides };
                        this.#contentConsentUntold = false;
                        gotGuides = true;
                    }
                    delete config.guides;
                }
                this.#log(logLevelEnums.INFO, "server_config, Config fetched successfully:[" + JSON.stringify(config) + "]");
                // the connection test flag is read here, from a live response, and stripped
                // before anything caches or mirrors the config. It is never persisted, so a
                // page load or another tab can never replay a battery
                var armed = !!(config && config.ct);
                if (config && typeof config.ct !== "undefined") {
                    delete config.ct;
                }
                var gzipAccepted = !!(config && config.gzip === true);
                if (config && typeof config.gzip !== "undefined") {
                    delete config.gzip;
                }
                if (this.#requestCompressionEnabled) {
                    this.#gzipAcceptingUrl = gzipAccepted ? sentUrl : null;
                    if (gzipAccepted && this.#requestCompressionBlocked) {
                        this.#requestCompressionBlocked = false;
                        this.#log(logLevelEnums.INFO, "server_config, A behavior settings answer says that the server reads compressed bodies, requests are compressed again");
                    }
                    this.#log(logLevelEnums.DEBUG, "server_config, The server " + (gzipAccepted ? "reads" : "does not say it reads") + " compressed request bodies");
                }
                if (config) {
                    this.#populateServerConfig(config);
                    this.#syncPushWorkerConfig();
                }
                this.#storeIfInitApp("cly_config", JSON.stringify(config));
                // only a live response decides log gathering, the stored config applied above never does
                this.#applyLogGatheringConfig(config ? config.lg : undefined);
                if (armed) {
                    this.#runConnectionTest(Date.now() - scStart);
                }
                this.#settleEarlyContentTriggers(!!config);
            }
            catch (ex) {
                this.#log(logLevelEnums.DEBUG, "server_config, Had an issue while parsing the response: " + ex);
                this.#resolveProvisionalLogs("server config response could not be parsed");
                this.#settleEarlyContentTriggers(false);
            }
            this.#settingsGuidesAnswered(asksGuides, params.device_id, gotGuides);
        }, true, true);
        sdkClearTimeout(this.#serverConfigTimer);
        this.#serverConfigTimer = sdkSetTimeout(() => {
            this.#getAndSetServerConfig();
        }, this.#SCInterval * 60 * 60 * 1000);
        return asksGuides;
    }

    /**
     * Run the connection test battery the server armed, then report through the request queue.
     * Probes are bare parameterless GETs that never reach application work, so this needs no
     * consent and can write nothing. Nothing about the run is persisted: the only guard is the
     * in-memory flag below, which stops a second armed response from starting a parallel run.
     * @private
     * @param {Number} scMs - latency of the config fetch that delivered the flag
     */
    #runConnectionTest = (scMs) => {
        if (this.#connectionTestRunning) {
            this.#log(logLevelEnums.DEBUG, "connection_test, A battery is already in flight, ignoring this delivery");
            return;
        }
        if (!this.#SCTrackingAll || !this.#SCNetwork) {
            this.#log(logLevelEnums.INFO, "connection_test, The behavior settings turned tracking or networking off, so the test does not run");
            return;
        }
        this.#log(logLevelEnums.INFO, "connection_test, Server armed a connection test, running the battery");
        this.#connectionTestRunning = true;

        runConnectionTest({
            url: this.url,
            sdkName: this.#sdkName,
            sdkVersion: this.#sdkVersion,
            sc: { status: 200, ms: scMs },
            // the Tier 2 routes send no CORS headers, so a browser can only reach them
            // opaquely; elsewhere they are irrelevant
            tier2: isBrowser ? "cors-first" : "unsupported",
            headers: this.headers,
            probe: probeViaFetch
        }).then((report) => {
            this.#connectionTestRunning = false;
            this.#log(logLevelEnums.INFO, "connection_test, Battery finished, queueing report:[" + JSON.stringify(report) + "]");
            this.#toRequestQueue({ ct_results: JSON.stringify(capReport(report)) });
        }).catch((error) => {
            this.#connectionTestRunning = false;
            this.#log(logLevelEnums.ERROR, "connection_test, Battery failed: " + error);
        });
    }

    /**
     *  Reads a whole-number SDK behavior setting: a valid value is used, for a missing or an invalid one, which is logged
     *  as a warning, the developer's value or the default
     *  @param {Object} cache - the settings of the answer
     *  @param {String} key - the setting
     *  @param {Number} min - the lowest valid value
     *  @returns {Number} the value to use
     */
    #wholeNumberSetting = (cache, key, min) => {
        if (!Object.prototype.hasOwnProperty.call(cache, key)) {
            return this.#developerSC[key];
        }
        if (isWholeNumberFrom(cache[key], min)) {
            return cache[key];
        }
        return this.#ignoredSetting(key, cache[key]);
    };

    /**
     *  Logs an invalid SDK behavior setting and gives back the developer's value or the default
     *  @param {String} key - the setting
     *  @param {Varies} value - the invalid value
     *  @returns {Number} the developer's value or the default
     */
    #ignoredSetting = (key, value) => {
        this.#log(logLevelEnums.WARNING, "populateServerConfig, The behavior setting [" + key + "] has an invalid value and is ignored: [" + value + "]");
        this.#HealthCheck.recordLogCode("w121");
        return this.#developerSC[key];
    };

    /**
     *  Tells whether the settings of an answer give a true/false setting. A value other than true or false is ignored with
     *  a warning, as if the setting were missing
     *  @param {Object} cache - the settings of the answer
     *  @param {String} key - the setting
     *  @returns {Boolean} true when the setting is given as true or false
     */
    #hasBooleanSetting = (cache, key) => {
        if (!Object.prototype.hasOwnProperty.call(cache, key)) {
            return false;
        }
        if (typeof cache[key] === "boolean") {
            return true;
        }
        this.#log(logLevelEnums.WARNING, "populateServerConfig, The behavior setting [" + key + "] must be true or false and is ignored: [" + cache[key] + "]");
        this.#HealthCheck.recordLogCode("w121");
        return false;
    };

    /**
     *  Reads a list or a map SDK behavior setting: a value of the right shape is used, a missing one is empty, and so is
     *  one of another shape, which is logged as a warning
     *  @param {Object} cache - the settings of the answer
     *  @param {String} key - the setting
     *  @param {Boolean} isMap - true for a setting that maps event keys to lists, false for a list
     *  @returns {Varies} the value to use
     */
    #shapedSetting = (cache, key, isMap) => {
        var none = isMap ? {} : [];
        if (!Object.prototype.hasOwnProperty.call(cache, key)) {
            return none;
        }
        var value = cache[key];
        if (isMap ? (value && typeof value === "object" && !Array.isArray(value)) : Array.isArray(value)) {
            return value;
        }
        this.#log(logLevelEnums.WARNING, "populateServerConfig, The behavior setting [" + key + "] must be " + (isMap ? "an object" : "a list") + " and is ignored: [" + JSON.stringify(value) + "]");
        this.#HealthCheck.recordLogCode("w121");
        return none;
    };

    /**
     * Populate server configuration with received settings
     * Updates internal server configuration settings based on server response. A setting that is not in it, or is invalid,
     * has the value the site gave at init, or the default
     * @private
     * @param {Object} mainCache - Server configuration response object
     */
    #populateServerConfig = (mainCache) => {
        if (!mainCache || typeof mainCache !== "object") {
            return;
        }
        // the content triggers come next to the settings, also when the settings are empty
        this.#SCContentTriggers = this.#autoContentTriggersDisabled ? null : this.#readContentTriggers(mainCache.jt);
        if (!mainCache.c || typeof mainCache.c !== "object") {
            return;
        }
        var cache = mainCache.c;

        this.#SCNetwork = this.#hasBooleanSetting(cache, "networking") ? cache.networking : true;
        this.#SCTrackingAll = this.#hasBooleanSetting(cache, "tracking") ? cache.tracking : true;
        this.#SCAgentSignals = this.#hasBooleanSetting(cache, "ags") ? cache.ags : this.#developerSC.ags;
        this.#SCIgnoreAgents = this.#hasBooleanSetting(cache, "iga") ? cache.iga : this.#developerSC.iga;
        this.#agentBehaviorEnabled = this.#hasBooleanSetting(cache, "agb") ? cache.agb : this.#developerSC.agb;
        if (this.#agentBlocked()) {
            this.#dropPageRequests();
        }
        this.#SCSizeReqQueue = this.#wholeNumberSetting(cache, "rqs", 1);
        this.#SCSizeEventBatch = this.#wholeNumberSetting(cache, "eqs", 1);
        this.#SCIntervalSessionUpdate = this.#wholeNumberSetting(cache, "sui", 1);
        this.#SCIntervalContent = this.#wholeNumberSetting(cache, "czi", 15) * 1000;
        // "ecz" decides only the content zone entry at init, on the first answer of a first start, or when offline mode ends
        this.#SCEnableContent = this.#hasBooleanSetting(cache, "ecz") ? cache.ecz : false;
        // the Guides switch of SDK Manager: off by default, and while it is off the SDK asks for no guides
        this.#SCEnableGuides = this.#hasBooleanSetting(cache, "eg") ? cache.eg : false;
        var consentRequired = this.#hasBooleanSetting(cache, "cr") ? cache.cr : this.#developerSC.cr;
        if (consentRequired !== this.#SCEnableConsentRequired || Object.prototype.hasOwnProperty.call(cache, "cr")) {
            this.#SCEnableConsentRequired = consentRequired;
            this.#releaseHeldLogLines();
            this.#giveInitialConsents();
        }
        // the guides need the content consent, so they start or stop once both settings are known
        this.#syncGuides();
        this.#syncBehaviorWatch();
        this.#SCTrackingSession = this.#hasBooleanSetting(cache, "st") ? cache.st : true;
        this.#SCTrackingCrashes = this.#hasBooleanSetting(cache, "crt") ? cache.crt : true;
        this.#SCTrackingViews = this.#hasBooleanSetting(cache, "vt") ? cache.vt : true;
        this.#setAutomaticViewTracking(this.#hasBooleanSetting(cache, "avt") ? cache.avt : this.#developerSC.avt);
        this.#serverAutoSessions = this.#hasBooleanSetting(cache, "ast") ? cache.ast : undefined;
        this.#syncAutomaticSessions();
        this.#serverAutoCrashes = this.#hasBooleanSetting(cache, "acr") ? cache.acr : undefined;
        this.#syncAutomaticCrashes();
        this.#SCTrackingEvents = this.#hasBooleanSetting(cache, "cet") ? cache.cet : true;
        this.#SCLimitKeyLength = this.#wholeNumberSetting(cache, "lkl", 1);
        this.#SCLimitValueSize = this.#wholeNumberSetting(cache, "lvs", 1);
        this.#SCLimitSegmentationValues = this.#wholeNumberSetting(cache, "lsv", 1);
        this.#SCLimitBreadcrumbCount = this.#wholeNumberSetting(cache, "lbc", 1);
        this.#SCLimitStackTraceLinesPerThread = this.#wholeNumberSetting(cache, "ltlpt", 1);
        this.#SCLimitStackTraceLineLength = this.#wholeNumberSetting(cache, "ltl", 1);
        this.#SCInterval = this.#wholeNumberSetting(cache, "scui", 1);
        this.#ltGiven = this.#hasBooleanSetting(cache, "lt");
        this.#SCTrackingLocation = this.#ltGiven ? cache.lt : true;
        this.#SCDropOldRequestTime = this.#wholeNumberSetting(cache, "dort", 0);
        this.#SCUserPropertyCacheLimit = this.#wholeNumberSetting(cache, "upcl", 1);
        this.#SCEnableRefreshContentZone = this.#hasBooleanSetting(cache, "rcz") ? cache.rcz : true;
        this.#SCBackoffMechanismEnabled = this.#hasBooleanSetting(cache, "bom") ? cache.bom : this.#developerSC.bom;
        this.#SCBackoffAcceptedTimeout = this.#wholeNumberSetting(cache, "bom_at", 1);
        if (typeof cache.bom_rqp === "undefined") {
            this.#SCBackoffRQPercentage = this.#developerSC.bom_rqp;
        }
        else {
            this.#SCBackoffRQPercentage = typeof cache.bom_rqp === "number" && cache.bom_rqp > 0 && cache.bom_rqp <= 1 ? cache.bom_rqp : this.#ignoredSetting("bom_rqp", cache.bom_rqp);
        }
        this.#SCBackoffRequestAge = this.#wholeNumberSetting(cache, "bom_ra", 1);
        this.#SCBackoffDuration = this.#wholeNumberSetting(cache, "bom_d", 1);
        this.#SCEventBlacklist = this.#shapedSetting(cache, "eb", false);
        this.#SCEventWhitelist = this.#shapedSetting(cache, "ew", false);
        this.#SCUserPropertyBlacklist = this.#shapedSetting(cache, "upb", false);
        this.#SCUserPropertyWhitelist = this.#shapedSetting(cache, "upw", false);
        this.#SCSegmentationBlacklist = this.#shapedSetting(cache, "sb", false);
        this.#SCSegmentationWhitelist = this.#shapedSetting(cache, "sw", false);
        this.#SCEventSegmentationBlacklist = this.#shapedSetting(cache, "esb", true);
        this.#SCEventSegmentationWhitelist = this.#shapedSetting(cache, "esw", true);
        this.#SCJourneyTriggerEvents = this.#shapedSetting(cache, "jte", false);
        this.#SCJourneyTriggerViews = this.#shapedSetting(cache, "jtv", false);
    };

    /**
     * Reads the content triggers ("jt") that come next to the settings ("c") in a behavior settings answer
     * @private
     * @param {Object} value - the "jt" value of the answer: { e: [event keys], v: [view names], p: [user properties] }
     * @returns {Object|null} { e, v, p }: the event keys, view names and user properties whose recording makes the SDK
     * ask for content right away; null when the answer has no content triggers or an invalid value, so the journey
     * trigger events apply
     */
    #readContentTriggers = (value) => {
        var triggers = { e: [], v: [], p: [] };
        if (typeof value === "undefined") {
            return null;
        }
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            this.#log(logLevelEnums.WARNING, "server_config, Content triggers (jt) must be an object, ignoring them: [" + JSON.stringify(value) + "]");
            this.#HealthCheck.recordLogCode("w121");
            return null;
        }
        var lists = ["e", "v", "p"];
        for (var i = 0; i < lists.length; i++) {
            var list = value[lists[i]];
            if (typeof list === "undefined") {
                continue;
            }
            if (!Array.isArray(list)) {
                this.#log(logLevelEnums.WARNING, "server_config, Content triggers (jt) list [" + lists[i] + "] must be an array, ignoring it");
                this.#HealthCheck.recordLogCode("w121");
                continue;
            }
            triggers[lists[i]] = list.filter((item) => typeof item === "string" && item !== "");
        }
        return triggers;
    };

    /**
     * Initialize the Countly
     * @param {Object} ob - config object
     */
    #initialize = (ob) => {
        this.#ignoreReferrers = getConfig("ignore_referrers", ob, []);
        this.#trackFormValues = getConfig("track_form_values", ob, true);
        this.#failTimeoutAmount = this.#limitOrDefault(getConfig("fail_timeout", ob, configurationDefaultValues.FAIL_TIMEOUT_AMOUNT), configurationDefaultValues.FAIL_TIMEOUT_AMOUNT);
        this.#inactivityTime = getConfig("inactivity_time", ob, configurationDefaultValues.INACTIVITY_TIME);
        this.#useSessionCookie = getConfig("use_session_cookie", ob, true);
        this.#developerAutoSessions = getConfig("manual_session_control", ob, true) === false;
        this.#sessionsLeftToSite = getConfig("manual_session_control", ob, false) === true;
        this.#sessionCookieTimeout = getConfig("session_cookie_timeout", ob, configurationDefaultValues.SESSION_COOKIE_TIMEOUT);
        this.#offlineMode = getConfig("offline_mode", ob, false);
        this.#sdkName = getConfig("sdk_name", ob, SDK_NAME);
        this.#sdkVersion = getConfig("sdk_version", ob, SDK_VERSION);
        this.#beatInterval = getConfig("interval", ob, configurationDefaultValues.BEAT_INTERVAL);

        this.getViewName = getConfig("getViewName", ob, Countly.getViewName);
        this.getViewUrl = getConfig("getViewUrl", ob, Countly.getViewUrl);
        this.getSearchQuery = getConfig("getSearchQuery", ob, Countly.getSearchQuery);
        this.DeviceIdType = Countly.DeviceIdType; // it is Countly device Id type Enums for clients to use
        this.namespace = getConfig("namespace", ob, "");
        this.clearStoredId = getConfig("clear_stored_id", ob, false);
        this.onload = getConfig("onload", ob, []);
        this.utm = getConfig("utm", ob, { source: true, medium: true, campaign: true, term: true, content: true });
        this.ignore_prefetch = getConfig("ignore_prefetch", ob, true);
        var rcAutoOptinGiven = getConfig("rc_automatic_optin_for_ab", ob, undefined);
        this.rcAutoOptinAb = !!rcAutoOptinGiven;
        this.#rcAutoOptinTurnedOff = typeof rcAutoOptinGiven !== "undefined" && !rcAutoOptinGiven;
        this.useExplicitRcApi = getConfig("use_explicit_rc_api", ob, true);
        this.debug = getConfig("debug", ob, false);
        var logListener = getConfig("log_listener", ob, null);
        this.#logListener = typeof logListener === "function" ? logListener : null;
        if (logListener !== null && !this.#logListener) {
            this.#log(logLevelEnums.WARNING, "initialize, log_listener must be a function, ignoring it");
        }
        this.test_mode = getConfig("test_mode", ob, false);
        this.test_mode_eq = getConfig("test_mode_eq", ob, false);
        this.metrics = getConfig("metrics", ob, {});
        this.headers = getConfig("headers", ob, {});
        this.app_version = getConfig("app_version", ob, "0.0");
        this.country_code = getConfig("country_code", ob, null);
        this.city = getConfig("city", ob, null);
        this.ip_address = getConfig("ip_address", ob, null);
        var gps = getConfig("location", ob, null);
        this.#gpsCoordinates = null;
        if (gps !== null && typeof gps !== "undefined") {
            this.#gpsCoordinates = this.#coordinates(gps);
            if (this.#gpsCoordinates === null) {
                this.#log(logLevelEnums.WARNING, "initialize, location must be the latitude and longitude in decimal degrees, separated by a comma, ignoring it:[" + gps + "]");
                this.#HealthCheck.recordLogCode("w121");
            }
        }
        if (Boolean(this.country_code) !== Boolean(this.city)) {
            this.#log(logLevelEnums.WARNING, "initialize, city and country_code should be given together, as the server places a city only together with its country");
            this.#HealthCheck.recordLogCode("w770");
        }
        this.#locationOffByApp = getConfig("disable_location", ob, false) === true;
        var userProperties = getConfig("user_properties", ob, null);
        this.#initialUserProperties = null;
        if (userProperties !== null && typeof userProperties !== "undefined") {
            if (typeof userProperties === "object" && !Array.isArray(userProperties) && Object.keys(userProperties).length) {
                this.#initialUserProperties = userProperties;
            }
            else {
                this.#log(logLevelEnums.WARNING, "initialize, user_properties must be an object with at least one property, ignoring it");
                this.#HealthCheck.recordLogCode("w121");
            }
        }
        this.ignore_bots = getConfig("ignore_bots", ob, true);
        this.force_post = getConfig("force_post", ob, true);
        this.remote_config = getConfig("remote_config", ob, false);
        this.ignore_visitor = getConfig("ignore_visitor", ob, false);
        this.track_domains = !isBrowser ? undefined : getConfig("track_domains", ob, true);
        this.storage = getConfig("storage", ob, "default");
        if (this.storage === "cookie") {
            this.#lsSupport = false;
        }
        this.enableOrientationTracking = !isBrowser ? undefined : getConfig("enable_orientation_tracking", ob, true);
        this.#autoViewTracking = isBrowser && getConfig("enable_automatic_view_tracking", ob, false) === true;
        this.#autoViewExclusions = getConfig("automatic_view_tracking_exclusions", ob, []);
        this.#autoViewMode = getConfig("automatic_view_tracking_mode", ob, "auto");
        if (["auto", "history", "hash"].indexOf(this.#autoViewMode) === -1) {
            this.#log(logLevelEnums.WARNING, "initialize, automatic_view_tracking_mode is \"auto\", \"history\" or \"hash\", not [" + this.#autoViewMode + "], so \"auto\" is used");
            this.#autoViewMode = "auto";
        }
        this.heatmapWhitelist = getConfig("heatmap_whitelist", ob, []);
        this.contentWhitelist = getConfig("content_whitelist", ob, []);
        var guideNavigationCallback = getConfig("guide_navigation_callback", ob, null);
        if (guideNavigationCallback && typeof guideNavigationCallback !== "function") {
            this.#log(logLevelEnums.WARNING, "initialize, guide_navigation_callback must be a function, ignoring it:[" + guideNavigationCallback + "]");
        }
        this.#guideNavigationCallback = typeof guideNavigationCallback === "function" ? guideNavigationCallback : null;
        var globalContentSegmentation = getConfig("global_content_segmentation", ob, null);
        if (globalContentSegmentation !== null) {
            this.#setGlobalContentSegmentation(globalContentSegmentation, "initialize");
        }
        var contentTheme = getConfig("content_theme", ob, null);
        if (contentTheme !== null) {
            this.#setContentTheme(contentTheme, "initialize");
        }
        this.salt = getConfig("salt", ob, null);
        this.push_vapid_public_key = getConfig("push_vapid_public_key", ob, null);
        this.push_service_worker_path = getConfig("push_service_worker_path", ob, "/countly_sw.js");
        // null means Countly's own folder next to the worker file, not "/"
        this.push_service_worker_scope = getConfig("push_service_worker_scope", ob, null);
        this.push_service_worker_registration = getConfig("push_service_worker_registration", ob, null);
        this.push_auto_register = getConfig("push_auto_register", ob, true);
        this.push_subscribe_timeout = getConfig("push_subscribe_timeout", ob, pushConstants.SUBSCRIBE_TIMEOUT_MS);
        var pushListener = getConfig("push_notification_listener", ob, null);
        this.#pushNotificationListener = typeof pushListener === "function" ? pushListener : null;
        this.#HealthCheck.loadState();
        this.#crashFilterCallback = getConfig("crash_filter_callback", ob, null);

        this.#serverConfigCache = this.#getValueFromStorage("cly_config");
        if (!this.#serverConfigCache) {
            this.#serverConfigCache = getConfig("behavior_settings", ob, {});
            this.#setValueInStorage("cly_config", JSON.stringify(this.#serverConfigCache));
        }
        this.#settingsStoredAtInit = !!(this.#serverConfigCache && this.#serverConfigCache.c && typeof this.#serverConfigCache.c === "object");
        this.#populateServerConfig(this.#serverConfigCache);
        // the settings in use at init decide the entry, also when an answer arrives before init ends
        this.#contentZoneEnabledAtInit = this.#SCEnableContent;

        // only an app that turned the opt-in off leaves the legacy API, on which the server always enrolls the user
        if (this.#rcAutoOptinTurnedOff && !this.useExplicitRcApi) {
            this.#log(logLevelEnums.WARNING, "initialize, Auto opting is disabled, switching to explicit RC API");
            this.useExplicitRcApi = true;
        }

        if (!Array.isArray(this.#ignoreReferrers)) {
            this.#ignoreReferrers = [];
        }

        var givenUrl = getConfig("url", ob, "");
        if (absoluteServerUrl(givenUrl) === null) {
            this.#log(logLevelEnums.ERROR, "initialize, The server URL must be an http or https URL, or a path of this site, the SDK does not start:[" + givenUrl + "]");
            this.ignore_visitor = true;
        }
        else if (!/^\s*(https?:\/\/|\/)/i.test(String(givenUrl))) {
            this.#log(logLevelEnums.WARNING, "initialize, The server URL does not start with 'https://', 'http://' or '/', so it is used as a path of this page:[" + this.url + "]");
        }
        else if (typeof givenUrl === "string" && givenUrl.length > 1 && givenUrl.charAt(givenUrl.length - 1) === "/") {
            this.#log(logLevelEnums.WARNING, "initialize, Removed the trailing '/' characters of the server URL, using:[" + this.url + "]");
        }
        if (typeof this.app_key !== "string" || !this.app_key || this.app_key === "YOUR_APP_KEY") {
            this.#log(logLevelEnums.ERROR, "initialize, The app key must be a non-empty string other than YOUR_APP_KEY, the SDK does not start:[" + this.app_key + "]");
            this.ignore_visitor = true;
        }
        var configuredContentInterval = getConfig("content_zone_timer_interval", ob, 30);
        if (!isWholeNumberFrom(configuredContentInterval, 15)) {
            this.#log(logLevelEnums.WARNING, "initialize, content_zone_timer_interval must be a whole number of at least 15 seconds, using 30 instead of:[" + configuredContentInterval + "]");
            this.#HealthCheck.recordLogCode("w121");
        }
        var configuredDropAge = getConfig("request_drop_age_hours", ob, 0);
        if (!isWholeNumberFrom(configuredDropAge, 0)) {
            this.#log(logLevelEnums.WARNING, "initialize, request_drop_age_hours must be a whole number of 0 or more, keeping every request instead of:[" + configuredDropAge + "]");
            this.#HealthCheck.recordLogCode("w121");
        }
        [
            ["queue_size", configurationDefaultValues.QUEUE_SIZE],
            ["max_events", configurationDefaultValues.MAX_EVENT_BATCH],
            ["session_update", configurationDefaultValues.SESSION_UPDATE],
            ["fail_timeout", configurationDefaultValues.FAIL_TIMEOUT_AMOUNT],
            ["max_key_length", configurationDefaultValues.MAX_KEY_LENGTH],
            ["max_value_size", configurationDefaultValues.MAX_VALUE_SIZE],
            ["max_segmentation_values", configurationDefaultValues.MAX_SEGMENTATION_VALUES],
            ["max_breadcrumb_count", configurationDefaultValues.MAX_BREADCRUMB_COUNT],
            ["max_stack_trace_lines_per_thread", configurationDefaultValues.MAX_STACKTRACE_LINES_PER_THREAD],
            ["max_stack_trace_line_length", configurationDefaultValues.MAX_STACKTRACE_LINE_LENGTH]
        ].forEach(([option, fallback]) => {
            var givenLimit = getConfig(option, ob, fallback);
            if (!isWholeNumberFrom(givenLimit, 1)) {
                this.#log(logLevelEnums.WARNING, "initialize, " + option + " must be a whole number of at least 1, using [" + fallback + "] instead of:[" + givenLimit + "]");
                this.#HealthCheck.recordLogCode("w121");
            }
        });
        var configuredRequestTimeout = getConfig("request_timeout_duration", ob, 30);
        if (!isWholeNumberFrom(configuredRequestTimeout, 1)) {
            this.#log(logLevelEnums.WARNING, "initialize, request_timeout_duration must be a whole number of at least 1 second, using 30 instead of:[" + configuredRequestTimeout + "]");
            this.#HealthCheck.recordLogCode("w121");
        }
        var configuredPictureSize = getConfig("max_value_size_picture", ob, 4096);
        if (!isWholeNumberFrom(configuredPictureSize, 1)) {
            this.#log(logLevelEnums.WARNING, "initialize, max_value_size_picture must be a whole number of at least 1, using 4096 instead of:[" + configuredPictureSize + "]");
            this.#HealthCheck.recordLogCode("w121");
        }
        if (this.#getValueFromStorage("cly_ignore")) {
            // opted out user
            this.ignore_visitor = true;
        }
        if (this.#waitsForVisitor) {
            if (!this.ignore_visitor) {
                this.#showVisitor(ob);
            }
            // the visitor may never open the page, so nothing is recorded or sent until then
            this.ignore_visitor = true;
            return;
        }
        this.#checkIgnore();
        this.#startAgentSignals();

        if (isBrowser) {
            if (window.name && window.name.indexOf("cly:") === 0) {
                try {
                    this.passed_data = JSON.parse(window.name.replace("cly:", ""));
                }
                catch (ex) {
                    this.#log(logLevelEnums.ERROR, "initialize, Could not parse name: " + window.name + ", error: " + ex);
                }
            }
            else if (location.hash && location.hash.indexOf("#cly:") === 0) {
                try {
                    var hashData = location.hash.slice(5);
                    // browsers percent-encode the quotes of the JSON in the hash; a hash without escapes is parsed as it is
                    if (/%[0-9A-Fa-f]{2}/.test(hashData)) {
                        hashData = decodeURIComponent(hashData);
                    }
                    this.passed_data = JSON.parse(hashData);
                }
                catch (ex) {
                    this.#log(logLevelEnums.ERROR, "initialize, Could not parse hash: " + location.hash + ", error: " + ex);
                }
            }
        }

        if (Array.isArray(this.contentWhitelist)) {
            this.contentWhitelist.push(this.url);
            this.contentWhitelist = this.contentWhitelist.map((e) => {
                // remove trailing slashes from the entries
                return stripTrailingSlash(e);
            });
        }

        if ((this.passed_data && this.passed_data.app_key && this.passed_data.app_key === this.app_key) || (this.passed_data && !this.passed_data.app_key && this.#global)) {
            if (this.passed_data.token && this.passed_data.purpose) {
                if (this.passed_data.token !== this.#getValueFromStorage("cly_old_token")) {
                    this.#setToken(this.passed_data.token);
                    this.#setValueInStorage("cly_old_token", this.passed_data.token);
                }
                var strippedList = [];
                // if whitelist is provided is an array
                if (Array.isArray(this.heatmapWhitelist)) {
                    this.heatmapWhitelist.push(this.url);
                    strippedList = this.heatmapWhitelist.map((e) => {
                        // remove trailing slashes from the entries
                        return stripTrailingSlash(e);
                    });
                }
                else {
                    strippedList = [this.url];
                }
                // if the passed url is in the whitelist proceed
                if (strippedList.includes(this.passed_data.url)) {
                    if (this.passed_data.purpose === "heatmap") {
                        this.ignore_visitor = true;
                        showLoader();
                        // servers let browsers keep this file for a year, so each SDK version asks for it under its own address
                        loadJS(this.passed_data.url + "/views/heatmap.js?v=" + SDK_VERSION, hideLoader);
                    }
                }
            }
        }

        this.#ignoredByChoice = !!this.#getValueFromStorage("cly_ignore") || !!getConfig("ignore_visitor", ob, false);
        if (this.ignore_visitor) {
            this.#log(logLevelEnums.WARNING, "initialize, ignore_visitor:[" + this.ignore_visitor + "], this user will not be tracked");
            this.#resolveProvisionalLogs("visitor is ignored so no server config will be fetched");
            // a prerendered, bot or heatmap visit is ignored too, but must not withdraw the worker's details
            if (this.#ignoredByChoice && this.#isPushConfigured() && this.#isPushSupported(false)) {
                this.#findPushRegistration().then(this.#syncPushWorkerConfig);
            }
            return;
        }

        this.#migrate();
        this.#useStoredClientHints();

        this.#tabStore = this.#canUseTabStore();
        if (this.#tabStore) {
            if (this.#isOpenersCopy()) {
                this.#setTabValue("cly_queue", []);
                this.#setTabValue("cly_event", []);
            }
            // each tab sends what it recorded; a reload, or a return after the tab was discarded, finds what it had not sent
            var ownRequests = this.#getTabValue("cly_queue");
            if (this.#unreadableQueue(ownRequests, "cly_queue")) {
                this.#setTabValue("cly_queue", []);
            }
            this.#requestQueue = Array.isArray(ownRequests) ? ownRequests : [];
            var ownEvents = this.#getTabValue("cly_event");
            if (this.#unreadableQueue(ownEvents, "cly_event")) {
                this.#setTabValue("cly_event", []);
            }
            this.#eventQueue = Array.isArray(ownEvents) ? ownEvents : [];
            if (!document.hidden) {
                this.#takeHandedOver(false);
            }
            this.#listenForTabChanges();
        }
        else {
            // the request queue is always written to localStorage, so it is read back from there
            var storedRequests = this.#getValueFromStorage("cly_queue", true);
            if (this.#unreadableQueue(storedRequests, "cly_queue")) {
                this.#removeValueFromStorage("cly_queue", true);
            }
            this.#requestQueue = Array.isArray(storedRequests) ? storedRequests : [];
            var storedEvents = this.#getValueFromStorage("cly_event");
            if (this.#unreadableQueue(storedEvents, "cly_event")) {
                this.#removeValueFromStorage("cly_event");
            }
            this.#eventQueue = Array.isArray(storedEvents) ? storedEvents : [];
        }
        this.#remoteConfigs = this.#getValueFromStorage("cly_remote_configs") || {};

        // flag that indicates that the offline mode was enabled at the end of the previous app session 
        var tempIdModeWasEnabled = (this.#getValueFromStorage("cly_id") === "[CLY]_temp_id");
        var idBeforeClear = null;

        if (this.clearStoredId) {
            // retrieve stored device ID and type from local storage and use it to flush existing events
            if (this.#getValueFromStorage("cly_id") && !tempIdModeWasEnabled) {
                this.device_id = this.#getValueFromStorage("cly_id");
                this.#log(logLevelEnums.DEBUG, "initialize, temporarily using the previous device ID to flush existing events");
                this.#deviceIdType = this.#getValueFromStorage("cly_id_type");
                if (!this.#deviceIdType) {
                    this.#log(logLevelEnums.DEBUG, "initialize, No device ID type info from the previous session, falling back to DEVELOPER_SUPPLIED, for event flushing");
                    this.#deviceIdType = DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
                }
                // don't process async queue here, just send the events (most likely async data is for the new user)
                this.#sendEventsForced();
                idBeforeClear = { id: this.device_id, type: this.#deviceIdType };
                // set them back to their initial values
                this.device_id = undefined;
                this.#deviceIdType = DeviceIdTypeInternalEnums.SDK_GENERATED;
            }
            // then clear the storage so that a new device ID is set again later
            this.#log(logLevelEnums.INFO, "initialize, Clearing the device ID storage");
            this.#removeValueFromStorage("cly_id");
            this.#removeValueFromStorage("cly_id_type");
            this.#removeValueFromStorage("cly_id_before_offline");
            this.#removeValueFromStorage("cly_session");
            tempIdModeWasEnabled = false;
        }

        // init configuration is printed out here:
        // key values should be printed out as is
        if (this.#sdkName === SDK_NAME && this.#sdkVersion === SDK_VERSION) {
            this.#log(logLevelEnums.DEBUG, "initialize, SDK name:[" + this.#sdkName + "], version:[" + this.#sdkVersion + "]");
        } else {
            this.#log(logLevelEnums.DEBUG, "initialize, SDK name:[" + this.#sdkName + "], version:[" + this.#sdkVersion + "], default name:[" + SDK_NAME + "] and default version:[" + SDK_VERSION + "]");
        }
        this.#log(logLevelEnums.DEBUG, "initialize, stored server config:[" + JSON.stringify(this.#serverConfigCache) + "]");
        this.#log(logLevelEnums.DEBUG, "initialize, app_key:[" + this.app_key + "], url:[" + this.url + "]");
        this.#log(logLevelEnums.DEBUG, "initialize, device_id:[" + getConfig("device_id", ob, undefined) + "]");
        this.#log(logLevelEnums.DEBUG, "initialize, require_consent is enabled:[" + this.#SCEnableConsentRequired + "]");
        try {
            this.#log(logLevelEnums.DEBUG, "initialize, metric override:[" + JSON.stringify(this.metrics) + "]");
            var headerNames = this.headers && typeof this.headers === "object" ? Object.keys(this.headers) : [];
            this.#log(logLevelEnums.DEBUG, "initialize, header override:[" + headerNames.join(", ") + "]");
            // empty array is truthy and so would be printed if provided
            this.#log(logLevelEnums.DEBUG, "initialize, number of onload callbacks provided:[" + this.onload.length + "]");
            // if the utm object is different to default utm object print it here
            this.#log(logLevelEnums.DEBUG, "initialize, utm tags:[" + JSON.stringify(this.utm) + "]");
            // empty array printed if non provided
            if (this.#ignoreReferrers) {
                this.#log(logLevelEnums.DEBUG, "initialize, referrers to ignore :[" + JSON.stringify(this.#ignoreReferrers) + "]");
            }
            this.#log(logLevelEnums.DEBUG, "initialize, salt given:[" + !!this.salt + "]");
        }
        catch (e) {
            this.#log(logLevelEnums.ERROR, "initialize, Could not stringify some config object values");
        }
        this.#log(logLevelEnums.DEBUG, "initialize, app_version:[" + this.app_version + "]");

        // location info printed here
        this.#log(logLevelEnums.DEBUG, "initialize, provided location info; country_code:[" + this.country_code + "], city:[" + this.city + "], ip_address:[" + this.ip_address + "]");

        // print non vital values only if provided by the developer or differs from the default value
        if (this.namespace !== "") {
            this.#log(logLevelEnums.DEBUG, "initialize, namespace given:[" + this.namespace + "]");
        }
        if (this.clearStoredId) {
            this.#log(logLevelEnums.DEBUG, "initialize, clearStoredId flag set to:[" + this.clearStoredId + "]");
        }
        if (this.ignore_prefetch) {
            this.#log(logLevelEnums.DEBUG, "initialize, ignoring pre-fetching and pre-rendering from counting as real website visits :[" + this.ignore_prefetch + "]");
        }
        // if test mode is enabled warn the user
        if (this.test_mode) {
            this.#log(logLevelEnums.WARNING, "initialize, test_mode:[" + this.test_mode + "], request queue won't be processed");
        }
        if (this.test_mode_eq) {
            this.#log(logLevelEnums.WARNING, "initialize, test_mode_eq:[" + this.test_mode_eq + "], event queue won't be processed");
        }
        // if test mode is enabled warn the user
        if (this.heatmapWhitelist) {
            this.#log(logLevelEnums.DEBUG, "initialize, heatmap whitelist:[" + JSON.stringify(this.heatmapWhitelist) + "], these domains will be whitelisted");
        }
        // if storage is se to something other than local storage
        if (this.storage !== "default") {
            this.#log(logLevelEnums.DEBUG, "initialize, storage is set to:[" + this.storage + "]");
        }
        if (this.ignore_bots) {
            this.#log(logLevelEnums.DEBUG, "initialize, ignore traffic from bots :[" + this.ignore_bots + "]");
        }
        if (this.force_post) {
            this.#log(logLevelEnums.DEBUG, "initialize, forced post method for all requests:[" + this.force_post + "]");
        }
        if (this.remote_config) {
            this.#log(logLevelEnums.DEBUG, "initialize, remote_config callback provided:[" + !!this.remote_config + "]");
        }
        if (typeof this.rcAutoOptinAb === "boolean") {
            this.#log(logLevelEnums.DEBUG, "initialize, automatic RC optin is enabled:[" + this.rcAutoOptinAb + "]");
        }
        if (!this.useExplicitRcApi) {
            this.#log(logLevelEnums.WARNING, "initialize, will use legacy RC API. Consider enabling new API during init with use_explicit_rc_api flag");
        }
        if (this.track_domains) {
            this.#log(logLevelEnums.DEBUG, "initialize, tracking domain info:[" + this.track_domains + "]");
        }
        if (this.enableOrientationTracking) {
            this.#log(logLevelEnums.DEBUG, "initialize, enableOrientationTracking:[" + this.enableOrientationTracking + "]");
        }
        if (!this.#useSessionCookie) {
            this.#log(logLevelEnums.WARNING, "initialize, use_session_cookie is enabled:[" + this.#useSessionCookie + "]");
        }
        if (this.#offlineMode) {
            this.#log(logLevelEnums.DEBUG, "initialize, offline_mode:[" + this.#offlineMode + "], user info won't be send to the servers");
        }
        if (this.#remoteConfigs) {
            this.#log(logLevelEnums.DEBUG, "initialize, stored remote configs:[" + JSON.stringify(this.#remoteConfigs) + "]");
        }
        if (this.#SCIntervalContent) {
            this.#log(logLevelEnums.DEBUG, "initialize, content_zone_timer_interval:[" + this.#SCIntervalContent + "]");
        }
        if (this.#autoContentTriggersDisabled) {
            this.#log(logLevelEnums.DEBUG, "initialize, Automatic content triggers are disabled: the SDK does not ask for the content triggers (jt), and the journey trigger events (jte) apply");
        }
        // functions, if provided, would be printed as true without revealing their content
        this.#log(logLevelEnums.DEBUG, "initialize, 'getViewName' callback override provided:[" + (this.getViewName !== Countly.getViewName) + "]");
        this.#log(logLevelEnums.DEBUG, "initialize, 'getSearchQuery' callback override provided:[" + (this.getSearchQuery !== Countly.getSearchQuery) + "]");

        // limits are printed here if they were modified 
        if (this.#SCLimitKeyLength !== configurationDefaultValues.MAX_KEY_LENGTH) {
            this.#log(logLevelEnums.DEBUG, "initialize, maxKeyLength set to:[" + this.#SCLimitKeyLength + "] characters");
        }
        if (this.#SCLimitValueSize  !== configurationDefaultValues.MAX_VALUE_SIZE) {
            this.#log(logLevelEnums.DEBUG, "initialize, maxValueSize set to:[" + this.#SCLimitValueSize  + "] characters");
        }
        if (this.#SCLimitSegmentationValues !== configurationDefaultValues.MAX_SEGMENTATION_VALUES) {
            this.#log(logLevelEnums.DEBUG, "initialize, maxSegmentationValues set to:[" + this.#SCLimitSegmentationValues + "] key/value pairs");
        }
        if (this.#SCLimitBreadcrumbCount !== configurationDefaultValues.MAX_BREADCRUMB_COUNT) {
            this.#log(logLevelEnums.DEBUG, "initialize, maxBreadcrumbCount for custom logs set to:[" + this.#SCLimitBreadcrumbCount + "] entries");
        }
        if (this.#SCLimitStackTraceLinesPerThread !== configurationDefaultValues.MAX_STACKTRACE_LINES_PER_THREAD) {
            this.#log(logLevelEnums.DEBUG, "initialize, maxStackTraceLinesPerThread set to:[" + this.#SCLimitStackTraceLinesPerThread + "] lines");
        }
        if (this.#SCLimitStackTraceLineLength !== configurationDefaultValues.MAX_STACKTRACE_LINE_LENGTH) {
            this.#log(logLevelEnums.DEBUG, "initialize, maxStackTraceLineLength set to:[" + this.#SCLimitStackTraceLineLength + "] characters");
        }
        if (this.#beatInterval !== configurationDefaultValues.BEAT_INTERVAL) {
            this.#log(logLevelEnums.DEBUG, "initialize, interval for heartbeats set to:[" + this.#beatInterval + "] milliseconds");
        }
        if (this.#SCSizeReqQueue !== configurationDefaultValues.QUEUE_SIZE) {
            this.#log(logLevelEnums.DEBUG, "initialize, queue_size set to:[" + this.#SCSizeReqQueue + "] items max");
        }
        if (this.#failTimeoutAmount !== configurationDefaultValues.FAIL_TIMEOUT_AMOUNT) {
            this.#log(logLevelEnums.DEBUG, "initialize, fail_timeout set to:[" + this.#failTimeoutAmount + "] seconds of wait time after a failed connection to server");
        }
        if (this.#inactivityTime !== configurationDefaultValues.INACTIVITY_TIME) {
            this.#log(logLevelEnums.DEBUG, "initialize, inactivity_time set to:[" + this.#inactivityTime + "] minutes to consider a user as inactive after no observable action");
        }
        if (this.#SCIntervalSessionUpdate !== configurationDefaultValues.SESSION_UPDATE) {
            this.#log(logLevelEnums.DEBUG, "initialize, session_update set to:[" + this.#SCIntervalSessionUpdate + "] seconds to check if extending a session is needed while the user is active");
        }
        if (this.#SCSizeEventBatch !== configurationDefaultValues.MAX_EVENT_BATCH) {
            this.#log(logLevelEnums.DEBUG, "initialize, max_events set to:[" + this.#SCSizeEventBatch + "] events to send in one batch");
        }
        if (this.#sessionCookieTimeout !== configurationDefaultValues.SESSION_COOKIE_TIMEOUT) {
            this.#log(logLevelEnums.DEBUG, "initialize, session_cookie_timeout set to:[" + this.#sessionCookieTimeout + "] minutes to expire a cookies session");
        }
        if (!this.#trackFormValues) {
            this.#log(logLevelEnums.DEBUG, "initialize, track_form_values set to:[false], form submissions are recorded without field values");
        }

        var deviceIdParamValue = null;
        var searchQuery = this.getSearchQuery();
        var hasUTM = false;
        var utms = {};
        if (searchQuery) {
            // remove the '?' character from the beginning if it exists
            if (searchQuery.indexOf('?') === 0) {
                searchQuery = searchQuery.substring(1);
            };
            var parts = searchQuery.split("&");
            // a "+" stays as it is, as links carrying device IDs are often built without encoding
            var decodeQueryPart = (part) => {
                try {
                    return decodeURIComponent(part);
                }
                catch (ex) {
                    return part;
                }
            };
            for (var i = 0; i < parts.length; i++) {
                var separatorIndex = parts[i].indexOf("=");
                var nv = separatorIndex === -1 ? [decodeQueryPart(parts[i])] : [decodeQueryPart(parts[i].substring(0, separatorIndex)), decodeQueryPart(parts[i].substring(separatorIndex + 1))];
                if (nv[0] === "cly_id") {
                    this.#setValueInStorage("cly_cmp_id", nv[1]);
                }
                else if (nv[0] === "cly_uid") {
                    this.#setValueInStorage("cly_cmp_uid", nv[1]);
                }
                else if (nv[0] === "cly_device_id") {
                    // a link made without a device ID, or in offline mode, names no visitor
                    deviceIdParamValue = nv[1] && nv[1] !== "[CLY]_temp_id" ? nv[1] : null;
                }
                else if ((nv[0] + "").indexOf("utm_") === 0 && this.utm[nv[0].replace("utm_", "")]) {
                    utms[nv[0].replace("utm_", "")] = nv[1];
                    hasUTM = true;
                }
            }
        }

        var developerSetDeviceId = getConfig("device_id", ob, undefined);
        if (typeof developerSetDeviceId === "number") { // device ID should always be string
            developerSetDeviceId = developerSetDeviceId.toString();
        }

        // check if there wqs stored ID
        if (this.#getValueFromStorage("cly_id") && !tempIdModeWasEnabled) {
            this.device_id = this.#getValueFromStorage("cly_id");
            this.#log(logLevelEnums.INFO, "initialize, Set the stored device ID");
            this.#deviceIdType = this.#getValueFromStorage("cly_id_type");
            if (!this.#deviceIdType) {
                this.#log(logLevelEnums.INFO, "initialize, No device ID type info from the previous session, falling back to DEVELOPER_SUPPLIED");
                // there is a device ID saved but there is no device ID information saved 
                this.#deviceIdType = DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
            }
            this.#offlineMode = false;
        }
        // if not check if device ID was provided with URL
        else if (deviceIdParamValue !== null) {
            this.#log(logLevelEnums.INFO, "initialize, Device ID set by URL");
            this.device_id = deviceIdParamValue;
            this.#deviceIdType = DeviceIdTypeInternalEnums.URL_PROVIDED;
            this.#offlineMode = false;
        }
        // if not check if developer provided any ID
        else if (developerSetDeviceId) {
            this.#log(logLevelEnums.INFO, "initialize, Device ID set by developer");
            this.device_id = developerSetDeviceId;
            if (ob && Object.keys(ob).length) {
                if (ob.device_id !== undefined) {
                    this.#deviceIdType = DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
                }
            }
            else if (Countly.device_id !== undefined) {
                this.#deviceIdType = DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
            }
            this.#offlineMode = false;
        }
        // if not check if offline mode is on
        else if (this.#offlineMode || tempIdModeWasEnabled) {
            this.device_id = "[CLY]_temp_id";
            this.#deviceIdType = DeviceIdTypeInternalEnums.TEMPORARY_ID;
            if (this.#offlineMode && tempIdModeWasEnabled) {
                this.#log(logLevelEnums.INFO, "initialize, Temp ID set, continuing offline mode from previous app session");
            }
            else if (this.#offlineMode && !tempIdModeWasEnabled) {
                // this if we get here then it means either first init we enter offline mode or we cleared the device ID during the init and still user entered the offline mode
                this.#log(logLevelEnums.INFO, "initialize, Temp ID set, entering offline mode");
            }
            else {
                // no device ID was provided, no offline mode flag was provided, in the previous app session we entered offline mode and now we carry on
                this.#offlineMode = true;
                this.#log(logLevelEnums.INFO, "initialize, Temp ID set, enabling offline mode");
            }
        }
        // if all fails generate an ID
        else {
            this.#log(logLevelEnums.INFO, "initialize, Generating the device ID");
            // a device_id given as null or "" is no ID, so it must not replace the generated one
            this.device_id = this.#getStoredIdOrGenerateId();
        }

        // Store the device ID and device ID type
        this.#setDeviceIdInStorage(this.device_id);
        this.#setValueInStorage("cly_id_type", this.#deviceIdType);
        if (this.device_id !== "[CLY]_temp_id") {
            this.#giveTemporaryIdRequestsToCurrentId();
            this.#removeValueFromStorage("cly_id_before_offline");
        }
        else {
            this.#idBeforeOfflineMode = this.#readIdBeforeOfflineMode();
        }

        if (idBeforeClear && idBeforeClear.id !== this.device_id) {
            var pushWasInUse = this.#isPushConfigured();
            this.#releasePushTokenOfLeavingUser(idBeforeClear);
            this.#removePushRecord(pushStorageKeys.endpoint);
            this.#forgetPushMerges();
            if (pushWasInUse && !this.#isPushConfigured() && this.#isPushSupported(false)) {
                this.#findPushRegistration().then(() => this.#syncPushWorkerConfig(true));
            }
        }

        // the views use the tags from now on; #saveInitialUTMTags records them as user properties at the end of init
        if (hasUTM) {
            this.#freshUTMTags = {};
            for (var tag in this.utm) { // this.utm is a filter for allowed tags
                if (utms[tag]) { // utms is the tags that were passed in the URL
                    this.#freshUTMTags[tag] = utms[tag];
                }
            }
            this.#initialUTMTags = utms;
        }

        this.#initPushMessageListener();

        this.#getAndSetServerConfig();
    };

    /**
     *  Wire up navigator.serviceWorker 'message' events so the reference service worker
     *  can ask the page to record [CLY]_push_action, and to re-register the
     *  token after the browser rotates the subscription. Keeps consent enforcement and
     *  request batching on the page side. No-op outside a browser.
     *  Actions are acknowledged to the worker that sent them, since a freshly registered worker
     *  does not control the page until the next load and navigator.serviceWorker.controller may
     *  still be null. Messages are only acted on, and the ready handshake only sent, when this app
     *  uses push, otherwise it would record another app's clicks and its handshake would land on
     *  whatever worker the host application runs. The handler is kept so halt() can remove exactly
     *  this listener.
     *  @memberof Countly._internals
     */
    #initPushMessageListener = () => {
        if (!this.#isPushSupported(false)) {
            return;
        }
        this.#seenPushActionIds = [];
        this.#pushListeningSince = Date.now();
        var mergedIds = this.#getValueFromStorage(pushStorageKeys.mergedIds);
        this.#pushMergedIds = Array.isArray(mergedIds) ? mergedIds.filter((pair) => Array.isArray(pair) && pair.length === 2) : [];
        try {
            this.#pushMessageHandler = (event) => {
                var data = event && event.data;
                if (!data || !this.#isPushConfigured() || (data.scope && !this.#isOwnPushScope(data.scope))) {
                    return;
                }
                if (data.type === pushMessageTypes.ACTION) {
                    this.#handlePushAction(data, event.source);
                }
                else if (data.type === pushMessageTypes.RECEIVED) {
                    this.#notifyPushListener("received", data);
                }
                else if (data.type === pushMessageTypes.CLOSED) {
                    this.#notifyPushListener("closed", data);
                }
                else if (data.type === pushMessageTypes.LOG) {
                    var levels = { error: logLevelEnums.ERROR, warn: logLevelEnums.WARNING, info: logLevelEnums.INFO };
                    this.#log(levels[data.level] || logLevelEnums.DEBUG, "[SW] " + data.message);
                }
                else if (data.type === pushMessageTypes.SUBSCRIPTION_CHANGE) {
                    this.#log(logLevelEnums.DEBUG, "initPushMessageListener, The browser replaced the push subscription");
                    this.#autoRegisterPush(true);
                }
                else if (data.type === pushMessageTypes.WORKER_VERSION) {
                    this.#checkPushWorkerVersion(data.version);
                }
            };
            navigator.serviceWorker.addEventListener("message", this.#pushMessageHandler);
            if (this.#isPushConfigured()) {
                this.#announceToPushWorker();
            }
        } catch (e) {
            this.#log(logLevelEnums.ERROR, "initPushMessageListener, Failed to register service worker message listener: " + e);
        }

        sdkSetTimeout(() => {
            this.#releasePushTokenWithoutPermission();
            this.#autoRegisterPush();
        }, 1);
    };

    /**
     *  Take the push token away once when the notification permission was taken back since the token was registered:
     *  the browser shows no notification of the subscription, so the server should stop sending to it. The record of the
     *  registered token goes, so a later page does not take it away again
     *  @memberof Countly._internals
     */
    #releasePushTokenWithoutPermission = () => {
        if (!this.#getPushRecord(pushStorageKeys.endpoint) || !this.#isPushSupported(true) || Notification.permission === "granted") {
            return;
        }
        this.#log(logLevelEnums.DEBUG, "releasePushTokenWithoutPermission, The notification permission is [" + Notification.permission + "] since the token was registered, so the token is taken away once");
        var wasInUse = this.#isPushConfigured();
        if (this.device_id !== "[CLY]_temp_id") {
            this.#sendPushToken(null);
        }
        this.#removePushRecord(pushStorageKeys.endpoint);
        this.#forgetPushMerges();
        this.#syncPushWorkerConfig(wasInUse);
    };

    /**
     *  Warn when the service worker is another version than this SDK. Sites serve their own copy of
     *  countly_sw.js, and a copy left behind on an SDK upgrade can lack what this SDK relies on.
     *  @memberof Countly._internals
     *  @param {string} version - the version the worker reported
     */
    #checkPushWorkerVersion = (version) => {
        if (version === SDK_VERSION || this.#pushWorkerVersionsWarned.indexOf(version) !== -1) {
            return;
        }
        this.#pushWorkerVersionsWarned.push(version);
        this.#log(logLevelEnums.WARNING, "checkPushWorkerVersion, The push service worker your site serves is version [" + version + "] while the SDK is version [" + SDK_VERSION + "]; serve the countly_sw.js of the SDK version your pages run");
    };

    /**
     *  Start the ready handshake with Countly's worker once the registration lookup is done, and
     *  again whenever another worker takes control of the page.
     *  @memberof Countly._internals
     */
    #announceToPushWorker = () => {
        try {
            this.#findPushRegistration().then(this.#drainPendingPushActions);
            navigator.serviceWorker.addEventListener("controllerchange", this.#drainPendingPushActions);
        } catch (e) {
            this.#log(logLevelEnums.ERROR, "announceToPushWorker, Could not start the handshake with the service worker: " + e);
        }
    };

    /**
     *  Undo #initPushMessageListener. A worker keeps posting to the page after halt(); nothing here
     *  must act on those messages, and the next init must not end up with two listeners.
     *  @memberof Countly._internals
     */
    #removePushMessageListener = () => {
        if (!this.#isPushSupported(false)) {
            return;
        }
        try {
            if (this.#pushMessageHandler) {
                navigator.serviceWorker.removeEventListener("message", this.#pushMessageHandler);
                this.#pushMessageHandler = null;
            }
            navigator.serviceWorker.removeEventListener("controllerchange", this.#drainPendingPushActions);
        } catch (e) {
            this.#log(logLevelEnums.ERROR, "removePushMessageListener, Failed to remove service worker message listener: " + e);
        }
    };

    /**
     *  Record, report to the push listener and acknowledge a click the service worker handed over,
     *  or leave it with the worker while it cannot be recorded yet.
     *  @memberof Countly._internals
     *  @param {Object} data - the countly_push_action message
     *  @param {?ServiceWorker} source - the worker that sent it
     */
    #handlePushAction = (data, source) => {
        var dealtWith = this.#hasSeenPushAction(data.aid);
        var owner = dealtWith ? null : this.#otherPushOwner(data.owner);
        if (!dealtWith && data.recorded !== true && data.owner !== null) {
            if (!this.#mayWork(featureEnums.PUSH)) {
                this.#log(logLevelEnums.DEBUG, "handlePushAction, No push consent yet, leaving push action [" + data.aid + "] with the worker until it is given");
                return;
            }
            if (owner && data.owner.recordable !== true) {
                this.#log(logLevelEnums.DEBUG, "handlePushAction, Push action [" + data.aid + "] belongs to device ID [" + owner.id + "], who had not allowed recording it when it was made, leaving it with the worker for a page of theirs");
                return;
            }
        }
        if (this.#isNewPushAction(data.aid)) {
            if (data.recorded === true) {
                this.#log(logLevelEnums.DEBUG, "handlePushAction, The worker already recorded push action [" + data.aid + "]");
            }
            else if (data.owner === null) {
                this.#log(logLevelEnums.DEBUG, "handlePushAction, Push action [" + data.aid + "] was made while the visitor had opted out, not recording it");
            }
            else {
                this.#recordPushAction(data.messageId, data.buttonIndex, data.ts, owner);
            }
            if (owner) {
                this.#log(logLevelEnums.DEBUG, "handlePushAction, Push action [" + data.aid + "] belongs to device ID [" + owner.id + "], not telling this page's push listener about it");
            }
            else {
                this.#notifyPushListener("clicked", data);
            }
        }
        else {
            this.#log(logLevelEnums.DEBUG, "handlePushAction, Ignoring duplicate push action [" + data.aid + "]");
        }
        this.#postToPushWorker({ type: pushMessageTypes.ACK, aid: data.aid }, source);
    };

    /**
     *  The user a kept push click belongs to when that is not the current one, following the
     *  device IDs merged since the click.
     *  @memberof Countly._internals
     *  @param {?Object} [stamp] - what the worker wrote down: { device_id, t, recordable }
     *  @returns {?Object} { id, type } of that user, or null for the current user
     */
    #otherPushOwner = (stamp) => {
        if (!stamp || (typeof stamp.device_id !== "string" && typeof stamp.device_id !== "number")) {
            return null;
        }
        var id = String(stamp.device_id);
        if (id === "[CLY]_temp_id") {
            return null;
        }
        var type = typeof stamp.t === "number" ? stamp.t : DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
        var merged = this.#pushMergedIds ? this.#pushMerges() : [];
        for (var step = 0; step < merged.length && id !== String(this.device_id); step++) {
            var into = merged.filter((pair) => pair[0] === id)[0];
            if (!into) {
                break;
            }
            id = into[1];
            // change_id, the only way device IDs are merged, makes the new one developer supplied
            type = DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
        }
        return id === String(this.device_id) ? null : { id: id, type: type };
    };

    /**
     *  Remember that a device ID was merged into another one, so a push click the service worker
     *  kept for the old ID is recorded for the new one.
     *  @memberof Countly._internals
     *  @param {string} fromId - the device ID that was merged
     *  @param {string} toId - the device ID it was merged into
     */
    #rememberPushMerge = (fromId, toId) => {
        if (!this.#pushMergedIds || !this.#isPushConfigured()) {
            return;
        }
        var from = String(fromId);
        var to = String(toId);
        var merged = this.#pushMerges().filter((pair) => pair[0] !== from && pair[0] !== to);
        merged.push([from, to]);
        this.#pushMergedIds = merged.slice(-pushConstants.MAX_MERGED_DEVICE_IDS);
        this.#setValueInStorage(pushStorageKeys.mergedIds, this.#pushMergedIds);
    };

    /**
     *  The device ID merges remembered for this browser, as stored, so a merge list another tab
     *  deleted is not brought back from this page's copy; with storage "none" this page's own list.
     *  @memberof Countly._internals
     *  @returns {Array} [from, to] pairs, oldest first
     */
    #pushMerges = () => {
        if (this.storage === "none") {
            return this.#pushMergedIds || [];
        }
        var stored = this.#getValueFromStorage(pushStorageKeys.mergedIds);
        return Array.isArray(stored) ? stored.filter((pair) => Array.isArray(pair) && pair.length === 2) : [];
    };

    /**
     *  Forget the remembered device ID merges, once someone else signs in or the visitor opts out.
     *  @memberof Countly._internals
     */
    #forgetPushMerges = () => {
        if (this.#pushMergedIds) {
            this.#pushMergedIds = [];
        }
        this.#removeValueFromStorage(pushStorageKeys.mergedIds);
    };

    /**
     *  Tell whether this page already handled the push action with this id.
     *  @memberof Countly._internals
     *  @param {?string} aid - the worker assigned action id, if any
     *  @returns {Boolean} true for an id among the recently handled ones
     */
    #hasSeenPushAction = (aid) => {
        return !!aid && this.#seenPushActionIds.indexOf(aid) !== -1;
    };

    /**
     *  Decide whether a push action relayed by the service worker still has to be recorded, and
     *  remember it if so. The worker holds an action until a page confirms it and redelivers it on
     *  the next handshake, so the same action can legitimately arrive more than once. An action
     *  without an id cannot be tracked, so it is always treated as new.
     *  @memberof Countly._internals
     *  @param {?string} aid - the worker assigned action id, if any
     *  @returns {Boolean} true when the action has not been recorded yet
     */
    #isNewPushAction = (aid) => {
        if (!aid) {
            return true;
        }
        if (this.#hasSeenPushAction(aid)) {
            return false;
        }
        this.#seenPushActionIds.push(aid);
        if (this.#seenPushActionIds.length > pushConstants.MAX_SEEN_ACTION_IDS) {
            this.#seenPushActionIds.shift();
        }
        return true;
    }

    /**
     *  Register for push without the developer having to call anything, but only when it can be
     *  done silently: notification permission must already be granted, because Safari and Firefox
     *  only allow Notification.requestPermission from a user gesture and a prompt fired at init
     *  would simply be refused. New visitors still go through enable_push_notifications, wired to
     *  a button; returning ones get their token kept in sync on every load (once per session while
     *  sessions are tracked automatically), after a device ID change and as soon as push consent
     *  arrives. Never after an explicit disable_push_notifications: permission alone is not consent
     *  to re-subscribe someone who asked to be unsubscribed.
     *  @memberof Countly._internals
     *  @param {Boolean} [keepRegistered] - true to renew this SDK's registration even with push_auto_register off
     */
    #autoRegisterPush = (keepRegistered) => {
        if (!this.push_vapid_public_key) {
            return;
        }
        if (!this.push_auto_register && !(keepRegistered === true && this.#getPushRecord(pushStorageKeys.endpoint))) {
            if (keepRegistered === true) {
                this.#log(logLevelEnums.DEBUG, "autoRegisterPush, push_auto_register is off and this page knows of no token registered for the current user, so the subscription the browser replaced is not registered; with storage \"none\" a token an earlier page registered is not known here, and enable_push_notifications registers it again");
            }
            return;
        }
        if (this.#getPushRecord(pushStorageKeys.optOut)) {
            this.#log(logLevelEnums.DEBUG, "autoRegisterPush, Push was disabled explicitly, waiting for an explicit enable_push_notifications call");
            return;
        }
        if (!this.#isPushSupported(true) || Notification.permission !== "granted") {
            this.#log(logLevelEnums.DEBUG, "autoRegisterPush, Notification permission has not been granted yet, waiting for an explicit enable_push_notifications call");
            return;
        }
        if (!this.#mayWork(featureEnums.PUSH)) {
            return;
        }
        this.enable_push_notifications().then((result) => {
            if (result && result.subscribed) {
                this.#log(logLevelEnums.DEBUG, "autoRegisterPush, Silent registration done, endpoint: [" + result.endpoint + "]");
            }
            else {
                this.#log(logLevelEnums.WARNING, "autoRegisterPush, Silent registration did not subscribe, reason: [" + (result && result.reason) + "]" + (result && result.error ? " " + result.error : ""));
            }
        });
    };

    /**
     *  Take the push token away from the user who is leaving, in a request under their own device ID.
     *  @memberof Countly._internals
     *  @param {Object} [leavingUser] - { id, type } of the leaving user; the current one when absent
     */
    #releasePushTokenOfLeavingUser = (leavingUser) => {
        var leaving = leavingUser || { id: this.device_id, type: this.#deviceIdType };
        var registeredHere = this.#getPushRecord(pushStorageKeys.endpoint) || (this.#lastPushToken && this.#lastPushToken.deviceId === leaving.id);
        if (!registeredHere) {
            return;
        }
        this.#log(logLevelEnums.DEBUG, "releasePushTokenOfLeavingUser, Blacklisting the push token of device ID [" + leaving.id + "] before switching to a new user");
        this.#asDeviceId(leaving, () => this.#sendPushToken(null));
    };

    /**
     *  Run fn while this instance stands for another user's device ID and has no location fields,
     *  to queue a request about that user. A batch of gathered log lines that fills meanwhile is
     *  sent only after that, so it goes out under the current user's device ID.
     *  @memberof Countly._internals
     *  @param {Object} identity - { id, type } of the user the request is about
     *  @param {Function} fn - queues the request
     *  @returns {*} what fn returns
     */
    #asDeviceId = (identity, fn) => {
        var current = { id: this.device_id, type: this.#deviceIdType, country_code: this.country_code, city: this.city, ip_address: this.ip_address, gps: this.#gpsCoordinates };
        this.#standingInForAnotherUser = true;
        this.device_id = identity.id;
        this.#deviceIdType = identity.type;
        this.country_code = null;
        this.city = null;
        this.ip_address = null;
        this.#gpsCoordinates = null;
        try {
            return fn();
        }
        finally {
            this.device_id = current.id;
            this.#deviceIdType = current.type;
            this.country_code = current.country_code;
            this.city = current.city;
            this.ip_address = current.ip_address;
            this.#gpsCoordinates = current.gps;
            this.#standingInForAnotherUser = false;
        }
    };

    /**
     *  Keep the push registration right after a device ID change. With a merge the user is the
     *  same and the server moves the token to the new ID itself while handling /i/device_id, so
     *  the page only remembers the merge for clicks the worker kept for the old ID. Without a merge
     *  the new ID is a new user who does not own the browser's subscription yet: the record that
     *  the previous user's token is registered and the remembered merges are dropped, and the new
     *  user gets the same silent registration a fresh visitor gets, which waits for their consent
     *  when consent is required. An explicit opt-out belongs to the person at the browser and stays
     *  either way.
     *  @memberof Countly._internals
     *  @param {Boolean} merge - whether the old and new IDs were merged on the server
     *  @param {string} [previousId] - the device ID before the change, needed with a merge
     */
    #handlePushOnDeviceIdChange = (merge, previousId) => {
        var wasInUse = this.#isPushConfigured();
        if (merge) {
            this.#rememberPushMerge(previousId, this.device_id);
        }
        else {
            this.#removePushRecord(pushStorageKeys.endpoint);
            this.#forgetPushMerges();
        }
        this.#syncPushWorkerConfig(wasInUse);
        if (!merge) {
            this.#autoRegisterPush();
        }
    };

    /**
     *  Ask the service worker for push actions it kept while no tab was listening, and tell it
     *  whether this page wants its debug log lines (the only way a host worker that imported
     *  countly_sw.js, which this SDK did not register, learns that), what it needs to record a
     *  click itself while no page is open, and who the current user is.
     *  @memberof Countly._internals
     */
    #drainPendingPushActions = () => {
        if (!this.#isPushConfigured()) {
            return;
        }
        this.#postToPushWorker(this.#pushDetailsMessage({ type: pushMessageTypes.READY, debug: this.debug === true, config: this.#pushReportingConfig(), owner: this.#pushClickOwner() }));
    };

    /**
     *  The current user, for the service worker to write down with every click.
     *  @memberof Countly._internals
     *  @returns {?Object} { device_id, t }; null while ignored by choice; undefined when unknown
     */
    #pushClickOwner = () => {
        if (this.ignore_visitor) {
            return this.#ignoredByChoice ? null : undefined;
        }
        if (!this.device_id) {
            return undefined;
        }
        return { device_id: this.device_id, t: this.#deviceIdType };
    };

    /**
     *  What the service worker needs to record a click itself when no page is open: the identity
     *  fields of the request this page would have sent, and the VAPID key of the current user's
     *  registered subscription. Null while this page would not send a click right away either (no
     *  push consent, visitor opted out, tracking or networking off, offline mode), in which case
     *  the worker keeps such clicks for a page to decide on.
     *  @memberof Countly._internals
     *  @returns {?Object} url, app_key, device_id, t, sdk_name, sdk_version, av, salt and vapid_key, or null
     */
    #pushReportingConfig = () => {
        if (this.ignore_visitor || this.#offlineMode || !this.#SCTrackingAll || !this.#SCNetwork || !this.#mayWork(featureEnums.PUSH) || !this.app_key || !this.device_id) {
            return null;
        }
        var config = {
            url: this.url + this.#apiPath,
            app_key: this.app_key,
            device_id: this.device_id,
            t: this.#deviceIdType,
            sdk_name: this.#sdkName,
            sdk_version: this.#sdkVersion,
            av: this.app_version
        };
        if (this.salt) {
            config.salt = this.salt;
        }
        // only while a token is registered for this user: the stored key survives a switch to another user
        var vapidKey = this.#getPushRecord(pushStorageKeys.endpoint) && this.#getPushRecord(pushStorageKeys.vapidKey);
        if (vapidKey) {
            config.vapid_key = vapidKey;
        }
        return config;
    };

    /**
     *  Hand the worker the current server details, or withdraw them, along with the current user:
     *  called whenever a token is registered or blacklisted, the device ID changes or something the
     *  details depend on changes, so the worker records a click the way this page would have at
     *  that moment.
     *  @memberof Countly._internals
     *  @param {Boolean} [wasInUse] - true when push was in use until a moment ago
     */
    #syncPushWorkerConfig = (wasInUse) => {
        if (this.#isPushConfigured()) {
            this.#postToPushWorker(this.#pushDetailsMessage({ type: pushMessageTypes.CONFIG, config: this.#pushReportingConfig(), owner: this.#pushClickOwner() }));
        }
        else if (wasInUse === true) {
            this.#postToPushWorker(this.#pushDetailsMessage({ type: pushMessageTypes.CONFIG, config: null, owner: this.#pushClickOwner() }));
        }
    };

    /**
     *  Mark a message carrying the server details with persist false when storage is "none", so
     *  the worker keeps them and its clicks in memory only.
     *  @memberof Countly._internals
     *  @param {Object} message - a countly_push_ready or countly_push_config message
     *  @returns {Object} the same message
     */
    #pushDetailsMessage = (message) => {
        if (this.storage === "none") {
            message.persist = false;
        }
        return message;
    };

    /**
     *  Send a message to Countly's service worker: the given one, else the active worker of the
     *  registration push runs under (it need not control this page), else the one controlling
     *  this page.
     *  @memberof Countly._internals
     *  @param {Object} message - message to post; a ready or config message also gets this app's `scope`
     *  @param {?ServiceWorker} [worker] - the worker to address, typically the `source` of a message being replied to
     */
    #postToPushWorker = (message, worker) => {
        // no service worker API at all (private windows, some webviews): there is nobody to talk to
        if (!this.#isPushSupported(false)) {
            return;
        }
        try {
            if (message.type === pushMessageTypes.READY || message.type === pushMessageTypes.CONFIG) {
                message.scope = this.#ownPushScope();
            }
            var registration = this.#pushRegistration || this.push_service_worker_registration;
            var candidates = [worker, registration && registration.active, navigator.serviceWorker.controller];
            for (var i = 0; i < candidates.length; i++) {
                if (candidates[i] && typeof candidates[i].postMessage === "function") {
                    candidates[i].postMessage(message);
                    return;
                }
            }
        } catch (e) {
            this.#log(logLevelEnums.ERROR, "postToPushWorker, Could not post [" + message.type + "] to the service worker: " + e);
        }
    };

    /**
     *  Look up the registration Countly push runs under, logging a failure instead of rejecting.
     *  @memberof Countly._internals
     *  @returns {Promise} settles once the lookup is done, never rejects
     */
    #findPushRegistration = () => {
        return this.#lookUpPushRegistration().then(() => { }, (e) => {
            this.#log(logLevelEnums.DEBUG, "findPushRegistration, Could not look up the service worker registration: " + e);
        });
    };

    /**
     *  The registration Countly push runs under, found by exact scope and kept for the rest of the page.
     *  @memberof Countly._internals
     *  @returns {Promise<?ServiceWorkerRegistration>} the registration or null; rejects when the browser refuses the lookup
     */
    #lookUpPushRegistration = () => {
        if (this.#pushRegistration) {
            return Promise.resolve(this.#pushRegistration);
        }
        if (this.push_service_worker_registration) {
            var supplied = this.push_service_worker_registration;
            return Promise.resolve(supplied).then((registration) => {
                if (this.push_service_worker_registration === supplied) {
                    this.push_service_worker_registration = registration;
                }
                if (registration && !this.#pushRegistration) {
                    this.#pushRegistration = registration;
                }
                return this.#pushRegistration || null;
            });
        }
        return this.#pushRegistrationAt(this.#pushScope()).then((registration) => {
            if (registration && !this.#pushRegistration) {
                this.#pushRegistration = registration;
            }
            return this.#pushRegistration || null;
        });
    };

    /**
     *  Look up the service worker registration of exactly the given scope, never the wider one
     *  getRegistration may answer with.
     *  @memberof Countly._internals
     *  @param {string} scope - the scope, relative or absolute
     *  @returns {Promise<?ServiceWorkerRegistration>} the registration, or null when there is none for that scope
     */
    #pushRegistrationAt = (scope) => {
        return Promise.resolve().then(() => navigator.serviceWorker.getRegistration(scope)).then((registration) => {
            return registration && this.#resolveUrl(registration.scope) === this.#resolveUrl(scope) ? registration : null;
        });
    };

    /**
     *  The scope Countly push runs under: the one given to this call, else the one this browser's
     *  subscription was made under, else push_service_worker_scope, else the default.
     *  @memberof Countly._internals
     *  @param {Object} [opts] - per-call push_service_worker_scope and push_service_worker_path
     *  @returns {string} the scope, relative or absolute
     */
    #pushScope = (opts) => {
        var o = opts || {};
        return o.push_service_worker_scope || this.#getPushRecord(pushStorageKeys.scope) || this.push_service_worker_scope || this.#defaultPushScope(o.push_service_worker_path || this.push_service_worker_path);
    };

    /**
     *  The scope Countly's worker is registered under unless push_service_worker_scope says
     *  otherwise: the folder countly-push/ next to the worker file.
     *  @memberof Countly._internals
     *  @param {string} swPath - path of the worker file
     *  @returns {string} the scope as an absolute URL
     */
    #defaultPushScope = (swPath) => {
        try {
            return new URL(pushConstants.DEFAULT_SCOPE_FOLDER, new URL(swPath, location.href)).href;
        } catch (e) {
            return pushConstants.DEFAULT_SCOPE_FOLDER;
        }
    };

    /**
     *  Tell whether a registration is Countly's private one: registered by the SDK under the
     *  default scope and running Countly's worker file.
     *  @memberof Countly._internals
     *  @param {?ServiceWorkerRegistration} registration - registration to inspect
     *  @param {string} swPath - path of Countly's worker file
     *  @returns {Boolean} true for Countly's private registration
     */
    #isPrivatePushRegistration = (registration, swPath) => {
        if (!registration || registration === this.push_service_worker_registration || registration === this.#suppliedPushRegistration) {
            return false;
        }
        var worker = registration.active || registration.waiting || registration.installing;
        return !!worker && this.#resolveUrl(registration.scope) === this.#defaultPushScope(swPath) && this.#stripQuery(worker.scriptURL) === this.#stripQuery(this.#resolveUrl(swPath));
    };

    /**
     *  Ask the browser, without waiting, to look for a newer worker file under Countly's private
     *  scope, where no page loads that would make it look by itself.
     *  @memberof Countly._internals
     *  @param {ServiceWorkerRegistration} registration - Countly's private registration
     */
    #updatePushWorker = (registration) => {
        Promise.resolve().then(() => registration.update()).catch((err) => {
            this.#log(logLevelEnums.DEBUG, "updatePushWorker, Could not look for a newer version of the service worker: " + this.#pushErrorText(err));
        });
    };

    /**
     * Update consent status and sync with server
     * Handles consent management and sends consent updates to server
     * @private
     */
    #updateConsent = () => {
        this.#syncBehaviorWatch();
        if (this.#consentTimer) {
            // delay syncing consents
            sdkClearTimeout(this.#consentTimer);
            this.#consentTimer = null;
        }
        this.#consentTimer = sdkSetTimeout(() => {
            if (!this.#SCEnableConsentRequired || this.#consentUndecided()) {
                this.#log(logLevelEnums.DEBUG, "Consent is not required, or the visitor has not decided yet, so no consent update request is sent");
                return;
            }
            var consentMessage = {};
            for (var i = 0; i < Countly.features.length; i++) {
                var members = this.#consents[Countly.features[i]].features;
                if (members) {
                    // a site can have a group of its own called "metrics"
                    consentMessage[Countly.features[i]] = members.every(this.#hasConsent);
                }
                else if (this.#consents[Countly.features[i]].optin === true) {
                    consentMessage[Countly.features[i]] = true;
                }
                else {
                    consentMessage[Countly.features[i]] = false;
                }
            }
            this.#toRequestQueue({ consent: JSON.stringify(consentMessage) });
            this.#log(logLevelEnums.DEBUG, "Consent update request has been sent to the queue.");
            this.#handleJourneyTrigger(contentTriggerKeys.CONSENT);
            if (this.check_consent(featureEnums.METRICS)) {
                this.#storeClientHints();
            }
            else {
                this.#removeValueFromStorage("cly_browser");
            }
        }, 1000);
    };

    /**
     * WARNING!!!
     * Should be used only for testing purposes!!!
     * 
     * Resets Countly to its initial state (used mainly to wipe the queues in memory).
     * Calling this will result in a loss of data
     */
    halt = () => {
        this.#log(logLevelEnums.WARNING, "halt, Resetting Countly");
        this.#halted = true;
        this.#stopAutomaticViewTracking();
        this.#guides.stop("halt");
        this.#SCEnableGuides = false;
        this.#guidesReady = false;
        this.#guideOnScreen = null;
        this.#guideCalls = 0;
        this.#guideEndAfterCalls = null;
        this.#dropGuideMove();
        this.#guideRunsKept = [];
        this.#guideRetriesKept = [];
        this.#contentFrameBlockedFor = null;
        this.#exitContentZoneInternal();
        this.#closeContentFrame();
        this.#contentRequest = null;
        this.#contentFrameTaken = { page: null, times: 0 };
        if (this.#contentFrameObserver !== null) {
            this.#contentFrameObserver.disconnect();
            this.#contentFrameObserver = null;
        }
        this.#contentWaitsForGuide = false;
        this.#guideRetriesSent = false;
        this.#guideListFresh = { deviceId: null, after: 0 };
        this.#settingsGuidesFor = null;
        this.#settingsOnTheWay = false;
        this.#contentConsentUntold = false;
        this.#settingsGuides = null;
        this.#waitingGuideList = null;
        this.#stopAgentSignals();
        this.#detachAutomaticSessions();
        if (this.#frustrationClicks) {
            this.#frustrationClicks.stop();
        }
        this.#autoSessionTracking = false;
        this.#autoSessionReady = false;
        this.#developerAutoSessions = false;
        this.#serverAutoSessions = undefined;
        this.#developerAutoCrashes = false;
        this.#developerCrashSegments = undefined;
        this.#serverAutoCrashes = undefined;
        this.#SCUserPropertyCacheLimit = 100;
        Countly.i = undefined;
        if (Array.isArray(Countly.q)) {
            Countly.q.length = 0;
        }
        else {
            Countly.q = [];
        }
        Countly.noHeartBeat = undefined;
        this.#global = !Countly.i;
        this.#sessionStarted = false;
        this.#apiPath = "/i";
        this.#readPath = "/o/sdk";
        this.#beatInterval = 500;
        this.#SCSizeReqQueue = 1000;
        this.#requestQueue = [];
        this.#eventQueue = [];
        this.#remoteConfigs = {};
        this.#crashLogs = [];
        this.#timedEvents = {};
        this.#ignoreReferrers = [];
        this.#tempConsentMode = false;
        this.#consentWasRequired = false;
        this.#consentDecided = false;
        this.#heldRequests = [];
        this.#heldValues = {};
        this.#crashSegments = null;
        this.#autoExtend = true;
        this.#storedDuration = 0;
        this.#lastView = null;
        this.#lastViewUrl = null;
        this.#lastViewTime = 0;
        this.#lastViewStoredDuration = 0;
        this.#failTimeout = 0;
        this.#failTimeoutAmount = 60;
        sdkClearTimeout(this.#collectTimer);
        sdkClearTimeout(this.#pauseTimer);
        this.#collectUntil = 0;
        this.#pausedUntil = 0;
        this.#deferredRequests = [];
        this.#inactivityTime = 20;
        this.#inactivityCounter = 0;
        this.#SCIntervalSessionUpdate = 60;
        this.#SCSizeEventBatch = 100;
        this.#useSessionCookie = true;
        this.#sessionCookieTimeout = 30;
        this.#readyToProcess = true;
        this.#hasPulse = false;
        this.#offlineMode = false;
        this.#lastParams = {};
        this.#trackTime = true;
        this.#startTime = getTimestamp();
        this.#lsSupport = true;
        this.#firstView = null;
        this.#viewStartClaimedBeforeSession = false;
        this.#deviceIdType = DeviceIdTypeInternalEnums.SDK_GENERATED;
        this.#isScrollRegistryOpen = false;
        this.#scrollRegistryTopPosition = 0;
        this.#scrollRegistryView = null;
        this.#scrollRegistryWidth = 0;
        this.#scrollRegistryHeight = 0;
        this.#trackingScrolls = false;
        this.#previousCustomEventId = "";
        this.#currentViewId = null;
        this.#previousViewId = null;
        this.#freshUTMTags = null;
        this.#initialUTMTags = null;
        this.#generatedRequests = [];
        this.#HealthCheck.resetCounters();
        this.#hcSent = false;
        this.#hcCountersLoaded = false;
        // decided, so nothing logged after halt is captured
        this.#resetLogGathering(true);

        try {
            localStorage.setItem("cly_testLocal", true);
            // clean up test
            localStorage.removeItem("cly_testLocal");
            localStorage.removeItem("cly_old_token");
            localStorage.removeItem("cly_cmp_id");
            localStorage.removeItem("cly_cmp_uid");
            localStorage.removeItem("cly_id");
            localStorage.removeItem("cly_id_type");
            localStorage.removeItem("cly_queue");
            localStorage.removeItem("cly_session");
            localStorage.removeItem("cly_remote_configs");
            localStorage.removeItem("cly_event");
            localStorage.removeItem("cly_ignore");
            localStorage.removeItem("cly_fb_widgets");
            localStorage.removeItem("cly_token");
            localStorage.removeItem("cly_hc_error_count");
            localStorage.removeItem("cly_hc_warning_count");
            localStorage.removeItem("cly_hc_status_code");
            localStorage.removeItem("cly_hc_error_message");
            localStorage.removeItem("cly_hc_backoff_count");
            localStorage.removeItem("cly_hc_consecutive_backoff_count");
            localStorage.removeItem("cly_hc_method_usage");
            localStorage.removeItem("cly_hc_log_codes");
        }
        catch (e) {
            this.#log(logLevelEnums.ERROR, "halt, Local storage test failed, will fallback to cookies");
            this.#lsSupport = false;
        }

        this.#removePushMessageListener();
        // This has to happen while app_key is still set, hence before the reset block further down.
        this.#clearStoredPushSubscription();

        Countly.features = featureList.slice();

        // CONSENTS
        this.#consents = {};
        for (var a = 0; a < Countly.features.length; a++) {
            this.#consents[Countly.features[a]] = {};
        }
        this.#metricsConsentNamed = false;

        this.app_key = undefined;
        this.#storageAppKey = undefined;
        this.device_id = undefined;
        this.onload = undefined;
        this.utm = undefined;
        this.ignore_prefetch = undefined;
        this.debug = undefined;
        this.#logListener = null;
        this.test_mode = undefined;
        this.test_mode_eq = undefined;
        this.metrics = undefined;
        this.headers = undefined;
        this.url = undefined;
        this.app_version = undefined;
        this.country_code = undefined;
        this.city = undefined;
        this.ip_address = undefined;
        this.#gpsCoordinates = null;
        this.#locationOffByApp = false;
        this.#ltGiven = false;
        this.#initialUserProperties = null;
        this.#rcDownloadCallbacks = [];
        this.#abVariants = {};
        this.#abExperiments = {};
        this.ignore_bots = undefined;
        this.force_post = undefined;
        this.#requestCompressionEnabled = false;
        this.#gzipAcceptingUrl = null;
        this.#requestCompressionBlocked = false;
        this.rcAutoOptinAb = undefined;
        this.#rcAutoOptinTurnedOff = false;
        this.useExplicitRcApi = undefined;
        this.remote_config = undefined;
        this.ignore_visitor = undefined;
        this.#SCEnableConsentRequired = undefined;
        this.track_domains = undefined;
        this.storage = undefined;
        this.enableOrientationTracking = undefined;
        this.salt = undefined;
        this.push_vapid_public_key = undefined;
        this.push_service_worker_path = undefined;
        this.push_service_worker_scope = undefined;
        this.push_service_worker_registration = undefined;
        this.push_auto_register = undefined;
        this.push_subscribe_timeout = undefined;
        this.#pushNotificationListener = null;
        this.#seenPushActionIds = null;
        this.#pushEnableInFlight = null;
        this.#lastPushToken = null;
        this.#pushRegistration = null;
        this.#suppliedPushRegistration = null;
        this.#pushMergedIds = null;
        // like a reload, halt() keeps a stored push opt-out and drops the one storage "none" keeps in memory
        this.#pushRecordInMemory = {};
        this.#pushWorkerVersionsWarned = [];
        this.#globalContentSegmentation = {};
        this.#contentTheme = null;
        this.#idBeforeOfflineMode = null;
        this.#SCLimitKeyLength = undefined;
        this.#SCLimitValueSize  = undefined;
        this.#SCLimitSegmentationValues = undefined;
        this.#SCLimitBreadcrumbCount = undefined;
        this.#SCLimitStackTraceLinesPerThread = undefined;
        this.#SCLimitStackTraceLineLength = undefined;
        this.#fakeRequestHandler = undefined;
        this.#journeyTriggerInProgress = undefined;
        this.#journeyTriggerPending = undefined;
        this.#contentTriggerGaps = {};
        this.#contentTriggerChain = 0;
        this.#contentZoneWanted = undefined;
        this.#contentZoneExited = false;
        this.#journeyPendingEventIds = undefined;
        if (this.#clientHintsBufferTimeoutId) {
            sdkClearTimeout(this.#clientHintsBufferTimeoutId);
            this.#clientHintsBufferTimeoutId = null;
        }
        this.#serverConfigAfterMerge = false;
        this.#remoteConfigAfterMerge = false;
        this.#remoteConfigWaitsForConsent = false;
        this.#pendingRequestBuffer = null;
        this.#clientHintsPromise = null;
        this.#uaClientHints = null;
        this.#uaClientHintsStatus = "not_started";
    };

    /**
     * Returns the SDK version string currently in use
     * @returns {string} sdk version
     */
    sdk_version = () => {
        return this.#sdkVersion;
    };

    /**
     * Returns the SDK name string currently in use
     * @returns {string} sdk name
     */
    sdk_name = () => {
        return this.#sdkName;
    };

    /**
    * Modify feature groups for consent management. Allows you to group multiple features under one feature group
    * @param {object} features - object to define feature name as key and core features as value
    * @example <caption>Adding all features under one group</caption>
    * Countly.group_features({all:["sessions","events","views","scrolls","clicks","forms","crashes","attribution","users"]});
    * //After this call Countly.add_consent("all") to allow all features
    @example <caption>Grouping features</caption>
    * Countly.group_features({
    *    activity:["sessions","events","views"],
    *    interaction:["scrolls","clicks","forms"]
    * });
    * //After this call Countly.add_consent("activity") to allow "sessions","events","views"
    * //or call Countly.add_consent("interaction") to allow "scrolls","clicks","forms"
    * //or call Countly.add_consent("crashes") to allow some separate feature
    */
    group_features = (features) => {
        this.#log(logLevelEnums.INFO, "group_features, Grouping features");
        if (features) {
            for (var i in features) {
                // the name was free for groups before the device metrics had a consent of their own
                var isFreeName = !this.#consents[i] || (i === featureEnums.METRICS && !this.#metricsConsentNamed && !this.#consents[i].features);
                if (isFreeName) {
                    // a group is no part of itself
                    var members = [].concat(features[i] || []).filter((name) => name !== i);
                    if ((typeof features[i] === "string" || Array.isArray(features[i])) && members.length) {
                        this.#consents[i] = { features: members };
                    }
                    else {
                        this.#log(logLevelEnums.WARNING, "group_features, Incorrect feature list for [" + i + "] value: [" + features[i] + "]");
                this.#HealthCheck.recordLogCode("w700");
                    }
                    if (members.indexOf(featureEnums.METRICS) !== -1) {
                        this.#leaveMetricsToItsGroup();
                    }
                }
                else {
                    this.#log(logLevelEnums.WARNING, "group_features, Feature name [" + i + "] is already reserved");
                }
            }
        }
        else {
            this.#log(logLevelEnums.WARNING, "group_features, Incorrect features:[" + features + "]");
            this.#HealthCheck.recordLogCode("w700");
        }
    };

    /**
     * Gives or removes the metrics consent together with the sessions consent, until the site names "metrics" itself in a
     * consent call, a consent init option or a feature group: the device metrics went with the sessions consent before they
     * had one of their own, and a site that lists its features by name does not know the new name
     * @param {Boolean} given - the new state of the sessions consent
     */
    #letMetricsFollowSessions = (given) => {
        if (!this.#metricsConsentNamed && !this.#consents[featureEnums.METRICS].features) {
            this.#consents[featureEnums.METRICS].optin = given;
        }
    };

    /**
     * Whether a consent call names every feature, as one with Countly.features does: such a call says nothing about the
     * metrics consent on its own
     * @param {Array<String>} features - the features of the call
     * @returns {Boolean} true when no feature is missing
     */
    #listsEveryFeature = (features) => {
        return featureList.every((name) => features.indexOf(name) !== -1);
    };

    /**
     * Leaves the metrics consent to the feature group that lists it: what the sessions consent gave for it is taken back
     */
    #leaveMetricsToItsGroup = () => {
        if (this.#metricsConsentNamed || this.#consents[featureEnums.METRICS].features) {
            return;
        }
        this.#metricsConsentNamed = true;
        if (this.#consents[featureEnums.METRICS].optin) {
            this.#consents[featureEnums.METRICS].optin = false;
            this.#updateConsent();
        }
    };

    /**
    * Check if consent is given for specific feature (either core feature of from custom feature group)
    * @param {string} feature - name of the feature, possible values, "sessions","events","views","scrolls","clicks","forms","crashes","attribution","users" or custom provided through {@link Countly.group_features}
    * @returns {Boolean} true if consent was given for the feature, or for every feature of the group, and false if it was not
    */
    check_consent = (feature) => {
        this.#log(logLevelEnums.INFO, "check_consent, Checking if consent is given for specific feature:[" + feature + "]");
        if (!this.#SCEnableConsentRequired) {
            // we don't need to have specific consents
            this.#log(logLevelEnums.INFO, "check_consent, require_consent is off, no consent is necessary");
            return true;
        }
        if (this.#consents[feature]) {
            var features = this.#featuresOf(feature);
            return features.length > 0 && features.every((name) => this.#consents[name].optin === true);
        }
        this.#log(logLevelEnums.ERROR, "check_consent, No feature available for [" + feature + "]");
        return false;
    };

    /**
     * Whether the visitor still has to accept or refuse, in the temporary consent mode (enable_temp_consent_mode). Until
     * then the features that record work as with consent, and what they record stays in memory and is not sent
     * @returns {Boolean} true while consent is required and nothing was decided
     */
    #consentUndecided = () => {
        return this.#tempConsentMode && !!this.#SCEnableConsentRequired && !this.#consentDecided;
    };

    /**
     * Whether a feature may work: with its consent, or before the visitor decides when it only records
     * @param {String} feature - the name of the feature
     * @returns {Boolean} true when it may work
     */
    #mayWork = (feature) => {
        return this.#consentUndecided() ? this.#serverFeatures.indexOf(feature) === -1 : this.check_consent(feature);
    };

    /**
     * Whether a consent call names every feature, by itself or in groups
     * @param {String|Array<String>} feature - a feature or a group, or an array of them
     * @returns {Boolean} true when no feature is missing
     */
    #namesEveryFeature = (feature) => {
        var open = [].concat(feature);
        var names = [];
        while (open.length) {
            var name = open.pop();
            if (names.indexOf(name) === -1) {
                names.push(name);
                open = open.concat((this.#consents[name] && this.#consents[name].features) || []);
            }
        }
        return featureList.every((one) => names.indexOf(one) !== -1);
    };

    /**
     * Handles a consent call in the temporary consent mode, where consent is given and removed for all features at once
     * @param {String} functionName - the function that was called
     * @param {String|Array<String>} feature - what it was called with
     * @param {Boolean} given - true when the call gives consent
     * @returns {Boolean} true when nothing is left to do for the call: it was the decision, or it is ignored
     */
    #decidesConsent = (functionName, feature, given) => {
        if (!this.#tempConsentMode) {
            return false;
        }
        if (!this.#namesEveryFeature(feature)) {
            this.#log(logLevelEnums.WARNING, functionName + ", With enable_temp_consent_mode consent is given and removed for all features at once, with add_all_consents or remove_all_consents. Ignoring the call for [" + feature + "]");
            this.#HealthCheck.recordLogCode("w402");
            return true;
        }
        if (!this.#consentUndecided()) {
            this.#consentDecided = true;
            return false;
        }
        if (given) {
            this.#acceptConsent();
        }
        else {
            this.#refuseConsent();
        }
        return true;
    };

    /**
     * Stores and sends what was recorded before the visitor accepted, and gives the consent
     */
    #acceptConsent = () => {
        this.#log(logLevelEnums.INFO, "acceptConsent, The visitor gave the consent, so what was recorded before is stored and sent");
        this.#consentDecided = true;
        this.#storeWhatWasHeld();
        this.#addConsent(featureList.slice());
        this.#askWhatWaited();
    };

    /**
     * Stores what was kept in memory, as usual from now on, and lets it be sent
     */
    #storeWhatWasHeld = () => {
        var requests = this.#heldRequests;
        var values = this.#heldValues;
        this.#heldRequests = [];
        this.#heldValues = {};
        Object.keys(values).forEach((key) => {
            if (values[key].value === null) {
                this.#removeValueFromStorage(key, values[key].useLocalStorage);
            }
            else {
                this.#setValueInStorage(key, values[key].value, values[key].useLocalStorage);
            }
        });
        requests.forEach((request) => {
            if (this.#pendingRequestBuffer !== null) {
                this.#pendingRequestBuffer.push(request);
                return;
            }
            this.#makeRoomForRequest();
            this.#requestQueue.push(request);
        });
        this.#saveRequestQueue();
        this.#saveEventQueue();
        this.#noteOrderSensitive(requests, true);
    };

    /**
     * Deletes what was recorded before the visitor refused. The server only learns the state of the consent
     */
    #refuseConsent = () => {
        this.#log(logLevelEnums.INFO, "refuseConsent, The visitor did not give the consent, so what was recorded before is deleted");
        this.#forgetUndecidedVisitor();
        this.#consentDecided = true;
        this.#removeValueFromStorage("cly_session");
        this.#updateConsent();
        // an earlier visit can have subscribed this browser
        if (this.#getPushRecord(pushStorageKeys.endpoint) && this.#isPushSupported(false)) {
            this.#withdrawPush();
        }
        this.#askWhatWaited();
    };

    /**
     * Lets the features forget what they hold for a visitor who did not decide, and deletes what was recorded
     */
    #forgetUndecidedVisitor = () => {
        featureList.forEach((feature) => {
            this.#consents[feature].optin = this.#serverFeatures.indexOf(feature) === -1;
        });
        this.remove_consent_internal(featureList.slice(), false);
        this.#heldRequests = [];
        this.#heldValues = {};
        this.#eventQueue = [];
    };

    /**
     * Sends the requests that waited for the decision and need no consent: the server config fetch and the health check
     */
    #askWhatWaited = () => {
        if (this.ignore_visitor) {
            return;
        }
        this.#getAndSetServerConfig();
        if (this.#shouldSendHC && !this.#offlineMode) {
            this.#shouldSendHC = false;
            this.#HealthCheck.sendInstantHCRequest();
        }
    };

    /**
     * Keeps a request in memory until the visitor decides, at most as many as the request queue holds
     * @param {Object} request - the request
     */
    #holdRequest = (request) => {
        this.#heldRequests.push(request);
        if (this.#heldRequests.length > this.#SCSizeReqQueue) {
            this.#heldRequests.shift();
            this.#log(logLevelEnums.WARNING, "toRequestQueue, Too many requests wait for the consent of the visitor, dropping the oldest");
            this.#HealthCheck.recordLogCode("w310");
        }
    };

    /**
     * Whether a value is kept in memory instead of the storage, until the visitor decides. The device ID, the opt-out and
     * the requests of an earlier page are stored as usual
     * @param {String} key - storage key
     * @returns {Boolean} true when it is not stored now
     */
    #holdsValue = (key) => {
        return this.#consentUndecided() && ["cly_id", "cly_id_type", "cly_id_before_offline", "cly_ignore", "cly_queue"].indexOf(key) === -1;
    };

    /**
    * Check and return the current device id type
    * @returns {number} a number that indicates the device id type
    */
    get_device_id_type = () => {
        this.#log(logLevelEnums.INFO, "check_device_id_type, Retrieving the current device id type.[" + this.#deviceIdType + "]");
        var type;
        switch (this.#deviceIdType) {
            case DeviceIdTypeInternalEnums.SDK_GENERATED:
                type = this.DeviceIdType.SDK_GENERATED;
                break;
            case DeviceIdTypeInternalEnums.URL_PROVIDED:
                type = this.DeviceIdType.URL_PROVIDED;
                break;
            case DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED:
                type = this.DeviceIdType.DEVELOPER_SUPPLIED;
                break;
            case DeviceIdTypeInternalEnums.TEMPORARY_ID:
                type = this.DeviceIdType.TEMPORARY_ID;
                break;
            default:
                type = -1;
                break;
        }
        return type;
    };

    /**
    * Gets the current device id (of the CountlyClass instance)
    * @returns {string} device id
    */
    get_device_id = () => {
        this.#log(logLevelEnums.INFO, "get_device_id, Retrieving the device id: [" + this.device_id + "]");
        return this.device_id;
    };

    /**
    * Check if any consent is given, for some cases, when crucial parts are like device_id are needed for any request
    * @returns {Boolean} true is has any consent given, false if no consents given
    */
    check_any_consent = () => {
        this.#log(logLevelEnums.INFO, "check_any_consent, Checking if any consent is given");
        if (!this.#SCEnableConsentRequired) {
            // we don't need to have consents
            this.#log(logLevelEnums.INFO, "check_any_consent, require_consent is off, no consent is necessary");
            return true;
        }
        for (var i in this.#consents) {
            if (this.#consents[i] && this.#consents[i].optin) {
                return true;
            }
        }
        this.#log(logLevelEnums.INFO, "check_any_consent, No consents given");
        return false;
    };

    /**
    * Add consent for specific feature, meaning, user allowed to track that data (either core feature of from custom feature group)
    * @param {string|array} feature - name of the feature, possible values, "sessions","events","views","scrolls","clicks","forms","crashes","attribution","users", etc or custom provided through {@link Countly.group_features}
    */
    add_consent = (feature) => {
        if (!this.#decidesConsent("add_consent", feature, true)) {
            this.#addConsent(feature);
        }
        if (Countly.q.length > 0) {
            this.#processAsyncQueue();
        }
    };

    /**
     * Gives consent for a feature or group and the features in it; the calls waiting in Countly.q run after it, so that
     * the calls made before init get the consent an app gives right after init
     * @param {string|array} feature - name of the feature, or an array of them
     */
    #addConsent = (feature) => {
        this.#log(logLevelEnums.INFO, "add_consent, Adding consent for [" + feature + "]");
        if (Array.isArray(feature)) {
            var metricsNamed = this.#metricsConsentNamed;
            for (var i = 0; i < feature.length; i++) {
                this.#addConsent(feature[i]);
            }
            if (this.#listsEveryFeature(feature)) {
                this.#metricsConsentNamed = metricsNamed;
            }
        }
        else if (this.#consents[feature]) {
            if (this.#consents[feature].features) {
                // this is added group, let's iterate through sub features
                this.#addConsent(this.#consents[feature].features);
            }
            else {
                // this is core feature
                if (feature === featureEnums.METRICS) {
                    this.#metricsConsentNamed = true;
                }
                if (this.#consents[feature].optin !== true) {
                    this.#consents[feature].optin = true;
                    if (feature === featureEnums.CONTENT && this.#SCEnableConsentRequired) {
                        this.#contentConsentUntold = true;
                    }
                    if (feature === featureEnums.SESSIONS) {
                        this.#letMetricsFollowSessions(true);
                    }
                    this.#releaseHeldLogLines();
                    this.#updateConsent();
                    sdkSetTimeout(() => {
                        if (feature === featureEnums.SESSIONS && this.#lastParams.begin_session) {
                            var pendingSession = this.#lastParams.begin_session;
                            this.#lastParams.begin_session = null;
                            this.#beginSession(pendingSession[0], pendingSession[1], this.#autoSessionTracking);
                        }
                        else if (feature === featureEnums.VIEWS && this.#lastParams.track_pageview) {
                            this.#lastView = null;
                            this.#trackPageview.apply(this, this.#lastParams.track_pageview);
                        }
                        else if (feature === featureEnums.CONTENT) {
                            if (this.#contentZoneWanted) {
                                this.#enterContentZoneInternal();
                            }
                            this.#syncGuides();
                        }
                        else if (feature === featureEnums.PUSH) {
                            if (this.#isPushConfigured()) {
                                this.#drainPendingPushActions();
                            }
                            this.#autoRegisterPush();
                        }
                        else if (feature === featureEnums.REMOTE_CONFIG && this.remote_config && this.#remoteConfigWaitsForConsent) {
                            // the automatic download that the missing consent refused runs now
                            this.#remoteConfigWaitsForConsent = false;
                            this.fetch_remote_config(this.remote_config);
                        }
                    }, 1);
                }
            }
        }
        else {
            this.#log(logLevelEnums.WARNING, "add_consent, No feature available for [" + feature + "]");
            this.#HealthCheck.recordLogCode("w402");
        }
    };

    /**
    * Remove consent for specific feature, meaning, user opted out to track that data (either core feature of from custom feature group)
    * @param {string|array} feature - name of the feature, possible values, "sessions","events","views","scrolls","clicks","forms","crashes","attribution","users", etc or custom provided through {@link Countly.group_features}
    */
    remove_consent = (feature) => {
        this.#log(logLevelEnums.INFO, "remove_consent, Removing consent for [" + feature + "]");
        if (!this.#decidesConsent("remove_consent", feature, false)) {
            this.remove_consent_internal(feature, true);
        }
    };

    /**
    * Gives consent for the given features with true and removes it with false, as add_consent and remove_consent do
    * @param {string|array} feature - name of the feature or feature group, or an array of them
    * @param {boolean} given - true to give the consent, false to remove it
    */
    set_consent = (feature, given) => {
        this.#log(logLevelEnums.INFO, "set_consent, Setting the consent of [" + feature + "] to [" + given + "]");
        if (typeof given !== "boolean") {
            this.#log(logLevelEnums.WARNING, "set_consent, The consent value must be true or false, ignoring the call:[" + given + "]");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        if (given) {
            this.add_consent(feature);
        }
        else {
            this.remove_consent(feature);
        }
    };

    /**
    * Gives consent for every feature, as add_consent does
    */
    add_all_consents = () => {
        this.#log(logLevelEnums.INFO, "add_all_consents, Adding consent for every feature");
        this.add_consent(featureList.slice());
    };

    /**
    * Removes consent for every feature, as remove_consent does
    */
    remove_all_consents = () => {
        this.#log(logLevelEnums.INFO, "remove_all_consents, Removing consent for every feature");
        this.remove_consent(featureList.slice());
    };

    /**
    * Logs whether consent is required and whether each feature may collect data. It changes nothing
    */
    check_all_consents = () => {
        var states = featureList.map((feature) => {
            var allowed = !this.#SCEnableConsentRequired || (!!this.#consents[feature] && this.#consents[feature].optin === true);
            return feature + ":[" + allowed + "]";
        });
        this.#log(logLevelEnums.INFO, "check_all_consents, Consent required:[" + this.#SCEnableConsentRequired + "], " + states.join(", "));
    };

    /**
    * Replaces the location values: a value that is not given clears the stored one, and a call with at least one value
    * turns location back on after disable_location_tracking. While a session runs, or no session can begin, the values go
    * in a request of their own right away; otherwise they go with the next begin_session. Ignored while the server's
    * behavior settings turn location tracking off. A session that begins at init does not carry the values of a call made
    * before init; the country_code, city, location and ip_address init options are there for it
    * @param {string=} country_code - country of the user, a two-letter ISO 3166-1 code in upper case, for example "DE"
    * @param {string=} city - city of the user, given together with its country
    * @param {string=} gps_coordinates - latitude and longitude in decimal degrees, separated by a comma, for example "52.52,13.40"
    * @param {string=} ip_address - IPv4 or IPv6 address of the user
    */
    set_location = (country_code, city, gps_coordinates, ip_address) => {
        this.#log(logLevelEnums.INFO, "set_location, Setting the location, country_code:[" + country_code + "], city:[" + city + "], gps_coordinates:[" + gps_coordinates + "], ip_address:[" + ip_address + "]");
        if (this.#ltGiven && !this.#SCTrackingLocation) {
            this.#log(logLevelEnums.INFO, "set_location, Location tracking is turned off by the server, ignoring the call");
            return;
        }
        var given = (value) => value !== null && typeof value !== "undefined" && value !== "";
        var notUsed = (message) => {
            this.#log(logLevelEnums.WARNING, "set_location, " + message);
            this.#HealthCheck.recordLogCode("w700");
        };
        var values = { country_code: null, city: null, gps: null, ip_address: null };
        if (given(country_code)) {
            if (typeof country_code === "string" && /^[A-Z]{2}$/.test(country_code)) {
                values.country_code = country_code;
            }
            else {
                notUsed("country_code must be a two-letter code in upper case, not using it:[" + country_code + "]");
            }
        }
        if (given(city)) {
            if (typeof city === "string") {
                values.city = city;
            }
            else {
                notUsed("city must be text, not using it:[" + city + "]");
            }
        }
        if (given(gps_coordinates)) {
            values.gps = this.#coordinates(gps_coordinates);
            if (values.gps === null) {
                notUsed("gps_coordinates must be the latitude and longitude in decimal degrees, separated by a comma, not using them:[" + gps_coordinates + "]");
            }
        }
        if (given(ip_address)) {
            if (typeof ip_address === "string" && (/^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(ip_address) || (ip_address.indexOf(":") !== -1 && /^[0-9a-fA-F:.]+$/.test(ip_address)))) {
                values.ip_address = ip_address;
            }
            else {
                notUsed("ip_address must be an IPv4 or IPv6 address, not using it:[" + ip_address + "]");
            }
        }
        if ((values.city === null) !== (values.country_code === null)) {
            this.#log(logLevelEnums.WARNING, "set_location, city and country_code should be given together, as the server places a city only together with its country");
            this.#HealthCheck.recordLogCode("w770");
        }
        this.country_code = values.country_code;
        this.city = values.city;
        this.ip_address = values.ip_address;
        this.#gpsCoordinates = values.gps;
        if (values.country_code === null && values.city === null && values.gps === null && values.ip_address === null) {
            this.#log(logLevelEnums.DEBUG, "set_location, No value to use, so the stored location values are only cleared");
            return;
        }
        this.#locationOffByApp = false;
        if (this.#mayWork(featureEnums.LOCATION) && (this.#sessionStarted || !this.#mayWork(featureEnums.SESSIONS) || !this.#SCTrackingSession)) {
            this.#toRequestQueue({});
        }
    };

    /**
    * Turns location off until set_location is called with a value: clears the location values and sends a location erase
    * request, unless the server's behavior settings keep location tracking on. Applies whether or not the location consent
    * is given, so that a later consent does not turn location back on. The off state is kept for this page only. For a
    * session that begins at init, a call made before init comes too late, and the server ignores a separate erase request
    * for that session; the disable_location init option keeps the location out of it
    */
    disable_location_tracking = () => {
        this.#log(logLevelEnums.INFO, "disable_location_tracking, Turning location off");
        this.#locationOffByApp = true;
        this.country_code = null;
        this.city = null;
        this.ip_address = null;
        this.#gpsCoordinates = null;
        if (this.#ltGiven && this.#SCTrackingLocation) {
            this.#log(logLevelEnums.DEBUG, "disable_location_tracking, The server keeps location tracking on, so no location erase request is sent");
            return;
        }
        this.#toRequestQueue({ location: "" });
    };

    /**
    * Remove consent for specific feature, meaning, user opted out to track that data (either core feature of from custom feature group)
    * While consent is required, the features react to the removal: the running session and view end first, while the
    * consent still lets their end go out, and then what the feature kept is cleared (see #reactToRemovedConsent)
    * @param {string|array} feature - name of the feature, possible values, "sessions","events","views","scrolls","clicks","forms","crashes","attribution","users", etc or custom provided through {@link Countly.group_features}
    * @param {Boolean} enforceConsentUpdate - regulates if a request will be sent to the server or not. If true, removing consents will send a request to the server and if false, consents will be removed without a request 
    */
    remove_consent_internal = (feature, enforceConsentUpdate) => {
        // if true updateConsent will execute when possible
        enforceConsentUpdate = enforceConsentUpdate || false;
        if (Array.isArray(feature)) {
            var metricsNamed = this.#metricsConsentNamed;
            for (var i = 0; i < feature.length; i++) {
                this.remove_consent_internal(feature[i], enforceConsentUpdate);
            }
            if (this.#listsEveryFeature(feature)) {
                this.#metricsConsentNamed = metricsNamed;
            }
        }
        else if (this.#consents[feature]) {
            if (this.#consents[feature].features) {
                // this is added group, let's iterate through sub features
                this.remove_consent_internal(this.#consents[feature].features, enforceConsentUpdate);
            }
            else {
                var wasOptedIn = this.#consents[feature].optin === true;
                if (wasOptedIn && this.#SCEnableConsentRequired && feature === featureEnums.SESSIONS && this.#endSession(null, true)) {
                    this.#HealthCheck.recordUsage("sessions", "end:a");
                    this.#removeValueFromStorage("cly_session");
                    if (this.#autoSessionTracking) {
                        // an automatic session begins again when the consent is given again
                        this.#lastParams.begin_session = [!this.#autoExtend, false, true];
                    }
                }
                if (wasOptedIn && this.#SCEnableConsentRequired && feature === featureEnums.VIEWS) {
                    this.#reportViewDuration();
                }
                this.#consents[feature].optin = false;
                if (feature === featureEnums.SESSIONS) {
                    this.#letMetricsFollowSessions(false);
                }
                else if (feature === featureEnums.METRICS && enforceConsentUpdate) {
                    this.#metricsConsentNamed = true;
                }
                if (wasOptedIn && this.#SCEnableConsentRequired) {
                    this.#reactToRemovedConsent(feature, enforceConsentUpdate);
                }
                if (wasOptedIn && feature === featureEnums.USERS && this.#SCEnableConsentRequired) {
                    this.#dropPendingUserChanges("remove_consent, The users consent was removed");
                }
                if (wasOptedIn && feature === featureEnums.EVENTS && this.#SCEnableConsentRequired && Object.keys(this.#timedEvents).length) {
                    this.#log(logLevelEnums.INFO, "remove_consent, The events consent was removed, so the running timed events are cleared");
                    this.#timedEvents = {};
                }
                // this is core feature
                if (enforceConsentUpdate && wasOptedIn) {
                    this.#updateConsent();
                }
                // a removal that sends no consent update still ends the input watch
                if (wasOptedIn && (feature === featureEnums.CLICKS || feature === featureEnums.SESSIONS)) {
                    this.#syncBehaviorWatch();
                }
                if (wasOptedIn && feature === featureEnums.CLICKS && this.#frustrationClicks) {
                    this.#frustrationClicks.stop();
                }
                if (wasOptedIn && feature === featureEnums.CONTENT) {
                    this.#contentConsentUntold = false;
                    this.#exitContentZoneInternal();
                    this.#syncGuides();
                    this.#closeContentFrame();
                }
                // leaving the browser subscribed after push consent is withdrawn would keep the
                // server able to reach this user, so drop the subscription and blacklist the token
                if (enforceConsentUpdate && wasOptedIn && feature === featureEnums.PUSH && this.#isPushSupported(false)) {
                    this.#withdrawPush();
                }
            }
        }
        else {
            this.#log(logLevelEnums.WARNING, "remove_consent, No feature available for [" + feature + "]");
            this.#HealthCheck.recordLogCode("w402");
        }
    };

    /**
     *  Clear what a feature kept for the visitor once its consent is removed: the crash breadcrumbs, the location values,
     *  with a location erase request unless the removal is silent, as at a device ID change without merge, and the
     *  feedback widgets on the page, which are closed without a "closed" result
     *  @param {String} feature - the feature whose consent was removed
     *  @param {Boolean} sendRequests - false for a silent removal, which sends nothing
     */
    #reactToRemovedConsent = (feature, sendRequests) => {
        if (feature === featureEnums.CRASHES) {
            this.#crashLogs = [];
        }
        else if (feature === featureEnums.LOCATION) {
            this.country_code = null;
            this.city = null;
            this.ip_address = null;
            this.#gpsCoordinates = null;
            if (sendRequests) {
                this.#toRequestQueue({ location: "" });
            }
        }
        else if (feature === featureEnums.FEEDBACK && isBrowser) {
            var shown = document.querySelectorAll("[id^='countly-surveys-wrapper-'], [id^='countly-ratings-wrapper-'], #csbg");
            for (var i = 0; i < shown.length; i++) {
                shown[i].style.display = "none";
            }
        }
    };

    /**
     *  Moves the requests recorded under the temporary device ID to the current device ID: those in the request queue, and
     *  those that wait in memory for the client hints or the visitor's decision about the consent
     */
    #giveTemporaryIdRequestsToCurrentId = () => {
        var changed = false;
        var requests = this.#requestQueue.concat(this.#pendingRequestBuffer || [], this.#heldRequests);
        for (var i = 0; i < requests.length; i++) {
            if (requests[i].device_id === "[CLY]_temp_id") {
                requests[i].device_id = this.device_id;
                requests[i].t = this.#deviceIdType;
                changed = true;
            }
        }
        if (changed) {
            this.#saveRequestQueue();
        }
    };

    /**
     *  Enter offline mode after init, as a device ID change without merge to the placeholder ID: what the current user
     *  recorded goes out under their device ID once offline mode ends, their session ends and their push token is taken
     *  back. The placeholder is stored, so the next page load stays in offline mode, and the current device ID and type
     *  are stored for disable_offline_mode
     */
    enable_offline_mode = () => {
        if (this.#offlineMode) {
            this.#log(logLevelEnums.WARNING, "enable_offline_mode, Countly is already in offline mode.");
            return;
        }
        this.#log(logLevelEnums.INFO, "enable_offline_mode, Enabling offline mode");
        this.#announceChange("[CLY]_temp_id", DeviceIdTypeInternalEnums.TEMPORARY_ID);
        this.#leaveCurrentUser();
        var pushWasInUse = this.#isPushConfigured();
        this.#offlineMode = true;
        this.#idBeforeOfflineMode = { id: this.device_id, type: this.#deviceIdType };
        this.#setValueInStorage("cly_id_before_offline", this.#idBeforeOfflineMode);
        this.device_id = "[CLY]_temp_id";
        this.#deviceIdType = DeviceIdTypeInternalEnums.TEMPORARY_ID;
        this.#setDeviceIdInStorage(this.device_id);
        this.#setValueInStorage("cly_id_type", this.#deviceIdType);
        this.#removePushRecord(pushStorageKeys.endpoint);
        this.#forgetPushMerges();
        this.#syncPushWorkerConfig(pushWasInUse);
    };

    /**
     *  Leave offline mode with the given device ID, or without one with the device ID and type from before offline mode,
     *  or with a generated one when offline mode started at init. The requests recorded in offline mode get that ID. When
     *  offline mode started after init, the user now in use gets the push registration a new user gets
     *  @param {String} [device_id] - the device ID to use from now on
     */
    disable_offline_mode = (device_id) => {
        if (!this.#offlineMode) {
            this.#log(logLevelEnums.WARNING, "disable_offline_mode, Countly was not in offline mode.");
            return;
        }
        this.#log(logLevelEnums.INFO, "disable_offline_mode, Disabling offline mode");
        this.#offlineMode = false;
        var idBefore = this.#idBeforeOfflineMode;
        this.#idBeforeOfflineMode = null;
        this.#removeValueFromStorage("cly_id_before_offline");
        if (device_id && device_id !== "[CLY]_temp_id") {
            this.device_id = device_id;
            this.#deviceIdType = DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
        }
        else if (idBefore) {
            this.device_id = idBefore.id;
            this.#deviceIdType = idBefore.type;
        }
        else {
            this.device_id = generateUUID();
            this.#deviceIdType = DeviceIdTypeInternalEnums.SDK_GENERATED;
        }
        this.#setDeviceIdInStorage(this.device_id);
        this.#setValueInStorage("cly_id_type", this.#deviceIdType);
        this.#log(logLevelEnums.INFO, "disable_offline_mode, Changing id to: " + this.device_id);
        this.#announceChange(this.device_id, this.#deviceIdType);
        this.#takeBackWhenSendable(false);
        this.#giveTemporaryIdRequestsToCurrentId();
        if (idBefore) {
            this.#handlePushOnDeviceIdChange(false);
        }
        else {
            this.#syncPushWorkerConfig();
        }
        if (this.#shouldSendHC) {
            // sending sets it again while the visitor has not decided about the consent
            this.#shouldSendHC = false;
            this.#HealthCheck.sendInstantHCRequest();
        }
        // the guides could not be asked for while the device ID was temporary: the settings answer brings them
        if (!this.#getAndSetServerConfig()) {
            this.#guides.refresh();
        }
        if (this.remote_config) {
            this.fetch_remote_config(this.remote_config);
        }
        if (this.#SCEnableContent) {
            this.#enterContentZoneInternal();
            this.#initContentSent = true;
        }
    };

    /**
    * Start session. Ignored with a warning while the sessions are tracked automatically: after track_sessions, with the
    * manual_session_control init option set to false, or with the server's ast
    * @param {boolean} noHeartBeat - true if you don't want to use internal heartbeat to manage session
    * @param {bool} force - force begin session request even if session cookie is enabled
    */
    begin_session = (noHeartBeat, force) => {
        this.#HealthCheck.recordUsage("sessions", "begin");
        if (this.#autoSessionTracking) {
            this.#log(logLevelEnums.WARNING, "begin_session, Automatic session tracking is on, so this call is ignored");
            this.#HealthCheck.recordLogCode("w740", "sessions");
            return;
        }
        if (this.#sessionStarted && this.#SCTrackingSession && this.#mayWork(featureEnums.SESSIONS)) {
            this.#log(logLevelEnums.WARNING, "begin_session, A session is already running, this call will be ignored");
            this.#HealthCheck.recordLogCode("w760", "sessions");
            return;
        }
        this.#beginSession(noHeartBeat, force, false);
    };

    /**
     * Begins a session when the behavior settings and the sessions consent allow it. A page that continues the session of
     * the visit sends no begin request; one that begins a new session sends the health check of the visit
     * @param {boolean} noHeartBeat - true to not extend the session with heartbeats
     * @param {boolean} force - true to begin a new session whatever the session cookie says
     * @param {boolean} bySdk - true when the SDK begins the session by itself, counted as "begin:a" before the health check
     * this begin may send
     * @returns {boolean} true when the session of this page began
     */
    #beginSession = (noHeartBeat, force, bySdk) => {
        if (!this.#SCTrackingSession) {
            this.#log(logLevelEnums.INFO, "begin_session, Session tracking is disabled by server config");
            return false;
        }
        this.#log(logLevelEnums.INFO, "begin_session, Starting the session. There was an ongoing session: [" + this.#sessionStarted + "]");
        if (noHeartBeat) {
            this.#log(logLevelEnums.INFO, "begin_session, Heartbeats are disabled");
        }
        if (force) {
            this.#log(logLevelEnums.INFO, "begin_session, Session starts irrespective of session cookie");
        }
        if (this.#mayWork(featureEnums.SESSIONS)) {
            if (!this.#sessionStarted) {
                if (this.enableOrientationTracking) {
                    // report orientation
                    this.#report_orientation();
                    if (!this.#orientationListening) {
                        this.#orientationListening = true;
                        let orientationTimeout;
                        add_event_listener(window, "resize", () => {
                            sdkClearTimeout(orientationTimeout);
                            orientationTimeout = sdkSetTimeout(() => {
                                this.#report_orientation();
                            }, 200);
                        });
                    }
                }
                this.#lastBeat = getTimestamp();
                this.#sessionStarted = true;
                if (bySdk) {
                    this.#HealthCheck.recordUsage("sessions", "begin:a");
                }
                this.#autoExtend = !(noHeartBeat);
                var expire = this.#getValueFromStorage("cly_session");
                this.#log(logLevelEnums.VERBOSE, "begin_session, Session state, forced: [" + force + "], useSessionCookie: [" + this.#useSessionCookie + "], seconds to expire: [" + (expire - this.#lastBeat) + "], expired: [" + (parseInt(expire) <= getTimestamp()) + "] ");
                if (force || !this.#useSessionCookie || !expire || parseInt(expire) <= getTimestamp()) {
                    this.#log(logLevelEnums.INFO, "begin_session, Session started");
                    this.#firstView = !this.#viewStartClaimedBeforeSession;
                    this.#viewStartClaimedBeforeSession = false;
                    var req = {};
                    req.begin_session = 1;
                    if (this.#mayWork(featureEnums.METRICS)) {
                        req.metrics = JSON.stringify(this.#getMetrics());
                    }
                    this.userData.save(true); // ensure user data is saved before session start
                    this.#toRequestQueue(req);
                    this.#renewPushTokenForSession();
                    this.#HealthCheck.sendInstantHCRequest();
                    this.#handleJourneyTrigger(contentTriggerKeys.SESSION);
                }
                this.#setValueInStorage("cly_session", getTimestamp() + (this.#sessionCookieTimeout * 60));
                return true;
            }
        }
        else {
            this.#lastParams.begin_session = [noHeartBeat, force, bySdk];
        }
        return false;
    };

    /**
     * Whether a view that is recorded while no session is tracked yet starts the visit: a page can call track_sessions
     * later, for example after its consent banner. It does when the stored session has expired. A 0 is stored then, so that
     * a site that tracks no sessions gets one such view for each visitor and not one for each page
     * @returns {boolean} true when the view starts the visit; the session that begins after it then has its first view
     */
    #startsVisitBeforeSession = () => {
        if (this.#firstView !== null || this.#sessionsLeftToSite || this.#autoSessionTracking || !this.#SCTrackingSession || !this.#mayWork(featureEnums.SESSIONS)) {
            return false;
        }
        var expire = this.#getValueFromStorage("cly_session");
        if (expire === 0 || (expire && parseInt(expire) > getTimestamp())) {
            return false;
        }
        this.#firstView = false;
        this.#viewStartClaimedBeforeSession = true;
        this.#setValueInStorage("cly_session", 0);
        return true;
    };

    /**
    * Report session duration. Ignored with a warning while the sessions are tracked automatically; see begin_session
    * @param {int} sec - amount of seconds to report for current session
    */
    session_duration = (sec) => {
        this.#HealthCheck.recordUsage("sessions", "update");
        if (this.#autoSessionTracking) {
            this.#log(logLevelEnums.WARNING, "session_duration, Automatic session tracking is on, so this call is ignored");
            this.#HealthCheck.recordLogCode("w740", "sessions");
            return;
        }
        if (!this.#sessionStarted && this.#SCTrackingSession && this.#mayWork(featureEnums.SESSIONS)) {
            this.#log(logLevelEnums.WARNING, "session_duration, No session was started, this call will be ignored");
            this.#HealthCheck.recordLogCode("w760", "sessions");
            return;
        }
        if (this.#autoExtend) {
            this.#log(logLevelEnums.WARNING, "session_duration, The SDK sends the session updates itself for a session begun without noHeartBeat, so this call is ignored");
            this.#HealthCheck.recordLogCode("w740", "sessions");
            return;
        }
        this.#sessionDuration(sec);
    };

    /**
     * Reports the duration of the running session when the behavior settings and the sessions consent allow it
     * @param {int} sec - amount of seconds to report for current session
     * @returns {boolean} true when the duration was reported
     */
    #sessionDuration = (sec) => {
        if (!this.#SCTrackingSession) {
            this.#log(logLevelEnums.INFO, "session_duration, Session tracking is disabled by server config");
            return false;
        }
        this.#log(logLevelEnums.INFO, "session_duration, Reporting session duration: [" + sec + "]");
        if (!this.#mayWork(featureEnums.SESSIONS)) {
            return false;
        }

        if (!this.#sessionStarted) {
            this.#log(logLevelEnums.DEBUG, "session_duration, No session was started");
            return false;
        }

        this.#log(logLevelEnums.INFO, "session_duration, Session extended: [" + sec + "]");
        this.userData.save(true); // ensure user data is saved before session update
        this.#toRequestQueue({ session_duration: sec });
        this.#extendSession();
        return true;
    };

    /**
    * End current session with an end_session request and clear the stored session, so the next begin_session begins a
    * new session. Ignored with a warning while the sessions are tracked automatically; see begin_session. A device ID
    * change without merge ends the automatic session, for example on logout
    * @param {int} sec - amount of seconds to report for current session, before ending it
    * @param {bool} force - no longer needed, as the call always ends the session
    */
    end_session = (sec, force) => { // eslint-disable-line no-unused-vars
        this.#HealthCheck.recordUsage("sessions", "end");
        if (this.#autoSessionTracking) {
            this.#log(logLevelEnums.WARNING, "end_session, Automatic session tracking is on, so this call is ignored");
            this.#HealthCheck.recordLogCode("w740", "sessions");
            return;
        }
        if (!this.#sessionStarted && this.#SCTrackingSession && this.#mayWork(featureEnums.SESSIONS)) {
            this.#log(logLevelEnums.WARNING, "end_session, No session was started, this call will be ignored");
            this.#HealthCheck.recordLogCode("w760", "sessions");
            return;
        }
        if (this.#endSession(sec, true)) {
            this.#removeValueFromStorage("cly_session");
        }
    };

    /**
     * Ends the running session when the behavior settings and the sessions consent allow it, and stores the health check
     * counters, as the end of a session can be the end of the visit
     * @param {int} sec - amount of seconds to report for current session, before ending it
     * @param {bool} force - force end session request even if session cookie is enabled
     * @returns {boolean} true when the session of this page ended
     */
    #endSession = (sec, force) => {
        if (!this.#SCTrackingSession && !force) {
            this.#log(logLevelEnums.INFO, "end_session, Session tracking is disabled by server config");
            return false;
        }
        this.#log(logLevelEnums.INFO, "end_session, Ending the current session. There was an on going session:[" + this.#sessionStarted + "]");
        if (this.#mayWork(featureEnums.SESSIONS)) {
            if (this.#sessionStarted) {
                sec = sec || (this.#trackTime ? getTimestamp() - this.#lastBeat : this.#storedDuration);
                this.#reportViewDuration();
                if (!this.#useSessionCookie || force) {
                    this.#log(logLevelEnums.INFO, "end_session, Session ended");
                    this.userData.save(true); // ensure user data is saved before session end
                    this.#sendEventsForced(); // the server counts what comes after the end of a session as a new one
                    this.#toRequestQueue({ end_session: 1, session_duration: sec });
                }
                else {
                    this.#sessionDuration(sec);
                }
                this.#sessionStarted = false;
                this.#HealthCheck.saveState(true);
                return true;
            }
        }
        return false;
    };

    /**
    * Changes the current device ID according to the device ID type (the preffered method)
    * @param {string} newId - new user/device ID to use. Must be a non-empty string value. Invalid values (like null, empty string or undefined) will be rejected
    * */
    set_id = (newId) => {
        this.#log(logLevelEnums.INFO, "set_id, Changing the device ID to:[" + newId + "]");
        if (newId == null || newId === "") {
            this.#log(logLevelEnums.WARNING, "set_id, The provided device is not a valid ID");
            this.#HealthCheck.recordLogCode("w601");
            return;
        }
        if (this.#deviceIdType === DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED || this.#deviceIdType === DeviceIdTypeInternalEnums.URL_PROVIDED) {
            /*change ID without merge as current ID is Dev supplied (an ID from the page link is reported as such), so not first login*/
            this.change_id(newId, false);
        } else {
            /*change ID with merge as current ID is not Dev supplied*/
            this.change_id(newId, true);
        }
    }

    /**
    * Change current user/device id (use set_id instead if you are not sure about the merge operation)
    * @param {string} newId - new user/device ID to use. Must be a non-empty string value. Invalid values (like null, empty string or undefined) will be rejected
    * @param {boolean} merge - move data from old ID to new ID on server
    * */
    change_id = (newId, merge) => {
        this.#log(logLevelEnums.INFO, "change_id, Changing the device ID to: [" + newId + "] with merge:[" + merge + "]");
        if (!newId || typeof newId !== "string" || newId.length === 0) {
            this.#log(logLevelEnums.WARNING, "change_id, The provided device ID is not a valid ID");
            this.#HealthCheck.recordLogCode("w601");
            return;
        }
        if (this.#offlineMode) {
            this.#log(logLevelEnums.WARNING, "change_id, Offline mode was on, initiating disabling sequence instead.");
            this.disable_offline_mode(newId);
            return;
        }
        // eqeq is used here since we want to catch number to string checks too. type conversion might happen at a new init
        // eslint-disable-next-line eqeqeq
        if (this.device_id == newId) {
            this.#log(logLevelEnums.DEBUG, "change_id, Provided device ID is equal to the current device ID. Aborting.");
            return;
        }
        this.#announceChange(newId, DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED, merge);
        if (merge) {
            // the pending profile changes go out under the ID they were made for, before the merge request
            this.userData.save();
        }
        if (!merge) {
            this.#leaveCurrentUser();
        }
        var oldId = this.device_id;
        this.device_id = newId;
        this.device_id = this.device_id;
        this.#deviceIdType = DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
        this.#setDeviceIdInStorage(this.device_id);
        this.#setValueInStorage("cly_id_type", DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED);
        this.#log(logLevelEnums.INFO, "change_id, Changing ID from:[" + oldId + "] to [" + newId + "]");
        var mergeQueued = false;
        if (merge) {
            // no consent check here since 21.11.0
            mergeQueued = this.#toRequestQueue({ old_device_id: oldId });
            this.#moveGuideRecords(oldId, newId);
        }
        else if (this.#autoSessionTracking) {
            // only automatic session tracking starts a session for the new ID, manual sessions are left to the developer
            this.#beginSession(!this.#autoExtend, true, true);
        }
        if (!merge && this.#autoViewTracking) {
            // the page that is shown starts a view for the new ID; while consent is required it waits for the "views" consent
            this.#lastViewUrl = null;
            this.#trackAutomaticView();
        }
        this.#handlePushOnDeviceIdChange(merge, oldId);
        // the behavior settings and remote config can differ for the new ID. A fetch creates the user of an ID the server has not seen,
        // so after a merge they wait for the merge request to be sent, or the server would merge two users instead of renaming one
        if (mergeQueued) {
            this.#serverConfigAfterMerge = true;
        }
        else if (!this.#getAndSetServerConfig() && !merge) {
            this.#guides.refresh();
        }
        // the stored remote config values belong to the previous user, with or without merge
        this.#remoteConfigs = {};
        this.#setValueInStorage("cly_remote_configs", this.#remoteConfigs);
        // with remote config downloaded automatically (remote_config at init), the values of the new ID are fetched
        if (this.remote_config) {
            if (mergeQueued) {
                this.#remoteConfigAfterMerge = true;
            }
            else {
                this.fetch_remote_config(this.remote_config);
            }
        }
    };

    /**
     *  Close what belongs to the user who leaves with a device ID change without merge, or with offline mode that starts
     *  after init: their view, events and pending profile changes go out under their device ID, their session ends,
     *  their timed events, consents, guides and content zone state are cleared, a guide being claimed for them does not
     *  show, and their push token is taken back
     */
    #leaveCurrentUser = () => {
        // process async queue before sending events
        this.#processAsyncQueue();
        this.#forgetGuides();
        // the last view's duration belongs to the previous user, so it goes out with their events, session or not
        this.#reportViewDuration();
        // empty event queue
        this.#sendEventsForced();
        // save the previous user's pending profile changes while the ID and consents are still theirs, and never give them to the next user
        this.userData.save(true);
        this.#customData = {};
        this.#pendingStandard = {};
        // end current session
        if (this.#endSession(null, true)) {
            this.#HealthCheck.recordUsage("sessions", "end:a");
        }
        // the previous user's session cookie must not let the next user continue that session
        this.#removeValueFromStorage("cly_session");
        // clear timed events
        this.#timedEvents = {};
        // the next user's errors must not have the breadcrumbs of this one, also when no consent is required
        this.#crashLogs = [];
        // a view that waits for the consent was tracked for this user
        this.#lastParams.track_pageview = null;
        // clear all consents
        this.remove_consent_internal(Countly.features, false);
        if (this.#tempConsentMode) {
            if (this.#consentUndecided()) {
                this.#forgetUndecidedVisitor();
            }
            this.#consentDecided = false;
        }
        // a content zone entered for the previous user is not entered again for the next one, and their content is closed
        if (this.#contentZoneWanted) {
            this.#contentZoneExited = true;
        }
        this.#contentZoneWanted = false;
        this.#contentRequest = null;
        this.#exitContentZoneInternal();
        this.#closeContentFrame();
        this.#releasePushTokenOfLeavingUser();
    };

    /**
    * Report custom event
    * @param {Object} event - Countly {@link Event} object
    * @param {string} event.key - name or id of the event
    * @param {number} [event.count=1] - how many times did event occur
    * @param {number=} event.sum - sum to report with event (if any)
    * @param {number=} event.dur - duration to report with event (if any)
    * @param {Object=} event.segmentation - object with segments key /values
    * */
    add_event = (event) => {
        if (!(event && typeof event.key === "string" && event.key.indexOf("[CLY]_") === 0)) {
            this.#HealthCheck.recordUsage("events", "record");
        }
        if (!event || typeof event !== "object") {
            this.#log(logLevelEnums.WARNING, "add_event, The event must be an object with a key, ignoring the call:[" + event + "]");
            this.#HealthCheck.recordLogCode("w701", "events");
            return;
        }
        this.#addEvent(event);
    };

    /**
     * Records an event after checking the consent of its feature. Used for the events the app records and for the event an
     * ended timed event records
     * @param {Object} event - Countly event object
     */
    #addEvent = (event) => {
        this.#log(logLevelEnums.INFO, "add_event, Adding event: ", event);
        // initially no consent is given
        var respectiveConsent = false;
        switch (event.key) {
            case internalEventKeyEnums.NPS:
                respectiveConsent = this.#mayWork(featureEnums.FEEDBACK);
                break;
            case internalEventKeyEnums.SURVEY:
                respectiveConsent = this.#mayWork(featureEnums.FEEDBACK);
                break;
            case internalEventKeyEnums.STAR_RATING:
                respectiveConsent = this.#hasRatingConsent();
                break;
            case internalEventKeyEnums.VIEW:
                respectiveConsent = this.#mayWork(featureEnums.VIEWS);
                break;
            case internalEventKeyEnums.ORIENTATION:
                respectiveConsent = this.#mayWork(featureEnums.USERS);
                break;
            case internalEventKeyEnums.ACTION:
                respectiveConsent = this.#mayWork(featureEnums.CLICKS) || this.#mayWork(featureEnums.SCROLLS);
                break;
            case internalEventKeyEnums.PUSH_ACTION:
                respectiveConsent = this.#mayWork(featureEnums.PUSH);
                break;
            case internalEventKeyEnums.GUIDE_STARTED:
            case internalEventKeyEnums.GUIDE_ENGAGED:
            case internalEventKeyEnums.GUIDE_COMPLETED:
            case internalEventKeyEnums.GUIDE_CLOSED:
                respectiveConsent = this.#mayWork(featureEnums.CONTENT);
                break;
            // internal events, which the switch for custom events does not turn off
            case internalEventKeyEnums.LLM_INTERACTION:
            case internalEventKeyEnums.LLM_TOOL_USED:
            case internalEventKeyEnums.LLM_TOOL_USAGE_PARAMETER:
            case internalEventKeyEnums.LLM_INTERACTION_FEEDBACK:
                respectiveConsent = this.#mayWork(featureEnums.EVENTS);
                break;
            default:
                respectiveConsent = this.#SCTrackingEvents ? this.#mayWork(featureEnums.EVENTS) : false;
        }
        // if consent is given adds event to the queue
        if (respectiveConsent) {
            if (internalEventKeyEnumsArray.indexOf(event.key) !== -1) {
                event.segmentation = this.#limitSegmentation(event.segmentation, "add_event");
            }
            var guideEventKey = event.key;
            var recorded = this.#add_cly_events(event);
            // a custom event the site records can start a guide; the SDK's own "[CLY]_" events never do
            if (recorded && typeof guideEventKey === "string" && guideEventKey.indexOf("[CLY]_") !== 0) {
                this.#guides.eventRecorded(guideEventKey);
            }
        }
    };

    /**
    * Enable web push notifications. Registers the service worker, requests notification permission,
    * subscribes via the Push API using the configured VAPID public key, and queues a token_session
    * request mirroring the Android/iOS contract. A subscription already bound to the key is reused
    * and its token sent again, unless this page sent it for the same device ID less than a minute
    * ago. The worker is registered under the scope given to this call, else the one this browser's
    * subscription was made under, else `push_service_worker_scope`, else the folder countly-push/
    * next to its file. Another push provider's subscription is left alone.
    * Lifts an earlier disable_push_notifications. Concurrent calls (a double click, or the silent
    * registration racing an explicit call) share one run, so only one subscription is ever created.
    * Gives up on an attempt after `push_subscribe_timeout` milliseconds (default 30 s) when the
    * browser never finishes creating the subscription, as iOS 18.7 was seen doing; the next call
    * then starts afresh instead of joining the stuck one.
    * @param {Object} [opts] - per-call overrides for push_vapid_public_key / push_service_worker_path / push_service_worker_scope / push_service_worker_registration (a registration, or the promise register() returns for it)
    * @returns {Promise<Object>} resolves to { subscribed: true, endpoint } on success, or { subscribed: false, reason } otherwise, with reason one of "unsupported", "no_consent", "missing_vapid_key", "invalid_vapid_key", "denied", "default", "service_worker_conflict", "service_worker_missing", "service_worker_redundant", "timeout", "subscription_conflict", "disabled" or "error" (which adds an `error` field)
    */
    enable_push_notifications = (opts) => {
        this.#log(logLevelEnums.INFO, "enable_push_notifications, Enabling push notifications");
        opts = opts || {};
        if (!this.#isPushSupported(true)) {
            this.#log(logLevelEnums.WARNING, "enable_push_notifications, Web push is not supported in this environment");
            return Promise.resolve({ subscribed: false, reason: "unsupported" });
        }
        if (!this.#mayWork(featureEnums.PUSH)) {
            this.#log(logLevelEnums.WARNING, "enable_push_notifications, Consent for [push] is not given, aborting");
            return Promise.resolve({ subscribed: false, reason: "no_consent" });
        }
        var vapidKey = opts.push_vapid_public_key || this.push_vapid_public_key;
        if (!vapidKey) {
            this.#log(logLevelEnums.WARNING, "enable_push_notifications, push_vapid_public_key is required");
            this.#HealthCheck.recordLogCode("w121");
            return Promise.resolve({ subscribed: false, reason: "missing_vapid_key" });
        }
        var applicationServerKey = this.#urlBase64ToUint8Array(vapidKey);
        if (!applicationServerKey || applicationServerKey.length !== pushConstants.VAPID_PUBLIC_KEY_BYTE_LENGTH || applicationServerKey[0] !== pushConstants.VAPID_PUBLIC_KEY_PREFIX) {
            this.#log(logLevelEnums.WARNING, "enable_push_notifications, push_vapid_public_key is not a base64-url encoded uncompressed P-256 public key (got [" + vapidKey + "]). Generate one from your Countly application settings.");
            this.#HealthCheck.recordLogCode("w121");
            return Promise.resolve({ subscribed: false, reason: "invalid_vapid_key" });
        }
        var swPath = opts.push_service_worker_path || this.push_service_worker_path;
        var swScope = this.#pushScope(opts);
        this.#removePushRecord(pushStorageKeys.optOut);
        if (this.#pushEnableInFlight) {
            this.#log(logLevelEnums.DEBUG, "enable_push_notifications, Already in progress, joining that call");
            return this.#pushEnableInFlight;
        }
        if (opts.push_service_worker_registration) {
            this.#suppliedPushRegistration = opts.push_service_worker_registration;
        }

        var withdrawalsAtStart = this.#pushConsentWithdrawals;
        // Ask before touching anything asynchronous. Browsers that require transient user
        // activation for a notification prompt would refuse it once the service worker
        // registration has resolved, which would make the first opt-in impossible.
        this.#pushEnableInFlight = this.#requestNotificationPermission().then((permission) => {
            this.#log(logLevelEnums.DEBUG, "enable_push_notifications, Notification permission: [" + permission + "]");
            if (permission !== "granted") {
                return { subscribed: false, reason: permission || "denied" };
            }
            return this.#resolvePushRegistration(swPath, swScope, opts.push_service_worker_registration).then((registration) => {
                if (!registration) {
                    return { subscribed: false, reason: "service_worker_conflict" };
                }
                this.#pushRegistration = registration;
                var privateRegistration = this.#isPrivatePushRegistration(registration, swPath);
                if (privateRegistration) {
                    this.#updatePushWorker(registration);
                }
                return this.#withPushTimeout(this.#subscribeAndRegisterToken(registration, vapidKey, applicationServerKey, withdrawalsAtStart, privateRegistration), this.push_subscribe_timeout);
            });
        }).catch((err) => {
            var message = (err && err.message) ? err.message : String(err);
            if (message === "service_worker_redundant" || message === "service_worker_missing") {
                this.#log(logLevelEnums.ERROR, "enable_push_notifications, The service worker never became active: [" + message + "]");
                return { subscribed: false, reason: message };
            }
            this.#log(logLevelEnums.ERROR, "enable_push_notifications, Failed to enable push notifications: " + err);
            return { subscribed: false, reason: "error", error: this.#pushErrorText(err) };
        }).then((result) => {
            this.#pushEnableInFlight = null;
            return result;
        });
        return this.#pushEnableInFlight;
    };

    /**
     *  Get a service worker registration to subscribe through, without replacing one the host
     *  application already owns. register() updates whatever is registered for the same scope, so
     *  installing the reference worker at "/" on a PWA would silently drop its fetch and cache
     *  handlers. When a foreign worker holds the scope the developer has to either import
     *  countly_sw.js into it, pass its registration in, or leave push_service_worker_scope unset.
     *  Script URLs are compared without their query string, where #pushWorkerUrl puts the debug and
     *  storage flags, so toggling either is not mistaken for a foreign worker. Under Countly's own
     *  default scope another file is Countly's worker under its earlier name, which is replaced.
     *  @memberof Countly._internals
     *  @param {string} swPath - path of the reference worker to install
     *  @param {string} swScope - scope to register it under
     *  @param {?(ServiceWorkerRegistration|Promise<ServiceWorkerRegistration>)} suppliedRegistration - registration to use instead, if any, or the promise register() returned for it
     *  @returns {Promise<?ServiceWorkerRegistration>} the registration to use, or null when the scope is taken; rejects with "service_worker_missing" or "service_worker_redundant" when its worker never becomes active, and with the error of a supplied registration that could not be made
     */
    #resolvePushRegistration = (swPath, swScope, suppliedRegistration) => {
        var provided = suppliedRegistration || this.push_service_worker_registration;
        if (provided) {
            return Promise.resolve(provided).then((registration) => {
                if (!registration) {
                    throw new Error("service_worker_missing");
                }
                if (provided === suppliedRegistration) {
                    this.#suppliedPushRegistration = registration;
                }
                else if (this.push_service_worker_registration === provided) {
                    this.push_service_worker_registration = registration;
                }
                this.#log(logLevelEnums.DEBUG, "resolvePushRegistration, Using the supplied service worker registration at scope: [" + registration.scope + "]");
                return this.#waitForPushWorker(registration);
            });
        }
        return navigator.serviceWorker.getRegistration(swScope).then((existing) => {
            var existingWorker = existing && (existing.active || existing.waiting || existing.installing);
            // getRegistration matches by longest scope prefix, so `existing` can belong to a wider
            // scope than the one asked for. Registering a narrower scope leaves that one alone, so
            // only an exact scope match can actually be replaced.
            var ownsExactScope = existing && this.#resolveUrl(existing.scope) === this.#resolveUrl(swScope);
            var countlyScope = this.#resolveUrl(swScope) === this.#defaultPushScope(swPath);
            if (existingWorker && ownsExactScope && !countlyScope && this.#stripQuery(existingWorker.scriptURL) !== this.#stripQuery(this.#resolveUrl(swPath))) {
                this.#log(logLevelEnums.ERROR, "resolvePushRegistration, A different service worker ([" + existingWorker.scriptURL + "]) already owns scope [" + existing.scope + "]. Registering [" + swPath + "] would replace it. Import countly_sw.js into that worker and pass its registration as push_service_worker_registration, or leave push_service_worker_scope unset so that Countly's worker gets a scope of its own.");
                return null;
            }
            return navigator.serviceWorker.register(this.#pushWorkerUrl(swPath), { scope: swScope }).then((registration) => {
                this.#log(logLevelEnums.DEBUG, "resolvePushRegistration, Service worker registered at scope: [" + registration.scope + "]");
                return this.#waitForPushWorker(registration);
            });
        });
    }

    /**
     *  Wait until the registration's worker is active, so its push manager can be used.
     *  navigator.serviceWorker.ready is not usable for this: it only resolves once a registration
     *  whose scope covers the current page is active, so a worker registered under a narrower
     *  scope would leave the caller pending forever, with no error.
     *  @memberof Countly._internals
     *  @param {ServiceWorkerRegistration} registration - the registration just created or updated, or the one the application supplied
     *  @returns {Promise<ServiceWorkerRegistration>} the same registration once active; rejects with "service_worker_missing" or "service_worker_redundant" otherwise
     */
    #waitForPushWorker = (registration) => {
        if (registration.active) {
            return Promise.resolve(registration);
        }
        var worker = registration.installing || registration.waiting;
        if (!worker) {
            return Promise.reject(new Error("service_worker_missing"));
        }
        return new Promise((resolve, reject) => {
            var onStateChange = () => {
                if (worker.state === "activated") {
                    worker.removeEventListener("statechange", onStateChange);
                    resolve(registration);
                }
                else if (worker.state === "redundant") {
                    worker.removeEventListener("statechange", onStateChange);
                    reject(new Error("service_worker_redundant"));
                }
            };
            worker.addEventListener("statechange", onStateChange);
            onStateChange();
        });
    }

    /**
     *  Resolve a possibly relative service worker path or scope against the page, so it can be
     *  compared with the absolute values the browser reports.
     *  @memberof Countly._internals
     *  @param {string} value - path or scope, relative or absolute
     *  @returns {string} absolute URL, or the input unchanged if it cannot be resolved
     */
    #resolveUrl = (value) => {
        try {
            return new URL(value, location.href).href;
        } catch (e) {
            return value;
        }
    }

    /**
     *  A URL without its query string and fragment.
     *  @memberof Countly._internals
     *  @param {string} value - URL to trim
     *  @returns {string} the URL up to the first ? or #
     */
    #stripQuery = (value) => {
        var parts = parseUrlParts(String(value || ""));
        return parts.origin + parts.pathname;
    }

    /**
     *  The URL to register the reference worker under. The worker cannot ask the page for its
     *  configuration when a push wakes it up with no page open, so `cly_debug=1` travels in the
     *  query string of its own URL while debug is on, and `cly_persist=0` with storage "none". A
     *  different query string is a different script URL to the browser, so toggling either
     *  re-installs the worker (the subscription belongs to the scope and survives that).
     *  @memberof Countly._internals
     *  @param {string} swPath - configured worker path
     *  @returns {string} the path with the settings appended
     */
    #pushWorkerUrl = (swPath) => {
        var params = [];
        if (this.debug === true) {
            params.push(pushWorkerParams.debug + "=1");
        }
        if (this.storage === "none") {
            params.push(pushWorkerParams.persist + "=0");
        }
        if (!params.length) {
            return swPath;
        }
        return swPath + (swPath.indexOf("?") === -1 ? "?" : "&") + params.join("&");
    }

    /**
     *  Reuse or create a browser subscription for the given key and register its token. One bound
     *  to another key is only replaced when it is Countly's own.
     *  @memberof Countly._internals
     *  @param {ServiceWorkerRegistration} swReg - registration to subscribe through
     *  @param {string} vapidKey - configured VAPID public key, base64-url encoded
     *  @param {Uint8Array} applicationServerKey - the same key decoded
     *  @param {number} withdrawalsAtStart - push consent withdrawals when the enable call started
     *  @param {Boolean} privateRegistration - true when swReg is Countly's private registration
     *  @returns {Promise<Object>} resolves to { subscribed: true, endpoint }, or { subscribed: false, reason }
     */
    #subscribeAndRegisterToken = (swReg, vapidKey, applicationServerKey, withdrawalsAtStart, privateRegistration) => {
        return swReg.pushManager.getSubscription().then((existing) => {
            var savedVapidKey = this.#getPushRecord(pushStorageKeys.vapidKey);
            if (existing && this.#pushSubscriptionUsesKey(existing, applicationServerKey, savedVapidKey, vapidKey)) {
                this.#log(logLevelEnums.DEBUG, "subscribeAndRegisterToken, Reusing the existing subscription and registering its token");
                return this.#registerPushSubscription(existing, vapidKey, swReg.scope, withdrawalsAtStart);
            }
            var unsubChain = Promise.resolve();
            if (existing) {
                if (!this.#isCountlyPushSubscription(existing, privateRegistration)) {
                    if (privateRegistration) {
                        this.#log(logLevelEnums.ERROR, "subscribeAndRegisterToken, Countly's own scope [" + swReg.scope + "] now holds a subscription another sender made after Countly registered there; give each Countly app or push provider a scope of its own");
                    }
                    else {
                        this.#log(logLevelEnums.ERROR, "subscribeAndRegisterToken, The service worker at scope [" + swReg.scope + "] holds a push subscription Countly cannot recognise as its own (another push provider's, or one Countly made with an earlier VAPID key where nothing was stored or storage was cleared). A scope holds only one, so Countly leaves it alone; let Countly register its own worker under its default scope instead of sharing [" + swReg.scope + "]");
                    }
                    return { subscribed: false, reason: "subscription_conflict" };
                }
                this.#log(logLevelEnums.INFO, "subscribeAndRegisterToken, Replacing Countly's push subscription at scope [" + swReg.scope + "], which was made with another VAPID key");
                // subscribe() with another key is refused (InvalidStateError) while this subscription exists
                unsubChain = existing.unsubscribe().catch((err) => {
                    this.#log(logLevelEnums.WARNING, "subscribeAndRegisterToken, unsubscribe failed, continuing: " + err);
                });
            }
            return unsubChain.then(() => swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey })).then((subscription) => {
                return this.#registerPushSubscription(subscription, vapidKey, swReg.scope, withdrawalsAtStart);
            });
        });
    }

    /**
     *  Register a subscription's token, or drop the subscription when push was disabled or its
     *  consent withdrawn while enable_push_notifications was waiting on the browser.
     *  @memberof Countly._internals
     *  @param {PushSubscription} subscription - subscription to register
     *  @param {string} vapidKey - VAPID public key it is bound to, base64-url encoded
     *  @param {string} scope - scope of the service worker it belongs to
     *  @param {number} withdrawalsAtStart - push consent withdrawals when the enable call started
     *  @returns {Promise<Object>} { subscribed: true, endpoint }, or { subscribed: false, reason } with reason "disabled" or "no_consent"
     */
    #registerPushSubscription = (subscription, vapidKey, scope, withdrawalsAtStart) => {
        var reason = null;
        if (this.#getPushRecord(pushStorageKeys.optOut)) {
            reason = "disabled";
        }
        else if (!this.#mayWork(featureEnums.PUSH)) {
            reason = "no_consent";
        }
        if (!reason) {
            this.#sendPushToken(subscription, vapidKey, scope);
            return Promise.resolve({ subscribed: true, endpoint: subscription.endpoint });
        }
        if (reason === "no_consent" && withdrawalsAtStart === this.#pushConsentWithdrawals) {
            this.#log(logLevelEnums.DEBUG, "enable_push_notifications, Push consent was reset while subscribing, keeping the subscription unregistered until push consent is given");
            return Promise.resolve({ subscribed: false, reason: reason });
        }
        this.#log(logLevelEnums.WARNING, "enable_push_notifications, " + (reason === "disabled" ? "Push was disabled" : "Push consent was withdrawn") + " while subscribing, dropping the subscription instead of registering it");
        return Promise.resolve().then(() => subscription.unsubscribe()).catch((err) => {
            this.#log(logLevelEnums.WARNING, "enable_push_notifications, Could not drop the subscription: " + err);
        }).then(() => {
            return { subscribed: false, reason: reason };
        });
    }

    /**
    * Disable web push notifications. Unsubscribes Countly's subscription from the browser push
    * manager (another push provider's subscription is left alone) and queues a
    * blacklist token_session request so the server clears the stored subscription. Deliberately
    * not consent gated — opting out must stay possible after push consent is withdrawn. The
    * opt-out is stored and survives reloads: notification permission stays granted after an
    * unsubscribe, so otherwise the silent registration at the next init would subscribe again.
    * Only an explicit enable_push_notifications lifts it. With `storage: "none"` the opt-out holds
    * for the current page only.
    * @param {Object} [opts] - per-call override for push_service_worker_scope
    * @returns {Promise<Object>} resolves to { unsubscribed: true } when complete, or { unsubscribed: false, reason } with reason "unsupported" or "error"
    */
    disable_push_notifications = (opts) => {
        this.#log(logLevelEnums.INFO, "disable_push_notifications, Disabling push notifications");
        if (!this.#isPushSupported(false)) {
            this.#log(logLevelEnums.WARNING, "disable_push_notifications, Web push is not supported in this environment");
            return Promise.resolve({ unsubscribed: false, reason: "unsupported" });
        }
        this.#setPushRecord(pushStorageKeys.optOut, 1);
        return this.#unsubscribePush(opts || {});
    };

    /**
     *  End web push for a visitor who withdrew or refused the push consent, also for a subscription still being made
     */
    #withdrawPush = () => {
        this.#pushConsentWithdrawals++;
        this.#syncPushWorkerConfig();
        this.#unsubscribePush({});
    };

    /**
     *  Drop Countly's browser subscription and blacklist the token on the server. Shared by the
     *  explicit disable and by push consent withdrawal, which must not count as an opt-out. Both
     *  call it only where the push API is supported.
     *  @memberof Countly._internals
     *  @param {Object} opts - per-call override for push_service_worker_scope
     *  @returns {Promise<Object>} resolves to { unsubscribed: true } when complete
     */
    #unsubscribePush = (opts) => {
        // a token the server may still hold, even if the registration or subscription is already gone
        var hadRegisteredToken = !!this.#getPushRecord(pushStorageKeys.endpoint) || !!this.#lastPushToken;
        var wasInUse = this.#isPushConfigured();
        var lookup = opts.push_service_worker_scope ? this.#pushRegistrationAt(opts.push_service_worker_scope) : this.#lookUpPushRegistration();
        var swReg = null;

        return lookup.then((registration) => {
            swReg = registration;
            return swReg ? swReg.pushManager.getSubscription() : null;
        }).then((subscription) => {
            if (subscription && !this.#isCountlyPushSubscription(subscription, this.#isPrivatePushRegistration(swReg, this.push_service_worker_path))) {
                this.#log(logLevelEnums.DEBUG, "disable_push_notifications, The subscription at scope [" + swReg.scope + "] belongs to another push provider, leaving it alone");
                return false;
            }
            return subscription ? subscription.unsubscribe().then(() => true) : false;
        }).then((hadSubscription) => {
            // a page that halted meanwhile leaves storage to the instance that came after it
            if (this.#halted) {
                return { unsubscribed: true };
            }
            // forgotten first, so the details the worker is handed below do not name this subscription's key
            this.#clearStoredPushSubscription();
            if ((hadSubscription || hadRegisteredToken) && this.ignore_visitor) {
                this.#log(logLevelEnums.DEBUG, "disable_push_notifications, The visitor opted out, so no request is sent; the server drops the token the next time it sends to it");
            }
            else if (hadSubscription || hadRegisteredToken) {
                this.#sendPushToken(null);
            }
            else {
                this.#log(logLevelEnums.DEBUG, "disable_push_notifications, Nothing was registered, no blacklist request needed");
            }
            this.#syncPushWorkerConfig(wasInUse);
            return { unsubscribed: true };
        }).catch((err) => {
            this.#log(logLevelEnums.ERROR, "disable_push_notifications, Failed to disable push notifications: " + err);
            return { unsubscribed: false, reason: "error", error: this.#pushErrorText(err) };
        });
    };

    /**
     *  Describe a push failure as "name: message", the way the browser names it, for the `error`
     *  field of a failed result.
     *  @memberof Countly._internals
     *  @param {*} err - what the failing call threw or rejected with
     *  @returns {string} "name: message", or the error as text
     */
    #pushErrorText = (err) => {
        if (err && err.message) {
            return err.name ? err.name + ": " + err.message : String(err.message);
        }
        return String(err);
    };

    /**
    * Record a push notification action event (body click or action button click).
    * Mirrors the [CLY]_push_action event recorded by the iOS and Android SDKs. Sent right away
    * rather than on the next heartbeat, as the page is usually about to navigate.
    * @param {string} messageId - the ObjectId of the message that produced the notification
    * @param {number} [buttonIndex=0] - 0 = body click, 1+ = action button index
    */
    record_push_action = (messageId, buttonIndex) => {
        this.#recordPushAction(messageId, buttonIndex);
    };

    /**
     *  Queue a [CLY]_push_action event when push consent allows it and send the event queue right away.
     *  @memberof Countly._internals
     *  @param {string} messageId - the ObjectId of the message that produced the notification
     *  @param {number} [buttonIndex=0] - 0 = body click, 1+ = action button index
     *  @param {number} [clickedAt] - when the click happened, in ms since epoch
     *  @param {?Object} [owner] - { id, type } of the user the click belongs to, if not the current one
     */
    #recordPushAction = (messageId, buttonIndex, clickedAt, owner) => {
        this.#log(logLevelEnums.INFO, "record_push_action, Recording push action for message:[" + messageId + "], button:[" + buttonIndex + "]" + (owner ? ", device ID:[" + owner.id + "]" : ""));
        if (!messageId) {
            this.#log(logLevelEnums.WARNING, "record_push_action, messageId is required");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        if (this.#mayWork(featureEnums.PUSH)) {
            var happenedAt = (typeof clickedAt === "number" && isFinite(clickedAt) && clickedAt > 0) ? clickedAt : undefined;
            var outsideViews = !!owner || (!!happenedAt && happenedAt < this.#pushListeningSince);
            this.#add_cly_events({
                key: internalEventKeyEnums.PUSH_ACTION,
                count: 1,
                segmentation: {
                    i: messageId,
                    b: typeof buttonIndex === "number" ? buttonIndex : 0,
                    p: "w"
                }
            }, undefined, happenedAt, outsideViews, owner || undefined);
        }
        this.#sendEventsForced();
    };

    /**
    * Set a function that is told what happens to push notifications on this origin. It is called
    * with one object: `{ type, messageId, title, message, url, buttons, payload, buttonIndex,
    * buttonTitle }` where `type` is "received" (the worker got the push and showed the
    * notification), "clicked" (body or a button; `buttonIndex` 0 = body, 1+ = button and
    * `buttonTitle`/`url` describe it) or "closed" (dismissed without a click). `payload` is the
    * whole message as sent by the server, including any custom key/values. Only pages that are
    * open at the time hear about "received" and "closed"; a click that opened a new window is
    * reported by that window, and a click made while no page was open (the worker recorded it
    * itself) is reported to the next page that loads. A click the page still has to record is
    * reported once push consent is given, and a click made for a user other than the one currently
    * signed in is not reported to this page. "closed" is best effort: browsers only pass on the dismissals the OS
    * tells them about, and that differs by browser and OS (on Windows the toast's X and Action
    * Center removals mostly produce nothing; on macOS Chrome and Firefox report Notification Center
    * removals, Safari does not). Firefox, and Safari for Notification Center clicks, also report a
    * "closed" right after "clicked" because they fire the close event for the worker's own close()
    * call. Safari shows no action buttons, and neither does desktop Firefox before version 152 (it
    * shows them since, on macOS in the notification's Options list; Firefox for Android always
    * did), so a click there is always the body (index 0).
    * The [CLY]_push_action event is recorded regardless of the listener.
    * Can also be given at init as `push_notification_listener`.
    * @param {?Function} listener - the function to call, or null to remove the current one
    */
    set_push_notification_listener = (listener) => {
        this.#log(logLevelEnums.INFO, "set_push_notification_listener, " + (typeof listener === "function" ? "Setting the push notification listener" : "Removing the push notification listener"));
        this.#pushNotificationListener = typeof listener === "function" ? listener : null;
    };

    /**
     *  Tell the push notification listener about an event the worker reported. The listener is
     *  application code, so a throwing one must not break recording or acknowledging the action.
     *  @memberof Countly._internals
     *  @param {string} type - "received" | "clicked" | "closed"
     *  @param {Object} data - message from the worker
     */
    #notifyPushListener = (type, data) => {
        if (typeof this.#pushNotificationListener !== "function") {
            return;
        }
        var event = {
            type: type,
            messageId: data.messageId || "",
            title: data.title || "",
            message: data.message || "",
            url: data.url || "",
            buttons: Array.isArray(data.buttons) ? data.buttons : [],
            payload: data.payload || null
        };
        if (type === "clicked") {
            event.buttonIndex = typeof data.buttonIndex === "number" ? data.buttonIndex : 0;
            event.buttonTitle = data.buttonTitle || "";
        }
        try {
            this.#pushNotificationListener(event);
        } catch (e) {
            this.#log(logLevelEnums.ERROR, "notifyPushListener, The push notification listener threw on [" + type + "]: " + e);
        }
    };

    /**
     * Attempt to send stored requests
     *
     */
    attempt_to_send_stored_requests = () => {
        this.#log(logLevelEnums.INFO, "attemptToSendStoredRequests, Attempting to send stored requests");
        this.#processAsyncQueue();
        this.#sendEventsForced();
    };

    /**
     * Adds HTTP headers to every request sent from now on, also to the requests that already wait in the queue, for example
     * to rotate a token. A header with the name of an earlier one, also one of the headers init option, replaces its
     * value. A header with an invalid name, or a value that a browser does not send (not text on one line, or with a
     * character above U+00FF), is left out. Header values are never logged. Kept in memory only: on each page, call it
     * again after init
     * @param {Object} headers - header names and their text values
     */
    add_custom_network_request_headers = (headers) => {
        var names = headers && typeof headers === "object" && !Array.isArray(headers) ? Object.keys(headers) : [];
        this.#log(logLevelEnums.INFO, "add_custom_network_request_headers, Adding the headers:[" + names.join(", ") + "]");
        if (!names.length) {
            this.#log(logLevelEnums.WARNING, "add_custom_network_request_headers, The headers must be an object with at least one header, ignoring the call");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        var merged = this.headers && typeof this.headers === "object" ? Object.assign({}, this.headers) : {};
        for (var i = 0; i < names.length; i++) {
            var name = names[i];
            if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
                this.#log(logLevelEnums.WARNING, "add_custom_network_request_headers, The header name:[" + name + "] is not a valid header name, leaving it out");
                this.#HealthCheck.recordLogCode("w700");
            }
            // a browser refuses a value with a line break, a NUL or a character above U+00FF, and then sends no request at all
            else if (typeof headers[name] !== "string" || /[\0\r\n\u0100-\uffff]/.test(headers[name])) {
                this.#log(logLevelEnums.WARNING, "add_custom_network_request_headers, The value of header:[" + name + "] must be text on one line without characters above U+00FF, leaving it out");
                this.#HealthCheck.recordLogCode("w700");
            }
            else {
                merged[name] = headers[name];
            }
        }
        this.headers = merged;
    };

    /**
     * Send the device metrics without starting a session, for example after the visitor changed the language, so that the
     * user profile gets the new values. While consent is required, it needs the "metrics" consent
     * @param {Object=} metricOverride - metrics that win over the ones of the browser and of the metrics init option, in
     * this call only, for example { _locale: "de" }. One without a name, or without a text or a number as its value, is
     * left out
     */
    recordMetrics = (metricOverride) => {
        this.#log(logLevelEnums.INFO, "recordMetrics, Recording the device metrics without a session");
        if (!this.#mayWork(featureEnums.METRICS)) {
            this.#log(logLevelEnums.DEBUG, "recordMetrics, There is no consent for metrics, ignoring the call");
            return;
        }
        var isObject = !!metricOverride && typeof metricOverride === "object" && !Array.isArray(metricOverride);
        if (!isObject && metricOverride !== undefined && metricOverride !== null) {
            this.#log(logLevelEnums.WARNING, "recordMetrics, The metrics must be an object, sending the ones of the browser only");
            this.#HealthCheck.recordLogCode("w700");
        }
        var recorded = {};
        Object.keys(isObject ? metricOverride : {}).forEach((name) => {
            var value = metricOverride[name];
            if (name && ((typeof value === "string" && value) || (typeof value === "number" && isFinite(value)))) {
                recorded[name] = value;
                return;
            }
            this.#log(logLevelEnums.WARNING, "recordMetrics, The metric:[" + name + "] needs a name, and a text or a number as its value, leaving it out");
            this.#HealthCheck.recordLogCode("w700");
        });
        var request = { metrics: JSON.stringify(Object.assign(this.#getMetrics(), recorded)) };
        this.#recordedMetrics.set(request, recorded);
        this.#toRequestQueue(request);
    };

    /**
     * Change the server URL. Queued and later requests go to the new URL, a request already on its way finishes at the
     * previous one; the app key, salt and headers stay. The new server gets the push token and, while consent is required,
     * the consent state, and the behavior settings and, with automatic remote config, remote config are fetched from it.
     * An invalid URL is ignored. Kept in memory only: on each page, call it before track_sessions
     * @param {string} url - absolute http or https URL of the server, trailing "/" characters are removed
     */
    change_server_url = (url) => {
        this.#log(logLevelEnums.INFO, "change_server_url, Changing the server URL to:[" + url + "]");
        var newUrl = typeof url === "string" && /^\s*(https?:\/\/|\/)/i.test(url) ? absoluteServerUrl(url) : null;
        // scheme, host or [IPv6] host, optional port and optional path, as the request paths are appended to it
        if (newUrl === null || !/^https?:\/\/(\[[^\]/?#\s]+\]|[^/?#\s:[\]]+)(:\d+)?(\/[^?#\s]*)?$/i.test(newUrl)) {
            this.#log(logLevelEnums.ERROR, "change_server_url, The server URL must be an http or https URL, or a path of this site that starts with '/', keeping:[" + this.url + "]");
            this.#HealthCheck.recordLogCode("e102");
            return;
        }
        if (url.length > 1 && url.charAt(url.length - 1) === "/") {
            this.#log(logLevelEnums.WARNING, "change_server_url, Removed the trailing '/' characters, using:[" + newUrl + "]");
        }
        var oldUrl = this.url;
        this.url = newUrl;
        // content opened from the new server posts its messages from the new origin
        if (Array.isArray(this.contentWhitelist) && this.contentWhitelist.indexOf(newUrl) === -1) {
            this.contentWhitelist.push(newUrl);
        }
        // requests waiting for a device ID change were given the URL when they were made
        this.#deferredRequests.forEach((args) => {
            if (args[1].indexOf(oldUrl) === 0) {
                args[1] = newUrl + args[1].substring(oldUrl.length);
            }
        });
        // the wait after a failed request was for the previous server
        this.#failTimeout = 0;
        this.#catchUp();
    };

    /**
     * Change the app key. First the running view and session are ended and the pending events and user profile changes
     * are queued, all with the previous key. Then a session begins for the new app if one was running, and the new app
     * gets what a new server gets after change_server_url, without the previous app's remote config values. Queued
     * requests keep their key, see replace_all_app_keys_in_queue_with_current_app_key and
     * remove_different_app_keys_from_queue; the device ID, consent, server URL and stored data stay. An invalid or
     * unchanged key is ignored. Kept in memory only: on each page, call it before track_sessions
     * @param {string} appKey - app key of the new app, not empty and not "YOUR_APP_KEY"
     */
    change_app_key = (appKey) => {
        this.#log(logLevelEnums.INFO, "change_app_key, Changing the app key to:[" + appKey + "]");
        if (typeof appKey !== "string" || !appKey || appKey === "YOUR_APP_KEY") {
            this.#log(logLevelEnums.ERROR, "change_app_key, The app key must be a non-empty string other than YOUR_APP_KEY, keeping:[" + this.app_key + "]");
            this.#HealthCheck.recordLogCode("e103");
            return;
        }
        if (appKey === this.app_key) {
            this.#log(logLevelEnums.DEBUG, "change_app_key, The app key is the current one, nothing to change");
            return;
        }
        this.#processAsyncQueue();
        this.#reportViewDuration();
        this.#sendEventsForced();
        this.userData.save(true);
        var sessionEnded = this.#endSession(null, true);
        this.app_key = appKey;
        if (sessionEnded) {
            this.#HealthCheck.recordUsage("sessions", "end:a");
            this.#beginSession(!this.#autoExtend, true, true);
        }
        this.#lastViewUrl = null;
        this.#trackAutomaticView();
        this.#remoteConfigs = {};
        this.#storeIfInitApp("cly_remote_configs", this.#remoteConfigs);
        this.#catchUp();
    };

    /**
     * Discard the events and requests waiting to be sent. A request already on its way is not stopped. Timed events, the
     * running view, pending user profile changes and the health check counters stay
     */
    flush_queues = () => {
        this.#log(logLevelEnums.INFO, "flush_queues, Discarding the queued events and requests");
        this.#eventQueue = [];
        this.#saveEventQueue();
        this.#changeQueuedRequests(() => []);
    };

    /**
     * Give every queued request the current app key, so the requests queued before change_app_key go to the new app. The
     * checksum is computed when a request is sent, so they stay valid
     */
    replace_all_app_keys_in_queue_with_current_app_key = () => {
        this.#log(logLevelEnums.INFO, "replace_all_app_keys_in_queue_with_current_app_key, Giving the queued requests the app key:[" + this.app_key + "]");
        this.#changeQueuedRequests((requests) => {
            requests.forEach((request) => {
                if (request) {
                    request.app_key = this.app_key;
                }
            });
            return requests;
        });
    };

    /**
     * Remove the queued requests that have another app key than the current one, so the requests queued before
     * change_app_key are not sent
     */
    remove_different_app_keys_from_queue = () => {
        this.#log(logLevelEnums.INFO, "remove_different_app_keys_from_queue, Removing the queued requests of app keys other than:[" + this.app_key + "]");
        this.#changeQueuedRequests((requests) => requests.filter((request) => request && request.app_key === this.app_key));
    };

    /**
     *  Give a new server or app what it would know by now: the push token and, while consent is required, the consent
     *  state. Then, unless in offline mode, fetch its behavior settings, the stored ones staying in use until it answers,
     *  and with automatic remote config its remote config
     */
    #catchUp = () => {
        this.#syncPushWorkerConfig();
        // the token was sent to the previous server or app only
        this.#lastPushToken = null;
        this.#removePushRecord(pushStorageKeys.sessionToken);
        this.#autoRegisterPush(true);
        if (this.#SCEnableConsentRequired) {
            this.#updateConsent();
        }
        if (this.#offlineMode) {
            return;
        }
        this.#getAndSetServerConfig();
        if (this.remote_config) {
            this.fetch_remote_config(this.remote_config);
        }
    };

    /**
     *  Change the requests waiting to be sent: the request queue, the requests held until the client hints are known or
     *  until the visitor decides about the consent and, with a tab store, the requests left in the shared storage
     *  @param {Function} change - takes an array of requests and returns the array to keep
     */
    #changeQueuedRequests = (change) => {
        this.#requestQueue = change(this.#requestQueue);
        this.#saveRequestQueue();
        if (this.#pendingRequestBuffer) {
            this.#pendingRequestBuffer = change(this.#pendingRequestBuffer);
        }
        this.#heldRequests = change(this.#heldRequests);
        if (this.#tabStore) {
            var left = this.#getValueFromStorage("cly_queue", true);
            if (Array.isArray(left) && left.length) {
                this.#setValueInStorage("cly_queue", change(left), true);
            }
        }
        this.#queueEpoch++;
    };

    /**
     *  Store a behavior settings or remote config value only while the app key is the init key, so the next init and the
     *  other tabs never load another app's
     *  @param {String} key - storage key of the value
     *  @param {*} value - value to store
     */
    #storeIfInitApp = (key, value) => {
        if (this.app_key === this.#storageAppKey) {
            this.#setValueInStorage(key, value);
        }
    };

    /**
     * FOR TESTING PURPOSES ONLY
     * Set test mode for request queue
     * @param {Boolean} value 
     */
    test_mode_rq = (value) => {
        this.#log(logLevelEnums.INFO, "test_mode_rq, Setting test mode to: [" + value + "]");
        this.test_mode = value;
    };

    /**
     *  Add events to event queue
     *  @memberof Countly._internals
     *  @param {Event} event - countly event
     *  @param {String} eventIdOverride - countly event ID
     *  @param {Number} [timestampOverride] - when the event happened, in ms since epoch; the current time when absent
     *  @param {Boolean} [outsideViews] - true when the event belongs to none of this page's views
     *  @param {Object} [owner] - { id, type } of another user, whose event goes out in a request of its own
     *  @returns {Boolean|undefined} true when the event was added to the queue
     */
    #add_cly_events = (event, eventIdOverride, timestampOverride, outsideViews, owner) => {
        // ignore bots
        if (this.ignore_visitor || !this.#SCTrackingAll) {
            this.#log(logLevelEnums.WARNING, "Not adding the event. Tracking is disabled by the server config:[" + !this.#SCTrackingAll + "] or ignore_visitor is:[" + this.ignore_visitor + "]");
            if (!this.#SCTrackingAll) {
                this.#HealthCheck.recordLogCode("w505");
            }
            return;
        }

        if (!event.key) {
            this.#log(logLevelEnums.WARNING, "Adding event failed. Event must have a key property");
            this.#HealthCheck.recordLogCode("w701", "events");
            return;
        }

        if (!this.#isProcessingAsyncFromUserDataSave) {
            this.userData.save(true); // ensure cached user data is saved before adding event
        }

        if (typeof event.count === "number" && event.count < 1) {
            this.#log(logLevelEnums.WARNING, "add_cly_event, The count must be at least 1, using 1 instead of: [" + event.count + "]");
            this.#HealthCheck.recordLogCode("w750");
            event.count = 1;
        }
        else if (!event.count) {
            event.count = 1;
        }
        if (typeof event.dur === "number" && event.dur < 0) {
            this.#log(logLevelEnums.WARNING, "add_cly_event, The duration can not be negative, ignoring: [" + event.dur + "]");
            this.#HealthCheck.recordLogCode("w750");
            delete event.dur;
        }

        // the dashboard's event and segmentation filters are for the app's own events, and any key that is not an internal event is one of those
        var isInternalEvent = internalEventKeyEnumsArray.indexOf(event.key) !== -1;
        if (!isInternalEvent && !this.#isEventAllowedByBehaviorSettings(event.key)) {
            this.#log(logLevelEnums.DEBUG, "add_cly_event, Event was filtered out by behavior settings: [" + event.key + "]");
            return;
        }
        
        const initialKey = event.key;
        // a view name is matched as the app passed it, before the limits cut it
        const initialViewName = event.key === internalEventKeyEnums.VIEW && event.segmentation ? event.segmentation.name : undefined;
        // the limits do not cut what the SDK itself puts in an internal event, the values the site gives for one are cut where they are added
        if (!isInternalEvent) {
            event.key = truncateSingleValue(event.key, this.#SCLimitKeyLength, "add_cly_event", this.#log, "w201");
            event.segmentation = this.#filterSegmentationByBehaviorSettings(event.key, event.segmentation);
            event.segmentation = this.#limitSegmentation(event.segmentation, "add_cly_event");
        }
        var props = ["key", "count", "sum", "dur", "segmentation"];
        var e = createNewObjectFromProperties(event, props);
        var eventTime = timestampOverride || this.#replayTime;
        e.timestamp = eventTime || getMsTimestamp();
        var date = eventTime ? new Date(eventTime) : new Date();
        e.hour = date.getHours();
        e.dow = date.getDay();
        e.id = eventIdOverride || secureRandom();
        if (e.key === internalEventKeyEnums.VIEW) {
            e.pvid = this.#previousViewId || "";
        }
        else {
            e.cvid = outsideViews ? "" : (this.#currentViewId || "");
        }
        if (!isInternalEvent) {
            e.peid = this.#previousCustomEventId || "";
        }
        try {
            JSON.stringify(e);
        }
        catch (ex) {
            this.#log(logLevelEnums.ERROR, "add_cly_event, The event [" + e.key + "] cannot be turned into JSON and was not recorded: " + ex);
            return;
        }
        if (!isInternalEvent) {
            this.#previousCustomEventId = e.id;
        }
        if (owner) {
            this.#asDeviceId(owner, () => this.#toRequestQueue({ events: JSON.stringify([e]) }));
            this.#log(logLevelEnums.INFO, "With event ID: [" + e.id + "], successfully queued the last event for device ID: [" + owner.id + "]", e);
            return;
        }
        this.#eventQueue.push(e);
        this.#saveEventQueue();
        if (this.#eventQueue.length >= 1000) {
            this.#log(logLevelEnums.INFO, "add_cly_event, The event queue holds 1000 events, moving them into a request");
            this.#sendEventsForced();
        }
        else if (this.#immediateFlushEvents.indexOf(e.key) !== -1 && !this.test_mode_eq) {
            this.#log(logLevelEnums.INFO, "add_cly_event, [" + e.key + "] goes out right away, moving the event queue into a request");
            this.#sendEventsForced();
        }
        this.#log(logLevelEnums.INFO, "With event ID: [" + e.id + "], successfully adding the last event:", e);
        if (e.key !== internalEventKeyEnums.VIEW) {
            this.#handleJourneyTrigger(initialKey, e.id);
        }
        else if (e.segmentation) {
            this.#handleJourneyTrigger(initialKey, e.id, initialViewName, undefined, e.segmentation.visit !== 1);
        }
        return true;
    }

    /**
     * Applies the internal limits to segmentation the site gives and removes the values segmentation does not accept
     * @param {Object} segmentation - the segmentation
     * @param {String} caller - prefix for the log lines
     * @returns {Object} a limited copy
     */
    #limitSegmentation = (segmentation, caller) => {
        return truncateObject(segmentation, this.#SCLimitKeyLength, this.#SCLimitValueSize, this.#SCLimitSegmentationValues, caller, this.#log);
    }

    /**
     * 
     * @param {String} eventKey - Event key to filter for
     * @returns {Boolean} true if event is allowed, false if it is blocked
     */
    #isEventAllowedByBehaviorSettings = (eventKey) => {
        if (this.#SCEventBlacklist && this.#SCEventBlacklist.length > 0) {
            return this.#SCEventBlacklist.indexOf(eventKey) === -1;
        }
        if (this.#SCEventWhitelist && this.#SCEventWhitelist.length > 0) {
            return this.#SCEventWhitelist.indexOf(eventKey) !== -1;
        }
        return true;
    }

    /**
     * Filter segmentation object by behavior settings
     * 
     * @param {String} eventKey - Event key to filter segmentation for
     * @param {Object} segmentation - segmentation object to filter
     * @returns {Object} filtered segmentation object
     */
    #filterSegmentationByBehaviorSettings = (eventKey, segmentation) => {
        if (!segmentation || typeof segmentation !== "object") {
            return segmentation;
        }

        var filteredSegmentation = {};
        for (var key in segmentation) {
            if (Object.prototype.hasOwnProperty.call(segmentation, key)) {
                filteredSegmentation[key] = segmentation[key];
            }
        }

        // global segmentation filtering
        if (this.#SCSegmentationBlacklist && this.#SCSegmentationBlacklist.length > 0) {
            this.#SCSegmentationBlacklist.forEach((blockedKey) => {
                delete filteredSegmentation[blockedKey];
            });
        }
        else if (this.#SCSegmentationWhitelist && this.#SCSegmentationWhitelist.length > 0) {
            for (var segKey in filteredSegmentation) {
                if (Object.prototype.hasOwnProperty.call(filteredSegmentation, segKey) && this.#SCSegmentationWhitelist.indexOf(segKey) === -1) {
                    delete filteredSegmentation[segKey];
                }
            }
        }

        // specific event segmentation filtering
        var specificBlacklist = this.#SCEventSegmentationBlacklist[eventKey];
        if (Array.isArray(specificBlacklist) && specificBlacklist.length > 0) {
            specificBlacklist.forEach((blockedSegKey) => {
                delete filteredSegmentation[blockedSegKey];
            });
        }
        else {
            var specificWhitelist = this.#SCEventSegmentationWhitelist[eventKey];
            if (Array.isArray(specificWhitelist) && specificWhitelist.length > 0) {
                for (var specificSeg in filteredSegmentation) {
                    if (Object.prototype.hasOwnProperty.call(filteredSegmentation, specificSeg) && specificWhitelist.indexOf(specificSeg) === -1) {
                        delete filteredSegmentation[specificSeg];
                    }
                }
            }
        }

        return filteredSegmentation;
    }

    /**
     *
     * @param {String} key - User property key to check
     * @returns {Boolean} true if user property is allowed, false if it is blocked
     */
    #isUserPropertyAllowed = (key) => {
        if (this.#SCUserPropertyBlacklist && this.#SCUserPropertyBlacklist.length > 0) {
            return this.#SCUserPropertyBlacklist.indexOf(key) === -1;
        }
        if (this.#SCUserPropertyWhitelist && this.#SCUserPropertyWhitelist.length > 0) {
            return this.#SCUserPropertyWhitelist.indexOf(key) !== -1;
        }
        return true;
    }

    /**
     *
     * @param {Object} customProps - Custom user properties to filter
     * @returns {Object} filtered custom user properties
     */
    #filterUserCustomProperties = (customProps) => {
        if (!customProps || typeof customProps !== "object") {
            return customProps;
        }
        var filtered = {};
        for (var key in customProps) {
            if (!Object.prototype.hasOwnProperty.call(customProps, key)) {
                continue;
            }
            if (!this.#isUserPropertyAllowed(key)) {
                continue;
            }
            filtered[key] = customProps[key];
        }
        return filtered;
    }

    /**
     * Whether recording this makes the SDK ask for content right away, and how long the same trigger then waits before
     * it can ask again. When the server sent content triggers ("jt"), only they decide, and only while the app wants
     * the content zone: a view or user property they list by name is specific; a key they list is specific too, except
     * any view, any user property change and any error, which can happen often. Otherwise (an older server, or
     * disable_auto_content_triggers set) the journey trigger events ("jte") and views ("jtv") decide. The start and the
     * end of a view are separate triggers, each with its own gap
     * @private
     * @param {String} key - event key, or the content trigger key of what was recorded
     * @param {String} [viewName] - name of the recorded view, as the app passed it
     * @param {Array<String>} [properties] - the user properties a user details request sends
     * @param {Boolean} [viewEnd] - true for the view event recorded when the view ends
     * @returns {Object|null} { gapKeys, gapMs } when it is a content trigger: the triggers the gap is counted for, and
     * the gap in milliseconds; null when it is not one
     */
    #contentTriggerMatch = (key, viewName, properties, viewEnd) => {
        var isView = key === internalEventKeyEnums.VIEW;
        var suffix = isView && viewEnd ? ":end" : "";
        var triggers = this.#SCContentTriggers;
        if (!triggers) {
            return this.#journeyTriggerMatch(key, viewName, suffix);
        }
        if (!this.#contentZoneWanted) {
            return null;
        }
        if (isView && typeof viewName === "string" && triggers.v.indexOf(viewName) !== -1) {
            return { gapKeys: ["v:" + viewName + suffix], gapMs: contentTriggerGaps.SPECIFIC };
        }
        if (key === contentTriggerKeys.USER_PROPERTIES && Array.isArray(properties)) {
            var listed = properties.filter((name) => triggers.p.indexOf(name) !== -1);
            if (listed.length > 0) {
                return { gapKeys: listed.map((name) => "p:" + name), gapMs: contentTriggerGaps.SPECIFIC };
            }
        }
        if (triggers.e.indexOf(key) === -1) {
            return null;
        }
        var nonSpecific = isView || key === contentTriggerKeys.USER_PROPERTIES || key === contentTriggerKeys.CRASH;
        return { gapKeys: [key + suffix], gapMs: nonSpecific ? contentTriggerGaps.NON_SPECIFIC : contentTriggerGaps.SPECIFIC };
    };

    /**
     * The match against the deprecated journey trigger events ("jte") and views ("jtv"): an event of the app whose key
     * the events list, or a view, when it starts and when it ends, whose whole name the views list. They apply also
     * while the app does not want the content zone
     * @private
     * @param {String} key - event key, or the content trigger key of what was recorded
     * @param {String} [viewName] - name of the recorded view, as the app passed it
     * @param {String} suffix - what the gap key of the view event recorded when the view ends ends with, else empty
     * @returns {Object|null} { gapKeys, gapMs } when it is a journey trigger, null when it is not one
     */
    #journeyTriggerMatch = (key, viewName, suffix) => {
        if (key === internalEventKeyEnums.VIEW) {
            if (typeof viewName !== "string" || !Array.isArray(this.#SCJourneyTriggerViews) || this.#SCJourneyTriggerViews.indexOf(viewName) === -1) {
                return null;
            }
            return { gapKeys: ["v:" + viewName + suffix], gapMs: contentTriggerGaps.SPECIFIC };
        }
        if (typeof key !== "string" || key.indexOf("[CLY]_") === 0 || !Array.isArray(this.#SCJourneyTriggerEvents) || this.#SCJourneyTriggerEvents.indexOf(key) === -1) {
            return null;
        }
        return { gapKeys: [key], gapMs: contentTriggerGaps.SPECIFIC };
    };

    /**
     * Whether a matched content trigger may ask for content now. When it may, its time is kept, in storage so that the
     * gap holds across the pages of a website and its tabs
     * @private
     * @param {Object} match - { gapKeys, gapMs } of the matched trigger
     * @returns {Boolean} true when at least one of the triggers is outside its gap
     */
    #claimContentTriggerGap = (match) => {
        var now = Date.now();
        var stored = this.#getValueFromStorage("cly_ct_gaps");
        var times = stored && typeof stored === "object" && !Array.isArray(stored) ? stored : this.#contentTriggerGaps;
        var inGap = (time, gapMs) => typeof time === "number" && now >= time && now - time < gapMs;
        if (match.gapKeys.every((gapKey) => inGap(times[gapKey], match.gapMs))) {
            return false;
        }
        var kept = {};
        for (var gapKey in times) {
            if (inGap(times[gapKey], contentTriggerGaps.NON_SPECIFIC)) {
                kept[gapKey] = times[gapKey];
            }
        }
        match.gapKeys.forEach((key) => {
            kept[key] = now;
        });
        this.#contentTriggerGaps = kept;
        this.#setValueInStorage("cly_ct_gaps", kept);
        return true;
    };

    /**
     * The user properties a user details request sends, as content triggers list them: a user detail ("email"), or
     * "custom." and the key of a custom property
     * @private
     * @param {Object} details - the user details the request sends
     * @returns {Array<String>} the property names
     */
    #sentUserProperties = (details) => {
        var names = [];
        for (var key in details) {
            if (key === "custom") {
                if (details.custom && typeof details.custom === "object") {
                    for (var customKey in details.custom) {
                        names.push("custom." + customKey);
                    }
                }
            }
            else if (typeof details[key] !== "undefined") {
                names.push(key);
            }
        }
        return names;
    };

    /**
     * Keeps what was recorded before the first behavior settings answer of this page load arrived, when the settings in
     * use did not list it, so that the answer can still make the SDK ask for the content it started
     * @private
     * @param {String} key - event key, or the content trigger key of what was recorded
     * @param {String} [viewName] - name of the recorded view
     * @param {Array<String>} [properties] - the user properties a user details request sent
     * @param {Boolean} [viewEnd] - true for the view event recorded when the view ends
     */
    #rememberEarlyContentTrigger = (key, viewName, properties, viewEnd) => {
        if (this.#liveSettingsSettled || this.#earlyContentTriggers.length >= 50) {
            return;
        }
        var propertyList = Array.isArray(properties) ? properties.join(",") : "";
        for (var i = 0; i < this.#earlyContentTriggers.length; i++) {
            var early = this.#earlyContentTriggers[i];
            if (early.key === key && early.viewName === viewName && early.viewEnd === !!viewEnd && (Array.isArray(early.properties) ? early.properties.join(",") : "") === propertyList) {
                return;
            }
        }
        this.#earlyContentTriggers.push({ key: key, viewName: viewName, properties: properties, viewEnd: !!viewEnd });
    };

    /**
     * Ends the wait for the first behavior settings answer of this page load. When the answer arrived and no settings
     * were stored at init (a first start), its "ecz" decides the content zone entry; and what was recorded before it and
     * is listed by its content triggers makes the SDK ask for content once
     * @private
     * @param {Boolean} answered - true when the answer arrived and was applied
     */
    #settleEarlyContentTriggers = (answered) => {
        var early = this.#earlyContentTriggers;
        this.#earlyContentTriggers = [];
        if (this.#liveSettingsSettled) {
            return;
        }
        this.#liveSettingsSettled = true;
        if (!answered) {
            return;
        }
        if (!this.#settingsStoredAtInit && this.#SCEnableContent && !this.#initContentSent && !this.#contentZoneWanted && !this.#contentZoneExited) {
            this.#log(logLevelEnums.DEBUG, "server_config, No behavior settings were stored at init, and the first answer has 'ecz' on, entering the content zone");
            this.#enterContentZoneInternal();
            this.#initContentSent = true;
        }
        for (var i = 0; i < early.length; i++) {
            if (this.#contentTriggerMatch(early[i].key, early[i].viewName, early[i].properties, early[i].viewEnd)) {
                this.#log(logLevelEnums.DEBUG, "journeyTrigger, [" + early[i].key + "] was recorded before the behavior settings arrived");
                this.#handleJourneyTrigger(early[i].key, null, early[i].viewName, early[i].properties, early[i].viewEnd);
                return;
            }
        }
    };

    /**
     * Handle journey trigger event: when what was recorded is a content trigger outside its gap, sends what the SDK
     * holds and asks for content. While a round of that is running, a new trigger only makes one more round follow it.
     * A halted instance does neither, also for what is recorded through it until the next init
     * @param {String} eventKey - Event key to check for journey trigger, or the content trigger key of what was recorded
     * @param {String} [eventId] - ID of the recorded event
     * @param {String} [viewName] - name of the recorded view, as the app passed it
     * @param {Array<String>} [properties] - the user properties a user details request sent
     * @param {Boolean} [viewEnd] - true for the view event recorded when the view ends
     */
    #handleJourneyTrigger = (eventKey, eventId, viewName, properties, viewEnd) => {
        if (!isBrowser || this.#halted) {
            return;
        }
        var match = this.#contentTriggerMatch(eventKey, viewName, properties, viewEnd);
        if (!match) {
            this.#rememberEarlyContentTrigger(eventKey, viewName, properties, viewEnd);
            return;
        }
        if (this.#contentZoneExited || !this.#mayWork(featureEnums.CONTENT)) {
            this.#log(logLevelEnums.DEBUG, "journeyTrigger, Matched [" + eventKey + "], but content can not be shown now, so it is not asked for");
            return;
        }
        if (!this.#claimContentTriggerGap(match)) {
            this.#log(logLevelEnums.DEBUG, "journeyTrigger, Matched [" + eventKey + "], but it asked for content less than " + (match.gapMs / 1000) + " seconds ago");
            return;
        }

        this.#log(logLevelEnums.DEBUG, "journeyTrigger, Matched journey trigger event: [" + eventKey + "]");
        if (eventId) {
            this.#journeyPendingEventIds.add(eventId);
        }

        // the round that follows the running one sends what is recorded until then, so nothing is sent early here
        if (this.#journeyTriggerInProgress) {
            this.#log(logLevelEnums.DEBUG, "journeyTrigger, Already processing, marking as pending");
            this.#journeyTriggerPending = true;
            return;
        }

        this.#processAsyncQueue();
        this.#sendEventsForced();
        this.#processJourneyTriggerQueueAndContent();
    }

    /**
     * Process journey trigger queue and content requests asynchronously
     * Manages the journey trigger processing state and handles pending triggers
     * @private
     * @async
     * @returns {Promise<void>}
     */
    #processJourneyTriggerQueueAndContent = async () => {
        if (this.#journeyTriggerInProgress || this.#halted) {
            return;
        }
        this.#journeyTriggerInProgress = true;
        this.#journeyTriggerPending = false;
        try {
            var flushed = await this.#drainRequestQueueForJourney();
            if (flushed) {
                this.#triggerJourneyContentRequestWithRetries();
            }
            else {
                this.#log(logLevelEnums.DEBUG, "journeyTrigger, Could not flush request queue before content refresh");
            }
        }
        finally {
            this.#journeyTriggerInProgress = false;
            
            // If another journey trigger came in while we were processing, re-process
            if (this.#journeyTriggerPending) {
                this.#log(logLevelEnums.DEBUG, "journeyTrigger, Processing pending journey trigger");
                this.#journeyTriggerPending = false;
                // Use setTimeout to avoid stack overflow and allow current call to complete
                sdkSetTimeout(() => {
                    if (this.#halted) {
                        return;
                    }
                    this.#processAsyncQueue();
                    this.#sendEventsForced();
                    this.#processJourneyTriggerQueueAndContent();
                }, 0);
            }
        }
    }

    /**
     * Drain the request queue for journey trigger processing
     * Attempts to send all pending requests in the queue
     * @private
     * @async
     * @returns {Promise<boolean>} True if queue was successfully drained, false otherwise
     */
    #drainRequestQueueForJourney = async () => {
        // Flush any buffered requests (e.g. held while client hints were resolving)
        // into the real request queue so they can be sent before the content request.
        if (this.#pendingRequestBuffer !== null) {
            this.#flushPendingRequestBuffer();
        }
        this.#takeBackWhenSendable(false);

        var initialQueueLength = this.#requestQueue.length;
        if (initialQueueLength === 0) {
            return true;
        }

        for (var i = 0; i < initialQueueLength; i++) {
            var sent = await this.#sendNextRequestFromQueueForJourney();
            if (!sent) {
                return false;
            }
            if (this.#requestQueue.length === 0) {
                return true;
            }
        }

        return this.#requestQueue.length === 0;
    }

    /**
     * Send the next request from queue specifically for journey trigger processing
     * Waits for the SDK to be ready and handles backoff states
     * @private
     * @returns {Promise<boolean>} Promise that resolves to true if request was sent, false otherwise
     */
    #sendNextRequestFromQueueForJourney = () => {
        return new Promise(async (resolve) => {
            if (this.#offlineMode) {
                resolve(false);
                return;
            }

            if (this.#requestQueue.length === 0) {
                resolve(true);
                return;
            }

            var waitAttempts = 0;
            while ((!this.#readyToProcess || this.#isInBackoff || getTimestamp() <= this.#failTimeout || this.#holding()) && waitAttempts < 5) {
                waitAttempts++;
                await this.#delay(500);
            }

            if (this.#requestQueue.length === 0) {
                this.#log(logLevelEnums.DEBUG, "journeyTrigger, The regular sending delivered the queued requests meanwhile");
                resolve(true);
                return;
            }

            if (!this.#readyToProcess || this.#isInBackoff || getTimestamp() <= this.#failTimeout) {
                resolve(false);
                return;
            }

            this.#sendRequestFromQueue("journey_trigger_send_request", (parameters) => {
                this.#markJourneyEventIfSent(parameters);
            }).then((sent) => {
                resolve(sent);
            });
        });
    }

    /**
     * Mark journey events as sent based on the request parameters
     * Removes event IDs from pending set when they are confirmed sent
     * @private
     * @param {Object} params - Request parameters containing events data
     */
    #markJourneyEventIfSent = (params) => {
        if (!params || !params.events) {
            return;
        }
        try {
            var sentEvents = JSON.parse(params.events);
            if (!Array.isArray(sentEvents)) {
                return;
            }
            for (var i = 0; i < sentEvents.length; i++) {
                var evt = sentEvents[i];
                if (evt && evt.id && this.#journeyPendingEventIds.has(evt.id)) {
                    this.#journeyPendingEventIds.delete(evt.id);
                }
            }
        }
        catch (e) {
            this.#log(logLevelEnums.DEBUG, "journeyTrigger, Could not parse events while marking sent ids");
        }
    }

    /**
     * Trigger journey content request with retry mechanism
     * Waits up to 3 times for the journey events to be confirmed sent, then retries up to 3 times if the content request fails
     * @private
     * @param {number} [attempt=0] - Current attempt number for retry logic
     * @param {number} [waits=0] - How many times the request already waited for the journey events
     */
    #triggerJourneyContentRequestWithRetries = (attempt, waits, chain) => {
        var currentAttempt = attempt || 0;
        var currentWaits = waits || 0;
        var maxAttempts = 3;
        if (this.#halted) {
            return;
        }
        // one round asks at a time: a newer round's requests replace the retries of an older one
        var currentChain = typeof chain === "number" ? chain : ++this.#contentTriggerChain;
        if (currentChain !== this.#contentTriggerChain) {
            this.#log(logLevelEnums.DEBUG, "journeyTrigger, A newer round asks for the content, so this one stops");
            return;
        }

        // Skip if content is already being displayed (iframe exists)
        if (typeof document !== "undefined" && this.#openContentFrame() !== null) {
            this.#log(logLevelEnums.DEBUG, "journeyTrigger, Content is already being displayed, skipping content request");
            return;
        }

        if (this.#journeyPendingEventIds && this.#journeyPendingEventIds.size > 0) {
            if (currentWaits < maxAttempts) {
                this.#log(logLevelEnums.DEBUG, "journeyTrigger, Pending journey events not yet confirmed sent. Deferring content refresh.");
                sdkSetTimeout(() => {
                    this.#triggerJourneyContentRequestWithRetries(currentAttempt, currentWaits + 1, currentChain);
                }, 300);
                return;
            }
            // events sent by the regular sending or by another tab are never confirmed here, so waiting longer would not help
            this.#log(logLevelEnums.DEBUG, "journeyTrigger, Journey events are still not confirmed sent, requesting the content anyway");
            this.#journeyPendingEventIds.clear();
        }

        var handleResult = (success) => {
            if (!success && currentAttempt + 1 < maxAttempts) {
                sdkSetTimeout(() => {
                    this.#triggerJourneyContentRequestWithRetries(currentAttempt + 1, currentWaits, currentChain);
                }, 1000);
            }
        };

        this.#sendContentRequest(handleResult);
    }

    /**
     * Delay execution for a specified number of milliseconds
     * @param {number} ms - Number of milliseconds to delay
     * @returns {Promise} Promise that resolves after the specified delay
     */
    #delay = (ms) => new Promise((resolve) => sdkSetTimeout(resolve, ms));

    /**
    * Start timed event, which will fill in duration property upon ending automatically
    * This works basically as a timer and does not create an event till end_event is called
    * @param {string} key - event name that will be used as key property
    * */
    start_event = (key) => {
        this.#HealthCheck.recordUsage("events", "start");
        if (!key || typeof key !== "string") {
            this.#log(logLevelEnums.WARNING, "start_event, you have to provide a valid string key instead of: [" + key + "]");
            this.#HealthCheck.recordLogCode("w700", "events");
            return;
        }
        if (!this.#mayWork(featureEnums.EVENTS)) {
            this.#log(logLevelEnums.DEBUG, "start_event, The events consent is not given, so the timed event does not start");
            return;
        }
        this.#log(logLevelEnums.INFO, "start_event, Starting timed event with key: [" + key + "]");
        // truncate event name to internal limits
        key = truncateSingleValue(key, this.#SCLimitKeyLength, "start_event", this.#log, "w201");
        if (this.#timedEvents[key]) {
            this.#log(logLevelEnums.WARNING, "start_event, Timed event with key: [" + key + "] already started");
            this.#HealthCheck.recordLogCode("w722", "events");
            return;
        }
        this.#timedEvents[key] = this.#callTime();
    };

    /**
    * Cancel timed event, cancels a timed event if it exists
    * @param {string} key - event name that will canceled
    * @returns {boolean} - returns true if the event was canceled and false if no event with that key was found
    * */
    cancel_event = (key) => {
        this.#HealthCheck.recordUsage("events", "cancel");
        if (!key || typeof key !== "string") {
            this.#log(logLevelEnums.WARNING, "cancel_event, you have to provide a valid string key instead of: [" + key + "]");
            this.#HealthCheck.recordLogCode("w700", "events");
            return false;
        }
        this.#log(logLevelEnums.INFO, "cancel_event, Canceling timed event with key: [" + key + "]");
        // truncate event name to internal limits. This is done incase start_event key was truncated.
        key = truncateSingleValue(key, this.#SCLimitKeyLength, "cancel_event", this.#log, "w201");
        if (this.#timedEvents[key]) {
            delete this.#timedEvents[key];
            this.#log(logLevelEnums.INFO, "cancel_event, Timed event with key: [" + key + "] is canceled");
            return true;
        }
        this.#log(logLevelEnums.WARNING, "cancel_event, Timed event with key: [" + key + "] was not found");
        this.#HealthCheck.recordLogCode("w721", "events");
        return false;
    };

    /**
    * End timed event
    * @param {string|object} event - event key if string or Countly event same as passed to {@link Countly.add_event}
    * */
    end_event = (event) => {
        this.#HealthCheck.recordUsage("events", "end");
        if (!event) {
            this.#log(logLevelEnums.WARNING, "end_event, you have to provide a valid string key or event object instead of: [" + event + "]");
            this.#HealthCheck.recordLogCode("w700", "events");
            return;
        }
        this.#log(logLevelEnums.INFO, "end_event, Ending timed event");
        if (typeof event === "string") {
            // truncate event name to internal limits. This is done incase start_event key was truncated.
            event = truncateSingleValue(event, this.#SCLimitKeyLength, "end_event", this.#log, "w201");
            event = { key: event };
        }
        if (!event.key) {
            this.#log(logLevelEnums.WARNING, "end_event, Timed event must have a key property");
            this.#HealthCheck.recordLogCode("w700", "events");
            return;
        }
        if (!this.#timedEvents[event.key]) {
            this.#log(logLevelEnums.WARNING, "end_event, Timed event with key: [" + event.key + "] was not started");
            this.#HealthCheck.recordLogCode("w720", "events");
            return;
        }
        event.dur = this.#callTime() - this.#timedEvents[event.key];
        this.#addEvent(event);
        delete this.#timedEvents[event.key];
    };

    /**
    * Report device orientation
    * @param {string=} orientation - orientation as landscape or portrait
    * */
    #report_orientation = (orientation) => {
        this.#log(logLevelEnums.INFO, "report_orientation, Reporting orientation");
        if (this.#mayWork(featureEnums.USERS)) {
            this.#add_cly_events({
                key: internalEventKeyEnums.ORIENTATION,
                segmentation: {
                    mode: orientation || getOrientation(),
                },
            });
        }
    };

    /**
    * Report user conversion to the server (when user signup or made a purchase, or whatever your conversion is), if there is no campaign data, user will be reported as organic
    * @param {string=} campaign_id - id of campaign, or will use the one that is stored after campaign link click
    * @param {string=} campaign_user_id - id of user's click on campaign, or will use the one that is stored after campaign link click
    * 
    * @deprecated use 'recordDirectAttribution' in place of this call
    * */
    report_conversion = (campaign_id, campaign_user_id) => {
        this.#log(logLevelEnums.WARNING, "report_conversion, Deprecated function call! Use 'recordDirectAttribution' in place of this call. Call will be redirected now!");
        this.#HealthCheck.recordLogCode("w120");
        this.recordDirectAttribution(campaign_id, campaign_user_id);
    };
    /**
    * Report user conversion to the server (when user signup or made a purchase, or whatever your conversion is), if there is no campaign data, user will be reported as organic
    * @param {string=} campaign_id - id of campaign, or will use the one that is stored after campaign link click
    * @param {string=} campaign_user_id - id of user's click on campaign, or will use the one that is stored after campaign link click
    * */
    recordDirectAttribution = (campaign_id, campaign_user_id) => {
        this.#log(logLevelEnums.INFO, "recordDirectAttribution, Recording the attribution for campaign ID: [" + campaign_id + "] and the user ID: [" + campaign_user_id + "]");
        if (this.#mayWork(featureEnums.ATTRIBUTION)) {
            campaign_id = campaign_id || this.#getValueFromStorage("cly_cmp_id") || "cly_organic";
            campaign_user_id = campaign_user_id || this.#getValueFromStorage("cly_cmp_uid");

            if (campaign_user_id) {
                this.#toRequestQueue({ campaign_id: campaign_id, campaign_user: campaign_user_id });
            }
            else {
                this.#toRequestQueue({ campaign_id: campaign_id });
            }
        }
    };

    /**
    * Provide information about user. The details wait with the other pending user property changes and go out with
    * userData.save or the next automatic save: the heartbeat, an event, a session request, a device ID change, the
    * user property cache limit or leaving the page
    * @param {Object} user - Countly {@link UserDetails} object
    * @param {string=} user.name - user's full name
    * @param {string=} user.username - user's username or nickname
    * @param {string=} user.email - user's email address
    * @param {string=} user.organization - user's organization or company
    * @param {string=} user.phone - user's phone number
    * @param {string=} user.picture - url to user's picture
    * @param {string=} user.gender - M value for male and F value for female
    * @param {number=} user.byear - user's birth year used to calculate current age
    * @param {Object=} user.custom - object with custom key value properties you want to save with user
    * */
    user_details = (user) => {
        this.#log(logLevelEnums.INFO, "user_details, Trying to add user details: ", user);
        if (!user || typeof user !== "object") {
            this.#log(logLevelEnums.WARNING, "user_details, The user details must be an object, ignoring the call:[" + user + "]");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        if (this.#mayWork(featureEnums.USERS)) {
            for (var prop in user) {
                if (prop !=="custom") {
                    if (!this.#isUserPropertyAllowed(prop)) {
                        this.#log(logLevelEnums.DEBUG, "user_details, User property filtered by behavior settings: [" + prop + "]");
                        delete user[prop];
                    }
                }
            }
            // truncating user values and custom object key value pairs
            user.name = truncateSingleValue(user.name, this.#SCLimitValueSize , "user_details", this.#log, "w202");
            user.username = truncateSingleValue(user.username, this.#SCLimitValueSize , "user_details", this.#log, "w202");
            user.email = truncateSingleValue(user.email, this.#SCLimitValueSize , "user_details", this.#log, "w202");
            user.organization = truncateSingleValue(user.organization, this.#SCLimitValueSize , "user_details", this.#log, "w202");
            user.phone = truncateSingleValue(user.phone, this.#SCLimitValueSize , "user_details", this.#log, "w202");
            user.picture = truncateSingleValue(user.picture, this.#limitPictureSize, "user_details", this.#log, "w202");
            user.gender = truncateSingleValue(user.gender, this.#SCLimitValueSize , "user_details", this.#log, "w202");
            user.byear = truncateSingleValue(user.byear, this.#SCLimitValueSize , "user_details", this.#log, "w202");
            user.custom = this.#filterUserCustomProperties(user.custom);
            user.custom = truncateObject(user.custom, this.#SCLimitKeyLength, this.#SCLimitValueSize , this.#SCLimitSegmentationValues, "user_details", this.#log, true);
            var props = ["name", "username", "email", "organization", "phone", "picture", "gender", "byear"];
            for (var i = 0; i < props.length; i++) {
                if (typeof user[props[i]] !== "undefined" && !this.#hasNoUserValue(props[i], user[props[i]], "user_details")) {
                    this.#pendingStandard[props[i]] = user[props[i]];
                }
            }
            for (var customKey in user.custom) {
                if (Object.prototype.hasOwnProperty.call(user.custom, customKey) && !this.#hasNoUserValue(customKey, user.custom[customKey], "user_details")) {
                    this.#queueCustomValue(customKey, user.custom[customKey]);
                }
            }
            this.#log(logLevelEnums.INFO, "user_details, The user details wait for userData.save or the next automatic save");
            this.#saveFullUserPropertyCache();
        }
    };

    /** ************************
    * Modifying custom property values of user details
    * Possible modification commands
    *  - inc, to increment existing value by provided value
    *  - mul, to multiply existing value by provided value
    *  - max, to select maximum value between existing and provided value
    *  - min, to select minimum value between existing and provided value
    *  - setOnce, to set value only if it was not set before
    *  - push, creates an array property, if property does not exist, and adds value to array
    *  - pull, to remove value from array property
    *  - addToSet, creates an array property, if property does not exist, and adds unique value to array, only if it does not yet exist in array
    ************************* */
    #customData = {};
    #pendingStandard = {};
    #change_custom_property = (key, value, mod) => {
        if (this.#mayWork(featureEnums.USERS)) {
            if (this.#hasNoUserValue(key, value, "[userData] change_custom_property")) {
                return;
            }
            if (!this.#isUserPropertyAllowed(key)) {
                this.#log(logLevelEnums.DEBUG, "[userData] change_custom_property, User property filtered by behavior settings: [" + key + "]");
                return;
            }
            var safeValue = makeJsonSafe(value, "[userData] change_custom_property", this.#log);
            if (typeof safeValue === "undefined" && typeof value !== "undefined") {
                return;
            }
            value = safeValue;
            var pending = this.#customData[key];
            if (typeof pending !== "undefined") {
                if (this.#pendingModifier(pending) === mod && this.#combineModifier(pending, mod, value)) {
                    return;
                }
                this.#log(logLevelEnums.DEBUG, "[userData] change_custom_property, [" + key + "] has a different pending change, saving the pending changes first");
                this.userData.save();
            }
            this.#customData[key] = {};
            this.#customData[key][mod] = mod === "$push" || mod === "$pull" || mod === "$addToSet" ? [value] : value;
            this.#saveFullUserPropertyCache();
        }
    };

    /**
     * Whether a value says nothing about the user: null, undefined, NaN and infinity. JSON sends them as null, with which
     * the server would delete the property
     * @param {String} key - the property
     * @param {Varies} value - its value
     * @param {String} caller - the start of the log line
     * @returns {Boolean} true when the property has to be ignored
     */
    #hasNoUserValue = (key, value, caller) => {
        if (value !== null && typeof value !== "undefined" && (typeof value !== "number" || isFinite(value))) {
            return false;
        }
        this.#log(logLevelEnums.WARNING, caller + ", The property [" + key + "] has no usable value:[" + value + "], it is ignored. An empty string deletes a property");
        this.#HealthCheck.recordLogCode("w700");
        return true;
    };

    /**
     * The modifier of a pending custom property change, such as "$inc", or null for a plain value
     * @param {Varies} pending - the pending change of a key
     * @returns {String|null} the modifier
     */
    #pendingModifier = (pending) => {
        if (pending && typeof pending === "object" && !Array.isArray(pending)) {
            var keys = Object.keys(pending);
            if (keys.length === 1 && keys[0].charAt(0) === "$") {
                return keys[0];
            }
        }
        return null;
    };

    /**
     * Combines a modifier with the pending change of the same modifier: increments add up, multiplications multiply,
     * $max keeps the highest value and $min the lowest, $setOnce keeps the first value, and $push, $addToSet and $pull
     * collect the values in call order
     * @param {Object} pending - the pending change, changed in place
     * @param {String} mod - the modifier
     * @param {Varies} value - the new value
     * @returns {Boolean} false when the values can not be combined, so the pending change is saved first
     */
    #combineModifier = (pending, mod, value) => {
        var current = pending[mod];
        if (mod === "$push" || mod === "$pull" || mod === "$addToSet") {
            if (!Array.isArray(current)) {
                return false;
            }
            current.push(value);
            return true;
        }
        if (mod === "$setOnce") {
            return true;
        }
        if (typeof current !== "number" || typeof value !== "number") {
            return false;
        }
        if (mod === "$inc") {
            pending[mod] = current + value;
        }
        else if (mod === "$mul") {
            pending[mod] = current * value;
        }
        else if (mod === "$max") {
            pending[mod] = Math.max(current, value);
        }
        else if (mod === "$min") {
            pending[mod] = Math.min(current, value);
        }
        else {
            return false;
        }
        return true;
    };

    /**
     * Queues a value for a custom property, as userData.set does: it replaces a pending value of the key, and a pending
     * modifier of the key is saved first, as the server takes one change per property in a request
     * @param {String} key - the custom property
     * @param {Varies} value - the value
     */
    #queueCustomValue = (key, value) => {
        var pending = this.#customData[key];
        if (typeof pending !== "undefined" && this.#pendingModifier(pending) !== null) {
            this.userData.save();
        }
        this.#customData[key] = value;
    };

    /**
     * Whether user details or custom property changes wait to be saved
     * @returns {Boolean} true when there are pending changes
     */
    #hasPendingUserChanges = () => {
        return Object.keys(this.#customData).length > 0 || Object.keys(this.#pendingStandard).length > 0;
    };

    /**
     * Drops the pending user details and custom property changes without a request, as the "users" consent is missing
     * @param {String} reason - the start of the log line
     */
    #dropPendingUserChanges = (reason) => {
        if (!this.#hasPendingUserChanges()) {
            return;
        }
        this.#log(logLevelEnums.INFO, reason + ", so the pending user property changes are dropped");
        this.#customData = {};
        this.#pendingStandard = {};
    };

    /**
     * Saves the pending user details and custom property changes once there are as many as the user property cache
     * limit ("upcl") allows, without waiting for userData.save
     */
    #saveFullUserPropertyCache = () => {
        if (Object.keys(this.#customData).length + Object.keys(this.#pendingStandard).length >= this.#SCUserPropertyCacheLimit) {
            this.#log(logLevelEnums.DEBUG, "[userData] The pending user property changes reached the cache limit (upcl) of [" + this.#SCUserPropertyCacheLimit + "], saving them");
            this.userData.save();
        }
    };

    /**
    * Control user related custom properties. Don't forget to call save after finishing manipulation of custom data
    * @namespace Countly.userData
    * @name Countly.userData
    * @example
    * //set custom key value property
    * Countly.userData.set("twitter", "hulk@rowboat");
    * //create or increase specific number property
    * Countly.userData.increment("login_count");
    * //add new value to array property if it is not already there
    * Countly.userData.push_unique("selected_category", "IT");
    * //send all custom property modified data to server
    * Countly.userData.save();
    */
    userData = {
        /**
        * Sets user's custom property value
        * @memberof Countly.userData
        * @param {string} key - name of the property to attach to user
        * @param {string|number} value - value to store under provided property
        * */
        set: (key, value) => {
            this.#log(logLevelEnums.INFO, "[userData] set, Setting user's custom property value: [" + value + "] under the key: [" + key + "]");
            if (!this.#mayWork(featureEnums.USERS) || this.#hasNoUserValue(key, value, "[userData] set")) {
                return;
            }
            var safeValue = makeJsonSafe(value, "userData set", this.#log);
            if (typeof safeValue === "undefined" && typeof value !== "undefined") {
                return;
            }
            // truncate user's custom property value to internal limits
            key = truncateSingleValue(key, this.#SCLimitKeyLength, "userData set", this.#log, "w201");
            value = truncateSingleValue(safeValue, this.#SCLimitValueSize , "userData set", this.#log, "w202");
            if (!this.#isUserPropertyAllowed(key)) {
                this.#log(logLevelEnums.DEBUG, "[userData] set, User property filtered by behavior settings: [" + key + "]");
                return;
            }
            this.#queueCustomValue(key, value);
            this.#saveFullUserPropertyCache();
        },
        /**
        * Unset/deletes user's custom property
        * @memberof Countly.userData
        * @param {string} key - name of the property to delete
        * */
        unset: (key) => {
            this.#log(logLevelEnums.INFO, "[userData] unset, Resetting user's custom property with key: [" + key + "] ");
            if (!this.#mayWork(featureEnums.USERS)) {
                return;
            }
            if (!this.#isUserPropertyAllowed(key)) {
                this.#log(logLevelEnums.DEBUG, "[userData] unset, User property filtered by behavior settings: [" + key + "]");
                return;
            }
            this.#queueCustomValue(key, "");
            this.#saveFullUserPropertyCache();
        },
        /**
        * Sets user's custom property value only if it was not set before
        * @memberof Countly.userData
        * @param {string} key - name of the property to attach to user
        * @param {string|number} value - value to store under provided property
        * */
        set_once: (key, value) => {
            this.#log(logLevelEnums.INFO, "[userData] set_once, Setting user's unique custom property value: [" + value + "] under the key: [" + key + "] ");
            // truncate user's custom property value to internal limits
            key = truncateSingleValue(key, this.#SCLimitKeyLength, "userData set_once", this.#log, "w201");
            value = truncateSingleValue(value, this.#SCLimitValueSize , "userData set_once", this.#log, "w202");
            this.#change_custom_property(key, value, "$setOnce");
        },
        /**
        * Increment value under the key of this user's custom properties by one
        * @memberof Countly.userData
        * @param {string} key - name of the property to attach to user
        * */
        increment: (key) => {
            this.#log(logLevelEnums.INFO, "[userData] increment, Increasing user's custom property value under the key: [" + key + "] by one");
            // truncate property name wrt internal limits
            key = truncateSingleValue(key, this.#SCLimitKeyLength, "userData increment", this.#log, "w201");
            this.#change_custom_property(key, 1, "$inc");
        },
        /**
        * Increment value under the key of this user's custom properties by provided value
        * @memberof Countly.userData
        * @param {string} key - name of the property to attach to user
        * @param {number} value - value by which to increment server value
        * */
        increment_by: (key, value) => {
            this.#log(logLevelEnums.INFO, "[userData] increment_by, Increasing user's custom property value under the key: [" + key + "] by: [" + value + "]");
            // truncate property name and value wrt internal limits 
            key = truncateSingleValue(key, this.#SCLimitKeyLength, "userData increment_by", this.#log, "w201");
            value = truncateSingleValue(value, this.#SCLimitValueSize , "userData increment_by", this.#log, "w202");
            this.#change_custom_property(key, value, "$inc");
        },
        /**
        * Multiply value under the key of this user's custom properties by provided value
        * @memberof Countly.userData
        * @param {string} key - name of the property to attach to user
        * @param {number} value - value by which to multiply server value
        * */
        multiply: (key, value) => {
            this.#log(logLevelEnums.INFO, "[userData] multiply, Multiplying user's custom property value under the key: [" + key + "] by: [" + value + "]");
            // truncate key value pair wrt internal limits
            key = truncateSingleValue(key, this.#SCLimitKeyLength, "userData multiply", this.#log, "w201");
            value = truncateSingleValue(value, this.#SCLimitValueSize , "userData multiply", this.#log, "w202");
            this.#change_custom_property(key, value, "$mul");
        },
        /**
        * Save maximal value under the key of this user's custom properties
        * @memberof Countly.userData
        * @param {string} key - name of the property to attach to user
        * @param {number} value - value which to compare to server's value and store maximal value of both provided
        * */
        max: (key, value) => {
            this.#log(logLevelEnums.INFO, "[userData] max, Saving user's maximum custom property value compared to the value: [" + value + "] under the key: [" + key + "]");
            // truncate key value pair wrt internal limits
            key = truncateSingleValue(key, this.#SCLimitKeyLength, "userData max", this.#log, "w201");
            value = truncateSingleValue(value, this.#SCLimitValueSize , "userData max", this.#log, "w202");
            this.#change_custom_property(key, value, "$max");
        },
        /**
        * Save minimal value under the key of this user's custom properties
        * @memberof Countly.userData
        * @param {string} key - name of the property to attach to user
        * @param {number} value - value which to compare to server's value and store minimal value of both provided
        * */
        min: (key, value) => {
            this.#log(logLevelEnums.INFO, "[userData] min, Saving user's minimum custom property value compared to the value: [" + value + "] under the key: [" + key + "]");
            // truncate key value pair wrt internal limits
            key = truncateSingleValue(key, this.#SCLimitKeyLength, "userData min", this.#log, "w201");
            value = truncateSingleValue(value, this.#SCLimitValueSize , "userData min", this.#log, "w202");
            this.#change_custom_property(key, value, "$min");
        },
        /**
        * Add value to array under the key of this user's custom properties. If property is not an array, it will be converted to array
        * @memberof Countly.userData
        * @param {string} key - name of the property to attach to user
        * @param {string|number} value - value which to add to array
        * */
        push: (key, value) => {
            this.#log(logLevelEnums.INFO, "[userData] push, Pushing a value: [" + value + "] under the key: [" + key + "] to user's custom property array");
            // truncate key value pair wrt internal limits
            key = truncateSingleValue(key, this.#SCLimitKeyLength, "userData push", this.#log, "w201");
            value = truncateSingleValue(value, this.#SCLimitValueSize , "userData push", this.#log, "w202");
            this.#change_custom_property(key, value, "$push");
        },
        /**
        * Add value to array under the key of this user's custom properties, storing only unique values. If property is not an array, it will be converted to array
        * @memberof Countly.userData
        * @param {string} key - name of the property to attach to user
        * @param {string|number} value - value which to add to array
        * */
        push_unique: (key, value) => {
            this.#log(logLevelEnums.INFO, "[userData] push_unique, Pushing a unique value: [" + value + "] under the key: [" + key + "] to user's custom property array");
            // truncate key value pair wrt internal limits
            key = truncateSingleValue(key, this.#SCLimitKeyLength, "userData push_unique", this.#log, "w201");
            value = truncateSingleValue(value, this.#SCLimitValueSize , "userData push_unique", this.#log, "w202");
            this.#change_custom_property(key, value, "$addToSet");
        },
        /**
        * Remove value from array under the key of this user's custom properties
        * @memberof Countly.userData
        * @param {string} key - name of the property
        * @param {string|number} value - value which to remove from array
        * */
        pull: (key, value) => {
            this.#log(logLevelEnums.INFO, "[userData] pull, Removing the value: [" + value + "] under the key: [" + key + "] from user's custom property array");
            this.#change_custom_property(key, value, "$pull");
        },
        /**
        * Save changes made to user's custom properties object and send them to server
        * @memberof Countly.userData
        * */
        save: (forEvents) => {
            this.#log(logLevelEnums.INFO, "[userData] save, Saving changes to user's custom property. forEvents:[" + forEvents + "]");
            if (!this.#mayWork(featureEnums.USERS)) {
                this.#dropPendingUserChanges("[userData] save, The users consent is not given");
                return;
            }
            if (!this.#hasPendingUserChanges()) {
                return;
            }

            if (!forEvents) {
                this.#log(logLevelEnums.DEBUG, "[userData] save, flushing async queue and event queue before sending custom user data");
                this.#isProcessingAsyncFromUserDataSave = true;
                try {
                    // process async queue before sending events
                    this.#processAsyncQueue();
                }
                finally {
                    this.#isProcessingAsyncFromUserDataSave = false;
                }
            }
            // the events recorded before the profile changes go out before them
            this.#sendEventsForced();

            var custom = this.#filterUserCustomProperties(this.#customData);
            var details = this.#pendingStandard;
            this.#customData = {};
            this.#pendingStandard = {};
            if (Object.keys(custom).length) {
                details.custom = custom;
            }
            if (Object.keys(details).length === 0) {
                return;
            }
            this.#log(logLevelEnums.INFO, "[userData] save, will send the following user details to server: [" + JSON.stringify(details) + "]");
            var sentProperties = this.#sentUserProperties(details);
            this.#toRequestQueue({ user_details: JSON.stringify(details) });
            this.#handleJourneyTrigger(contentTriggerKeys.USER_PROPERTIES, null, null, sentProperties);
        }
    };

    /**
    * Report performance trace
    * @param {Object} trace - apm trace object
    * @param {string} trace.type - device or network
    * @param {string} trace.name - url or view of the trace
    * @param {number} trace.stz - start timestamp
    * @param {number} trace.etz - end timestamp
    * @param {Object} trace.apm_metrics - key/value metrics like duration, to report with trace where value is number
    * @param {Object=} trace.apm_attr - object profiling attributes (not yet supported)
    */
    report_trace = (trace) => {
        this.#log(logLevelEnums.INFO, "report_trace, Reporting performance trace");
        if (!trace || typeof trace !== "object") {
            this.#log(logLevelEnums.WARNING, "report_trace, The trace must be an object, ignoring the call:[" + trace + "]");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        if (this.#mayWork(featureEnums.APM)) {
            var props = ["type", "name", "stz", "etz", "apm_metrics", "apm_attr"];
            for (var i = 0; i < props.length; i++) {
                if (props[i] !== "apm_attr" && typeof trace[props[i]] === "undefined") {
                    this.#log(logLevelEnums.WARNING, "report_trace, APM trace don't have the property: " + props[i]);
                    return;
                }
            }
            // truncate trace name and metrics wrt internal limits
            trace.name = truncateSingleValue(trace.name, this.#SCLimitKeyLength, "report_trace", this.#log, "w201");
            trace.apm_metrics = truncateObject(trace.apm_metrics, this.#SCLimitKeyLength, this.#SCLimitValueSize, this.#SCLimitSegmentationValues, "report_trace", this.#log);
            var e = createNewObjectFromProperties(trace, props);
            e.timestamp = trace.stz;
            var date = new Date();
            e.hour = date.getHours();
            e.dow = date.getDay();
            this.#toRequestQueue({ apm: JSON.stringify(e) });
            this.#log(logLevelEnums.INFO, "report_trace, Successfully adding APM trace: ", e);
        }
    };

    /**
    * Automatically track javascript errors that happen on the website and report them to the server
    * @param {Object} segments - additional key value pairs you want to provide with error report, like versions of libraries used, etc.
    * */
    track_errors = (segments) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "track_errors, window object is not available. Not tracking errors.");
            return;
        }
        if (!this.#SCTrackingCrashes) {
            this.#log(logLevelEnums.WARNING, "track_errors, Crash tracking is disabled by the server config. Not tracking errors.");
            return
        }
        this.#developerAutoCrashes = true;
        this.#developerCrashSegments = segments;
        if (this.#serverAutoCrashes === false) {
            this.#log(logLevelEnums.WARNING, "track_errors, The behavior settings turned automatic crash reporting off (acr), so this call is ignored");
            return;
        }
        this.#startAutomaticCrashes(segments);
    };

    /**
     * Reports the uncaught errors and the unhandled promise rejections of the page as crashes. The handlers are added to
     * the window once and serve every instance whose crash tracking is on
     * @param {Object} segments - additional key value pairs reported with each crash
     */
    #startAutomaticCrashes = (segments) => {
        this.#log(logLevelEnums.INFO, "track_errors, Started tracking errors");
        // Indicated that for this instance of the countly error tracking is enabled
        this.tracking_crashes = true;
        if (!window.cly_crashes) {
            window.cly_crashes = true;
            this.#crashSegments = segments;
            // override global 'uncaught error' handler
            add_event_listener(window, "error", (event) => {
                if (event.error) {
                    dispatchErrors(event.error, false); // false indicates fatal error
                } else {
                    // For older browsers that don't provide error object, construct an error message
                    var errorMsg = event.message || "Unknown error";
                    var url = event.filename || "";
                    var line = event.lineno || 0;
                    var col = event.colno || 0;

                    var error = errorMsg + "\n";
                    if (url) error += "at " + url;
                    if (line) error += ":" + line;
                    if (col) error += ":" + col;
                    error += "\n";

                    try {
                        var stack = [];
                        // We don't have caller info in this case, so we skip that part
                        error += stack.join("\n");
                    } catch (ex) {
                        // silent error
                    }
                    // false indicates fatal error (as in non_fatal:false)
                    dispatchErrors(error, false);
                }
            });

            // error handling for 'uncaught rejections'
            add_event_listener(window, "unhandledrejection", (event) => {
                // no code of the page handled it, so it is a fatal error (as in non_fatal: false)
                dispatchErrors(new Error("Unhandled rejection (reason: " + (event.reason && event.reason.stack ? this.#stackWithMessage(event.reason) : event.reason) + ")."), false);
            });
        }
    };

    /**
    * Log an exception that you caught through try and catch block and handled yourself and just want to report it to server
    * @param {Object} err - error exception object provided in catch block
    * @param {Object} segments - additional key value pairs you want to provide with error report, like versions of libraries used, etc.
    * */
    log_error = (err, segments) => {
        this.#log(logLevelEnums.INFO, "log_error, Logging errors");
        this.#HealthCheck.recordUsage("crashes", "record");
        // true indicates non fatal error (as in non_fatal:true)
        this.#recordError(err, true, segments);
    };

    /**
    * Add new line in the log of breadcrumbs of what user did, will be included together with error report
    * @param {string} record - any text describing what user did
    * */
    add_log = (record) => {
        this.#log(logLevelEnums.INFO, "add_log, Adding a new log of breadcrumbs: [ " + record + " ]");
        this.#HealthCheck.recordUsage("crashes", "log");
        if (this.#mayWork(featureEnums.CRASHES)) {
            // truncate description wrt internal limits
            record = truncateSingleValue(record, this.#SCLimitValueSize , "add_log", this.#log, "w202");
            if (!(this.#SCLimitBreadcrumbCount > 0)) {
                this.#log(logLevelEnums.DEBUG, "add_log, The breadcrumb limit is [" + this.#SCLimitBreadcrumbCount + "], not keeping breadcrumbs");
                return;
            }
            while (this.#crashLogs.length >= this.#SCLimitBreadcrumbCount) {
                this.#crashLogs.shift();
                this.#log(logLevelEnums.DEBUG, "add_log, Reached maximum crashLogs size. Will erase the oldest one.");
            }
            this.#crashLogs.push(record);
        }
    };

    /**
    * Removes the breadcrumbs recorded so far, so that the next error report starts with an empty trail, for example after a
    * logout. Does nothing when there are no breadcrumbs
    * */
    clear_crash_breadcrumbs = () => {
        this.#log(logLevelEnums.INFO, "clear_crash_breadcrumbs, Clearing the crash breadcrumbs");
        this.#HealthCheck.recordUsage("crashes", "clear");
        this.#crashLogs = [];
    };

    /**
    * Fetch remote config from the server, with the method=rc API, or with the legacy method=fetch_remote_config API when use_explicit_rc_api is false
    * @param {array=} keys - Array of keys to fetch, if not provided will fetch all keys
    * @param {array=} omit_keys - Array of keys to omit, if provided will fetch all keys except provided ones
    * @param {function=} callback - Callback to notify with first param error and second param remote config object
    * */
    fetch_remote_config = (keys, omit_keys, callback) => {
        var keysFiltered = null;
        var omitKeysFiltered = null;
        var callbackFiltered = null;

        // check first param is truthy
        if (keys) {
            // if third parameter is falsy and first param is a function assign it as the callback function
            if (!callback && typeof keys === "function") {
                callbackFiltered = keys;
            }
            // else if first param is an array assign it as 'keys'
            else if (Array.isArray(keys)) {
                keysFiltered = keys;
            }
        }
        // check second param is truthy
        if (omit_keys) {
            // if third parameter is falsy and second param is a function assign it as the callback function
            if (!callback && typeof omit_keys === "function") {
                callbackFiltered = omit_keys;
            }
            // else if second param is an array assign it as 'omit_keys'
            else if (Array.isArray(omit_keys)) {
                omitKeysFiltered = omit_keys;
            }
        }
        // assign third param as a callback function if it was not assigned yet in first two params
        if (!callbackFiltered && typeof callback === "function") {
            callbackFiltered = callback;
        }

        if (keysFiltered && omitKeysFiltered) {
            // a request carries one of the two lists, so the keys to leave out are taken off the keys to fetch
            var keysToFetch = keysFiltered.filter((key) => omitKeysFiltered.indexOf(key) === -1);
            if (keysFiltered.length && !keysToFetch.length) {
                this.#log(logLevelEnums.WARNING, "fetch_remote_config, Every key to fetch is also a key to leave out, so nothing is fetched");
                this.#remoteConfigDone(callbackFiltered, null, "Success", false, {});
                return;
            }
            omitKeysFiltered = keysFiltered.length ? null : omitKeysFiltered;
            keysFiltered = keysFiltered.length ? keysToFetch : null;
        }

        // use new RC API
        if (this.useExplicitRcApi) {
            this.#log(logLevelEnums.INFO, "fetch_remote_config, Fetching remote config");
            // opt in is true(1) or false(0)
            var opt = this.rcAutoOptinAb ? 1 : 0;
            this.#fetch_remote_config_explicit(keysFiltered, omitKeysFiltered, opt, null, callbackFiltered);
            return;
        }

        this.#log(logLevelEnums.WARNING, "fetch_remote_config, Fetching remote config, with legacy API");
        this.#fetch_remote_config_explicit(keysFiltered, omitKeysFiltered, null, "legacy", callbackFiltered);
    };

    /**
    * Fetch remote config from the server (new one with method=rc API)
    * @param {array=} keys - Array of keys to fetch, if not provided will fetch all keys
    * @param {array=} omit_keys - Array of keys to omit, if provided will fetch all keys except provided ones
    * @param {number=} optIn - an inter to indicate if the user is opted in for the AB testing or not (1 is opted in, 0 is opted out)
    * @param {string=} api - which API to use, if not provided would use default ("legacy" is for method="fetch_remote_config", default is method="rc")
    * @param {function=} callback - Callback to notify with first param error and second param remote config object
    * */
    #fetch_remote_config_explicit = (keys, omit_keys, optIn, api, callback) => {
        this.#log(logLevelEnums.INFO, "fetch_remote_config_explicit, Fetching sequence initiated");
        var request = {
            method: "rc",
            av: this.app_version
        };
        // check if keys were provided
        if (keys) {
            request.keys = JSON.stringify(keys);
        }
        // check if omit_keys were provided
        if (omit_keys) {
            request.omit_keys = JSON.stringify(omit_keys);
        }
        var providedCall;
        // legacy api prompt check
        if (api === "legacy") {
            request.method = "fetch_remote_config";
        }
        // opted out/in check
        if (optIn === 0) {
            request.oi = 0;
        }
        if (optIn === 1) {
            request.oi = 1;
        }
        // callback check
        if (typeof callback === "function") {
            providedCall = callback;
        }
        if (this.#mayWork(featureEnums.METRICS)) {
            request.metrics = JSON.stringify(this.#getMetrics());
        }
        var fullValueUpdate = !request.keys && !request.omit_keys;
        if (this.#mayWork(featureEnums.REMOTE_CONFIG)) {
            if (this.#agentBlocked()) {
                this.#log(logLevelEnums.DEBUG, "fetch_remote_config_explicit, Visits with agent evidence are ignored, not fetching");
                this.#remoteConfigDone(providedCall, new Error("Visits with agent evidence are ignored"), "Error", fullValueUpdate, {});
                return;
            }
            if (this.#serverCallsOmitted()) {
                this.#log(logLevelEnums.WARNING, "fetch_remote_config_explicit, The device ID is temporary or the SDK is in offline mode, the call is omitted");
                this.#remoteConfigDone(providedCall, new Error("The device ID is temporary or the SDK is in offline mode"), "Error", fullValueUpdate, {});
                return;
            }
            if (!this.#SCNetwork) {
                this.#log(logLevelEnums.WARNING, "fetch_remote_config_explicit, Networking is disabled by the SDK behavior settings");
                this.#remoteConfigDone(providedCall, new Error("Networking is disabled by the SDK behavior settings"), "Error", fullValueUpdate, {});
                return;
            }
            this.#prepareRequest(request);
            this.#makeNetworkRequest("fetch_remote_config_explicit", this.url + this.#readPath, request, (err, params, responseText) => {
                if (err) {
                    // error has been logged by the request function; after a failure the third argument is the status code of an answer
                    this.#remoteConfigDone(providedCall, new Error("Remote config could not be fetched"), this.#failureResult(responseText), fullValueUpdate, {});
                    return;
                }
                if (request.app_key !== this.app_key) {
                    this.#log(logLevelEnums.DEBUG, "fetch_remote_config_explicit, Ignoring the answer for a previous app key");
                    this.#remoteConfigDone(providedCall, new Error("Remote config was fetched for a previous app key"), "Error", fullValueUpdate, {});
                    return;
                }
                if (request.device_id !== this.device_id) {
                    this.#log(logLevelEnums.DEBUG, "fetch_remote_config_explicit, Ignoring the answer for a previous device ID");
                    this.#remoteConfigDone(providedCall, new Error("Remote config was fetched for a previous device ID"), "Error", fullValueUpdate, {});
                    return;
                }
                var parseError = false;
                try {
                    var configs = JSON.parse(responseText);
                    if (request.keys || request.omit_keys) {
                        // we merge config
                        for (var i in configs) {
                            this.#remoteConfigs[i] = configs[i];
                        }
                    }
                    else {
                        // we replace config
                        this.#remoteConfigs = configs;
                    }
                    this.#storeIfInitApp("cly_remote_configs", this.#remoteConfigs);
                }
                catch (ex) {
                    this.#log(logLevelEnums.DEBUG, "fetch_remote_config_explicit, Had an issue while parsing the response: " + ex);
                    parseError = new Error("Remote config answer could not be read");
                }
                this.#remoteConfigDone(providedCall, parseError || err, parseError ? "Error" : "Success", fullValueUpdate, parseError ? {} : configs);
                // JSON array can pass
            }, true);
        }
        else {
            this.#log(logLevelEnums.ERROR, "fetch_remote_config_explicit, Remote config requires explicit consent");
            this.#remoteConfigWaitsForConsent = true;
            this.#remoteConfigDone(providedCall, new Error("Remote config requires explicit consent"), "Error", fullValueUpdate, {});
        }
    }

    /**
     * The result that a failed direct request gives to the remote config and A/B testing callbacks: "Error" when the
     * server answered with an error status, "NetworkIssue" when it could not be reached or did not answer in time
     * @param {Varies} status - what the request function gives after the failure: the status code of an answer, "timeout" or nothing
     * @returns {String} "Error" or "NetworkIssue"
     */
    #failureResult = (status) => {
        return typeof status === "number" && status > 0 ? "Error" : "NetworkIssue";
    };

    /**
     * Ends a remote config download. The callback of the call gets the error, if any, and all stored values. Then every
     * callback registered with remoteConfig.registerDownloadCallback gets the result ("Success", "NetworkIssue" or
     * "Error"), the error message or null, whether the download replaced all values, and the values the download
     * returned, each as { value, isCurrentUsersData }
     * @param {Function|undefined} providedCall - the callback of the call
     * @param {Error|Boolean|null} error - the error, or a falsy value when the download worked
     * @param {String} result - "Success", "NetworkIssue" or "Error"
     * @param {Boolean} fullValueUpdate - true when the download replaced all values, false when it changed only some keys
     * @param {Object} values - the values the download returned
     */
    #remoteConfigDone = (providedCall, error, result, fullValueUpdate, values) => {
        if (providedCall) {
            this.#log(logLevelEnums.INFO, "fetch_remote_config_explicit, Callback function is provided");
            providedCall(error, this.#remoteConfigs);
        }
        var downloaded = {};
        if (values && typeof values === "object" && !Array.isArray(values)) {
            for (var key in values) {
                if (Object.prototype.hasOwnProperty.call(values, key)) {
                    downloaded[key] = { value: values[key], isCurrentUsersData: true };
                }
            }
        }
        var message = error ? error.message || String(error) : null;
        var registered = this.#rcDownloadCallbacks.slice();
        for (var i = 0; i < registered.length; i++) {
            try {
                registered[i](result, message, fullValueUpdate, downloaded);
            }
            catch (ex) {
                this.#log(logLevelEnums.ERROR, "remoteConfig, A registered download callback threw: " + ex);
            }
        }
    };

    /**
     * Whether the calls that need the server's answer, such as remote config, A/B testing, content and feedback widgets,
     * are omitted now: in offline mode, while the device ID is temporary or unknown, or while the request queue still
     * holds requests with the temporary ID, as the server would create a user for the placeholder ID
     * @returns {Boolean} true when the calls are omitted
     */
    #serverCallsOmitted = () => {
        return this.#offlineMode || !this.device_id || this.device_id === "[CLY]_temp_id" || this.#requestQueue.some((request) => request && request.device_id === "[CLY]_temp_id");
    };

    /**
     * Sends a direct A/B testing request and tells the callback the result: "Success", "NetworkIssue" when the server
     * could not be reached, or "Error" with a message, also when the server answers with an error or the server's
     * behavior settings turn networking off
     * @param {String} method - the method of the request
     * @param {Object|null} extra - more parameters of the request
     * @param {Function} callback - gets the result and an error message, or null
     * @param {Function} apply - takes the parsed answer and gives false when it can not be used
     * @param {Boolean} toApi - true to send it to /i instead of /o/sdk
     */
    #abTestingRequest = (method, extra, callback, apply, toApi) => {
        var done = (result, error) => {
            if (typeof callback === "function") {
                callback(result, error);
            }
        };
        if (!this.#mayWork(featureEnums.REMOTE_CONFIG)) {
            this.#log(logLevelEnums.WARNING, "remoteConfig." + method + ", The remote-config consent is not given");
            done("Error", "The remote-config consent is not given");
            return;
        }
        if (this.#agentBlocked()) {
            this.#log(logLevelEnums.DEBUG, "remoteConfig." + method + ", Visits with agent evidence are ignored, the call is omitted");
            done("Error", "Visits with agent evidence are ignored");
            return;
        }
        if (this.#serverCallsOmitted()) {
            this.#log(logLevelEnums.WARNING, "remoteConfig." + method + ", The device ID is temporary or the SDK is in offline mode, the call is omitted");
            done("Error", "The device ID is temporary or the SDK is in offline mode");
            return;
        }
        if (!this.#SCNetwork) {
            this.#log(logLevelEnums.WARNING, "remoteConfig." + method + ", Networking is disabled by the SDK behavior settings");
            done("Error", "Networking is disabled by the SDK behavior settings");
            return;
        }
        var request = { method: method };
        for (var key in extra) {
            request[key] = extra[key];
        }
        this.#prepareRequest(request);
        this.#makeNetworkRequest(method, this.url + (toApi ? this.#apiPath : this.#readPath), request, (err, params, responseText, errorText) => {
            if (err) {
                // after a failure the third argument is the status code of an answer, and the fourth its text
                if (this.#failureResult(responseText) === "NetworkIssue") {
                    done("NetworkIssue", "The server could not be reached");
                    return;
                }
                var reason = "The server answered with status " + responseText;
                try {
                    var failure = JSON.parse(errorText);
                    if (failure && typeof failure.result === "string") {
                        reason = failure.result;
                    }
                }
                catch (ex) {
                    this.#log(logLevelEnums.DEBUG, "remoteConfig." + method + ", The error answer is not JSON: " + ex);
                }
                this.#log(logLevelEnums.WARNING, "remoteConfig." + method + ", The server answered with status [" + responseText + "]: [" + errorText + "]");
                done("Error", reason);
                return;
            }
            var answer = null;
            try {
                answer = JSON.parse(responseText);
            }
            catch (ex) {
                this.#log(logLevelEnums.DEBUG, "remoteConfig." + method + ", The answer is not JSON: " + ex);
            }
            if (!apply(answer)) {
                this.#log(logLevelEnums.WARNING, "remoteConfig." + method + ", The server's answer could not be used: [" + responseText + "]");
                done("Error", "The server's answer could not be used");
                return;
            }
            done("Success", null);
        }, true);
    };

    /**
    * AB testing key provider, opts the user in for the selected keys
    * @param {array=} keys - Array of keys opt in FOR
    * */
    enrollUserToAb = (keys) => {
        this.#log(logLevelEnums.INFO, "enrollUserToAb, Providing AB test keys to opt in for");
        if (!keys || !Array.isArray(keys) || keys.length === 0) {
            this.#log(logLevelEnums.WARNING, "enrollUserToAb, No keys provided");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        if (!this.check_consent(featureEnums.REMOTE_CONFIG)) {
            this.#log(logLevelEnums.WARNING, "enrollUserToAb, The remote-config consent is not given");
            return;
        }
        if (this.#agentBlocked()) {
            this.#log(logLevelEnums.DEBUG, "enrollUserToAb, Visits with agent evidence are ignored, not enrolling");
            return;
        }
        if (this.#serverCallsOmitted()) {
            this.#log(logLevelEnums.WARNING, "enrollUserToAb, The device ID is temporary or the SDK is in offline mode, the call is omitted");
            return;
        }
        var request = {
            method: "ab",
            keys: JSON.stringify(keys),
            av: this.app_version
        };
        this.#prepareRequest(request);
        this.#makeNetworkRequest("enrollUserToAb", this.url + this.#readPath, request, (err, params, responseText) => {
            if (err) {
                // error has been logged by the request function
                return;
            }
            try {
                var resp = JSON.parse(responseText);
                this.#log(logLevelEnums.DEBUG, "enrollUserToAb, Parsed the response's result: [" + resp.result + "]");
            }
            catch (ex) {
                this.#log(logLevelEnums.DEBUG, "enrollUserToAb, Had an issue while parsing the response: " + ex);
            }
            // JSON array can pass    
        }, true);
    };

    /**
    * Gets remote config object (all key/value pairs) or specific value for provided key from the storage
    * @param {string=} key - if provided, will return value for key, or return whole object
    * @returns {object} remote configs
    * */
    get_remote_config = (key) => {
        this.#log(logLevelEnums.INFO, "get_remote_config, Getting remote config from storage");
        if (typeof key !== "undefined") {
            return this.#remoteConfigs[key];
        }
        return this.#remoteConfigs;
    };

    /**
    * Stop tracking duration time for this user
    * */
    #stop_time = () => {
        this.#log(logLevelEnums.INFO, "stop_time, Stopping tracking duration");
        if (this.#trackTime) {
            this.#trackTime = false;
            this.#storedDuration = getTimestamp() - this.#lastBeat;
            this.#lastViewStoredDuration = getTimestamp() - this.#lastViewTime;
        }
    };

    /** 
    * Start tracking duration time for this user, by default it is automatically tracked if you are using internal session handling
    * */
    #start_time = () => {
        this.#log(logLevelEnums.INFO, "start_time, Starting tracking duration");
        if (!this.#trackTime) {
            this.#trackTime = true;
            this.#lastBeat = getTimestamp() - this.#storedDuration;
            this.#lastViewTime = getTimestamp() - this.#lastViewStoredDuration;
            this.#lastViewStoredDuration = 0;
            this.#extendSession();
        }
    };

    /**
    * Track user sessions automatically, including  time user spent on your website
    * */
    track_sessions = () => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "track_sessions, window object is not available. Not tracking sessions.");
            return;
        }
        this.#developerAutoSessions = true;
        if (this.#serverAutoSessions === false) {
            this.#log(logLevelEnums.WARNING, "track_sessions, The behavior settings turned automatic session tracking off (ast), so sessions follow begin_session and end_session and this call is ignored");
            return;
        }
        this.#startAutomaticSessions();
    };

    /**
     * A copy of the segmentation the site gives for a view, without the keys the SDK sets itself: the server reads them, for
     * example "bounce" and "exit", to tell how visits went
     * @param {Object} segmentation - the segmentation
     * @returns {Object} the copy
     */
    #withoutReservedViewKeys = (segmentation) => {
        var own = {};
        var removed = [];
        ["name", "visit", "start", "segment", "bounce", "exit", "view", "domain", "dur"].forEach((key) => {
            if (typeof segmentation[key] !== "undefined") {
                removed.push(key);
            }
        });
        for (var key in segmentation) {
            if (removed.indexOf(key) === -1) {
                own[key] = segmentation[key];
            }
        }
        if (removed.length) {
            this.#log(logLevelEnums.WARNING, "track_pageview, The SDK sets these segmentation keys itself, so they are left out:[" + removed.join(", ") + "]");
        }
        return own;
    };

    /**
    * Track page views user visits
    * @param {string=} page - optional name of the page, by default uses current url path
    * @param {array=} ignoreList - optional array of strings or regexps to test for the url/view name to ignore and not report
    * @param {object=} viewSegments - optional key value object with segments to report with the view
    * */
    track_pageview = (page, ignoreList, viewSegments) => {
        if (this.#autoViewTracking) {
            this.#log(logLevelEnums.WARNING, "track_pageview, Automatic view tracking is on, so the SDK records the pages itself and this call is ignored");
            this.#HealthCheck.recordLogCode("w740", "views");
            return;
        }
        this.#HealthCheck.recordUsage("views", "start");
        this.#trackPageview(page, ignoreList, viewSegments);
    };

    /**
     * Records a page view after the checks of its consent and behavior settings
     * @param {string=} page - optional name of the page, by default uses current url path
     * @param {array=} ignoreList - optional array of strings or regexps to test for the url/view name to ignore and not report
     * @param {object=} viewSegments - optional key value object with segments to report with the view
     * @param {string=} viewUrl - the address of the page, by default what getViewUrl gives
     */
    #trackPageview = (page, ignoreList, viewSegments, viewUrl) => {
        if (!isBrowser && !page) {
            this.#log(logLevelEnums.WARNING, "track_pageview, window object is not available. Not tracking page views as page name is not provided.");
            return;
        }
        if (!this.#SCTrackingViews) {
            this.#log(logLevelEnums.WARNING, "track_pageview, View tracking is disabled by the server config. Not tracking page views.");
            return;
        }
        if (!this.#mayWork(featureEnums.VIEWS)) {
            // the view starts when the consent is given, with the name and the address of the page it was tracked on
            var hasOnlyIgnoreList = Array.isArray(page);
            this.#log(logLevelEnums.INFO, "track_pageview, No consent for views yet. The view waits for it");
            this.#lastParams.track_pageview = [
                (hasOnlyIgnoreList ? null : page) || this.getViewName(),
                hasOnlyIgnoreList ? page : ignoreList,
                viewSegments,
                viewUrl || this.getViewUrl()
            ];
            return;
        }
        // a view that still waits for the consent is over once another one starts
        this.#lastParams.track_pageview = null;
        this.#log(logLevelEnums.INFO, "track_pageview, Tracking page views");
        this.#log(logLevelEnums.VERBOSE, "track_pageview, last view is:[" + this.#lastView + "], current view ID is:[" + this.#currentViewId + "], previous view ID is:[" + this.#previousViewId + "]");
        if (this.#lastView && this.#trackingScrolls) {
            this.#log(logLevelEnums.DEBUG, "track_pageview, Scroll registry triggered");
            this.#processScrollView(); // for single page site's view change
            this.#openScrollRegistry();
        }
        this.#reportViewDuration();
        this.#previousViewId = this.#currentViewId;
        this.#currentViewId = secureRandom();
        // truncate page name and segmentation wrt internal limits
        page = truncateSingleValue(page, this.#SCLimitKeyLength, "track_pageview", this.#log, "w201");
        // if the first parameter we got is an array we got the ignoreList first, assign it here
        if (page && Array.isArray(page)) {
            ignoreList = page;
            page = null;
        }
        // no page or ignore list provided, get the current view name/url
        if (!page) {
            page = this.getViewName();
        }
        if (page === undefined || page === "") {
            this.#log(logLevelEnums.WARNING, "track_pageview, No page name to track (it is either undefined or empty string). No page view can be tracked.");
            this.#HealthCheck.recordLogCode("w710", "views");
            return;
        }
        if (page === null) {
            this.#log(logLevelEnums.WARNING, "track_pageview, View name returned as null. Page view will be ignored.");
            this.#HealthCheck.recordLogCode("w710", "views");
            return;
        }

        viewSegments = viewSegments && this.#withoutReservedViewKeys(viewSegments);

        if (ignoreList && ignoreList.length) {
            for (var i = 0; i < ignoreList.length; i++) {
                try {
                    var reg = new RegExp(ignoreList[i]);
                    if (reg.test(page)) {
                        this.#log(logLevelEnums.INFO, "track_pageview, Ignoring the page: " + page);
                        return;
                    }
                }
                catch (ex) {
                    this.#log(logLevelEnums.ERROR, "track_pageview, Problem with finding ignore list item: " + ignoreList[i] + ", error: " + ex);
                }
            }
        }
        viewUrl = viewUrl || this.getViewUrl();
        this.#lastViewUrl = viewUrl;
        var segments = {
            name: truncateSingleValue(page, this.#SCLimitValueSize, "track_pageview", this.#log, "w202"),
            visit: 1,
            view: viewUrl
        };
        if (this.track_domains) {
            segments.domain = window.location.hostname;
        }

        if (this.#useSessionCookie) {
            if (this.#sessionStarted) {
                // tracking views called after tracking session, so we can rely on tracking session decision
                if (this.#firstView) {
                    this.#firstView = false;
                    segments.start = 1;
                }
            }
            else if (this.#firstView === null && this.#autoSessionTracking && this.#SCTrackingSession && this.#mayWork(featureEnums.SESSIONS)) {
                // tracking view was called before tracking session, so we check expiration ourselves
                var expire = this.#getValueFromStorage("cly_session");
                if (!expire || parseInt(expire) <= getTimestamp()) {
                    this.#firstView = false;
                    this.#viewStartClaimedBeforeSession = true;
                    segments.start = 1;
                }
            }
            else if (this.#startsVisitBeforeSession()) {
                segments.start = 1;
            }
        }
        // if we are not using session cookie, there is no session state between refreshes
        // so we fallback to old logic of landing
        else if (isBrowser && typeof document.referrer !== "undefined" && document.referrer.length) {
            var matches = urlParseRE.exec(document.referrer);
            // do not report referrers of current website
            if (matches && matches[11] && matches[11] !== window.location.hostname) {
                segments.start = 1;
            }
        }

        // add utm tags
        if (this.#freshUTMTags && Object.keys(this.#freshUTMTags).length) {
            this.#log(logLevelEnums.INFO, "track_pageview, Adding fresh utm tags to segmentation:[" + JSON.stringify(this.#freshUTMTags) + "]");
            for (var utm in this.#freshUTMTags) {
                if (typeof segments["utm_" + utm] === "undefined") {
                    segments["utm_" + utm] = this.#freshUTMTags[utm];
                }
            }
            // TODO: Current logic adds utm tags to each view if the user landed with utm tags for that session(in non literal sense)
            // we might want to change this logic to add utm tags only to the first view's segmentation by freshUTMTags = null; here
        }

        // add referrer if it is usable
        if (isBrowser && this.#isReferrerUsable()) {
            this.#log(logLevelEnums.INFO, "track_pageview, Adding referrer to segmentation:[" + document.referrer + "]");
            segments.referrer = document.referrer; // add referrer
        }

        if (viewSegments) {
            viewSegments = this.#limitSegmentation(viewSegments, "track_pageview");

            for (var key in viewSegments) {
                if (typeof segments[key] === "undefined") {
                    segments[key] = viewSegments[key];
                }
            }
        }

        // track pageview
        this.#add_cly_events({
            key: internalEventKeyEnums.VIEW,
            segmentation: segments
        }, this.#currentViewId);
        this.#lastView = page;
        this.#lastViewTime = this.#callTime();
        this.#lastViewStoredDuration = 0;
        this.#log(logLevelEnums.VERBOSE, "track_pageview, last view is assigned:[" + this.#lastView + "]");
    };

    /**
    * Track page views user visits. Alias of {@link track_pageview} method for compatibility with NodeJS SDK
    * @param {string=} page - optional name of the page, by default uses current url path
    * @param {array=} ignoreList - optional array of strings or regexps to test for the url/view name to ignore and not report
    * @param {object=} segments - optional view segments to track with the view
    * */
    track_view = (page, ignoreList, segments) => {
        this.#log(logLevelEnums.INFO, "track_view, Initiating tracking page views");
        if (this.#autoViewTracking) {
            this.#log(logLevelEnums.WARNING, "track_view, Automatic view tracking is on, so the SDK records the pages itself and this call is ignored");
            this.#HealthCheck.recordLogCode("w740", "views");
            return;
        }
        this.#HealthCheck.recordUsage("views", "start");
        this.#trackPageview(page, ignoreList, segments);
    };

    /**
    * Track all clicks on this page. A second call for the same parent adds its options and records no click twice
    * @param {Object=} parent - DOM object which children to track, by default it is document body
    * @param {Object=} options - frustration clicks to record too, each one off by default. Clicks inside an element with the cly_frustration_ignore class are never one
    * @param {boolean=} options.rage - record a rage click: 4 clicks in a row within 1 second and 30 pixels
    * @param {boolean=} options.dead - record a dead click: a click on a link or a button after which the page does not respond for 2 seconds. It is a hint and not a proof. The SDK can not see a sound, text copied to the clipboard, a response in an embedded page or one the browser itself shows, such as a date picker, so give such a control the class. On a page that changes all the time it finds none, and while a canvas is in view it checks no click
    * @param {boolean=} options.error - record an error click: a click that an uncaught error or an unhandled promise rejection follows within 2 seconds. An error that a framework handles itself, as Angular and Vue do, is not seen, and most browsers do not tell a page about an error in a script from another domain
    * */
    track_clicks = (parent, options) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "track_clicks, window object is not available. Not tracking clicks.");
            return;
        }
        this.#log(logLevelEnums.INFO, "track_clicks, Starting to track clicks");
        if (parent && !this.#isEventTarget(parent, "track_clicks")) {
            return;
        }
        if (parent) {
            this.#log(logLevelEnums.INFO, "track_clicks, Tracking the specified children:[" + parent + "]");
        }
        parent = parent || document;
        this.#trackFrustrationClicks(parent, options);
        if (this.#clickParents.has(parent)) {
            this.#log(logLevelEnums.DEBUG, "track_clicks, These clicks are tracked already");
            return;
        }
        this.#clickParents.set(parent, true);
        var shouldProcess = true;
        /**
         *  Process click information
         *  @param {Event} event - click event
         */
        var processClick = (event) => {
            if (shouldProcess) {
                shouldProcess = false;

                // cross browser click coordinates
                get_page_coord(event);
                if (typeof event.pageX !== "undefined" && typeof event.pageY !== "undefined") {
                    var height = getDocHeight();
                    var width = getDocWidth();

                    // record click event
                    if (this.#mayWork(featureEnums.CLICKS)) {
                        var segments = {
                            type: "click",
                            x: event.pageX,
                            y: event.pageY,
                            width: width,
                            height: height,
                            view: this.getViewUrl()
                        };
                        if (this.track_domains) {
                            segments.domain = window.location.hostname;
                        }
                        this.#add_cly_events({
                            key: internalEventKeyEnums.ACTION,
                            segmentation: segments
                        });
                    }
                }
                sdkSetTimeout(() => {
                    shouldProcess = true;
                }, 1000);
            }
        }
        // add any events you want
        add_event_listener(parent, "click", processClick);
    };

    /**
     * Starts to look for the frustration clicks a track_clicks call asks for
     * @param {Object} parent - DOM object whose clicks to look at
     * @param {Object=} options - { rage, dead, error }, true for each type to record; an option that is not a boolean or has another name is ignored
     */
    #trackFrustrationClicks = (parent, options) => {
        if (typeof options === "undefined" || options === null) {
            return;
        }
        if (typeof options !== "object") {
            this.#log(logLevelEnums.WARNING, "track_clicks, The options must be an object, ignoring:[" + options + "]");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        var types = {};
        Object.keys(options).forEach((type) => {
            var isKnown = ["rage", "dead", "error"].indexOf(type) !== -1;
            if (isKnown && options[type] === true) {
                types[type] = true;
            }
            else if (!isKnown || (typeof options[type] !== "undefined" && options[type] !== false)) {
                this.#log(logLevelEnums.WARNING, "track_clicks, The options are rage, dead and error, each true or false, ignoring [" + type + "]:[" + options[type] + "]");
                this.#HealthCheck.recordLogCode("w700");
            }
        });
        if (!Object.keys(types).length) {
            return;
        }
        this.#log(logLevelEnums.INFO, "track_clicks, Looking for these frustration clicks too:[" + Object.keys(types) + "]");
        if (!this.#frustrationClicks) {
            this.#frustrationClicks = new FrustrationClicks({
                isAllowed: () => !this.#halted && !this.ignore_visitor && this.#mayWork(featureEnums.CLICKS),
                view: () => this.getViewUrl(),
                record: this.#recordFrustrationClick,
                log: (line) => this.#log(logLevelEnums.DEBUG, "track_clicks, " + line)
            });
        }
        // the window gets a click before any element of the page can stop it
        this.#frustrationClicks.watch(parent === document ? window : parent, types);
    };

    /**
     * Records a frustration click as a "[CLY]_action" event of its own type, with the time of the click
     * @param {String} type - "rage_click", "dead_click" or "error_click"
     * @param {Object} click - { time, x, y, width, height, view, sel }: the click, and the size the page had then
     */
    #recordFrustrationClick = (type, click) => {
        this.#log(logLevelEnums.INFO, "track_clicks, Recording a [" + type + "] on [" + click.sel + "]");
        var segments = {
            type: type,
            x: click.x,
            y: click.y,
            width: click.width,
            height: click.height,
            view: click.view,
            sel: click.sel
        };
        if (this.track_domains) {
            segments.domain = window.location.hostname;
        }
        this.#add_cly_events({ key: internalEventKeyEnums.ACTION, segmentation: segments }, undefined, click.time);
    };

    /**
    * Track all scrolls on this page
    * @param {Object=} parent - DOM object which children to track, by default it is document body
    * */
    track_scrolls = (parent) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "track_scrolls, window object is not available. Not tracking scrolls.");
            return;
        }
        this.#log(logLevelEnums.INFO, "track_scrolls, Starting to track scrolls");
        if (parent && !this.#isEventTarget(parent, "track_scrolls")) {
            return;
        }
        if (parent) {
            this.#log(logLevelEnums.INFO, "track_scrolls, Tracking the specified children");
        }
        parent = parent || window;
        if (!this.#isScrollRegistryOpen) {
            this.#openScrollRegistry();
        }
        this.#trackingScrolls = true;

        add_event_listener(parent, "scroll", this.#processScroll);
        add_event_listener(window, "beforeunload", this.#processScrollView);
        add_event_listener(window, "pagehide", this.#processScrollView);
    };

    /**
    * Generate custom event for all links that were clicked on this page
    * @param {Object=} parent - DOM object which children to track, by default it is document body
    * */
    track_links = (parent) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "track_links, window object is not available. Not tracking links.");
            return;
        }
        this.#log(logLevelEnums.INFO, "track_links, Starting to track clicks to links");
        if (parent && !this.#isEventTarget(parent, "track_links")) {
            return;
        }
        if (parent) {
            this.#log(logLevelEnums.INFO, "track_links, Tracking the specified children");
        }
        parent = parent || document;
        /**
         *  Process click information
         *  @param {Event} event - click event
         */
        var processClick = (event) => {
            // get element which was clicked
            var elem = get_closest_element(get_event_target(event), "a");

            if (elem) {
                // cross browser click coordinates
                get_page_coord(event);

                // record click event
                if (this.#mayWork(featureEnums.CLICKS)) {
                    this.#add_cly_events({
                        key: "linkClick",
                        segmentation: {
                            href: elem.href,
                            text: elem.innerText,
                            id: elem.id,
                            view: this.getViewUrl()
                        }
                    });
                }
            }
        }

        // add any events you want
        add_event_listener(parent, "click", processClick);
    };

    /**
    * Upload user profile picture (image) to the server.
    * @param {File|Blob} imageFile - The image file to upload
    */
    uploadUserProfilePicture = (imageFile) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.ERROR, "uploadUserProfilePicture: Browser environment required.");
            return;
        }
        if (!this.#mayWork(featureEnums.USERS)) {
            return;
        }
        if (!imageFile || typeof imageFile !== "object" || !imageFile.type || imageFile.type.indexOf("image") !== 0) {
            this.#log(logLevelEnums.WARNING, "uploadUserProfilePicture: Provided file is not an image.");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        if (typeof FileReader === "undefined") {
            this.#log(logLevelEnums.ERROR, "uploadUserProfilePicture: FileReader is not available in this environment.");
            return;
        }

        const reader = new FileReader();
        reader.onerror = () => {
            this.#log(logLevelEnums.ERROR, "uploadUserProfilePicture: Failed to read the provided image file.");
        };
        reader.onload = () => {
            const result = reader.result;
            if (typeof result !== "string") {
                this.#log(logLevelEnums.ERROR, "uploadUserProfilePicture: Unable to process the selected image.");
                return;
            }
            const commaIndex = result.indexOf(",");
            const base64Data = commaIndex === -1 ? result : result.substring(commaIndex + 1);
            if (!base64Data) {
                this.#log(logLevelEnums.WARNING, "uploadUserProfilePicture: Invalid image data received.");
                this.#HealthCheck.recordLogCode("w700");
                return;
            }

            this.#toRequestQueue({
                __imageUpload: true,
                imageData: base64Data,
                imageName: imageFile.name || "avatar",
                imageType: imageFile.type || "application/octet-stream",
                user_details: "{}"
            });
            this.#log(logLevelEnums.INFO, "uploadUserProfilePicture: Image upload request queued.");
        };
        reader.readAsDataURL(imageFile);
    };

    /**
     * Tells whether the parent given to a tracking call can listen to page events, and logs a warning when it can not
     * @param {*} parent - the parent the app gave
     * @param {string} caller - the name of the call, for the log
     * @returns {boolean} true when the call can use the parent
     */
    #isEventTarget = (parent, caller) => {
        if (typeof parent.addEventListener === "function" || typeof parent.attachEvent === "function") {
            return true;
        }
        this.#log(logLevelEnums.WARNING, caller + ", The parent must be a DOM element, ignoring the call:[" + parent + "]");
        this.#HealthCheck.recordLogCode("w700");
        return false;
    };

    /**
     * Remembers the password fields under a DOM root, so a password the visitor reveals as text is still never read
     * @param {Object} root - DOM object whose password fields to remember
     */
    #watchPasswordFields = (root) => {
        if (!root || typeof root.nodeType !== "number" || this.#passwordWatchRoots.has(root)) {
            return;
        }
        this.#passwordWatchRoots.set(root, true);
        var current = typeof root.querySelectorAll === "function" ? root.querySelectorAll("input[type=password]") : [];
        for (var i = 0; i < current.length; i++) {
            this.#passwordFields.set(current[i], true);
        }
        if (typeof MutationObserver === "function") {
            new MutationObserver((records) => {
                for (var j = 0; j < records.length; j++) {
                    if (records[j].oldValue && records[j].oldValue.toLowerCase() === "password") {
                        this.#passwordFields.set(records[j].target, true);
                    }
                }
            }).observe(root, { attributes: true, attributeFilter: ["type"], attributeOldValue: true, subtree: true });
        }
    };

    /**
     * Gives the lowercased tokens of a form field's autocomplete attribute
     * @param {HTMLElement} input - form field
     * @returns {Array<String>} autocomplete tokens
     */
    #autocompleteTokens = (input) => {
        var autocomplete = typeof input.getAttribute === "function" ? input.getAttribute("autocomplete") : null;
        return autocomplete ? autocomplete.toLowerCase().split(/\s+/) : [];
    };

    /**
     * Tells whether a form field must never be read: a password field, also one shown as text after it was one,
     * a payment card field or a one-time code field
     * @param {HTMLElement} input - form field
     * @returns {Boolean} true when the field is never read
     */
    #neverReadField = (input) => {
        if (input.type === "password" || this.#passwordFields.has(input)) {
            return true;
        }
        return this.#autocompleteTokens(input).some((token) => token === "current-password" || token === "new-password" || token === "one-time-code" || token.indexOf("cc-") === 0);
    };

    /**
     * Tells whether a form field or one of its ancestors has the cly_user_ignore class
     * @param {HTMLElement} input - form field
     * @returns {Boolean} true when the field is ignored
     */
    #ignoredByMarkup = (input) => {
        for (var node = input; node && node.nodeType === 1; node = node.parentNode) {
            if ((node.getAttribute("class") || "").indexOf("cly_user_ignore") !== -1) {
                return true;
            }
        }
        return false;
    };

    /**
     * Tells whether a form field's name, id or labels mark it as holding a secret or payment, bank or identity data
     * @param {HTMLElement} input - form field
     * @param {String=} labelText - text of a label found for the field
     * @returns {Boolean} true when the field looks sensitive
     */
    #hasSensitiveName = (input, labelText) => {
        if (isSensitiveFieldName(input.name) || isSensitiveFieldName(input.id) || isSensitiveFieldName(labelText)) {
            return true;
        }
        var labels = input.labels || [];
        for (var i = 0; i < labels.length; i++) {
            if (isSensitiveFieldName(labels[i].textContent)) {
                return true;
            }
        }
        return false;
    };

    /**
    * Generate custom event for all forms that were submitted on this page. With the track_form_values init option set to false, the event carries no field values. Password, payment card and one-time code fields and card numbers are never read. Fields named like secrets, bank or identity data and values shaped like a social security number are skipped unless the field has the cly_form_allow class. Add cly_user_ignore class to a field or to an element containing fields to skip them.
    * @param {Object=} parent - DOM object which children to track, by default it is document body
    * @param {boolean=} trackHidden - provide true to also track hidden inputs, default false
    * */
    track_forms = (parent, trackHidden) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "track_forms, window object is not available. Not tracking forms.");
            return;
        }
        this.#log(logLevelEnums.INFO, "track_forms, Starting to track form submissions. DOM object provided:[" + (!!parent) + "] Tracking hidden inputs :[" + (!!trackHidden) + "] Recording field values:[" + this.#trackFormValues + "]");
        if (parent && !this.#isEventTarget(parent, "track_forms")) {
            return;
        }
        parent = parent || document;
        this.#watchPasswordFields(parent);
        /**
         *  Get name of the input
         *  @param {HTMLElement} input - HTML input from which to get name
         *  @returns {String} name of the input
         */
        var getInputName = (input) => {
            return input.name || input.id || input.type || input.nodeName;
        }
        /**
         *  Process form data
         *  @param {Event} event - form submission event
         */
        var processForm = (event) => {
            var form = get_event_target(event);
            var segmentation = {
                id: form.attributes.id && form.attributes.id.nodeValue,
                name: form.attributes.name && form.attributes.name.nodeValue,
                action: form.attributes.action && form.attributes.action.nodeValue,
                method: form.attributes.method && form.attributes.method.nodeValue,
                view: this.getViewUrl()
            };

            // get input values
            var input;
            if (this.#trackFormValues && typeof form.elements !== "undefined") {
                for (var i = 0; i < form.elements.length; i++) {
                    input = form.elements[i];
                    if (!input || this.#neverReadField(input) || this.#ignoredByMarkup(input)) {
                        continue;
                    }
                    var allowed = (" " + (input.getAttribute("class") || "") + " ").indexOf(" cly_form_allow ") !== -1;
                    if (!allowed && this.#hasSensitiveName(input)) {
                        continue;
                    }
                    var values = [];
                    if (input.nodeName.toLowerCase() === "select") {
                        if (typeof input.multiple !== "undefined") {
                            values.push(getMultiSelectValues(input));
                        }
                        else {
                            values.push(input.options[input.selectedIndex].value);
                        }
                    }
                    else if (input.nodeName.toLowerCase() === "input") {
                        if (typeof input.type !== "undefined") {
                            if (input.type.toLowerCase() === "checkbox" || input.type.toLowerCase() === "radio") {
                                if (input.checked) {
                                    values.push(input.value);
                                }
                            }
                            else if (input.type.toLowerCase() !== "hidden" || trackHidden) {
                                values.push(input.value);
                            }
                        }
                        else {
                            values.push(input.value);
                        }
                    }
                    else if (input.nodeName.toLowerCase() === "textarea") {
                        values.push(input.value);
                    }
                    else if (typeof input.value !== "undefined") {
                        values.push(input.value);
                    }
                    if (values.some((value) => looksLikeCardNumber(value) || (!allowed && looksLikeSsn(value)))) {
                        continue;
                    }
                    var inputKey = "input:" + getInputName(input);
                    segmentation[inputKey] = (segmentation[inputKey] || []).concat(values);
                }
                for (var key in segmentation) {
                    if (segmentation[key] && typeof segmentation[key].join === "function") {
                        segmentation[key] = segmentation[key].join(", ");
                    }
                }
            }

            // record submit event
            if (this.#mayWork(featureEnums.FORMS)) {
                this.#add_cly_events({
                    key: "formSubmit",
                    segmentation: segmentation
                });
            }
        }

        // add any events you want
        add_event_listener(parent, "submit", processForm);
    };

    /**
    * Collect possible user data from submitted forms. Add cly_user_ignore class to ignore inputs in forms, also to an element containing them, or cly_user_{key} to collect data from this input as specified key, as cly_user_username to save collected value from this input as username property. If not class is provided, Countly SDK will try to determine type of information automatically. Password, payment card and one-time code fields are never read. Hidden fields and fields named like secrets, bank or identity data are read only with a cly_user_{key} class.
    * @param {Object=} parent - DOM object which children to track, by default it is document body
    * @param {boolean} [useCustom=false] - submit collected data as custom user properties, by default collects as main user properties
    * */
    collect_from_forms = (parent, useCustom) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "collect_from_forms, window object is not available. Not collecting from forms.");
            return;
        }
        this.#log(logLevelEnums.INFO, "collect_from_forms, Starting to collect possible user data. DOM object provided:[" + (!!parent) + "] Submitting custom user property:[" + (!!useCustom) + "]");
        if (parent && !this.#isEventTarget(parent, "collect_from_forms")) {
            return;
        }
        parent = parent || document;
        this.#watchPasswordFields(parent);
        /**
         *  Process form data
         *  @param {Event} event - form submission event
         */
        var processForm = (event) => {
            var form = get_event_target(event);
            var userdata = {};
            var hasUserInfo = false;

            // get input values
            var input;
            if (typeof form.elements !== "undefined") {
                // load labels for inputs
                var labelData = {};
                var labels = parent.getElementsByTagName("LABEL");
                var i;
                var j;
                for (i = 0; i < labels.length; i++) {
                    if (labels[i].htmlFor && labels[i].htmlFor !== "") {
                        labelData[labels[i].htmlFor] = labels[i].innerText || labels[i].textContent || labels[i].innerHTML;
                    }
                }
                for (i = 0; i < form.elements.length; i++) {
                    input = form.elements[i];
                    if (input && !this.#neverReadField(input)) {
                        // check if element should be ignored
                        if (!this.#ignoredByMarkup(input)) {
                            var value = "";
                            // get value from input
                            if (input.nodeName.toLowerCase() === "select") {
                                if (typeof input.multiple !== "undefined") {
                                    value = getMultiSelectValues(input);
                                }
                                else {
                                    value = input.options[input.selectedIndex].value;
                                }
                            }
                            else if (input.nodeName.toLowerCase() === "input") {
                                if (typeof input.type !== "undefined") {
                                    if (input.type.toLowerCase() === "checkbox" || input.type.toLowerCase() === "radio") {
                                        if (input.checked) {
                                            value = input.value;
                                        }
                                    }
                                    else {
                                        value = input.value;
                                    }
                                }
                                else {
                                    value = input.value;
                                }
                            }
                            else if (input.nodeName.toLowerCase() === "textarea") {
                                value = input.value;
                            }
                            else if (typeof input.value !== "undefined") {
                                value = input.value;
                            }
                            if (looksLikeCardNumber(value)) {
                                continue;
                            }
                            // check if input was marked to be collected
                            if (input.className && input.className.indexOf("cly_user_") !== -1) {
                                var classes = input.className.split(" ");
                                for (j = 0; j < classes.length; j++) {
                                    if (classes[j].indexOf("cly_user_") === 0) {
                                        userdata[classes[j].replace("cly_user_", "")] = value;
                                        hasUserInfo = true;
                                        break;
                                    }
                                }
                            }
                            else if ((input.type && input.type.toLowerCase() === "hidden") || this.#hasSensitiveName(input, labelData[input.id])) {
                                continue;
                            }
                            // check for email
                            else if ((input.type && input.type.toLowerCase() === "email")
                                || (input.name && input.name.toLowerCase().indexOf("email") !== -1)
                                || (input.id && input.id.toLowerCase().indexOf("email") !== -1)
                                || (input.id && labelData[input.id] && labelData[input.id].toLowerCase().indexOf("email") !== -1)
                                || (input.nodeName.toLowerCase() === "input" && isWholeEmail(value))) {
                                if (!userdata.email && isWholeEmail(value)) {
                                    userdata.email = value;
                                    hasUserInfo = true;
                                }
                            }
                            else if ((input.name && input.name.toLowerCase().indexOf("username") !== -1)
                                || (input.id && input.id.toLowerCase().indexOf("username") !== -1)
                                || (input.id && labelData[input.id] && labelData[input.id].toLowerCase().indexOf("username") !== -1)) {
                                if (!userdata.username) {
                                    userdata.username = value;
                                }
                                hasUserInfo = true;
                            }
                            else if ((input.type && input.type.toLowerCase() === "tel")
                                || this.#autocompleteTokens(input).some((token) => token === "tel" || token.indexOf("tel-") === 0)
                                || isPhoneFieldName(input.name)
                                || isPhoneFieldName(input.id)
                                || isPhoneFieldName(labelData[input.id])) {
                                if (!userdata.phone && isPhoneShaped(value)) {
                                    userdata.phone = value;
                                    hasUserInfo = true;
                                }
                            }
                            else if ((input.name && (input.name.toLowerCase().indexOf("org") !== -1 || input.name.toLowerCase().indexOf("company") !== -1))
                                || (input.id && (input.id.toLowerCase().indexOf("org") !== -1 || input.id.toLowerCase().indexOf("company") !== -1))
                                || (input.id && labelData[input.id] && (labelData[input.id].toLowerCase().indexOf("org") !== -1 || labelData[input.id].toLowerCase().indexOf("company") !== -1))) {
                                if (!userdata.organization) {
                                    userdata.organization = value;
                                }
                                hasUserInfo = true;
                            }
                            else if ((input.name && input.name.toLowerCase().indexOf("name") !== -1)
                                || (input.id && input.id.toLowerCase().indexOf("name") !== -1)
                                || (input.id && labelData[input.id] && labelData[input.id].toLowerCase().indexOf("name") !== -1)) {
                                if (!userdata.name) {
                                    userdata.name = "";
                                }
                                userdata.name += value + " ";
                                hasUserInfo = true;
                            }
                        }
                    }
                }
            }

            // record user info, if any
            if (hasUserInfo) {
                this.#log(logLevelEnums.INFO, "collect_from_forms, Gathered user data", userdata);
                if (useCustom) {
                    this.user_details({ custom: userdata });
                }
                else {
                    this.user_details(userdata);
                }
            }
        }

        // add any events you want
        add_event_listener(parent, "submit", processForm);
    };

    /**
    * Collect information about user from Facebook, if your website integrates Facebook SDK. Call this method after Facebook SDK is loaded and user is authenticated.
    * @param {Object=} custom - Custom keys to collected from Facebook, key will be used to store as key in custom user properties and value as key in Facebook graph object. For example, {"tz":"timezone"} will collect Facebook's timezone property, if it is available and store it in custom user's property under "tz" key. If you want to get value from some sub object properties, then use dot as delimiter, for example, {"location":"location.name"} will collect data from Facebook's {"location":{"name":"MyLocation"}} object and store it in user's custom property "location" key
    * */
    collect_from_facebook = (custom) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "collect_from_facebook, window object is not available. Not collecting from Facebook.");
            return;
        }
        if (typeof FB === "undefined" || !FB || !FB.api) {
            this.#log(logLevelEnums.ERROR, "collect_from_facebook, Facebook SDK is not available");
            return;
        }
        this.#log(logLevelEnums.INFO, "collect_from_facebook, Starting to collect possible user data");
        /* globals FB */
        FB.api("/me", (resp) => {
            var data = {};
            if (resp.name) {
                data.name = resp.name;
            }
            if (resp.email) {
                data.email = resp.email;
            }
            if (resp.gender === "male") {
                data.gender = "M";
            }
            else if (resp.gender === "female") {
                data.gender = "F";
            }
            if (resp.birthday) {
                var byear = resp.birthday.split("/").pop();
                if (byear && byear.length === 4) {
                    data.byear = byear;
                }
            }
            if (resp.work && resp.work[0] && resp.work[0].employer && resp.work[0].employer.name) {
                data.organization = resp.work[0].employer.name;
            }
            // check if any custom keys to collect
            if (custom) {
                data.custom = {};
                for (var i in custom) {
                    var parts = custom[i].split(".");
                    var get = resp;
                    for (var j = 0; j < parts.length; j++) {
                        get = get[parts[j]];
                        if (typeof get === "undefined") {
                            break;
                        }
                    }
                    if (typeof get !== "undefined") {
                        data.custom[i] = get;
                    }
                }
            }
            this.user_details(data);
        });
    };
    /**
    * Opts out user of any metric tracking, and takes Countly's push subscription off the browser
    * */
    opt_out = () => {
        this.#log(logLevelEnums.WARNING, "opt_out, Opting out the user. Deprecated function call! Use 'consent' in place of this call.");
        this.#HealthCheck.recordLogCode("w120");
        this.ignore_visitor = true;
        this.#ignoredByChoice = true;
        this.#setValueInStorage("cly_ignore", true);
        this.#forgetPushMerges();
        this.#syncPushWorkerConfig();
        this.#unsubscribePushOnOptOut();
        this.#syncGuides();
        this.#syncContentWithVisitor();
    };

    /**
     * Follows an opt-out and an opt-in with the content: an ignored visitor gets none, and the content zone that the site
     * entered goes on once they are tracked again
     */
    #syncContentWithVisitor = () => {
        if (this.ignore_visitor) {
            this.#exitContentZoneInternal();
            this.#closeContentFrame();
        }
        else if (this.#contentZoneWanted) {
            this.#enterContentZoneInternal();
        }
    };

    /**
     *  Take Countly's push subscription off the browser when the visitor opts out, so no more
     *  notifications arrive; the server drops the token the next time it sends to it. It stays a
     *  push opt-out after opt_in, which only enable_push_notifications lifts.
     *  @memberof Countly._internals
     */
    #unsubscribePushOnOptOut = () => {
        if (!this.#isPushConfigured() || !this.#isPushSupported(false)) {
            return;
        }
        this.#setPushRecord(pushStorageKeys.optOut, 1);
        this.#unsubscribePush({});
    };

    /**
     * Reports the site's own verdict that an AI agent drives this visit, such as the label its bot manager gives. The
     * label goes out with the following requests in the "_agent" metric, so the server counts the visit as an agent's.
     * Called before init or right after it, the label also goes out with the start of the automatic session.
     * @param {string|null} label - the agent or its operator, such as "chatgpt-agent"; null, an empty string or one that
     * holds only commas, spaces and control characters clears it
     */
    set_agent = (label) => {
        if (label !== null && typeof label !== "string") {
            this.#log(logLevelEnums.WARNING, "set_agent, The label must be a string or null, ignoring a value of type:[" + typeof label + "]");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        // the metric separates its tokens with commas, so a comma or a control character in the label cannot go out
        var cleaned = label === null ? "" : label.split("").map((c) => {
            var code = c.charCodeAt(0);
            return c === "," || code < 32 || code === 127 ? " " : c;
        }).join("").replace(/ {2,}/g, " ").trim();
        if (!cleaned) {
            this.#agentLabel = null;
            this.#log(logLevelEnums.INFO, "set_agent, Cleared the site's agent label");
            this.#syncGuides();
            return;
        }
        this.#agentLabel = truncateSingleValue(cleaned, this.#SCLimitValueSize, "set_agent", this.#log, "w202");
        this.#log(logLevelEnums.INFO, "set_agent, The site labels this visit as an agent's:[" + this.#agentLabel + "]");
        if (this.#SCIgnoreAgents) {
            this.#log(logLevelEnums.INFO, "set_agent, Visits with agent evidence are ignored, nothing more will be sent from this visit");
            this.#dropPageRequests();
            return;
        }
        this.#labelSessionStart();
    };

    /**
    * Opts in user for tracking, if complies with other user ignore rules like bot useragent and prefetch settings
    * */
    opt_in = () => {
        this.#log(logLevelEnums.WARNING, "opt_in, Opting in the user. Deprecated function call! Use 'consent' in place of this call.");
        this.#HealthCheck.recordLogCode("w120");
        this.#setValueInStorage("cly_ignore", false);
        this.ignore_visitor = false;
        this.#ignoredByChoice = false;
        this.#checkIgnore();
        this.#startAgentSignals();
        this.#syncPushWorkerConfig();
        if (!this.ignore_visitor && !this.#hasPulse) {
            this.#heartBeat();
        }
        this.#syncGuides();
        if (!this.ignore_visitor && this.#healthCheckHeld) {
            this.#HealthCheck.sendInstantHCRequest();
        }
        this.#syncContentWithVisitor();
    };

    /**
    * Provide information about user
    * @param {Object} ratingWidget - object with rating widget properties
    * @param {string} ratingWidget.widget_id - id of the widget in the dashboard
    * @param {boolean=} ratingWidget.contactMe - did user give consent to contact him
    * @param {string=} ratingWidget.platform - user's platform (will be filled if not provided)
    * @param {string=} ratingWidget.app_version - app's app version (will be filled if not provided)
    * @param {number} ratingWidget.rating - user's rating from 1 to 5
    * @param {string=} ratingWidget.email - user's email
    * @param {string=} ratingWidget.comment - user's comment
    * 
    * @deprecated use 'recordRatingWidgetWithID' in place of this call
    * */
    report_feedback = (ratingWidget) => {
        this.#log(logLevelEnums.WARNING, "report_feedback, Deprecated function call! Use 'recordRatingWidgetWithID' or 'reportFeedbackWidgetManually' in place of this call. Call will be redirected to 'recordRatingWidgetWithID' now!");
        this.#HealthCheck.recordLogCode("w120");
        this.recordRatingWidgetWithID(ratingWidget);
    };
    /**
    * Provide information about user
    * @param {Object} ratingWidget - object with rating widget properties
    * @param {string} ratingWidget.widget_id - id of the widget in the dashboard
    * @param {boolean=} ratingWidget.contactMe - did user give consent to contact him
    * @param {string=} ratingWidget.platform - user's platform (will be filled if not provided)
    * @param {string=} ratingWidget.app_version - app's app version (will be filled if not provided)
    * @param {number} ratingWidget.rating - user's rating from 1 to 5
    * @param {string=} ratingWidget.email - user's email
    * @param {string=} ratingWidget.comment - user's comment
    * */
    recordRatingWidgetWithID = (ratingWidget) => {
        if (!ratingWidget || typeof ratingWidget !== "object") {
            this.#log(logLevelEnums.WARNING, "recordRatingWidgetWithID, The rating widget must be an object with a widget_id, ignoring the call:[" + ratingWidget + "]");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        this.#log(logLevelEnums.INFO, "recordRatingWidgetWithID, Providing information about user with ID: [ " + ratingWidget.widget_id + " ]");
        if (!this.#mayWork(featureEnums.STAR_RATING)) {
            return;
        }
        if (!ratingWidget.widget_id) {
            this.#log(logLevelEnums.WARNING, "recordRatingWidgetWithID, Rating Widget must contain widget_id property");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        var rating = this.#wholeRatingInRange(ratingWidget.rating, 1, 5);
        if (rating === null) {
            this.#log(logLevelEnums.WARNING, "recordRatingWidgetWithID, The rating must be a whole number from 1 to 5, ignoring the call: [" + ratingWidget.rating + "]");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        var props = ["contactMe", "platform", "app_version", "rating", "email", "comment"];
        var event = {
            key: internalEventKeyEnums.STAR_RATING,
            count: 1,
            segmentation: {}
        };
        event.segmentation = this.#limitWidgetAnswers(createNewObjectFromProperties(ratingWidget, props), "recordRatingWidgetWithID");
        event.segmentation.widget_id = ratingWidget.widget_id;
        if (!event.segmentation.app_version) {
            event.segmentation.app_version = this.metrics._app_version || this.app_version;
        }
        event.segmentation.rating = rating;
        event.segmentation.platform = event.segmentation.platform || widgetPlatform;
        event.segmentation = this.#withGlobalContentSegmentation(event.segmentation);
        this.#log(logLevelEnums.INFO, "recordRatingWidgetWithID, Reporting Rating Widget: ", event);
        this.#add_cly_events(event);
    };
    /**
     *  Applies the value size limit to the answers the site reports for a widget and removes the values the server does
     *  not accept. The names of the answers come from the widget and are not cut
     *  @param {Object} answers - the answers
     *  @param {String} caller - prefix for the log lines
     *  @returns {Object} a limited copy
     */
    #limitWidgetAnswers = (answers, caller) => {
        return truncateObject(answers, Infinity, this.#SCLimitValueSize, Infinity, caller, this.#log);
    }

    /**
     *  Reads a rating that must be a whole number in a range, given as a number or as numeric text
     *  @param {*} value - the rating the app passed
     *  @param {Number} min - the lowest valid rating
     *  @param {Number} max - the highest valid rating
     *  @returns {Number|null} the rating, or null when it is missing, not a whole number or out of range
     */
    #wholeRatingInRange = (value, min, max) => {
        var rating = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
        if (typeof rating !== "number" || !isFinite(rating) || Math.floor(rating) !== rating || rating < min || rating > max) {
            return null;
        }
        return rating;
    };
    /**
    * Report information about survey, nps or rating widget answers/results
    * @param {Object} CountlyFeedbackWidget - it is the widget object retrieved from get_available_feedback_widgets
    * @param {Object} CountlyWidgetData - it is the widget data object retrieved from getFeedbackWidgetData
    * @param {Object} widgetResult - it is the widget results that need to be reported, different for all widgets, if provided as null it means the widget was closed
    * widgetResult For NPS
    * Should include rating and comment from the nps. Example:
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
    * */
    reportFeedbackWidgetManually = (CountlyFeedbackWidget, CountlyWidgetData, widgetResult) => {
        if (!this.#mayWork(featureEnums.FEEDBACK)) {
            return;
        }
        if (!(CountlyFeedbackWidget && CountlyWidgetData)) {
            this.#log(logLevelEnums.WARNING, "reportFeedbackWidgetManually, Widget data and/or Widget object not provided. Aborting.");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        if (!CountlyFeedbackWidget._id) {
            this.#log(logLevelEnums.WARNING, "reportFeedbackWidgetManually, Feedback Widgets must contain _id property");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        if (this.#offlineMode) {
            this.#log(logLevelEnums.ERROR, "reportFeedbackWidgetManually, Feedback Widgets can not be reported in offline mode");
            return;
        }

        this.#log(logLevelEnums.INFO, "reportFeedbackWidgetManually, Providing information about user with, provided result of the widget with  ID: [ " + CountlyFeedbackWidget._id + " ] and type: [" + CountlyFeedbackWidget.type + "]");

        // type specific checks to see if everything was provided
        var props = [];
        var type = CountlyFeedbackWidget.type;
        var eventKey;
        if (type === "nps") {
            if (widgetResult) {
                var npsScore = this.#wholeRatingInRange(widgetResult.rating, 0, 10);
                if (npsScore === null) {
                    this.#log(logLevelEnums.WARNING, "reportFeedbackWidgetManually, The NPS rating must be a whole number from 0 to 10, ignoring the result: [" + widgetResult.rating + "]");
                    this.#HealthCheck.recordLogCode("w700");
                    return;
                }
                widgetResult.rating = npsScore;
                props = ["rating", "comment"];
            }
            eventKey = internalEventKeyEnums.NPS;
        }
        else if (type === "survey") {
            if (widgetResult) {
                if (Object.keys(widgetResult).length < 1) {
                    this.#log(logLevelEnums.WARNING, "reportFeedbackWidgetManually, Widget should have answers to be reported");
                    this.#HealthCheck.recordLogCode("w700");
                    return;
                }
                props = Object.keys(widgetResult);
            }
            eventKey = internalEventKeyEnums.SURVEY;
        }
        else if (type === "rating") {
            if (widgetResult) {
                var widgetRating = this.#wholeRatingInRange(widgetResult.rating, 1, 5);
                if (widgetRating === null) {
                    this.#log(logLevelEnums.WARNING, "reportFeedbackWidgetManually, The rating must be a whole number from 1 to 5, ignoring the result: [" + widgetResult.rating + "]");
                    this.#HealthCheck.recordLogCode("w700");
                    return;
                }
                widgetResult.rating = widgetRating;
                props = ["rating", "comment", "email", "contactMe"];
            }
            eventKey = internalEventKeyEnums.STAR_RATING;
        }
        else {
            this.#log(logLevelEnums.WARNING, "reportFeedbackWidgetManually, Widget has an unacceptable type");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }

        // event template
        var event = {
            key: eventKey,
            count: 1,
            segmentation: {
                widget_id: CountlyFeedbackWidget._id,
                platform: widgetPlatform,
                app_version: this.metrics._app_version || this.app_version
            }
        };

        if (widgetResult === null) {
            event.segmentation.closed = 1;
        }
        else {
            // add response to the segmentation
            var answers = this.#limitWidgetAnswers(createNewObjectFromProperties(widgetResult, props), "reportFeedbackWidgetManually");
            event.segmentation = addNewProperties(event.segmentation, answers, Object.keys(answers));
        }
        event.segmentation = this.#withGlobalContentSegmentation(event.segmentation);

        // add event
        this.#log(logLevelEnums.INFO, "reportFeedbackWidgetManually, Reporting " + type + ": ", event);
        this.#add_cly_events(event);
    };
    /**
    * Show specific widget popup by the widget id
    * @param {string} id - id value of related rating widget, you can get this value by click "Copy ID" button in row menu at "Feedback widgets" screen
    * 
    * @deprecated use 'feedback.showRating' in place of this call
    */
    show_feedback_popup = (id) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "show_feedback_popup, window object is not available. Not showing feedback popup.");
            return;
        }
        this.#log(logLevelEnums.WARNING, "show_feedback_popup, Deprecated function call! Use 'presentRatingWidgetWithID' in place of this call. Call will be redirected now!");
        this.#HealthCheck.recordLogCode("w120");
        this.presentRatingWidgetWithID(id);
    };
    /**
    * Show specific widget popup by the widget id
    * @param {string} id - id value of related rating widget, you can get this value by click "Copy ID" button in row menu at "Feedback widgets" screen
    * @deprecated use 'feedback.showRating' in place of this call
    */
    presentRatingWidgetWithID = (id) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "presentRatingWidgetWithID, window object is not available. Not showing rating widget popup.");
            return;
        }
        this.#log(logLevelEnums.INFO, "presentRatingWidgetWithID, Showing rating widget popup for the widget with ID: [ " + id + " ]");
        if (!this.#mayWork(featureEnums.STAR_RATING)) {
            return;
        }
        if (this.#agentBlocked()) {
            this.#log(logLevelEnums.DEBUG, "presentRatingWidgetWithID, Visits with agent evidence are ignored, not asking for the widgets");
            return;
        }
        if (this.#offlineMode) {
            this.#log(logLevelEnums.ERROR, "presentRatingWidgetWithID, Cannot show ratingWidget popup in offline mode");
        }
        else {
            this.#makeNetworkRequest("presentRatingWidgetWithID,", this.url + "/o/feedback/widget", { widget_id: id, av: this.app_version }, (err, params, responseText) => {
                if (err) {
                    // error has been logged by the request function
                    return;
                }
                try {
                    // widget object
                    var currentWidget = JSON.parse(responseText);
                    this.#processWidget(currentWidget, false);
                }
                catch (JSONParseError) {
                    this.#log(logLevelEnums.ERROR, "presentRatingWidgetWithID, JSON parse failed: " + JSONParseError);
                }
                // JSON array can pass 
            }, true);
        }
    };

    /**
    * Prepare rating widgets according to the current options
    * @param {array=} enableWidgets - widget ids array
    * 
    * @deprecated use 'feedback.showRating' in place of this call
    */
    initialize_feedback_popups = (enableWidgets) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "initialize_feedback_popups, window object is not available. Not initializing feedback popups.");
            return;
        }
        this.#log(logLevelEnums.WARNING, "initialize_feedback_popups, Deprecated function call! Use 'initializeRatingWidgets' in place of this call. Call will be redirected now!");
        this.#HealthCheck.recordLogCode("w120");
        this.initializeRatingWidgets(enableWidgets);
    };
    /**
    * Prepare rating widgets according to the current options
    * @param {array=} enableWidgets - widget ids array
    * @deprecated use 'feedback.showRating' in place of this call
    */
    initializeRatingWidgets = (enableWidgets) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "initializeRatingWidgets, window object is not available. Not initializing rating widgets.");
            return;
        }
        this.#log(logLevelEnums.INFO, "initializeRatingWidgets, Initializing rating widget with provided widget IDs:[ " + enableWidgets + "]");
        if (!this.#mayWork(featureEnums.STAR_RATING)) {
            return;
        }
        if (this.#agentBlocked()) {
            this.#log(logLevelEnums.DEBUG, "initializeRatingWidgets, Visits with agent evidence are ignored, not asking for the widgets");
            return;
        }
        if (!enableWidgets) {
            enableWidgets = this.#getValueFromStorage("cly_fb_widgets");
        }

        // remove all old stickers before add new one
        var stickers = document.getElementsByClassName("countly-feedback-sticker");
        while (stickers.length > 0) {
            stickers[0].remove();
        }

        this.#makeNetworkRequest("initializeRatingWidgets,", this.url + "/o/feedback/multiple-widgets-by-id", { widgets: JSON.stringify(enableWidgets), av: this.app_version }, (err, params, responseText) => {
            if (err) {
                // error has been logged by the request function
                return;
            }
            try {
                // widgets array
                var widgets = JSON.parse(responseText);
                for (var i = 0; i < widgets.length; i++) {
                    if (widgets[i].is_active === "true") {
                        var target_devices = widgets[i].target_devices;
                        var currentDevice = userAgentDeviceDetection();
                        // device match check
                        if (target_devices[currentDevice]) {
                            // is hide sticker option selected?
                            if (typeof widgets[i].hide_sticker === "string") {
                                widgets[i].hide_sticker = widgets[i].hide_sticker === "true";
                            }
                            // is target_page option provided as "All"?
                            if (widgets[i].target_page === "all" && !widgets[i].hide_sticker) {
                                this.#processWidget(widgets[i], true);
                            }
                            // is target_page option provided as "selected"?
                            else {
                                var pages = widgets[i].target_pages;
                                for (var k = 0; k < pages.length; k++) {
                                    var isWildcardMatched = pages[k].substr(0, pages[k].length - 1) === window.location.pathname.substr(0, pages[k].length - 1);
                                    var isFullPathMatched = pages[k] === window.location.pathname;
                                    var isContainAsterisk = pages[k].includes("*");
                                    if (((isContainAsterisk && isWildcardMatched) || isFullPathMatched) && !widgets[i].hide_sticker) {
                                        this.#processWidget(widgets[i], true);
                                    }
                                }
                            }
                        }
                    }
                }
            }
            catch (JSONParseError) {
                this.#log(logLevelEnums.ERROR, "initializeRatingWidgets, JSON parse error: " + JSONParseError);
            }
            // JSON array can pass
        }, true);
    };

    /**
    * Show rating widget popup by passed widget ids array
    * @param {object=} params - required - includes "popups" property as string array of widgets ("widgets" for old versions)
    * example params: {"popups":["5b21581b967c4850a7818617"]}
    * 
    * @deprecated use 'feedback.showRating' in place of this call
    * */
    enable_feedback = (params) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "enable_feedback, window object is not available. Not enabling feedback.");
            return;
        }
        this.#log(logLevelEnums.WARNING, "enable_feedback, Deprecated function call! Use 'enableRatingWidgets' in place of this call. Call will be redirected now!");
        this.#HealthCheck.recordLogCode("w120");
        this.enableRatingWidgets(params);
    };
    /**
    * Show rating widget popup by passed widget ids array
    * @param {object=} params - required - includes "popups" property as string array of widgets ("widgets" for old versions)
    * example params: {"popups":["5b21581b967c4850a7818617"]}
    * @deprecated use 'feedback.showRating' in place of this call
    * */
    enableRatingWidgets = (params) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "enableRatingWidgets, window object is not available. Not enabling rating widgets.");
            return;
        }
        this.#log(logLevelEnums.INFO, "enableRatingWidgets, Enabling rating widget with params:", params);
        if (!params || typeof params !== "object") {
            this.#log(logLevelEnums.WARNING, "enableRatingWidgets, The parameters must be an object with a popups list, ignoring the call:[" + params + "]");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        if (!this.#mayWork(featureEnums.STAR_RATING)) {
            return;
        }
        if (this.#agentBlocked()) {
            this.#log(logLevelEnums.DEBUG, "enableRatingWidgets, Visits with agent evidence are ignored, not asking for the widgets");
            return;
        }
        if (this.#offlineMode) {
            this.#log(logLevelEnums.ERROR, "enableRatingWidgets, Cannot enable rating widgets in offline mode");
        }
        else {
            this.#setValueInStorage("cly_fb_widgets", params.popups || params.widgets);
            // inject feedback styles
            loadCSS(this.url + "/star-rating/stylesheets/countly-feedback-web.css");
            // get enable widgets by app_key
            // define xhr object
            var enableWidgets = params.popups || params.widgets;

            if (enableWidgets && enableWidgets.length > 0) {
                document.body.insertAdjacentHTML("beforeend", "<div id=\"cfbg\"></div>");
                this.initializeRatingWidgets(enableWidgets);
            }
            else {
                this.#log(logLevelEnums.WARNING, "enableRatingWidgets, You should provide at least one widget id as param. Read documentation for more detail. https://resources.count.ly/plugins/feedback");
                this.#HealthCheck.recordLogCode("w700");
            }
        }
    };

    /**
     * Internal method to display a feedback widget of a specific type.
     * @param {String} widgetType - The type of widget ("nps", "survey", "rating").
     * @param {String} [nameIDorTag] - The name, id, or tag of the widget to display.
     */
    #showWidgetInternal = (widgetType, nameIDorTag) => {
        this.#log(logLevelEnums.INFO, `showWidget, Showing ${widgetType} widget, nameIDorTag:[${nameIDorTag}]`);
        this.get_available_feedback_widgets((feedbackWidgetArray, error) => {
            if (error) {
                this.#log(logLevelEnums.ERROR, `showWidget, Error while getting feedback widgets list: ${error}`);
                return;
            }

            const ofType = feedbackWidgetArray.filter(w => w && w.type === widgetType);
            let widget = ofType[0];
            if (nameIDorTag && typeof nameIDorTag === 'string') {
                widget = ofType.find(w => w._id === nameIDorTag) ||
                    ofType.find(w => w.name === nameIDorTag) ||
                    ofType.find(w => Array.isArray(w.tg) && w.tg.includes(nameIDorTag));
                if (!widget) {
                    this.#log(logLevelEnums.WARNING, `showWidget, No ${widgetType} widget matches the name, ID or tag: [${nameIDorTag}]`);
                    return;
                }
                this.#log(logLevelEnums.VERBOSE, `showWidget, Found ${widgetType} widget by name, id, or tag: [${JSON.stringify(widget)}]`);
            }

            if (!widget) {
                this.#log(logLevelEnums.ERROR, `showWidget, No ${widgetType} widget found.`);
                return;
            }
            this.present_feedback_widget(widget, null, null, null);
        });
    };
    /**
  * Feedback interface with convenience methods for feedback widgets:
  * - showNPS([String nameIDorTag]) - shows the NPS widget with that id, else that name, else that tag, and none when nothing matches; the first one when nothing is given
  * - showSurvey([String nameIDorTag]) - shows the Survey widget with that id, else that name, else that tag, and none when nothing matches; the first one when nothing is given
  * - showRating([String nameIDorTag]) - shows the Rating widget with that id, else that name, else that tag, and none when nothing matches; the first one when nothing is given
  */
    feedback = {
        /**
         * Displays the first available NPS widget or the one with the provided name, id, or tag.
         * @param {String} [nameIDorTag] - Name, id, or tag of the NPS widget to display.
         */
        showNPS: (nameIDorTag) => this.#showWidgetInternal("nps", nameIDorTag),

        /**
         * Displays the first available Survey widget or the one with the provided name, id, or tag.
         * @param {String} [nameIDorTag] - Name, id, or tag of the Survey widget to display.
         */
        showSurvey: (nameIDorTag) => this.#showWidgetInternal("survey", nameIDorTag),

        /**
         * Displays the first available Rating widget or the one with the provided name, id, or tag.
         * @param {String} [nameIDorTag] - Name, id, or tag of the Rating widget to display.
         */
        showRating: (nameIDorTag) => this.#showWidgetInternal("rating", nameIDorTag)
    };


    /**
    * This function retrieves all associated widget information (IDs, type, name etc in an array/list of objects) of your app
    * @param {Function} callback - Callback function with two parameters, 1st for returned list, 2nd for error
    * */
    get_available_feedback_widgets = (callback) => {
        this.#log(logLevelEnums.INFO, "get_available_feedback_widgets, Getting the feedback list, callback function is provided:[" + (!!callback) + "]");
        if (callback && typeof callback !== "function") {
            this.#log(logLevelEnums.WARNING, "get_available_feedback_widgets, The callback must be a function, getting the list without it:[" + callback + "]");
            this.#HealthCheck.recordLogCode("w700");
            callback = null;
        }
        if (!this.#mayWork(featureEnums.FEEDBACK)) {
            if (callback) {
                callback(null, new Error("Consent for feedback not provided."));
            }
            return;
        }

        if (this.#agentBlocked()) {
            this.#log(logLevelEnums.DEBUG, "get_available_feedback_widgets, Visits with agent evidence are ignored, not asking for the widgets");
            if (callback) {
                callback(null, new Error("Visits with agent evidence are ignored"));
            }
            return;
        }
        if (this.#offlineMode) {
            this.#log(logLevelEnums.ERROR, "get_available_feedback_widgets, Cannot enable feedback widgets in offline mode.");
            if (callback) {
                callback(null, new Error("Feedback widgets are not available in offline mode"));
            }
            return;
        }
        if (!this.#SCNetwork) {
            this.#log(logLevelEnums.WARNING, "get_available_feedback_widgets, Networking is disabled by the SDK behavior settings");
            if (callback) {
                callback(null, new Error("Networking is disabled by the SDK behavior settings"));
            }
            return;
        }

        var url = this.url + this.#readPath;
        var data = { method: featureEnums.FEEDBACK };
        this.#addBaseParams(data);

        this.#makeNetworkRequest("get_available_feedback_widgets,", url, data, (err, params, responseText) => {
            if (err) {
                // error has been logged by the request function
                if (callback) {
                    callback(null, new Error("The feedback widget list request failed"));
                }
                return;
            }

            try {
                var response = JSON.parse(responseText);
                var feedbacks = response.result || [];
                if (callback) {
                    callback(feedbacks, null);
                }
            }
            catch (error) {
                this.#log(logLevelEnums.ERROR, "get_available_feedback_widgets, Error while parsing feedback widgets list: " + error);
                if (callback) {
                    callback(null, error);
                }
            }
            // expected response is JSON object
        }, false);
    };

    /**
    * Get feedback (nps, survey or rating) widget data, like questions, message etc.
    * @param {Object} CountlyFeedbackWidget - Widget object, retrieved from 'get_available_feedback_widgets'
    * @param {Function} callback - Callback function with two parameters, 1st for returned widget data, 2nd for error
    * */
    getFeedbackWidgetData = (CountlyFeedbackWidget, callback) => {
        if (callback && typeof callback !== "function") {
            this.#log(logLevelEnums.WARNING, "getFeedbackWidgetData, The callback must be a function, getting the data without it:[" + callback + "]");
            this.#HealthCheck.recordLogCode("w700");
            callback = null;
        }
        if (!CountlyFeedbackWidget || !CountlyFeedbackWidget.type) {
            this.#log(logLevelEnums.WARNING, "getFeedbackWidgetData, Expected the provided widget object to have a type but got: [" + JSON.stringify(CountlyFeedbackWidget) + "], aborting.");
            this.#HealthCheck.recordLogCode("w700");
            if (callback) {
                callback(null, new Error("The widget object has no type"));
            }
            return;
        }
        this.#log(logLevelEnums.INFO, "getFeedbackWidgetData, Retrieving data for: [" + JSON.stringify(CountlyFeedbackWidget) + "], callback function is provided:[" + (!!callback) + "]");
        if (!this.#mayWork(featureEnums.FEEDBACK)) {
            if (callback) {
                callback(null, new Error("Consent for feedback not provided."));
            }
            return;
        }

        if (this.#agentBlocked()) {
            this.#log(logLevelEnums.DEBUG, "getFeedbackWidgetData, Visits with agent evidence are ignored, not asking for the widgets");
            if (callback) {
                callback(null, new Error("Visits with agent evidence are ignored"));
            }
            return;
        }
        if (this.#offlineMode) {
            this.#log(logLevelEnums.ERROR, "getFeedbackWidgetData, Cannot enable feedback widgets in offline mode.");
            if (callback) {
                callback(null, new Error("Feedback widgets are not available in offline mode"));
            }
            return;
        }
        if (!this.#SCNetwork) {
            this.#log(logLevelEnums.WARNING, "getFeedbackWidgetData, Networking is disabled by the SDK behavior settings");
            if (callback) {
                callback(null, new Error("Networking is disabled by the SDK behavior settings"));
            }
            return;
        }

        var url = this.url;
        var data = {
            widget_id: CountlyFeedbackWidget._id,
            shown: 1,
            sdk_version: this.#sdkVersion,
            sdk_name: this.#sdkName,
            platform: widgetPlatform,
            app_version: this.app_version
        };

        if (CountlyFeedbackWidget.type === "nps") {
            url += "/o/surveys/nps/widget";
        }
        else if (CountlyFeedbackWidget.type === "survey") {
            url += "/o/surveys/survey/widget";
        }
        else if (CountlyFeedbackWidget.type === "rating") {
            url += "/o/surveys/rating/widget";
        }
        else {
            this.#log(logLevelEnums.WARNING, "getFeedbackWidgetData, Unknown type info: [" + CountlyFeedbackWidget.type + "]");
            this.#HealthCheck.recordLogCode("w700");
            if (callback) {
                callback(null, new Error("Unknown widget type: " + CountlyFeedbackWidget.type));
            }
            return;
        }

        
        /**
         *  Server response would be evaluated here
         * @param {*} err - error object
         * @param {*} params - parameters
         * @param {*} responseText - server reponse text
         */
        var responseCallback = (err, params, responseText) => {
            if (err) {
                // error has been logged by the request function
                if (callback) {
                    callback(null, new Error("The feedback widget data request failed"));
                }
                return;
            }
            
            try {
                var response = JSON.parse(responseText);
                // return parsed response
                if (callback) {
                    callback(response, null);
                }
            }
            catch (error) {
                this.#log(logLevelEnums.ERROR, "getFeedbackWidgetData, Error while parsing feedback widgets list: " + error);
                if (callback) {
                    callback(null, error);
                }
            }
        }
        this.#makeNetworkRequest("getFeedbackWidgetData,", url, data, responseCallback, true);
    };

    /**
    * Present the feedback widget in webview
    * @param {Object} presentableFeedback - Current presentable feedback
    * @param {String} [id] - DOM id to append the feedback widget (optional, in case not used pass undefined)
    * @param {String} [className] - Class name to append the feedback widget (optional, in case not used pass undefined)
    * @param {Object} [feedbackWidgetSegmentation] - Segmentation object to be passed to the feedback widget, which the global content segmentation is added behind (optional)
    * */
    present_feedback_widget = (presentableFeedback, id, className, feedbackWidgetSegmentation) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "present_feedback_widget, window object is not available. Not presenting feedback widget.");
            return;
        }
        // TODO: feedbackWidgetSegmentation implementation only assumes we want to send segmentation data. Change it if we add more data to the custom object.
        this.#log(logLevelEnums.INFO, "present_feedback_widget, Presenting the feedback widget by appending to the element with ID: [ " + id + " ] and className: [ " + className + " ]");

        if (!this.#mayWork(featureEnums.FEEDBACK)) {
            return;
        }
        if (this.#serverCallsOmitted()) {
            this.#log(logLevelEnums.WARNING, "present_feedback_widget, The device ID is temporary or the SDK is in offline mode, the widget is not presented");
            return;
        }

        if (!presentableFeedback
            || (typeof presentableFeedback !== "object")
            || Array.isArray(presentableFeedback)
        ) {
            this.#log(logLevelEnums.WARNING, "present_feedback_widget, Please provide at least one feedback widget object.");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }

        this.#log(logLevelEnums.INFO, "present_feedback_widget, Adding segmentation to feedback widgets:[" + JSON.stringify(feedbackWidgetSegmentation) + "]");
        if (!feedbackWidgetSegmentation || typeof feedbackWidgetSegmentation !== "object" || Object.keys(feedbackWidgetSegmentation).length === 0) {
            this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Segmentation is not an object or empty");
            feedbackWidgetSegmentation = null;
        }

        try {
            var url = this.url;

            if (presentableFeedback.type === "nps") {
                this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Widget type: nps.");
                url += "/feedback/nps";
            }
            else if (presentableFeedback.type === "survey") {
                this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Widget type: survey.");
                url += "/feedback/survey";
            }
            else if (presentableFeedback.type === "rating") {
                this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Widget type: rating.");
                url += "/feedback/rating";
            }
            else {
                this.#log(logLevelEnums.WARNING, "present_feedback_widget, Feedback widget only accepts nps, rating and survey types.");
                this.#HealthCheck.recordLogCode("w700");
                return;
            }

            var passedOrigin = window.origin || window.location.origin;
            var feedbackWidgetFamily;

            // set feedback widget family as ratings and load related style file when type is ratings
            if (presentableFeedback.type === "rating") {
                this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Loading css for rating widget.");
                feedbackWidgetFamily = "ratings";
                loadCSS(this.url + "/star-rating/stylesheets/countly-feedback-web.css");
            }
            // if it's not ratings, it means we need to name it as surveys and load related style file
            // (at least until we add new type in future)
            else {
                this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Loading css for survey or nps.");
                loadCSS(this.url + "/surveys/stylesheets/countly-surveys.css");
                feedbackWidgetFamily = "surveys";
            }

            url += "?widget_id=" + encodeURIComponent(presentableFeedback._id);
            url += "&app_key=" + encodeURIComponent(this.app_key);
            url += "&device_id=" + encodeURIComponent(this.device_id);
            url += "&sdk_name=" + encodeURIComponent(this.#sdkName);
            // the widget pages take a missing platform as their web default, as they did with "undefined"
            if (this.platform) {
                url += "&platform=" + encodeURIComponent(this.platform);
            }
            url += "&app_version=" + encodeURIComponent(this.app_version);
            url += "&sdk_version=" + encodeURIComponent(this.#sdkVersion);
            var customObjectToSendWithTheWidget = {};
            customObjectToSendWithTheWidget.tc = 1; // indicates SDK supports opening links from the widget in a new tab
            customObjectToSendWithTheWidget.cm = 1; // indicates SDK supports the compact widget layout for small windows
            var widgetSegmentation = this.#withGlobalContentSegmentation(feedbackWidgetSegmentation);
            if (Object.keys(widgetSegmentation).length) {
                customObjectToSendWithTheWidget.sg = widgetSegmentation;
            }
            const resInfo = this.#getResolution(true);
            customObjectToSendWithTheWidget.width = resInfo.width;
            customObjectToSendWithTheWidget.height = resInfo.height;
            url += "&custom=" + encodeURIComponent(JSON.stringify(customObjectToSendWithTheWidget));
            // Origin is passed to the popup so that it passes it back in the postMessage event
            // Only web SDK passes origin and web
            url += "&origin=" + encodeURIComponent(passedOrigin);
            // Pass the path prefix (if any) for reverse proxy scenarios. The server only accepts a
            // same-origin relative path, so we send just the pathname and omit it when there is none.
            var providedPath = "";
            if (this.url) {
                providedPath = stripTrailingSlash(parseUrlParts(this.url).pathname);
            }
            if (providedPath) {
                url += "&provided_url=" + encodeURIComponent(providedPath);
            }
            url += "&widget_v=web";
            url = this.#withContentTheme(url);

            var iframe = document.createElement("iframe");
            iframe.src = url;
            iframe.name = "countly-" + feedbackWidgetFamily + "-iframe";
            iframe.id = "countly-" + feedbackWidgetFamily + "-iframe";

            var initiated = false;
            iframe.onload = () => {
                // This is used as a fallback for browsers where postMessage API doesn't work.

                if (initiated) {
                    // On iframe reset remove the iframe and the overlay.
                    document.getElementById("countly-" + feedbackWidgetFamily + "-wrapper-" + presentableFeedback._id).style.display = "none";
                    document.getElementById("csbg").style.display = "none";
                }

                // Setting initiated marks the first time initiation of the iframe.
                // When initiated for the first time, do not hide the survey because you want
                // the survey to be shown for the first time.
                // Any subsequent onload means that the survey is being refreshed or reset.
                // This time hide it as being done in the above check.
                initiated = true;
                this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Loaded iframe.");
            };

            var overlay = document.getElementById("csbg");
            while (overlay) {
                // Remove any existing overlays
                overlay.remove();
                overlay = document.getElementById("csbg");
                this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Removing past overlay.");
            }

            var wrapper = document.getElementsByClassName("countly-" + feedbackWidgetFamily + "-wrapper");
            for (var i = 0; i < wrapper.length; i++) {
                // Remove any existing feedback wrappers
                wrapper[i].remove();
                this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Removed a wrapper.");
            }

            wrapper = document.createElement("div");
            var wrapperClass = "countly-" + feedbackWidgetFamily + "-wrapper";
            wrapper.className = wrapperClass + " " + wrapperClass + "--" + presentableFeedback.type;
            wrapper.id = "countly-" + feedbackWidgetFamily + "-wrapper-" + presentableFeedback._id;

            if (presentableFeedback.type === "survey") {
                // Set popup position
                wrapper.className = wrapper.className + " " + presentableFeedback.appearance.position;
            }

            var element = document.body;
            var found = false;

            if (id) {
                if (document.getElementById(id)) {
                    element = document.getElementById(id);
                    found = true;
                }
                else {
                    this.#log(logLevelEnums.WARNING, "present_feedback_widget, Provided ID not found.");
                    this.#HealthCheck.recordLogCode("w700");
                }
            }

            if (!found) {
                // If the id element is not found check if a class was provided
                if (className) {
                    if (document.getElementsByClassName(className)[0]) {
                        element = document.getElementsByClassName(className)[0];
                    }
                    else {
                        this.#log(logLevelEnums.WARNING, "present_feedback_widget, Provided class not found.");
                        this.#HealthCheck.recordLogCode("w700");
                    }
                }
            }

            element.insertAdjacentHTML("beforeend", "<div id=\"csbg\"></div>");
            element.appendChild(wrapper);
            if (presentableFeedback.type === "rating") {
                // create a overlay div and inject it to wrapper
                var ratingsOverlay = document.createElement("div");
                ratingsOverlay.className = "countly-ratings-overlay";
                ratingsOverlay.id = "countly-ratings-overlay-" + presentableFeedback._id;
                wrapper.appendChild(ratingsOverlay);
                this.#log(logLevelEnums.DEBUG, "present_feedback_widget, appended the rating overlay to wrapper");

                // add an event listener for the overlay
                // so if someone clicked on the overlay, we can close popup
                add_event_listener(document.getElementById("countly-ratings-overlay-" + presentableFeedback._id), "click", () => {
                    document.getElementById("countly-ratings-wrapper-" + presentableFeedback._id).style.display = "none";
                });
            }

            wrapper.appendChild(iframe);
            this.#log(logLevelEnums.DEBUG, "present_feedback_widget, Appended the iframe");

            add_event_listener(window, "message", (event) => {
                this.#interpretFeedbackWidgetMessage(event, wrapper, iframe);
            });

            let resizeTimeout;
            add_event_listener(window,'resize', () => {
                sdkClearTimeout(resizeTimeout);
                resizeTimeout = sdkSetTimeout(() => {
                    const width = window.innerWidth;
                    const height = window.innerHeight;
                    const feedbackWidgetIframe = document.getElementById("countly-" + feedbackWidgetFamily + "-iframe");
                    if (!feedbackWidgetIframe) {
                        return;
                    }
                    feedbackWidgetIframe.contentWindow.postMessage(
                        { type: 'resize', width: width, height: height },
                        '*'
                    );
                }, 200);
            });
            /**
             * Function to show survey popup
             * @param  {Object} feedback - feedback object
             */
            var showSurvey = (feedback) => {
                document.getElementById("countly-surveys-wrapper-" + feedback._id).style.display = "block";
                document.getElementById("csbg").style.display = "block";
            }

            /**
             * Function to prepare rating sticker and feedback widget
             * @param  {Object} feedback - feedback object
             */
            var showRatingForFeedbackWidget = (feedback) => {
                // remove old stickers if exists
                var stickers = document.getElementsByClassName("countly-feedback-sticker");
                while (stickers.length > 0) {
                    this.#log(logLevelEnums.VERBOSE, "present_feedback_widget, Removing old stickers");
                    stickers[0].remove();
                }

                // render sticker if hide sticker property isn't set
                if (!feedback.appearance.hideS) {
                    this.#log(logLevelEnums.DEBUG, "present_feedback_widget, handling the sticker as it was not set to hidden");
                    // create sticker wrapper element
                    var sticker = document.createElement("div");
                    sticker.innerText = feedback.appearance.text;
                    sticker.style.color = ((feedback.appearance.text_color.length < 7) ? "#" + feedback.appearance.text_color : feedback.appearance.text_color);
                    sticker.style.backgroundColor = ((feedback.appearance.bg_color.length < 7) ? "#" + feedback.appearance.bg_color : feedback.appearance.bg_color);
                    sticker.className = "countly-feedback-sticker  " + feedback.appearance.position + "-" + feedback.appearance.size;
                    sticker.id = "countly-feedback-sticker-" + feedback._id;
                    document.body.appendChild(sticker);

                    // sticker event handler
                    add_event_listener(document.getElementById("countly-feedback-sticker-" + feedback._id), "click", () => {
                        document.getElementById("countly-ratings-wrapper-" + feedback._id).style.display = "flex";
                        document.getElementById("csbg").style.display = "block";
                    });
                }

                // feedback widget close event handler
                // TODO: Check if this is still valid
                add_event_listener(document.getElementById("countly-feedback-close-icon-" + feedback._id), "click", () => {
                    document.getElementById("countly-ratings-wrapper-" + feedback._id).style.display = "none";
                    document.getElementById("csbg").style.display = "none";
                });
            }

            if (presentableFeedback.type === "survey") {
                var surveyShown = false;

                // Set popup show policy
                switch (presentableFeedback.showPolicy) {
                    case "afterPageLoad":
                        if (document.readyState === "complete") {
                            if (!surveyShown) {
                                surveyShown = true;
                                showSurvey(presentableFeedback);
                            }
                        }
                        else {
                            add_event_listener(document, "readystatechange", (e) => {
                                if (e.target.readyState === "complete") {
                                    if (!surveyShown) {
                                        surveyShown = true;
                                        showSurvey(presentableFeedback);
                                    }
                                }
                            });
                        }

                        break;

                    case "afterConstantDelay":
                        sdkSetTimeout(() => {
                            if (!surveyShown) {
                                surveyShown = true;
                                showSurvey(presentableFeedback);
                            }
                        }, 10000);

                        break;

                    case "onAbandon":
                        if (document.readyState === "complete") {
                            add_event_listener(document, "mouseleave", () => {
                                if (!surveyShown) {
                                    surveyShown = true;
                                    showSurvey(presentableFeedback);
                                }
                            });
                        }
                        else {
                            add_event_listener(document, "readystatechange", (e) => {
                                if (e.target.readyState === "complete") {
                                    add_event_listener(document, "mouseleave", () => {
                                        if (!surveyShown) {
                                            surveyShown = true;
                                            showSurvey(presentableFeedback);
                                        }
                                    });
                                }
                            });
                        }

                        break;

                    case "onScrollHalfwayDown":
                        add_event_listener(window, "scroll", () => {
                            if (!surveyShown) {
                                var scrollY = Math.max(window.scrollY, document.body.scrollTop, document.documentElement.scrollTop);
                                var documentHeight = getDocHeight();
                                if (scrollY >= (documentHeight / 2)) {
                                    surveyShown = true;
                                    showSurvey(presentableFeedback);
                                }
                            }
                        });

                        break;

                    default:
                        if (!surveyShown) {
                            surveyShown = true;
                            showSurvey(presentableFeedback);
                        }
                }
            }
            else if (presentableFeedback.type === "nps") {
                document.getElementById("countly-" + feedbackWidgetFamily + "-wrapper-" + presentableFeedback._id).style.display = "block";
                document.getElementById("csbg").style.display = "block";
            }
            else if (presentableFeedback.type === "rating") {
                var ratingShown = false;

                if (document.readyState === "complete") {
                    if (!ratingShown) {
                        ratingShown = true;
                        showRatingForFeedbackWidget(presentableFeedback);
                    }
                }
                else {
                    add_event_listener(document, "readystatechange", (e) => {
                        if (e.target.readyState === "complete") {
                            if (!ratingShown) {
                                ratingShown = true;
                                showRatingForFeedbackWidget(presentableFeedback);
                            }
                        }
                    });
                }
            }
        }
        catch (e) {
            this.#log(logLevelEnums.ERROR, "present_feedback_widget, Something went wrong while presenting the widget: " + e);
        }


    };

    #interpretFeedbackWidgetMessage = (messageEvent, wrapper, iframe) => {
        if(!iframe || messageEvent.source !== iframe.contentWindow){
            //this.#log(logLevelEnums.WARNING, "interpretFeedbackWidgetMessage, Received message from an unknown source, ignoring.");
            //silent ignore
            return;
        }
        var data = {};
        try {
            if(typeof messageEvent.data === "object" && messageEvent.data !== null){
                data = messageEvent.data;
            }
            else {
                data = JSON.parse(messageEvent.data);
            }
        }
        catch (ex) {
            this.#log(logLevelEnums.ERROR, "interpretFeedbackWidgetMessage, Error while parsing message body " + ex);
        }
        this.#log(logLevelEnums.DEBUG, "interpretFeedbackWidgetMessage, Received message from widget with origin: [" + messageEvent.origin + "] and data: [" + JSON.stringify(data) + "]");
        const {key, resize_me, close} = data; 
        // use action when avaliable
        
        if(resize_me){
            this.#log(logLevelEnums.DEBUG, "interpretFeedbackWidgetMessage, Resizing iframe to: [" + JSON.stringify(resize_me) + "]");

            const resInfo = this.#getResolution(true);
            if (!resize_me.l || !resize_me.p) {
                this.#log(logLevelEnums.ERROR, "interpretFeedbackWidgetMessage, Invalid resize object");
                return;
            }
            var dimensionToUse = resize_me.p;
            if (resInfo.width >= resInfo.height) {
                dimensionToUse = resize_me.l;
            };

            wrapper.style.height = dimensionToUse.h + "px";
            wrapper.style.width = dimensionToUse.w + "px";
            wrapper.style.top = dimensionToUse.y + "px";
            wrapper.style.left = dimensionToUse.x + "px";

            iframe.style.height = dimensionToUse.h + "px";
            iframe.style.width = dimensionToUse.w + "px";
            iframe.style.top = dimensionToUse.y + "px";
            iframe.style.left = dimensionToUse.x + "px";
            return;
        }

        if (close && (close === true || close === 1)) {
             wrapper.style.display = "none";
            iframe.style.display = "none";
            document.getElementById("csbg").style.display = "none";
            this.#log(logLevelEnums.DEBUG, "interpretFeedbackWidgetMessage, Closed the widget");
        }
    }

    /**
     *  Gives the stack of an error with the error's name and message in front, as Chromium-based browsers give it.
     *  Firefox and Safari leave the name and message out of the stack, so a crash report made from the stack alone would lack them.
     *  @param {Object} err - error, or error-like object, with a stack
     *  @returns {String} the stack, starting with the error's name and message when the error has them
     */
    #stackWithMessage = (err) => {
        var name = err.name ? err.name + "" : "";
        var message = err.message ? err.message + "" : "";
        var header = name && message ? name + ": " + message : name || message;
        if (header && (err.stack + "").indexOf(header) !== 0) {
            return header + "\n" + err.stack;
        }
        return err.stack;
    };

    /**
     *  Record and report error, this is were tracked errors are modified and send to the request queue
     *  @param {Error} err - Error object
     *  @param {Boolean} nonfatal - nonfatal if true and false if fatal
     *  @param {Object} segments - custom crash segments
     */
    recordError = (err, nonfatal, segments, bySdk) => {
        this.#HealthCheck.recordUsage("crashes", bySdk ? "record:a" : "record");
        this.#recordError(err, nonfatal, segments);
    };

    /**
     * Records an error when crash tracking is allowed and the crashes consent is given
     * @param {Object} err - error object
     * @param {Boolean} nonfatal - nonfatal if true and false if fatal
     * @param {Object} segments - custom crash segments
     */
    #recordError = (err, nonfatal, segments) => {
        if (!this.#SCTrackingCrashes) {
            this.#log(logLevelEnums.WARNING, "recordError, Crash tracking is disabled by the server config. Not tracking errors.");
            return
        }
        this.#log(logLevelEnums.INFO, "recordError, Recording error");
        if (this.#mayWork(featureEnums.CRASHES) && err) {
            // crashSegments, if not null, was set while enabling error tracking
            segments = segments || this.#crashSegments;
            var error = "";
            if (typeof err === "object") {
                if (typeof err.stack !== "undefined") {
                    error = this.#stackWithMessage(err);
                }
                else {
                    if (typeof err.name !== "undefined") {
                        error += err.name + ":";
                    }
                    if (typeof err.message !== "undefined") {
                        error += err.message + "\n";
                    }
                    if (typeof err.fileName !== "undefined") {
                        error += "in " + err.fileName + "\n";
                    }
                    if (typeof err.lineNumber !== "undefined") {
                        error += "on " + err.lineNumber;
                    }
                    if (typeof err.columnNumber !== "undefined") {
                        error += ":" + err.columnNumber;
                    }
                }
            }
            else {
                error = err + "";
            }
            // the line count and the line length limits each apply on their own, also to a short error text
            var errorLines = error.split("\n");
            var cut = errorLines.length > this.#SCLimitStackTraceLinesPerThread;
            if (cut) {
                errorLines = errorLines.slice(0, this.#SCLimitStackTraceLinesPerThread);
            }
            for (var i = 0, len = errorLines.length; i < len; i++) {
                if (errorLines[i].length > this.#SCLimitStackTraceLineLength) {
                    errorLines[i] = errorLines[i].substring(0, this.#SCLimitStackTraceLineLength);
                    cut = true;
                }
            }
            if (errorLines.join("\n").length > crashTextLimit) {
                errorLines = [errorLines.join("\n").substring(0, crashTextLimit)];
                cut = true;
            }
            if (cut) {
                this.#log(logLevelEnums.WARNING, "record_error, The error text is longer than the stack trace limits allow, so it is cut");
                this.#HealthCheck.recordLogCode("w205", "crashes");
                error = errorLines.join("\n");
            }

            nonfatal = !!(nonfatal);
            var metrics = this.#getMetrics();
            var obj = { _resolution: metrics._resolution, _error: error, _app_version: metrics._app_version, _run: getTimestamp() - this.#startTime };

            obj._not_os_specific = true;
            obj._javascript = true;
            if (typeof err === "object") {
                if (typeof err.message === "string" && err.message) {
                    obj._name = err.message;
                    if (obj._name.length > this.#SCLimitStackTraceLineLength) {
                        obj._name = obj._name.substring(0, this.#SCLimitStackTraceLineLength);
                        // one crash counts one cut, and the error text usually holds the message and was cut already
                        if (!cut) {
                            this.#log(logLevelEnums.WARNING, "record_error, The error message is longer than the stack trace line length limit allows, so it is cut");
                            this.#HealthCheck.recordLogCode("w205", "crashes");
                        }
                    }
                }
                if (typeof err.name === "string" && err.name) {
                    obj._type = err.name;
                }
            }
            if (this.#currentViewId) {
                obj._cvid = this.#currentViewId;
            }

            var battery = navigator.battery || navigator.webkitBattery || navigator.mozBattery || navigator.msBattery;
            if (battery) {
                obj._bat = Math.floor(battery.level * 100);
            }

            if (typeof navigator.onLine !== "undefined") {
                obj._online = !!(navigator.onLine);
            }

            if (isBrowser) {
                obj._background = !(document.hasFocus());
            }

            if (this.#crashLogs.length > 0) {
                obj._logs = this.#crashLogs.join("\n");
            }
            this.#crashLogs = [];

            obj._nonfatal = nonfatal;

            obj._view = this.getViewName();

            if (typeof segments !== "undefined") {
                // truncate custom crash segment's key value pairs
                segments = truncateObject(segments, this.#SCLimitKeyLength, this.#SCLimitValueSize , this.#SCLimitSegmentationValues, "record_error", this.#log);
                obj._custom = segments;
            }

            try {
                var canvas = document.createElement("canvas");
                var gl = canvas.getContext("experimental-webgl");
                obj._opengl = gl.getParameter(gl.VERSION);
            }
            catch (ex) {
                this.#log(logLevelEnums.ERROR, "Could not get the experimental-webgl context: " + ex);
            }

            obj._ob = 0;

            // send userAgent string with the crash object incase it gets removed by a gateway
            var req = {};
            req.metrics = JSON.stringify({ _ua: metrics._ua });
            
            if (this.#crashFilterCallback && typeof this.#crashFilterCallback === "function") {
                this.#log(logLevelEnums.VERBOSE, "recordError, Applying crash filter to:[" + JSON.stringify(obj)+ "]");
                var fieldsBefore = crashFieldTexts(obj);
                try {
                    var filtered = this.#crashFilterCallback(obj);
                    // a filter gives back the crash to send; anything else drops it, also true, as in the other Countly SDKs
                    obj = filtered && typeof filtered === "object" ? filtered : null;
                }
                catch (filterError) {
                    // the filter may exist to remove personal data, so a crash it could not handle is not sent
                    this.#log(logLevelEnums.ERROR, "recordError, The crash filter threw an error, so the crash is dropped:[" + filterError + "]");
                    return;
                }
                obj = makeJsonSafe(obj, "recordError", this.#log);
                if (obj) {
                    obj._ob = changedCrashFields(fieldsBefore, crashFieldTexts(obj));
                }
                this.#log(logLevelEnums.VERBOSE, "recordError, Filtered crash object:[" + JSON.stringify(obj)+ "]");
            }
            
            if (!obj) {
                this.#log(logLevelEnums.DEBUG, "recordError, Crash object was filtered out");
                return;
            }

            // error should be re-truncated incase it was modified by the filter
            req.crash = JSON.stringify(obj);

            this.#toRequestQueue(req);
            this.#handleJourneyTrigger(contentTriggerKeys.CRASH);
        }
    };

    /**
     *  Check if user or visit should be ignored
     */
    #checkIgnore = () => {
        this.#log(logLevelEnums.INFO, "checkIgnore, Checking if user or visit should be ignored");
        if (this.ignore_prefetch && isPrerendered()) {
            this.ignore_visitor = true;
            this.#log(logLevelEnums.DEBUG, "checkIgnore, Ignoring visit due to prerendering");
        }
        if (this.ignore_bots && userAgentSearchBotDetection()) {
            this.ignore_visitor = true;
            this.#log(logLevelEnums.DEBUG, "checkIgnore, Ignoring visit due to bot");
        }
    }

    /**
     *  Reads the page's automation evidence once and, on a page that offers WebMCP tools, starts listening for agents
     *  that use them
     */
    #startAgentSignals = () => {
        if (!isBrowser || this.ignore_visitor) {
            return;
        }
        this.#agentSignalsStarted = true;
        var found = detectAutomationEvidence(navigator, window);
        for (var i = 0; i < found.length; i++) {
            if (this.#agentEvidence.indexOf(found[i]) === -1) {
                this.#agentEvidence.push(found[i]);
            }
        }
        if (this.#agentEvidence.length > 0) {
            this.#log(logLevelEnums.DEBUG, "agent_signals, Automation evidence on this page:[" + this.#agentEvidence.join(",") + "]");
            if (this.#SCIgnoreAgents) {
                this.#log(logLevelEnums.INFO, "agent_signals, Visits with agent evidence are ignored, nothing will be sent from this visit");
            }
        }
        this.#listenForWebMcp();
        this.#syncBehaviorWatch();
    };

    /**
     *  Watches the page's input for what only software makes, once per page load, while the agent_behavior option or
     *  the "agb" behavior settings key is on and the "clicks" and "sessions" consents are given. When any of them goes
     *  away, stops the watch and withdraws a suspicion that was not sent yet.
     */
    #syncBehaviorWatch = () => {
        if (!this.#agentSignalsStarted) {
            return;
        }
        if (!this.#agentBehaviorEnabled || !this.#mayWork(featureEnums.CLICKS) || !this.#mayWork(featureEnums.SESSIONS)) {
            if (this.#stopBehaviorWatch) {
                this.#stopBehaviorWatch();
                this.#stopBehaviorWatch = null;
            }
            this.#suspectedAgent = false;
            return;
        }
        if (this.#stopBehaviorWatch || this.#suspectedAgent || this.#behaviorWatchEnded) {
            return;
        }
        this.#stopBehaviorWatch = watchAgentBehavior(window, this.#onSuspectedAgent, this.#onBehaviorWatchEnded);
    };

    /**
     *  Notes that the page's input showed a person, so the watch does not start again on this page
     */
    #onBehaviorWatchEnded = () => {
        this.#stopBehaviorWatch = null;
        this.#behaviorWatchEnded = true;
    };

    /**
     *  Notes that the page's input behaved as only software makes it, which adds "sb" to the following requests
     */
    #onSuspectedAgent = () => {
        this.#stopBehaviorWatch = null;
        this.#suspectedAgent = true;
        this.#log(logLevelEnums.DEBUG, "agent_signals, The page's input behaves as only software makes it, suspected agent");
    };

    /**
     *  Listens for an agent using the page's WebMCP tools: a tool activation, which Chrome fires on document.modelContext
     *  and fired on window before that object existed, and a form submit an agent invoked
     */
    #listenForWebMcp = () => {
        if (this.#webMcpTarget) {
            return;
        }
        try {
            var modelContext = document.modelContext;
            if (modelContext && typeof modelContext.addEventListener === "function") {
                this.#webMcpTarget = modelContext;
            }
            else if (navigator.modelContext) {
                this.#webMcpTarget = window;
            }
        }
        catch (ex) {
            // a page or an extension can redefine these properties with getters that throw
            this.#log(logLevelEnums.DEBUG, "agent_signals, The page's WebMCP tools cannot be read: " + ex);
        }
        if (!this.#webMcpTarget) {
            return;
        }
        add_event_listener(this.#webMcpTarget, "toolactivated", this.#onAgentTool);
        add_event_listener(document, "submit", this.#onAgentSubmit, { capture: true });
    };

    /**
     *  Handles a WebMCP tool activation
     *  @param {Event} event - the toolactivated event, which names the tool
     */
    #onAgentTool = (event) => {
        this.#markWebMcp(event && event.toolName);
    };

    /**
     *  Handles a form submit, which counts when an agent invoked it through WebMCP
     *  @param {SubmitEvent} event - the submit event
     */
    #onAgentSubmit = (event) => {
        if (event && event.agentInvoked === true) {
            this.#markWebMcp();
        }
    };

    /**
     *  Adds the WebMCP evidence, once per page load
     *  @param {string=} toolName - the tool the agent used, when known
     */
    #markWebMcp = (toolName) => {
        if (this.#agentEvidence.indexOf(agentEvidenceEnums.WEBMCP) !== -1) {
            return;
        }
        this.#agentEvidence.push(agentEvidenceEnums.WEBMCP);
        this.#log(logLevelEnums.DEBUG, "agent_signals, An agent used the page's WebMCP tools" + (toolName ? ":[" + toolName + "]" : ""));
        if (this.#SCIgnoreAgents) {
            this.#log(logLevelEnums.INFO, "agent_signals, Visits with agent evidence are ignored, nothing more will be sent from this visit");
            this.#dropPageRequests();
        }
    };

    /**
     *  Adds the site's label to the automatic session's start that this page queued without one and has not sent yet. That
     *  session begins within init, before set_agent can run, and the server counts a session by what its start says
     */
    #labelSessionStart = () => {
        if (!this.#autoSessionTracking || !this.#agentMetric()) {
            return;
        }
        // what is queued although the visitor has not decided is sent before the decision, so the label stays off it
        var waiting = this.#consentUndecided() ? this.#heldRequests : this.#requestQueue.concat(this.#pendingRequestBuffer || []);
        var start = waiting.find((request) => {
            return request && request.begin_session && this.#pageRequests.has(request.timestamp) && request !== this.#requestOnItsWay;
        });
        if (!start) {
            return;
        }
        var metrics = JSON.parse(start.metrics);
        var tokens = metrics._agent ? metrics._agent.split(",") : [];
        if (tokens.some((token) => token.indexOf(agentEvidenceEnums.LABEL_PREFIX) === 0)) {
            return;
        }
        metrics._agent = tokens.concat(agentEvidenceEnums.LABEL_PREFIX + this.#agentLabel).join(",");
        start.metrics = JSON.stringify(metrics);
        this.#saveRequestQueue();
        this.#log(logLevelEnums.DEBUG, "agent_signals, Added the site's label to the session start that waits to be sent");
    };

    /**
     *  Drops the requests this page queued and has not sent yet, except a device ID merge, and stops the guides, once its
     *  visit turned out to be an ignored agent's
     */
    #dropPageRequests = () => {
        this.#syncGuides();
        this.#changeQueuedRequests((requests) => requests.filter((request) => !request || request.old_device_id || !this.#pageRequests.has(request.timestamp)));
        this.#log(logLevelEnums.DEBUG, "agent_signals, Dropped the requests of this page that were not sent");
    };

    /**
     *  Stops listening for WebMCP and watching the input, and forgets the evidence and the site's label
     */
    #stopAgentSignals = () => {
        if (this.#webMcpTarget) {
            remove_event_listener(this.#webMcpTarget, "toolactivated", this.#onAgentTool);
            remove_event_listener(document, "submit", this.#onAgentSubmit, { capture: true });
            this.#webMcpTarget = null;
        }
        if (this.#stopBehaviorWatch) {
            this.#stopBehaviorWatch();
            this.#stopBehaviorWatch = null;
        }
        this.#agentSignalsStarted = false;
        this.#behaviorWatchEnded = false;
        this.#suspectedAgent = false;
        this.#agentEvidence = [];
        this.#agentLabel = null;
    };

    /**
     *  The "_agent" metric at this moment: the evidence tokens, "sb" when the input behaved as only software makes it,
     *  then the site's label after "d:"
     *  @returns {string} the metric's value, empty when there is nothing to send, sending is off or the visit is ignored
     */
    #agentMetric = () => {
        if (!this.#SCAgentSignals || this.#agentBlocked() || (this.#agentEvidence.length === 0 && !this.#agentLabel && !this.#suspectedAgent) || !this.#mayWork(featureEnums.SESSIONS)) {
            return "";
        }
        var parts = this.#agentEvidence.slice();
        if (this.#suspectedAgent) {
            parts.push(agentEvidenceEnums.SUSPECTED_BEHAVIOR);
        }
        if (this.#agentLabel) {
            parts.push(agentEvidenceEnums.LABEL_PREFIX + this.#agentLabel);
        }
        return parts.join(",");
    };

    /**
     *  Whether this visit's requests are dropped: visits with agent evidence are ignored and this one shows some
     *  @returns {boolean} true when nothing should be sent
     */
    #agentBlocked = () => {
        return !!this.#SCIgnoreAgents && (this.#agentEvidence.length > 0 || !!this.#agentLabel);
    };

    content = {
        enterContentZone: (filter_callback) => {
            this.#enterContentZoneInternal(undefined, filter_callback);
        },
        refreshContentZone: () => {
            this.#refreshContentZoneInternal();
        },
        /**
         * Exits the content zone and closes the content on the screen. A guide on the screen stays, as guides do not
         * belong to the content zone
         */
        exitContentZone: () => {
            this.#contentZoneWanted = false;
            this.#contentZoneExited = true;
            this.#exitContentZoneInternal();
            if (this.#guideOnScreen === null) {
                this.#closeContentFrame();
            }
        },
        setGlobalContentSegmentation: (segmentation) => {
            this.#setGlobalContentSegmentation(segmentation, "content.setGlobalContentSegmentation");
        },
        setTheme: (theme) => {
            this.#setContentTheme(theme, "content.setTheme");
        },
        /**
         * Starts an In-App Guide whose trigger is "manual", by its ID, when the user may see it. Needs the Guides switch
         * of the server's SDK behavior settings and, with require_consent, the content consent: a call made before that
         * consent is given is ignored. Called before the guide list arrives, it waits for the list; called on
         * another page than the one of the guide's first Step, the guide starts once the visitor is on that page, in this
         * page load. A guide starts at most once per page load
         * @param {String} guideId - the guide's ID
         */
        startGuide: (guideId) => {
            if (typeof guideId !== "string" || !guideId) {
                this.#log(logLevelEnums.WARNING, "content.startGuide, The guide ID must be a non-empty string, ignoring the call:[" + guideId + "]");
                this.#HealthCheck.recordLogCode("w700");
                return;
            }
            this.#log(logLevelEnums.INFO, "content.startGuide, Starting the guide:[" + guideId + "]");
            this.#guides.startManual(guideId);
        },
    };

    /**
     * The guides of this instance, with what they need from the SDK
     * @returns {Guides} the guides
     */
    #createGuides = () => new Guides({
        log: (level, message) => this.#log(level, message),
        fetchList: (callback) => this.#fetchGuideList((error, guides) => {
            callback(error, guides);
            // a guide that is due shows by now, otherwise it is the turn of the content that waited
            this.#contentAfterGuide();
        }),
        listTaken: (guides) => this.#checkGuideRuns(guides),
        currentUrl: () => window.location.href,
        showGuide: (guide, how) => this.#showGuide(guide, how),
        pageChanged: (fromPage, toPage) => this.#guidePageChanged(fromPage, toPage),
        mayStartSoon: () => this.#guidesMayStartSoon(),
    });

    /**
     * @returns {Boolean} true while the guides may start in a moment: the visitor allows them, and the Guides switch is on
     *   or the behavior settings answer that may turn it on is on its way
     */
    #guidesMayStartSoon = () => this.#visitAllowsGuides() && (this.#SCEnableGuides === true || this.#settingsOnTheWay);

    /**
     * @returns {Boolean} true in a page whose visit may show guides: the visitor is tracked, is no AI agent the site
     *   ignores, and gave the content consent when it is required
     */
    #visitAllowsGuides = () => isBrowser && !this.ignore_visitor && !this.#agentBlocked() && this.#contentConsentGiven();

    /**
     * The server has a request of the queue. When it is the one that says that the content consent is given, the guide
     * list is asked for again, as the server gives an empty one to a user without that consent
     * @param {String} consent - the consent of the request, if any
     */
    #consentTold = (consent) => {
        if (this.#contentConsentUntold && consent && JSON.parse(consent)[featureEnums.CONTENT] === true) {
            this.#contentConsentUntold = false;
            this.#guides.refresh();
        }
    };

    /**
     * Starts or stops the guides as the Guides switch, the content consent and the visitor allow. They start only in
     * a page, after init
     */
    #syncGuides = () => {
        if (!this.#guidesReady) {
            return;
        }
        var why = null;
        if (!isBrowser) {
            why = "not in a page";
        }
        else if (this.#SCEnableGuides !== true) {
            why = "the Guides switch of the behavior settings is off";
        }
        else if (!this.check_consent(featureEnums.CONTENT)) {
            why = "the content consent is not given";
        }
        else if (this.ignore_visitor) {
            why = "this visitor is not tracked";
        }
        else if (this.#agentBlocked()) {
            why = "visits with agent evidence are ignored";
        }
        if (why === null) {
            this.#guides.start();
        }
        else {
            this.#guides.stop(why, this.#guideOnScreen !== null && !this.#guideOnScreen.over);
            if (!this.#guidesMayStartSoon()) {
                this.#guides.forgetWaitingCalls();
            }
            this.#dropGuideMove();
            this.#takeGuideOffScreen();
            this.#contentAfterGuide();
            // a list kept for the start is for this moment only, and so is a request that waits for one
            this.#settingsGuides = null;
            this.#waitingGuideList = null;
        }
    };

    /**
     * Takes the guide being claimed or shown off the screen. Its run stays as the server has it
     */
    #takeGuideOffScreen = () => {
        if (this.#guideOnScreen === null) {
            return;
        }
        this.#log(logLevelEnums.DEBUG, "guides, Taking the guide [" + this.#guideOnScreen.id + "] off the screen");
        this.#guideOnScreen = null;
        if (this.#openContentFrame() !== null) {
            this.#closeContentFrame();
        }
    };

    /**
     * Forgets the guides of a user who leaves, here or in another tab: the list, a request that waits for it, the content
     * that waits for a guide, the move to the next Step's page, and the guide being claimed or shown
     */
    #forgetGuides = () => {
        this.#guides.userChanged();
        this.#waitingGuideList = null;
        this.#contentWaitsForGuide = false;
        this.#guideEndAfterCalls = null;
        this.#dropGuideMove();
        this.#takeGuideOffScreen();
    };

    /**
     * Whether the content consent is given, without the consent check's logs
     * @returns {Boolean} true when the content consent is given or not required
     */
    #contentConsentGiven = () => !this.#SCEnableConsentRequired || !!(this.#consents[featureEnums.CONTENT] && this.#consents[featureEnums.CONTENT].optin);

    /**
     * The behavior settings request that asked for the guides (gd) was answered or failed. Its list, kept in
     * #settingsGuides, goes to a list request that waited for it, or to the running guides. Without a list (the
     * Guides switch is off, the server left the key out, or the request failed) a list request that waited, or
     * the running guides, ask /o/sdk/guides instead
     * @param {Boolean} askedGuides - whether the request asked for the guides
     * @param {String} deviceId - the device ID the request was sent for
     * @param {Boolean|String} gotGuides - whether the answer had a guide list for this device ID, or "old" for a list
     *   asked for before stored guide calls were sent again (the list asked for after them is used)
     */
    #settingsGuidesAnswered = (askedGuides, deviceId, gotGuides) => {
        this.#settingsOnTheWay = false;
        if (!this.#guidesMayStartSoon()) {
            this.#guides.forgetWaitingCalls();
        }
        if (!askedGuides) {
            return;
        }
        if (this.#settingsGuidesFor === deviceId) {
            this.#settingsGuidesFor = null;
        }
        var waiting = this.#waitingGuideList;
        this.#waitingGuideList = null;
        if (waiting) {
            this.#fetchGuideList(waiting);
            return;
        }
        if (gotGuides === "old") {
            return;
        }
        if (gotGuides) {
            // the guides took it when the settings started them; otherwise it replaces the list of the running
            // guides, or waits for their start
            if (this.#settingsGuides && this.#guides.listArrived(this.#settingsGuides.guides)) {
                this.#settingsGuides = null;
            }
            return;
        }
        // no list came with the settings: the running guides ask for one
        this.#guides.refresh();
    };

    /**
     * Gets the guides this user may see: the list of the behavior settings answer when it came (or is on its way),
     * otherwise from /o/sdk/guides. The server does not match pages or triggers: the SDK does
     * @param {Function} callback - gets an error flag and the guides
     */
    #fetchGuideList = (callback) => {
        if (this.ignore_visitor || !this.check_consent(featureEnums.CONTENT)) {
            this.#log(logLevelEnums.DEBUG, "guides, This visitor is not tracked or the content consent is not given, no guide list");
            callback(true, []);
            return;
        }
        if (this.#serverCallsOmitted()) {
            this.#log(logLevelEnums.DEBUG, "guides, The device ID is temporary or the SDK is in offline mode, no guide list until it ends");
            callback(true, []);
            return;
        }
        if (!this.#guideRetriesSent) {
            this.#guideRetriesSent = true;
            var retries = this.#storedGuideRetries().filter((r) => {
                if (Array.isArray(r.not_on) && r.not_on.some((page) => sameGuidePage(page, window.location.href))) {
                    this.#log(logLevelEnums.DEBUG, "guides, The visitor is on the page of the guide [" + r.guide_id + "] again, not closing it");
                    this.#removeGuideRetry(r);
                    return false;
                }
                if (r.left) {
                    // the visitor did leave: the event is recorded here, once, however often the close is sent
                    this.#removeGuideRetry(r);
                    var left = r.left;
                    delete r.left;
                    delete r.not_on;
                    this.#storeGuideRetry(r);
                    this.#recordGuideLeft(r.guide_id, left.step, left.at);
                }
                return true;
            });
            if (retries.length) {
                // the list must see them: a list the settings answer gave, or is bringing, may be older
                this.#settingsGuides = null;
                var fresh = this.#guideListFresh = { deviceId: this.device_id, after: Infinity };
                this.#sendGuideRetries(retries, () => {
                    fresh.after = Date.now();
                    if (fresh.deviceId !== this.device_id) {
                        callback(true, []);
                        return;
                    }
                    this.#requestGuideList(callback);
                });
                return;
            }
        }
        if (this.#settingsGuides && this.#settingsGuides.deviceId === this.device_id) {
            var fromSettings = this.#settingsGuides.guides;
            this.#settingsGuides = null;
            this.#log(logLevelEnums.DEBUG, "guides, Using the guide list of the behavior settings answer");
            callback(false, fromSettings);
            return;
        }
        if (this.#settingsGuidesFor === this.device_id) {
            this.#log(logLevelEnums.DEBUG, "guides, The guide list comes with the behavior settings answer on its way");
            this.#waitingGuideList = callback;
            return;
        }
        this.#requestGuideList(callback);
    };

    /**
     * Asks /o/sdk/guides for the guides this user may see
     * @param {Function} callback - gets an error flag and the guides
     */
    #requestGuideList = (callback) => {
        this.#settingsGuides = null;
        // with these, the server adds the embed that shows each web guide (its address and where it shows)
        var params = this.#contentDisplayParams();
        this.#prepareRequest(params);
        var sentDeviceId = this.device_id;
        var consentUntold = this.#contentConsentUntold;
        this.#makeNetworkRequest("guides,", this.url + this.#readPath + "/guides", params, (err, sentParams, responseText) => {
            if (err) {
                callback(true, []);
                return;
            }
            if (sentDeviceId !== this.device_id) {
                this.#log(logLevelEnums.DEBUG, "guides, Ignoring the guide list of a previous device ID");
                callback(true, []);
                return;
            }
            var answer;
            try {
                answer = JSON.parse(responseText);
            }
            catch (ex) {
                this.#log(logLevelEnums.DEBUG, "guides, The guide list answer could not be parsed: " + ex);
                answer = null;
            }
            if (!answer || !Array.isArray(answer.guides)) {
                this.#log(logLevelEnums.WARNING, "guides, The guide list answer has no list of guides, ignoring it:[" + responseText + "]");
                callback(true, []);
                return;
            }
            if (consentUntold && !answer.guides.length) {
                this.#log(logLevelEnums.DEBUG, "guides, The guide list is empty, and the server may not know the content consent yet: asking again once it does");
                callback(true, []);
                return;
            }
            this.#contentConsentUntold = false;
            callback(false, answer.guides);
        }, true);
    };

    /**
     * A guide is due. A new guide is claimed first, so that it shows only once and a refused claim shows nothing; a
     * run in progress is never claimed again. The guide shows in the content frame from the embed of the guide list.
     * One guide shows at a time, and never together with content: while content is open the guide waits for it
     * @param {Object} guide - the guide, as the guide list gives it
     * @param {Object} how - { trigger, resume }: what made it due, and whether it resumes a run in progress
     * @returns {Boolean|String} true when the guide is taken, false when it can not be shown, "wait" while content is open
     */
    #showGuide = (guide, how) => {
        var embed = guide.embed;
        if (!embed || typeof embed.html !== "string" || !embed.html || !embed.geo || !embed.geo.p || !embed.geo.l) {
            this.#log(logLevelEnums.WARNING, "guides, The guide [" + guide.id + "] has no embed to show, skipping it");
            return false;
        }
        if (this.#isContentFrameBlocked()) {
            this.#log(logLevelEnums.DEBUG, "guides, The page's content security policy blocks the frame, not showing the guide [" + guide.id + "]");
            return false;
        }
        if (this.#guideOnScreen !== null || this.#openContentFrame() !== null) {
            this.#log(logLevelEnums.DEBUG, "guides, Content is on the screen, the guide [" + guide.id + "] waits until it closes");
            return "wait";
        }
        if (!document.body) {
            this.#log(logLevelEnums.DEBUG, "guides, The page has no body yet, the guide [" + guide.id + "] waits for it");
            add_event_listener(document, "DOMContentLoaded", () => this.#guides.retry());
            return "wait";
        }
        if (this.#isPageBusy()) {
            this.#log(logLevelEnums.DEBUG, "guides, The page is loading, the guide [" + guide.id + "] waits for it");
            this.#oncePageLoaded(() => {
                this.#guides.retry();
                this.#contentAfterGuide();
            });
            return "wait";
        }
        var left = this.#contentRequestTimeLeft();
        if (left > 0) {
            this.#log(logLevelEnums.DEBUG, "guides, A content request is on its way, the guide [" + guide.id + "] waits for its answer");
            // an answer that never comes (the request was not sent) does not keep the guide waiting for good
            sdkSetTimeout(() => this.#guides.retry(), left);
            return "wait";
        }
        this.#contentRequest = null;
        if (this.#guideMove !== null && this.#guideMove.shown.id === guide.id) {
            // the next Step shows: the move is done
            this.#dropGuideMove();
        }
        var askedOn = window.location.href;
        if (how.resume && this.#isGuideListBehind(guide)) {
            this.#log(logLevelEnums.INFO, "guides, The server does not know yet that the visitor is done with the Step of the guide [" + guide.id + "], not showing it again");
            return false;
        }
        // step: the Step the server gave last; stepNumber: the number of the Step on the screen, from 1, as the embed's
        // events give it; shownOn: the page it was shown on; progress: the last progress call;
        // moveTo: the page of the next Step once the embed asks for it; over, left, failed: how the guide left the screen;
        // claim: the ID of its claim in #guideRuns; seen: the embed said that the Step shows
        var shown = { id: guide.id, step: guide.step || null, stepNumber: guide.step ? guide.step.index + 1 : 1, claimed: !!how.resume, endOnLeave: guide.leavePage === "end", shownOn: null, progress: null, moveTo: null, over: false, left: false, failed: false, claim: null, seen: false };
        this.#guideOnScreen = shown;
        if (how.resume) {
            this.#log(logLevelEnums.INFO, "guides, Resuming the guide [" + guide.id + "] at Step [" + (guide.step ? guide.step.index : "") + "]");
            shown.shownOn = guidePageOf(askedOn);
            this.#showContentFrame(embed);
            return true;
        }
        shown.claim = this.#addGuideRun(guide.id);
        var claimAnswered = (claimed) => this.#guideClaimAnswered(guide.id, shown.claim, claimed);
        this.#guideCall("claim", guide.id, {}, (error, answer, keptForRetry, unanswered) => {
            if (!unanswered) {
                claimAnswered(!!answer && answer.claimed === true);
            }
            if (this.#guideOnScreen !== shown) {
                this.#log(logLevelEnums.DEBUG, "guides, The guide [" + guide.id + "] ended while it was claimed");
                return;
            }
            if (error || !answer || answer.claimed !== true) {
                this.#log(logLevelEnums.INFO, "guides, The guide [" + guide.id + "] was not claimed, not showing it");
                this.#guideOnScreen = null;
                this.#endGuide(shown);
                this.#contentAfterGuide();
                return;
            }
            if (answer.step && shown.step && answer.step.id !== shown.step.id) {
                this.#log(logLevelEnums.WARNING, "guides, The claim of the guide [" + guide.id + "] gave the Step [" + answer.step.id + "], not the list's [" + shown.step.id + "], not showing it");
                this.#guideOnScreen = null;
                this.#endGuide(shown);
                this.#contentAfterGuide();
                return;
            }
            shown.claimed = true;
            // a new run: what was recorded for an earlier one does not count
            this.#forgetGuideEngaged(guide.id);
            var here = window.location.href;
            if (!sameGuidePage(here, askedOn) && shown.step && shown.step.page && !sameGuidePage(here, shown.step.page)) {
                this.#log(logLevelEnums.INFO, "guides, The visitor left the page while the guide [" + guide.id + "] was claimed, it shows when they are on its Step's page");
                shown.left = true;
                this.#guideOnScreen = null;
                this.#endGuide(shown);
                this.#contentAfterGuide();
                return;
            }
            shown.shownOn = guidePageOf(here);
            this.#log(logLevelEnums.INFO, "guides, Showing the guide [" + guide.id + "]");
            this.#showContentFrame(embed);
        }, (answer) => claimAnswered(answer.claimed === true));
        return true;
    };

    /**
     * Whether the page says that it is loading. A page that has said so for too long is not believed
     * @returns {Boolean} true when a guide has to wait for the page
     */
    #isPageBusy = () => {
        if (document.documentElement.getAttribute("aria-busy") !== "true") {
            this.#pageBusySince = null;
            return false;
        }
        this.#pageBusySince = this.#pageBusySince || Date.now();
        return Date.now() - this.#pageBusySince < PAGE_BUSY_MAX_MS;
    };

    /**
     * Calls back once the page no longer says that it is loading
     * @param {Function} callback - gets nothing
     */
    #oncePageLoaded = (callback) => {
        sdkSetTimeout(() => this.#isPageBusy() ? this.#oncePageLoaded(callback) : callback(), PAGE_BUSY_CHECK_MS);
    };

    /**
     * A guide message from the embed that plays the guide: the SDK makes the server call it asks for
     * @param {Object} data - { guide: "claim"|"progress"|"close"|"move", guide_id, step?, reason?, page? }
     */
    #interpretGuideMessage = (data) => {
        var shown = this.#guideOnScreen;
        if (shown === null || data.guide_id !== shown.id) {
            this.#log(logLevelEnums.DEBUG, "guides, Ignoring a message for a guide that is not on the screen:[" + data.guide_id + "]");
            return;
        }
        if (data.guide === "claim") {
            // the SDK claimed the guide before it showed it, and a run in progress is never claimed again
            this.#log(logLevelEnums.DEBUG, "guides, The guide [" + shown.id + "] is already " + (shown.claimed ? "claimed" : "on its way"));
            return;
        }
        if (data.guide === "progress") {
            if (typeof data.step !== "string" || !data.step) {
                this.#log(logLevelEnums.WARNING, "guides, A progress message without a Step, ignoring it");
                return;
            }
            var report = { answer: null, unanswered: false };
            shown.progress = report;
            this.#guideCall("progress", shown.id, { step: data.step }, (error, answer, keptForRetry) => {
                if (error || !answer) {
                    report.unanswered = !!keptForRetry;
                    return;
                }
                report.answer = answer;
                this.#log(logLevelEnums.DEBUG, "guides, The guide [" + shown.id + "] is now [" + answer.status + "]" + (answer.step ? " at Step [" + answer.step.index + "]" : ""));
                // answers may come in another order than the calls: the Step only moves forward
                if (answer.step && (!shown.step || answer.step.index > shown.step.index)) {
                    shown.step = answer.step;
                }
            });
            return;
        }
        if (data.guide === "close") {
            shown.over = true;
            this.#guideCall("close", shown.id, { reason: "closed" }, () => {});
            return;
        }
        if (data.guide === "move") {
            if (typeof data.page !== "string" || !guidePageOf(data.page)) {
                this.#log(logLevelEnums.WARNING, "guides, A move message without a page, ignoring it");
                return;
            }
            // the embed closes next; the SDK goes there once the progress is answered
            shown.moveTo = data.page;
            return;
        }
        this.#log(logLevelEnums.WARNING, "guides, Ignoring an unknown guide message:[" + data.guide + "]");
    };

    /**
     * The guide left the screen for its next Step on another page, and its calls were answered: goes to that page. The
     * page is the one the server gave with the progress. Without an answer it is the one the embed named: the kept
     * progress is sent again before the next guide list. The visitor stays when the run does not go on, or when they
     * went to another page meanwhile
     * @param {Object} move - the move, as #guideMove holds it
     */
    #goToGuidePage = (move) => {
        var shown = move.shown;
        var report = shown.progress;
        var target = null;
        if (report && report.answer) {
            target = report.answer.status === "in-progress" && report.answer.step ? report.answer.step.page : null;
        }
        else if (report && report.unanswered) {
            target = move.page;
        }
        var here = window.location.href;
        if (target && !isPageOfThisSite(target)) {
            // "//host/x" reads as another site: a guide_navigation_callback that puts it in the address would leave this one
            this.#log(logLevelEnums.WARNING, "guides, The page [" + target + "] is not a page of this site, not going there");
            target = null;
        }
        if (!target) {
            this.#log(logLevelEnums.INFO, "guides, The guide [" + shown.id + "] has no next Step on another page now, staying on this page");
            this.#endGuideMove(move);
            return;
        }
        if (sameGuidePage(here, target)) {
            this.#endGuideMove(move);
            return;
        }
        if (!sameGuidePage(here, move.from)) {
            this.#log(logLevelEnums.INFO, "guides, The visitor went to another page, not going to the page [" + target + "] of the guide [" + shown.id + "]");
            if (shown.endOnLeave) {
                this.#closeLeftGuide(shown);
            }
            this.#endGuideMove(move);
            return;
        }
        this.#log(logLevelEnums.INFO, "guides, The guide [" + shown.id + "] continues on the page [" + target + "], going there");
        move.gone = true;
        // content waits for the next Step; when no Step shows (the visitor stayed, or the page takes long), not for good
        move.timer = sdkSetTimeout(() => {
            if (this.#guideMove === move) {
                this.#log(logLevelEnums.DEBUG, "guides, The next Step of the guide [" + shown.id + "] did not show yet, it shows when the visitor is on its page");
                this.#endGuideMove(move);
            }
        }, GUIDE_CALL_TIMEOUT_MS);
        var url = guidePageUrl(target, window.location);
        var newPageLoad = false;
        try {
            if (this.#guideNavigationCallback) {
                if (this.#guideNavigationCallback(guidePageOf(target)) === false) {
                    this.#log(logLevelEnums.INFO, "guides, The site did not go to the page [" + target + "], the guide [" + shown.id + "] waits for it");
                    this.#endGuideMove(move);
                    return;
                }
            }
            else {
                newPageLoad = url.indexOf("#") === -1;
                window.location.assign(url);
            }
        }
        catch (ex) {
            this.#log(logLevelEnums.ERROR, "guides, Could not go to the page [" + target + "], the guide [" + shown.id + "] waits for it: " + ex);
            this.#endGuideMove(move);
            return;
        }
        if (!newPageLoad && this.#guideMove === move) {
            // the same page load goes on: the new list gives the next Step
            move.listAsked = true;
            this.#guides.guideEnded(shown.id);
        }
    };

    /**
     * The move to the next Step's page is over without that Step on the screen: the guide list is asked for, unless it
     * was, and content may show
     * @param {Object} move - the move
     */
    #endGuideMove = (move) => {
        this.#dropGuideMove();
        if (!move.listAsked) {
            this.#endGuide(move.shown);
        }
        this.#contentAfterGuide();
    };

    /**
     * Forgets the move to the next Step's page: the Step shows, or the guides stop
     */
    #dropGuideMove = () => {
        if (this.#guideMove !== null) {
            sdkClearTimeout(this.#guideMove.timer);
            this.#guideMove = null;
        }
    };

    /**
     * Calls a guide route of the server for the guide: claim, progress or close
     * @param {String} action - "claim", "progress" or "close"
     * @param {String} guideId - the guide
     * @param {Object} extra - more parameters: step or reason
     * @param {Function} callback - gets an error flag, the parsed answer, whether the call was kept to be sent again, and
     *   whether it may have reached the server although there was no answer or a server error
     * @param {Function} [late] - gets the parsed answer when it comes after the callback was called
     */
    #guideCall = (action, guideId, extra, callback, late) => {
        if (this.#serverCallsOmitted()) {
            this.#log(logLevelEnums.DEBUG, "guides, The device ID is temporary or the SDK is in offline mode, not sending the guide " + action);
            callback(true, null);
            return;
        }
        var params = Object.assign({ guide_id: guideId }, extra);
        this.#prepareRequest(params);
        this.#guideCalls++;
        this.#log(logLevelEnums.DEBUG, "guides, Sending the guide " + action + " for [" + guideId + "]");
        var retry = action === "progress" || action === "close" ? { action: action, guide_id: guideId, extra: extra, device_id: this.device_id } : null;
        if (retry) {
            // kept until it is answered: the visitor may leave the page before that
            this.#storeGuideRetry(retry);
        }
        var settled = false;
        var settle = (failed, answer, keepForRetry) => {
            if (settled) {
                return;
            }
            settled = true;
            sdkClearTimeout(timer);
            if (retry && keepForRetry) {
                this.#log(logLevelEnums.DEBUG, "guides, Keeping the guide " + action + " for [" + guideId + "] to send it again before the next guide list");
                this.#guideRetriesSent = false;
            }
            else if (retry) {
                this.#guideCallTaken(retry);
            }
            callback(failed, answer, !!(retry && keepForRetry), !!keepForRetry);
            this.#guideCalls--;
            if (this.#guideCalls === 0 && this.#guideEndAfterCalls !== null) {
                var ended = this.#guideEndAfterCalls;
                this.#guideEndAfterCalls = null;
                this.#guideLeftScreen(ended);
            }
        };
        // no answer in time: a claim is not shown, a progress or close is sent again before the next guide list
        var timer = sdkSetTimeout(() => {
            this.#log(logLevelEnums.WARNING, "guides, The guide " + action + " for [" + guideId + "] got no answer in " + (GUIDE_CALL_TIMEOUT_MS / 1000) + " seconds");
            settle(true, null, true);
        }, GUIDE_CALL_TIMEOUT_MS);
        this.#sendGuideCall(action, params, (failed, answer, keepForRetry) => {
            if (settled) {
                // a late answer: the call reached the server after all
                if (retry && !failed) {
                    this.#guideCallTaken(retry);
                }
                if (late && !failed) {
                    late(answer);
                }
                return;
            }
            settle(failed, answer, keepForRetry);
        });
    };

    /**
     * Sends one guide call
     * @param {String} action - "claim", "progress" or "close"
     * @param {Object} params - the request fields
     * @param {Function} callback - gets (failed, answer, keepForRetry): keepForRetry when there was no answer or a
     *   server error (5xx), so the same call may succeed later; never after a 4xx, which will not
     */
    #sendGuideCall = (action, params, callback) => {
        this.#makeNetworkRequest("guides_" + action + ",", this.url + this.#readPath + "/guides/" + action, params, (err, sentParams, statusOrAnswer) => {
            if (err) {
                var status = Number(statusOrAnswer);
                callback(true, null, !(status >= 400 && status < 500));
                return;
            }
            var answer = null;
            try {
                answer = JSON.parse(statusOrAnswer);
            }
            catch (ex) {
                this.#log(logLevelEnums.WARNING, "guides, The guide " + action + " answer could not be parsed: " + ex);
            }
            callback(!answer, answer, false);
        }, true);
    };

    /**
     * The progress and close calls that are not answered yet, of every device ID. With storage "none" they are kept for
     * this page load
     * @returns {Array<Object>} the calls, as #storeGuideRetry gets them
     */
    #guideRetries = () => {
        var stored = this.storage === "none" ? this.#guideRetriesKept : this.#getValueFromStorage("cly_guide_retries");
        return Array.isArray(stored) ? stored : [];
    };

    /**
     * Replaces the progress and close calls that are not answered yet
     * @param {Array<Object>} retries - the calls, as #guideRetries gives them
     */
    #setGuideRetries = (retries) => {
        this.#guideRetriesKept = retries;
        if (retries.length) {
            this.#setValueInStorage("cly_guide_retries", retries);
        }
        else {
            this.#removeValueFromStorage("cly_guide_retries");
        }
    };

    /**
     * @returns {Array<Object>} the stored progress and close calls to send again, of this device ID
     */
    #storedGuideRetries = () => this.#guideRetries().filter((r) => r && typeof r.action === "string" && typeof r.guide_id === "string" && r.device_id === this.device_id);

    /**
     * Keeps a progress or close call until it is answered, to send it again before a later guide list
     * @param {Object} retry - { action, guide_id, extra, device_id, not_on?, left? }: not_on are the pages on which the
     *   call is dropped instead of sent, and left is what the Closed event needs when it is sent: { step, at } (see
     *   #guidePageHidden)
     */
    #storeGuideRetry = (retry) => {
        var stored = this.#guideRetries();
        var same = (r) => r && r.action === retry.action && r.guide_id === retry.guide_id && JSON.stringify(r.extra) === JSON.stringify(retry.extra) && r.device_id === retry.device_id;
        if (!stored.some(same)) {
            // a few calls at most: one guide shows at a time
            this.#setGuideRetries(stored.concat(retry).slice(-GUIDE_RETRIES_MAX));
        }
    };

    /**
     * Forgets a stored call that reached the server
     * @param {Object} retry - { action, guide_id, extra, device_id }
     */
    #removeGuideRetry = (retry) => {
        this.#setGuideRetries(this.#guideRetries().filter((r) => !(r && r.action === retry.action && r.guide_id === retry.guide_id && JSON.stringify(r.extra) === JSON.stringify(retry.extra) && r.device_id === retry.device_id)));
    };

    /**
     * The server answered a progress or close: it is not sent again, and a guide list that was asked for before now is not
     * used, as it may not know the call
     * @param {Object} retry - the call, as #storeGuideRetry got it
     */
    #guideCallTaken = (retry) => {
        this.#removeGuideRetry(retry);
        var fresh = this.#guideListFresh;
        if (retry.device_id === this.device_id && (fresh.deviceId !== this.device_id || fresh.after < Date.now())) {
            this.#guideListFresh = { deviceId: this.device_id, after: Date.now() };
        }
    };

    /**
     * Gives what is kept about guides (the calls to send again, the claimed runs, the Engaged events) to the new device ID
     * of the same user, after a merge
     * @param {String} oldId - the previous device ID
     * @param {String} newId - the new device ID
     */
    #moveGuideRecords = (oldId, newId) => {
        var move = (records, store) => {
            if (records.some((r) => r && r.device_id === oldId)) {
                store(records.map((r) => (r && r.device_id === oldId ? Object.assign({}, r, { device_id: newId }) : r)));
            }
        };
        move(this.#guideRetries(), this.#setGuideRetries);
        move(this.#guideRuns(), this.#storeGuideRuns);
        move(this.#storedGuideEngaged(), (engaged) => this.#setValueInStorage("cly_guide_engaged", engaged));
    };

    /**
     * Sends the stored progress and close calls again, in order, before the guide list. The server changes nothing
     * for a call it already has. Each call that gets an answer, or a 4xx, is forgotten; one that fails again stays, and
     * so do the calls that are left when the device ID changes meanwhile
     * @param {Array<Object>} retries - the stored calls of this device ID
     * @param {Function} done - called when all were sent
     */
    #sendGuideRetries = (retries, done) => {
        var next = (i) => {
            if (i >= retries.length || retries[i].device_id !== this.device_id) {
                done();
                return;
            }
            var retry = retries[i];
            this.#log(logLevelEnums.INFO, "guides, Sending the guide " + retry.action + " for [" + retry.guide_id + "] again");
            var params = Object.assign({ guide_id: retry.guide_id }, retry.extra);
            this.#prepareRequest(params);
            var finished = false;
            var finish = () => {
                if (finished) {
                    return;
                }
                finished = true;
                sdkClearTimeout(timer);
                next(i + 1);
            };
            var timer = sdkSetTimeout(finish, GUIDE_CALL_TIMEOUT_MS);
            this.#sendGuideCall(retry.action, params, (failed, answer, keepForRetry) => {
                if (!failed || !keepForRetry) {
                    this.#removeGuideRetry(retry);
                }
                finish();
            });
        };
        next(0);
    };

    /**
     * The guide left the screen, or the page has loaded: a content request skipped because of that is sent now
     */
    #contentAfterGuide = () => {
        if (!this.#contentWaitsForGuide || this.#guideOnScreen !== null || this.#guideMove !== null) {
            return;
        }
        this.#contentWaitsForGuide = false;
        this.#log(logLevelEnums.DEBUG, "guides, No guide and no loading page is in the way, asking for the content that waited");
        this.#sendContentRequest();
    };

    /**
     * The guide left the screen. What comes next (its next Step's page, or the guide list) waits until the guide's calls
     * have been answered, so that the list says where the guide stands
     * @param {Object} shown - the guide, as #guideOnScreen held it
     */
    #endGuide = (shown) => {
        if (this.#guideCalls > 0) {
            this.#guideEndAfterCalls = shown;
            return;
        }
        this.#guideLeftScreen(shown);
    };

    /**
     * The guide left the screen and its calls were answered: goes to its next Step's page, or asks for the guide list
     * @param {Object} shown - the guide, as #guideOnScreen held it
     */
    #guideLeftScreen = (shown) => {
        var move = this.#guideMove;
        if (move !== null && move.shown === shown && !move.gone) {
            this.#goToGuidePage(move);
            return;
        }
        if (shown.left) {
            this.#guides.guideLeft(shown.id);
            return;
        }
        // a guide whose frame did not show is not tried again in this page load; its run goes on
        this.#guides.guideEnded(shown.id, shown.over || shown.failed);
    };

    /**
     * The visitor moved to another page in the same page load. When that leaves the page a Step was shown on, the Step
     * leaves the screen: a guide that ends on leaving (leavePage "end") is closed, any other run goes on, and its Step
     * shows again when the visitor is back. A run nobody saw yet is not closed either. A Step without a page may show on
     * any page, so it stays
     * @param {String} fromPage - the page the visitor left
     * @param {String} toPage - the page the visitor is on
     */
    #guidePageChanged = (fromPage, toPage) => {
        var shown = this.#guideOnScreen;
        if (shown === null || shown.over || shown.shownOn === null || sameGuidePage(shown.shownOn, toPage)) {
            // over: the embed said the run ended and closes next
            return;
        }
        var unseen = this.#isGuideUnseen(shown.id);
        if (shown.endOnLeave && !unseen) {
            this.#log(logLevelEnums.INFO, "guides, The visitor left the page [" + shown.shownOn + "], closing the guide [" + shown.id + "]");
            this.#closeLeftGuide(shown);
        }
        else if (shown.step && shown.step.page) {
            this.#log(logLevelEnums.INFO, "guides, The visitor left the page [" + shown.shownOn + "], the guide [" + shown.id + "] shows its Step again when they are back");
            shown.left = true;
        }
        else {
            shown.shownOn = toPage;
            return;
        }
        this.#closeContentFrame();
    };

    /**
     * The visitor left the page of a guide that ends on leaving: records Closed and closes the run on the server
     * @param {Object} shown - the guide, as #guideOnScreen held it
     */
    #closeLeftGuide = (shown) => {
        shown.over = true;
        this.#recordGuideLeft(shown.id, shown.stepNumber);
        this.#guideCall("close", shown.id, { reason: "left page" }, () => {});
    };

    /**
     * Records the Closed event of a guide whose page the visitor left, in the way the embed's events are recorded
     * @param {String} guideId - the guide
     * @param {Number} step - the number of the Step that was on the screen, from 1
     * @param {Number} [leftAt] - when the visitor left, in ms, for a page that is gone; absent for the current page
     */
    #recordGuideLeft = (guideId, step, leftAt) => {
        this.#forgetGuideEngaged(guideId);
        this.#add_cly_events({
            key: internalEventKeyEnums.GUIDE_CLOSED,
            count: 1,
            segmentation: this.#withGlobalContentSegmentation({ guide_id: guideId, step: step, reason: "left page" })
        }, undefined, leftAt, leftAt !== undefined);
    };

    /**
     * Looks at an event of the embed before it is forwarded. Keeps the number of the Step on the screen, and that the run
     * ended. The embed records Engaged once per Step, but only knows what happened since it was loaded: after a reload,
     * or when the visitor is back on the page, the same Step would count again. It records Started only for a guide the
     * list gave as new. When the first try to show the run failed (its claim got no answer, the visitor left, the frame
     * was blocked), the list gives it as in progress: Started is then recorded here, with the first event of the embed
     * @param {Object} event - the event the embed sent
     * @returns {Boolean} true when the run of the guide on the screen has this event already, so it is not recorded
     */
    #isGuideEventRepeated = (event) => {
        var shown = this.#guideOnScreen;
        var segmentation = event && event.segmentation;
        if (shown === null || !segmentation || segmentation.guide_id !== shown.id) {
            return false;
        }
        if (typeof segmentation.step === "number") {
            shown.stepNumber = segmentation.step;
        }
        if (event.key === internalEventKeyEnums.GUIDE_STARTED) {
            if (this.#guideRuns().some((r) => r.id === shown.claim && r.started)) {
                this.#log(logLevelEnums.DEBUG, "guides, Started is recorded already for the guide [" + shown.id + "]");
                return true;
            }
            this.#guideRunStarted(shown.id);
            return false;
        }
        if (this.#isGuideUnseen(shown.id)) {
            this.#log(logLevelEnums.INFO, "guides, The run of the guide [" + shown.id + "] shows for the first time, recording Started");
            this.#guideRunStarted(shown.id);
            this.#add_cly_events({ key: internalEventKeyEnums.GUIDE_STARTED, count: 1, segmentation: this.#withGlobalContentSegmentation({ guide_id: shown.id }) });
        }
        if (event.key === internalEventKeyEnums.GUIDE_COMPLETED || event.key === internalEventKeyEnums.GUIDE_CLOSED) {
            shown.over = true;
            this.#forgetGuideEngaged(shown.id);
        }
        else if (event.key === internalEventKeyEnums.GUIDE_ENGAGED) {
            var engaged = this.#storedGuideEngaged();
            var mine = engaged.filter((e) => e.guide_id === shown.id && e.device_id === this.device_id)[0];
            if (!mine) {
                mine = { guide_id: shown.id, device_id: this.device_id, steps: [] };
                engaged.push(mine);
            }
            if (mine.steps.indexOf(segmentation.step) !== -1) {
                this.#log(logLevelEnums.DEBUG, "guides, Engaged is recorded already for Step [" + segmentation.step + "] of the guide [" + shown.id + "]");
                return true;
            }
            mine.steps.push(segmentation.step);
            this.#setValueInStorage("cly_guide_engaged", engaged.slice(-GUIDE_RETRIES_MAX));
        }
        return false;
    };

    /**
     * The runs this browser claimed, so that Started is recorded once for each run the visitor sees: { guide_id,
     * device_id, id, at, sure, started }. at is when the claim was sent (ms), sure is false until it is known that the
     * server has the claim, and started is true once Started is recorded. The tabs of the browser share them
     * @returns {Array<Object>} the runs
     */
    #guideRuns = () => {
        var stored = this.#getValueFromStorage("cly_guide_runs");
        return (Array.isArray(stored) ? stored : this.#guideRunsKept).filter((r) => r && typeof r.guide_id === "string");
    };

    /**
     * @param {Array<Object>} runs - the runs to keep, as #guideRuns gives them
     */
    #storeGuideRuns = (runs) => {
        this.#guideRunsKept = runs.slice(-GUIDE_RETRIES_MAX);
        this.#setValueInStorage("cly_guide_runs", this.#guideRunsKept);
    };

    /**
     * @param {Object} run - a run, as #guideRuns gives it
     * @param {String} guideId - the guide
     * @returns {Boolean} true when it is a run of the guide by the current user
     */
    #isRunOfGuide = (run, guideId) => run.guide_id === guideId && run.device_id === this.device_id;

    /**
     * A claim is about to be sent: keeps its run, in place of the earlier runs of the guide. The run of another tab that
     * claims the guide at the same time stays
     * @param {String} guideId - the guide
     * @returns {String} the ID of the claim
     */
    #addGuideRun = (guideId) => {
        var now = Date.now();
        var run = { guide_id: guideId, device_id: this.device_id, id: generateUUID(), at: now, sure: false, started: false };
        this.#storeGuideRuns(this.#guideRuns().filter((r) => !this.#isRunOfGuide(r, guideId) || (!r.started && now - r.at < 2 * GUIDE_CALL_TIMEOUT_MS)).concat(run));
        return run.id;
    };

    /**
     * The server answered a claim, in time or late
     * @param {String} guideId - the guide
     * @param {String} claimId - the ID of the claim
     * @param {Boolean} claimed - whether the claim started a run
     */
    #guideClaimAnswered = (guideId, claimId, claimed) => {
        var runs = this.#guideRuns();
        if (!claimed) {
            this.#storeGuideRuns(runs.filter((r) => r.id !== claimId));
            return;
        }
        runs.filter((r) => r.id === claimId).forEach((r) => {
            r.sure = true;
        });
        this.#storeGuideRuns(runs);
    };

    /**
     * A new guide list tells what became of the claims without an answer. A guide in progress has the claim, unless that
     * was sent long ago: the run may then be one of another device, which recorded its own Started. A guide that is still
     * new has no run, so an earlier claim did not arrive or its run is over
     * @param {Array<Object>} guides - the guide list
     */
    #checkGuideRuns = (guides) => {
        var now = Date.now();
        var changed = false;
        var left = this.#guideRuns().filter((r) => {
            var guide = r.started ? null : guides.filter((g) => g && this.#isRunOfGuide(r, g.id))[0];
            if (!guide) {
                return true;
            }
            var keep = guide.status === "in-progress" ? r.sure || now - r.at < GUIDE_CLAIM_UNSURE_MS : now - r.at < 2 * GUIDE_CALL_TIMEOUT_MS;
            if (keep && guide.status === "in-progress" && !r.sure) {
                r.sure = true;
                changed = true;
            }
            changed = changed || !keep;
            return keep;
        });
        if (changed) {
            this.#storeGuideRuns(left);
        }
    };

    /**
     * @param {String} guideId - the guide
     * @returns {Boolean} true when this browser claimed the guide's run and the visitor has not seen it yet
     */
    #isGuideUnseen = (guideId) => this.#guideRuns().some((r) => this.#isRunOfGuide(r, guideId) && r.sure && !r.started);

    /**
     * Started is recorded for the guide's run: no tab records it again
     * @param {String} guideId - the guide
     */
    #guideRunStarted = (guideId) => {
        var runs = this.#guideRuns();
        runs.filter((r) => this.#isRunOfGuide(r, guideId)).forEach((r) => {
            r.started = true;
        });
        this.#storeGuideRuns(runs);
    };

    /**
     * @returns {Array<Object>} the Steps with a recorded Engaged event, by run in progress: { guide_id, device_id, steps }
     */
    #storedGuideEngaged = () => {
        var stored = this.#getValueFromStorage("cly_guide_engaged");
        return Array.isArray(stored) ? stored.filter((e) => e && Array.isArray(e.steps)) : [];
    };

    /**
     * Forgets the Engaged events of a guide's run: it ended, or a new one started
     * @param {String} guideId - the guide
     */
    #forgetGuideEngaged = (guideId) => {
        var stored = this.#storedGuideEngaged();
        var left = stored.filter((e) => e.guide_id !== guideId || e.device_id !== this.device_id);
        if (left.length === stored.length) {
            return;
        }
        if (left.length) {
            this.#setValueInStorage("cly_guide_engaged", left);
        }
        else {
            this.#removeValueFromStorage("cly_guide_engaged");
        }
    };

    /**
     * Whether the guide list gives a Step the visitor is done with: the progress or the close that says so is still kept,
     * as the server did not take it yet. Showing the Step again would record its events again
     * @param {Object} guide - a run in progress, as the guide list gives it
     * @returns {Boolean} true when the list is behind
     */
    #isGuideListBehind = (guide) => this.#storedGuideRetries().some((r) => r.guide_id === guide.id && !r.not_on
        && (r.action === "close" || !!(guide.step && r.extra && r.extra.step === guide.step.id)));

    /**
     * The page goes away (a link, a reload, a closed tab) while a guide that ends on leaving shows a Step. Which of
     * these it is can not be told here, and a reload must not close the guide. So the close is kept: the next page of
     * the site records the Closed event and sends the close before its guide list, and drops both when it is the Step's
     * page again
     */
    #guidePageHidden = () => {
        var move = this.#guideMove;
        var shown = this.#guideOnScreen || (move !== null && !move.gone ? move.shown : null);
        if (shown === null || !shown.endOnLeave || shown.over || shown.shownOn === null || this.#isGuideUnseen(shown.id)) {
            return;
        }
        var kept = { action: "close", guide_id: shown.id, extra: { reason: "left page" }, device_id: this.device_id, not_on: [shown.shownOn], left: { step: shown.stepNumber, at: getMsTimestamp() } };
        if (move !== null && move.shown === shown) {
            kept.not_on.push(move.page);
        }
        this.#storeGuideRetry(kept);
        if (!this.#isGuideRetryStored(kept)) {
            return;
        }
        var onShow = (event) => {
            remove_event_listener(window, "pageshow", onShow);
            if (event.persisted && this.#guideOnScreen === shown) {
                this.#guidePageRestored(shown, kept);
            }
        };
        add_event_listener(window, "pageshow", onShow);
    };

    /**
     * The browser's back or forward button brought this page back as it was, with the guide still on the screen: the
     * visitor is on the Step's page again, unless another page closed the guide meanwhile
     * @param {Object} shown - the guide
     * @param {Object} kept - the close kept when the page went away
     */
    #guidePageRestored = (shown, kept) => {
        if (this.#storedGuideRetries().some((r) => r.guide_id === shown.id && r.not_on)) {
            this.#removeGuideRetry(kept);
            return;
        }
        this.#log(logLevelEnums.INFO, "guides, The guide [" + shown.id + "] was closed when the visitor left this page");
        shown.over = true;
        this.#closeContentFrame();
    };

    /**
     * @param {Object} retry - { action, guide_id, extra, device_id }
     * @returns {Boolean} true when the call is kept
     */
    #isGuideRetryStored = (retry) => this.#storedGuideRetries().some((r) => r.action === retry.action && r.guide_id === retry.guide_id && JSON.stringify(r.extra) === JSON.stringify(retry.extra));

    remoteConfig = {
        /**
         * Removes the user from the A/B tests of the given keys, or from every A/B test without keys or with an empty
         * list. Keys that are not non-empty strings are left out with a warning; when keys are given but none is valid,
         * for example a string instead of a list, the call is ignored with a warning, so that the user does not leave
         * every test by mistake. The request goes through the request queue. Needs the remote-config consent; omitted
         * while the device ID is temporary
         * @param {Array<string>=} keys - the remote config keys of the tests to leave
         */
        exitABTestsForKeys: (keys) => {
            this.#log(logLevelEnums.INFO, "remoteConfig.exitABTestsForKeys, Leaving the A/B tests of the keys:[" + keys + "]");
            if (!this.#mayWork(featureEnums.REMOTE_CONFIG)) {
                this.#log(logLevelEnums.WARNING, "remoteConfig.exitABTestsForKeys, The remote-config consent is not given");
                return;
            }
            if (this.#serverCallsOmitted()) {
                this.#log(logLevelEnums.WARNING, "remoteConfig.exitABTestsForKeys, The device ID is temporary or the SDK is in offline mode, the call is omitted");
                return;
            }
            var validKeys = [];
            if (keys !== null && typeof keys !== "undefined") {
                var givenKeys = Array.isArray(keys) ? keys : [keys];
                validKeys = Array.isArray(keys) ? keys.filter((key) => typeof key === "string" && key.length > 0) : [];
                if (validKeys.length < givenKeys.length) {
                    this.#log(logLevelEnums.WARNING, "remoteConfig.exitABTestsForKeys, The keys must be a list of non-empty strings, leaving out the others");
                    this.#HealthCheck.recordLogCode("w700");
                }
                if (givenKeys.length && !validKeys.length) {
                    this.#log(logLevelEnums.WARNING, "remoteConfig.exitABTestsForKeys, No valid key is given, the call is ignored");
                    return;
                }
            }
            var request = { method: "ab_opt_out" };
            if (validKeys.length) {
                request.keys = JSON.stringify(validKeys);
            }
            this.#toRequestQueue(request);
        },
        /**
         * Adds a callback that runs after every remote config download, with the result ("Success", "NetworkIssue" or
         * "Error"), the error message or null, whether the download replaced all values, and the values the download
         * returned, each as { value, isCurrentUsersData }
         * @param {Function} callback - called with (requestResult, error, fullValueUpdate, downloadedValues)
         */
        registerDownloadCallback: (callback) => {
            if (typeof callback !== "function") {
                this.#log(logLevelEnums.WARNING, "remoteConfig.registerDownloadCallback, The callback must be a function");
                this.#HealthCheck.recordLogCode("w700");
                return;
            }
            if (this.#rcDownloadCallbacks.indexOf(callback) === -1) {
                this.#rcDownloadCallbacks.push(callback);
            }
        },
        /**
         * Removes a callback added with registerDownloadCallback
         * @param {Function} callback - the callback to remove
         */
        removeDownloadCallback: (callback) => {
            var index = this.#rcDownloadCallbacks.indexOf(callback);
            if (index !== -1) {
                this.#rcDownloadCallbacks.splice(index, 1);
            }
        },
        /**
         * Deletes all stored remote config values
         */
        clearAll: () => {
            this.#log(logLevelEnums.INFO, "remoteConfig.clearAll, Deleting the stored remote config values");
            this.#remoteConfigs = {};
            this.#storeIfInitApp("cly_remote_configs", this.#remoteConfigs);
        },
        /**
         * Downloads the variants of all running A/B tests, which replace the stored ones. Sent right away, not through the
         * request queue
         * @param {Function=} callback - called with ("Success" | "NetworkIssue" | "Error", error message or null)
         */
        testingDownloadVariantInformation: (callback) => {
            this.#abTestingRequest("ab_fetch_variants", null, callback, (answer) => {
                if (!answer || typeof answer !== "object" || Array.isArray(answer)) {
                    return false;
                }
                var variants = {};
                for (var key in answer) {
                    if (Array.isArray(answer[key])) {
                        variants[key] = answer[key].map((variant) => variant && variant.name).filter((name) => typeof name === "string");
                    }
                }
                this.#abVariants = variants;
                return true;
            });
        },
        /**
         * Downloads information about all running A/B tests, including the user's variant in each, which replaces the
         * stored information. Sent right away, not through the request queue
         * @param {Function=} callback - called with ("Success" | "NetworkIssue" | "Error", error message or null)
         */
        testingDownloadExperimentInformation: (callback) => {
            this.#abTestingRequest("ab_fetch_experiments", null, callback, (answer) => {
                if (!Array.isArray(answer)) {
                    return false;
                }
                var experiments = {};
                answer.forEach((experiment) => {
                    if (experiment && typeof experiment.id === "string") {
                        experiments[experiment.id] = {
                            experimentID: experiment.id,
                            experimentName: experiment.name,
                            experimentDescription: experiment.description,
                            currentVariant: typeof experiment.currentVariant === "string" ? experiment.currentVariant : null,
                            variants: experiment.variants && typeof experiment.variants === "object" ? experiment.variants : {}
                        };
                    }
                });
                this.#abExperiments = experiments;
                return true;
            });
        },
        /**
         * Puts the user into a variant of the A/B test of a key, for testing. Sent right away to /i. On success the stored
         * remote config values no longer match the variant, so they are deleted, and downloaded again when the
         * remote_config init option downloads them by itself
         * @param {string} key - the remote config key of the test
         * @param {string} variant - the variant name
         * @param {Function=} callback - called with ("Success" | "NetworkIssue" | "Error", error message or null)
         */
        testingEnrollIntoVariant: (key, variant, callback) => {
            if (typeof key !== "string" || !key || typeof variant !== "string" || !variant) {
                this.#log(logLevelEnums.WARNING, "remoteConfig.testingEnrollIntoVariant, The key and the variant must be non-empty strings");
                this.#HealthCheck.recordLogCode("w700");
                if (typeof callback === "function") {
                    callback("Error", "The key and the variant must be non-empty strings");
                }
                return;
            }
            this.#abTestingRequest("ab_enroll_variant", { key: key, variant: variant }, callback, (answer) => {
                if (!answer || answer.result !== "Success") {
                    return false;
                }
                this.#remoteConfigs = {};
                this.#storeIfInitApp("cly_remote_configs", this.#remoteConfigs);
                if (this.remote_config) {
                    this.fetch_remote_config(this.remote_config);
                }
                return true;
            }, true);
        },
        /**
         * The downloaded variants
         * @returns {Object} the variant names by remote config key
         */
        testingGetAllVariants: () => {
            return JSON.parse(JSON.stringify(this.#abVariants));
        },
        /**
         * The downloaded variants of one remote config key
         * @param {string} key - the remote config key
         * @returns {Array<string>|null} the variant names, or null when none were downloaded for the key
         */
        testingGetVariantsForKey: (key) => {
            return Object.prototype.hasOwnProperty.call(this.#abVariants, key) ? this.#abVariants[key].slice() : null;
        },
        /**
         * The downloaded experiment information
         * @returns {Object} the experiments by experiment ID
         */
        testingGetAllExperimentInfo: () => {
            return JSON.parse(JSON.stringify(this.#abExperiments));
        }
    };

    /**
     * Keep the segmentation recorded with every content and feedback widget event, in place of the one kept before.
     * Values other than strings, numbers, booleans and lists of those are left out, as are the keys the server and
     * the widget and content pages read on these events, and what is kept is held to the SDK's limits.
     * @param {?Object} segmentation - the segmentation; null or an empty object clears it
     * @param {string} caller - name of the calling method, for the log
     */
    #setGlobalContentSegmentation = (segmentation, caller) => {
        if (segmentation === null || segmentation === undefined || (typeof segmentation === "object" && !Array.isArray(segmentation) && !Object.keys(segmentation).length)) {
            this.#globalContentSegmentation = {};
            this.#log(logLevelEnums.DEBUG, caller + ", Cleared the global content segmentation");
            return;
        }
        if (typeof segmentation !== "object" || Array.isArray(segmentation)) {
            this.#globalContentSegmentation = {};
            this.#log(logLevelEnums.WARNING, caller + ", The global content segmentation must be an object, cleared it instead");
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        var isValue = (value) => typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && isFinite(value));
        var isReserved = (key) => contentReservedSegmentationKeys.indexOf(key) !== -1 || key.indexOf(contentReservedSegmentationPrefix) === 0;
        var kept = {};
        var reserved = [];
        var unsupported = [];
        Object.keys(segmentation).forEach((key) => {
            var value = segmentation[key];
            // a key over the key length limit is sent cut, which can make it one the server reads
            if (isReserved(key) || isReserved(key.slice(0, this.#SCLimitKeyLength))) {
                reserved.push(key);
            }
            else if (isValue(value)) {
                kept[key] = value;
            }
            else if (Array.isArray(value)) {
                var items = value.filter(isValue);
                if (items.length < value.length) {
                    unsupported.push(key + " (some items)");
                }
                kept[key] = items.map((item) => truncateSingleValue(item, this.#SCLimitValueSize, caller, this.#log, "w202"));
            }
            else {
                unsupported.push(key);
            }
        });
        if (reserved.length) {
            this.#log(logLevelEnums.WARNING, caller + ", Left out keys the server and the widget and content pages read on these events: [" + reserved.join(", ") + "]");
            this.#HealthCheck.recordLogCode("w700");
        }
        if (unsupported.length) {
            this.#log(logLevelEnums.WARNING, caller + ", Left out values that are not a string, number, boolean or a list of those: [" + unsupported.join(", ") + "]");
            this.#HealthCheck.recordLogCode("w206");
        }
        this.#globalContentSegmentation = truncateObject(kept, this.#SCLimitKeyLength, this.#SCLimitValueSize, this.#SCLimitSegmentationValues, caller, this.#log);
        this.#log(logLevelEnums.DEBUG, caller + ", Global content segmentation set: [" + JSON.stringify(this.#globalContentSegmentation) + "]");
    };

    /**
     * A segmentation with the global content segmentation added after its own keys, which win, so the SDK's
     * segmentation limit drops global keys first.
     * @param {?Object} segmentation - the event's own segmentation
     * @returns {Object} the merged segmentation
     */
    #withGlobalContentSegmentation = (segmentation) => {
        var merged = {};
        if (segmentation && typeof segmentation === "object" && !Array.isArray(segmentation)) {
            Object.keys(segmentation).forEach((key) => {
                merged[key] = segmentation[key];
            });
        }
        Object.keys(this.#globalContentSegmentation).forEach((key) => {
            if (!Object.prototype.hasOwnProperty.call(merged, key)) {
                merged[key] = this.#globalContentSegmentation[key];
            }
        });
        return merged;
    };

    /**
     * Keep the theme content and feedback widgets are told to show: "dark" or "light", false to tell them none, or
     * null to tell them the page's own.
     * @param {?(string|boolean)} theme - the theme
     * @param {string} caller - name of the calling method, for the log
     */
    #setContentTheme = (theme, caller) => {
        if (theme === null || theme === undefined) {
            this.#contentTheme = null;
            this.#log(logLevelEnums.DEBUG, caller + ", Content and feedback widgets follow the page's theme");
            return;
        }
        if (theme !== "dark" && theme !== "light" && theme !== false) {
            this.#log(logLevelEnums.WARNING, caller + ", Unknown theme: [" + theme + "], expected \"dark\", \"light\", false or null; keeping " + (this.#contentTheme === null ? "the page's theme" : "[" + this.#contentTheme + "]"));
            this.#HealthCheck.recordLogCode("w700");
            return;
        }
        this.#contentTheme = theme;
        this.#log(logLevelEnums.DEBUG, caller + (theme === false ? ", Content and feedback widgets are told no theme" : ", Content and feedback widgets are shown in the [" + theme + "] theme"));
    };

    /**
     * The theme content and feedback widgets are told to show, as their th parameter: the theme set for them, else
     * the color-scheme the page declares, in its CSS or else in its color-scheme meta tag, when it names only one,
     * else the browser's setting; none when it is turned off.
     * @returns {?string} "d" or "l", or null when no theme is known or it is turned off
     */
    #currentContentTheme = () => {
        if (this.#contentTheme === false) {
            return null;
        }
        if (this.#contentTheme) {
            return this.#contentTheme === "dark" ? "d" : "l";
        }
        try {
            var schemes = (value) => (value || "").split(/[\s,]+/).filter((scheme) => scheme === "dark" || scheme === "light");
            var declared = schemes(window.getComputedStyle(document.documentElement).colorScheme);
            if (!declared.length) {
                // the meta tag sets the color-scheme of a page whose CSS sets none, but does not show in the computed style
                var meta = document.querySelector("meta[name='color-scheme']");
                declared = schemes(meta && meta.getAttribute("content"));
            }
            if (declared.length === 1) {
                return declared[0] === "dark" ? "d" : "l";
            }
            if (typeof window.matchMedia === "function") {
                if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
                    return "d";
                }
                if (window.matchMedia("(prefers-color-scheme: light)").matches) {
                    return "l";
                }
            }
        }
        catch (e) {
            this.#log(logLevelEnums.DEBUG, "currentContentTheme, Could not read the page's theme: " + e);
        }
        return null;
    };

    /**
     * A content or widget page URL with the current theme added to its query, before any fragment.
     * @param {string} url - the page URL
     * @returns {string} the URL with th=d or th=l, unchanged when no theme is known
     */
    #withContentTheme = (url) => {
        var theme = this.#currentContentTheme();
        if (!theme || typeof url !== "string") {
            return url;
        }
        var hashAt = url.indexOf("#");
        var page = hashAt === -1 ? url : url.slice(0, hashAt);
        var hash = hashAt === -1 ? "" : url.slice(hashAt);
        return page + (page.indexOf("?") === -1 ? "?" : "&") + "th=" + theme + hash;
    };

    /**
     * Internal method to enter content zone
     * Initializes content zone tracking and content requests
     * @private
     * @param {boolean} [forced] - Whether to force enter even if already in content zone
     * @param {function} [filter_callback] - Optional callback to filter content
     */
    #enterContentZoneInternal = (forced, filter_callback) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "content.enterContentZone, window object is not available. Not entering content zone.");
            return;
        };
        if (this.#inContentZone && !forced) {
            this.#log(logLevelEnums.DEBUG, "content.enterContentZone, Already in content zone");
            return;
        }
        if (filter_callback && typeof filter_callback == "function") {
            this.#log(logLevelEnums.DEBUG, "content.enterContentZone, Content filter callback is provided");
            this.#contentFilterCallback = filter_callback;
        }
        this.#contentZoneWanted = true;
        this.#contentZoneExited = false;
        if (!this.#mayWork(featureEnums.CONTENT)) {
            this.#log(logLevelEnums.DEBUG, "content.enterContentZone, Content consent is not given, the zone is entered once it is");
            return;
        }
        if (this.ignore_visitor) {
            this.#log(logLevelEnums.DEBUG, "content.enterContentZone, This visitor is not tracked, the zone is entered once they opt in");
            return;
        }

        if (!this.#initTimestamp || (getMsTimestamp() - this.#initTimestamp) < 4000 ) {
            // settimeout
            this.#log(logLevelEnums.DEBUG, "content.enterContentZone, Not enough time passed since initialization");
            sdkClearTimeout(this.#contentZoneEntryTimer);
            this.#contentZoneEntryTimer = sdkSetTimeout(() => {
                this.#contentZoneEntryTimer = null;
                this.#enterContentZoneInternal();
            }, 4001);
            return;
        }
        this.#log(logLevelEnums.INFO, "content.enterContentZone, Entering content zone");
        this.#inContentZone = true;
        if (!forced) {
            this.#sendContentRequest();
        }
        sdkClearInterval(this.#contentZoneTimer);
        this.#contentZoneTimer = sdkSetInterval(() => {
            this.#sendContentRequest();
        }, this.#SCIntervalContent);
    };

    /**
     * Internal method to refresh content zone
     * Triggers a content refresh request while in content zone
     * @private
     */
    #refreshContentZoneInternal = () => {
        if (!this.#SCEnableRefreshContentZone) {
            this.#log(logLevelEnums.DEBUG, "content.refreshContentZone, Refresh content zone is disabled");
            return;
        }
        if (isBrowser && this.#openContentFrame() !== null) {
            this.#log(logLevelEnums.DEBUG, "content.refreshContentZone, Content is already being displayed, so the call is ignored");
            return;
        }
        this.#log(logLevelEnums.INFO, "content.refreshContentZone, Refreshing content zone");
        this.#exitContentZoneInternal();
        this.#processAsyncQueue();
        this.#sendEventsForced();
        this.#contentZoneEntryTimer = sdkSetTimeout(() => {
            this.#contentZoneEntryTimer = null;
            this.#enterContentZoneInternal();
        }, 1000);
    };

    /**
     * Internal method to exit content zone
     * Stops content zone tracking and cleans up timers
     * @private
     */
    #exitContentZoneInternal = () => {
        if (this.#contentZoneEntryTimer) {
            sdkClearTimeout(this.#contentZoneEntryTimer);
            this.#contentZoneEntryTimer = null;
        }
        if (!this.#inContentZone) {
            this.#log(logLevelEnums.DEBUG, "content.exitContentZone, Not in content zone");
            return;
        }
        this.#log(logLevelEnums.INFO, "content.exitContentZone, Exiting content zone");
        this.#inContentZone = false;
        if (this.#contentZoneTimer) {
            sdkClearInterval(this.#contentZoneTimer);
            this.#log(logLevelEnums.DEBUG, "content.exitContentZone, content zone exited");
        }
    };

    #prepareContentRequest = () => {
        this.#log(logLevelEnums.DEBUG, "prepareContentRequest, forming content request");
        var params = Object.assign({ method: "queue", dt: userAgentDeviceDetection() }, this.#contentDisplayParams());

        this.#prepareRequest(params);
        return params;
    };

    /**
     * What the server needs to place content on this screen: that the page shows it in an iframe, the page's origin, and,
     * when the browser gives them, the language and the screen size in both orientations
     * @returns {Object} the parameters
     */
    #contentDisplayParams = () => {
        var params = { cly_ws: 1, cly_origin: window.location.origin };
        const resInfo = this.#getResolution(true);
        if (resInfo) {
            const lWidthPHeight = Math.max(resInfo.width, resInfo.height);
            const lHeightPWidth = Math.min(resInfo.width, resInfo.height);
            params.resolution = JSON.stringify({ l: { w: lWidthPHeight, h: lHeightPWidth }, p: { w: lHeightPWidth, h: lWidthPHeight } });
        }
        const local = navigator.language || navigator.browserLanguage || navigator.systemLanguage || navigator.userLanguage;
        if (local) {
            params.la = local.split('-')[0];
        }
        return params;
    };

    /**
     * @returns {Number} how long the content request on its way may still take, in ms, or 0 when there is none
     */
    #contentRequestTimeLeft = () => {
        if (this.#contentRequest === null) {
            return 0;
        }
        return Math.max(0, this.#requestTimeoutDuration + 1000 - Math.abs(Date.now() - this.#contentRequest.at));
    };

    #sendContentRequest = (callback) => {
        this.#log(logLevelEnums.DEBUG, "sendContentRequest, sending content request");
        var finalizeContentRequest = (success) => {
            if (typeof callback === "function") {
                callback(success);
            }
        };
        if (!this.#mayWork(featureEnums.CONTENT)) {
            finalizeContentRequest(false);
            return;
        }
        if (this.ignore_visitor) {
            this.#log(logLevelEnums.DEBUG, "sendContentRequest, This visitor is not tracked, no content request");
            finalizeContentRequest(false);
            return;
        }
        if (this.#contentZoneExited) {
            this.#log(logLevelEnums.DEBUG, "sendContentRequest, The content zone was exited, no content until it is entered again");
            finalizeContentRequest(false);
            return;
        }
        if (this.#agentBlocked()) {
            this.#log(logLevelEnums.DEBUG, "sendContentRequest, Visits with agent evidence are ignored, no content request");
            finalizeContentRequest(false);
            return;
        }
        if (this.#serverCallsOmitted()) {
            this.#log(logLevelEnums.DEBUG, "sendContentRequest, The device ID is temporary or the SDK is in offline mode, no content until it ends");
            finalizeContentRequest(false);
            return;
        }
        if (this.#isContentFrameBlocked()) {
            // no request at all: an item the page can not show would be marked delivered
            this.#log(logLevelEnums.DEBUG, "sendContentRequest, The page's content security policy blocks the content frame, asking for no content");
            finalizeContentRequest(false);
            return;
        }
        if (this.#isPageBusy()) {
            this.#log(logLevelEnums.DEBUG, "sendContentRequest, The page is loading, content that opens now would go out with the old page");
            this.#contentWaitsForGuide = true;
            this.#oncePageLoaded(() => this.#contentAfterGuide());
            finalizeContentRequest(false);
            return;
        }
        // a guide that waits gets its turn before more content is asked for
        this.#guides.retry();
        if (this.#guideOnScreen !== null || this.#guideMove !== null || this.#guides.isWaiting()) {
            // no request at all: the server marks an item delivered once it answers
            this.#log(logLevelEnums.DEBUG, "sendContentRequest, A guide " + (this.#guides.isWaiting() ? "waits to show" : "is on the screen") + ", content waits until it ends");
            this.#contentWaitsForGuide = true;
            finalizeContentRequest(false);
            return;
        }
        // only one content shows at a time, and the server marks an item delivered once it answers
        if (this.#openContentFrame() !== null) {
            this.#log(logLevelEnums.DEBUG, "sendContentRequest, Content is on the screen, no content request until it closes");
            finalizeContentRequest(false);
            return;
        }
        if (this.#contentRequestTimeLeft() > 0) {
            this.#log(logLevelEnums.DEBUG, "sendContentRequest, A content request is on its way, asking again if it brings nothing");
            this.#contentRequest.again = true;
            finalizeContentRequest(false);
            return;
        }
        var params = this.#prepareContentRequest();
        var request = this.#contentRequest = { at: Date.now(), again: false };
        var whenAnswered = finalizeContentRequest;
        finalizeContentRequest = (success) => {
            whenAnswered(success);
            if (!success) {
                // a guide that waited for this request can show now
                this.#guides.retry();
            }
            if (!success && request.again) {
                this.#sendContentRequest();
            }
        };
        this.#makeNetworkRequest("sendContentRequest,", this.url + this.#contentEndPoint, params, (e, param, resp) => {
            if (this.#contentRequest !== request) {
                this.#log(logLevelEnums.DEBUG, "sendContentRequest, Ignoring the content of a user who left");
                whenAnswered(false);
                return;
            }
            this.#contentRequest = null;
            if (e) {
                finalizeContentRequest(false);
                return;
            }
            if (!resp) {
                this.#log(logLevelEnums.VERBOSE, "sendContentRequest, no content to display");
                finalizeContentRequest(false);
                return;
            }
            try {
                var response = JSON.parse(resp);
            } catch (error) {
                // verbose log
                this.#log(logLevelEnums.VERBOSE, "sendContentRequest, No content to display or an error while parsing content: " + error);
                finalizeContentRequest(false);
                return;
            }

            if (!response.html || !response.geo) {
                this.#log(logLevelEnums.VERBOSE, "sendContentRequest, no html content or orientation to display");
                finalizeContentRequest(false);
                return;
            }

            // Build query params
            const queryParams = {};
            const qIndex = response.html.indexOf("?");
            if (qIndex !== -1) {
                const search = response.html.slice(qIndex + 1);
                new URLSearchParams(search).forEach((v, k) => {
                    queryParams[k] = v;
                });
            }

            // Filter check
            if (this.#contentFilterCallback && this.#contentFilterCallback(queryParams) === false) {
                this.#log(logLevelEnums.VERBOSE, "sendContentRequest, Content was filtered out by the content filter");
                finalizeContentRequest(false);
                return;
            }

            // the visitor can opt out, consent be removed, or the zone exited, while the request is on its way
            if (this.ignore_visitor) {
                this.#log(logLevelEnums.DEBUG, "sendContentRequest, The visitor opted out, not showing the content");
                finalizeContentRequest(false);
                return;
            }
            if (!this.#mayWork(featureEnums.CONTENT)) {
                this.#log(logLevelEnums.DEBUG, "sendContentRequest, Content consent was removed, not showing the content");
                finalizeContentRequest(false);
                return;
            }
            if (this.#contentZoneExited) {
                this.#log(logLevelEnums.DEBUG, "sendContentRequest, The content zone was exited, not showing the content");
                finalizeContentRequest(false);
                return;
            }
            this.#showContentFrame(response);
            finalizeContentRequest(true);
        }, true);
    };

    /**
     * Shows content or a guide's embed in the content frame and listens to its messages and to window size changes.
     * The content zone asks for no more content while the frame is open
     * @param {Object} response - { html, geo, ... } as /o/sdk/content gives it
     */
    #showContentFrame = (response) => {
        this.#displayContent(response);
        sdkClearInterval(this.#contentZoneTimer); // prevent multiple content requests while one is on
        this.#removeContentListeners();
        this.#contentMessageListener = (event) => {
            this.#interpretContentMessage(event);
        };
        add_event_listener(window, 'message', this.#contentMessageListener);
        let resizeTimeout;
        this.#contentResizeListener = () => {
            sdkClearTimeout(resizeTimeout);
            resizeTimeout = sdkSetTimeout(() => {
                const width = window.innerWidth;
                const height = window.innerHeight;
                const iframe = this.#openContentFrame();
                if (!iframe) {
                    return;
                }
                iframe.contentWindow.postMessage(
                    { type: 'resize', width: width, height: height },
                    '*'
                );
            }, 200);
        };
        add_event_listener(window, 'resize', this.#contentResizeListener);
    };

    #displayContent = (response) => {
        try {
            //   1. rebase html onto dev provided url so the content page loads from the right path
            //   2. pass the SDK path prefix as provided_url
            var contentUrl = response.html;
            if (typeof contentUrl === "string") {
                var parts = parseUrlParts(contentUrl);
                var base = parts.origin + parts.pathname;
                if (this.url && contentUrl.indexOf(this.url) !== 0) {
                    base = stripTrailingSlash(this.url) + parts.pathname;
                }
                var search = parts.search;
                var providedPath = this.url ? stripTrailingSlash(parseUrlParts(this.url).pathname) : "";
                if (providedPath) {
                    // insert into the query (before any #hash); server ignores values with ':' or '//'
                    search += (search ? "&" : "?") + "provided_url=" + encodeURIComponent(providedPath);
                }
                contentUrl = this.#withContentTheme(base + search + parts.hash);
                this.#log(logLevelEnums.DEBUG, "displayContent, Content iframe URL:[" + contentUrl + "]");
            }
            var iframe = document.createElement("iframe");
            iframe.id = this.#contentIframeID;
            // always https in the future
            // response.html = response.html.replace(/http:\/\//g, "https://");
            iframe.src = contentUrl;
            // the server places the content on the screen, so it stays there when the page is scrolled
            iframe.style.position = "fixed";
            var dimensionToUse = response.geo.p;
            const resInfo = this.#getResolution(true);
            if (resInfo.width >= resInfo.height) {
                dimensionToUse = response.geo.l;
            };
            iframe.style.left = dimensionToUse.x + "px";
            iframe.style.top = dimensionToUse.y + "px";
            iframe.style.width = dimensionToUse.w + "px";
            iframe.style.height = dimensionToUse.h + "px";
            iframe.style.border = "none";
            iframe.style.zIndex = "999999";
            iframe.style.visibility = "hidden";
            // a copy that the page makes of the frame has the attribute, but not the mark
            iframe.setAttribute("data-cly-frame", this.#contentFrameOwner);
            iframe.__clyOpen = true;
            this.#watchContentLoad(iframe);
            this.#contentFrameOpen = { iframe: iframe, page: guidePageOf(window.location.href), beside: Array.from(document.body.children), at: Date.now(), taken: false };
            document.body.appendChild(iframe);
            this.#watchContentFrame();
        } catch (error) {
            this.#log(logLevelEnums.ERROR, "displayContent, Error while creating iframe for the content: " + error);
        }
    };

    /**
     *  Watches the top of the page for routers that replace its body: they take the content frame out with it, and can
     *  bring a copy of it, which nothing controls, when the visitor goes back. The copy can come after the frame closed, so
     *  the watch goes on once a frame was open
     */
    #watchContentFrame = () => {
        if (typeof MutationObserver !== "function") {
            return;
        }
        if (this.#contentFrameObserver === null) {
            this.#contentFrameObserver = new MutationObserver(() => this.#onPageBodyChange());
        }
        [document, document.documentElement, document.body].forEach((node) => {
            if (node) {
                this.#contentFrameObserver.observe(node, { childList: true });
            }
        });
    };

    /**
     *  @param {HTMLElement} element - an element
     *  @returns {Boolean} true when it is in the page
     */
    #isInPage = (element) => document.documentElement !== null && document.documentElement.contains(element);

    /**
     *  @returns {?HTMLIFrameElement} the content frame this instance has open in the page, or null. When the page wrote its
     *    HTML again, this is the new frame in the place of the one the SDK opened
     */
    #openContentFrame = () => {
        var open = this.#contentFrameOpen;
        if (open === null || this.#isInPage(open.iframe)) {
            return open && open.iframe;
        }
        return Array.from(document.querySelectorAll("#" + this.#contentIframeID)).filter((frame) => !frame.__clyOpen && frame.src === open.iframe.src)[0] || null;
    };

    /**
     *  The page got or lost elements at its top. Removes copies of this instance's content frame, except when the page wrote
     *  its HTML again: the open content then goes on in the new frame. When the open frame is gone, looks a moment later
     *  what to do
     */
    #onPageBodyChange = () => {
        this.#watchContentFrame();
        var open = this.#contentFrameOpen;
        var gone = open !== null && !this.#isInPage(open.iframe);
        Array.from(document.querySelectorAll("#" + this.#contentIframeID + "[data-cly-frame='" + this.#contentFrameOwner + "']")).forEach((frame) => {
            if (frame.__clyOpen) {
                return;
            }
            if (gone && this.#guideOnScreen === null && frame.src === open.iframe.src && sameGuidePage(open.page, window.location.href)) {
                this.#log(logLevelEnums.DEBUG, "displayContent, The page wrote its HTML again, the content goes on in the new frame");
                gone = false;
                open.iframe = frame;
                frame.__clyOpen = true;
                this.#watchContentLoad(frame);
                return;
            }
            this.#log(logLevelEnums.DEBUG, "displayContent, Removing a copy of the content frame that the page brought back");
            frame.remove();
        });
        if (gone && !open.taken) {
            open.taken = true;
            var stayed = open.beside.filter((element) => this.#isInPage(element)).length;
            var onPurpose = stayed * 2 > open.beside.length && !this.#isPageBusy();
            sdkSetTimeout(() => this.#onContentFrameTaken(open, onPurpose), FRAME_TAKEN_WAIT_MS);
        }
    };

    /**
     *  The page took the content frame out. When a new page came, as with a router, the content zone goes on, and so does a
     *  guide, whose Step shows again where it belongs. Otherwise the frame was removed on purpose: the guide is not tried
     *  again in this page load, and the content zone asks for content on a trigger or a refresh, but no more by itself
     *  @param {Object} open - the frame that was taken out, as #contentFrameOpen held it
     *  @param {Boolean} onPurpose - whether most of the page stayed, and the page did not say that it is loading
     */
    #onContentFrameTaken = (open, onPurpose) => {
        if (this.#contentFrameOpen !== open) {
            // closed meanwhile, as the address changed
            return;
        }
        if (this.#isInPage(open.iframe)) {
            open.taken = false;
            return;
        }
        var page = guidePageOf(window.location.href);
        var again = this.#contentFrameTaken.page === page && Date.now() - open.at < FRAME_TAKEN_SOON_MS;
        this.#contentFrameTaken = { page: page, times: again ? this.#contentFrameTaken.times + 1 : 1 };
        var goesOn = !onPurpose && this.#contentFrameTaken.times <= FRAME_TAKEN_MAX;
        this.#log(logLevelEnums.DEBUG, "displayContent, The page took the content frame out" + (goesOn ? " with its old content" : ", so it does not open again by itself"));
        var guide = this.#guideOnScreen;
        if (guide !== null) {
            guide.left = goesOn;
            guide.failed = !goesOn;
        }
        this.#closeContentFrame(goesOn);
        if (guide === null && !goesOn) {
            sdkClearInterval(this.#contentZoneTimer);
        }
    };

    /**
     *  Keep the content hidden until its page has loaded, and close it when the page has not loaded within 60 seconds,
     *  so that a page that never arrives does not hold the content zone; closing it lets content fetching go on.
     *  A browser also reports an error page as loaded, and shows it over the page. A frame that the page's content
     *  security policy blocks is closed at once, as the browser tells the page. A guide's frame stays hidden until the
     *  guide says that its Step shows (see #showGuideFrame), and is closed when it has not said so 10 seconds after the load
     *  @param {HTMLIFrameElement} iframe - the content iframe, before it is added to the page
     */
    #watchContentLoad = (iframe) => {
        var guide = this.#guideOnScreen;
        var isOpen = () => this.#openContentFrame() === iframe;
        var closeAfter = (delay, message) => {
            sdkClearTimeout(this.#contentLoadTimer);
            this.#contentLoadTimer = sdkSetTimeout(() => {
                this.#contentLoadTimer = null;
                if (isOpen()) {
                    this.#log(logLevelEnums.WARNING, message);
                    this.#closeFailedContentFrame();
                }
            }, delay);
        };
        closeAfter(60000, "displayContent, The content page did not load within 60 seconds, closing the content");
        this.#removeContentPolicyListener();
        this.#contentPolicyListener = (event) => {
            var directive = event.effectiveDirective || event.violatedDirective || "";
            // a report-only policy blocks nothing; the blocked address is an origin or the whole address
            if (event.disposition === "report" || !/^(frame|child|default)-src/.test(directive) || !event.blockedURI || iframe.src.indexOf(event.blockedURI) !== 0 || !isOpen()) {
                return;
            }
            this.#contentFrameBlockedFor = this.url;
            this.#log(logLevelEnums.ERROR, "displayContent, The content security policy of this page blocks frames from [" + parseUrlParts(iframe.src).origin + "], so " + (guide ? "the guide [" + guide.id + "]" : "the content") + " can not show. Add that address to the frame-src directive of the policy");
            this.#closeFailedContentFrame();
        };
        add_event_listener(document, "securitypolicyviolation", this.#contentPolicyListener);
        add_event_listener(iframe, "load", () => {
            if (!isOpen()) {
                return;
            }
            if (guide) {
                if (!guide.seen) {
                    closeAfter(GUIDE_SHOW_TIMEOUT_MS, "guides, The page of the guide [" + guide.id + "] loaded but did not show the guide within " + (GUIDE_SHOW_TIMEOUT_MS / 1000) + " seconds, closing it");
                }
                return;
            }
            sdkClearTimeout(this.#contentLoadTimer);
            this.#contentLoadTimer = null;
            iframe.style.visibility = "";
        });
    };

    /**
     *  The guide in the content frame says that its Step shows: makes the frame visible
     *  @param {HTMLIFrameElement} iframe - the content iframe
     *  @param {Object} event - the event the frame sent
     */
    #showGuideFrame = (iframe, event) => {
        var shown = this.#guideOnScreen;
        if (shown === null || shown.seen || !event || !event.segmentation || event.segmentation.guide_id !== shown.id) {
            return;
        }
        shown.seen = true;
        sdkClearTimeout(this.#contentLoadTimer);
        this.#contentLoadTimer = null;
        iframe.style.visibility = "";
    };

    /**
     *  Closes the content frame because its page did not show. A guide is not tried again in this page load
     */
    #closeFailedContentFrame = () => {
        if (this.#guideOnScreen !== null) {
            this.#guideOnScreen.failed = true;
        }
        this.#closeContentFrame();
    };

    /**
     *  @returns {Boolean} true when the page's content security policy blocked a frame of the server in this page load
     */
    #isContentFrameBlocked = () => this.#contentFrameBlockedFor !== null && this.#contentFrameBlockedFor === this.url;

    /**
     *  Stops listening to what the page's content security policy blocks
     */
    #removeContentPolicyListener = () => {
        if (this.#contentPolicyListener) {
            remove_event_listener(document, "securitypolicyviolation", this.#contentPolicyListener);
            this.#contentPolicyListener = null;
        }
    };

    #interpretContentMessage = (messageEvent) => {
        // messageEvent.origin is always origin-only (scheme://host[:port]), while whitelist
        // entries (including this.url) may carry a path prefix behind a reverse proxy. Compare
        // by origin so proxied content (served from this.url's origin) is not rejected.
        var isWhitelistedOrigin = Array.isArray(this.contentWhitelist) && this.contentWhitelist.some((entry) => {
            return parseUrlParts(entry).origin === messageEvent.origin;
        });
        if (!isWhitelistedOrigin) {
            // this.#log(logLevelEnums.ERROR, "interpretContentMessage, Received message from invalid origin");
            // silent ignore
            return;
        }

        if(messageEvent.data === null || typeof messageEvent.data !== "object") {
            // silent ignore, we only accept object messages
            // This prevents destructuring strings which would expose String.prototype methods
            return;
        }

        const iframe = this.#openContentFrame();
        if(!iframe || messageEvent.source !== iframe.contentWindow){
            //this.#log(logLevelEnums.WARNING, "interpretContentMessage, Received message from an unknown source, ignoring.");
            //silent ignore
            return;
        }

        this.#log(logLevelEnums.DEBUG, "interpretContentMessage, Received message from: [" + messageEvent.origin + "] with data: [" + JSON.stringify(messageEvent.data) + "]");
        const { close, link, event, resize_me, guide } = messageEvent.data;

        if (guide) {
            this.#interpretGuideMessage(messageEvent.data);
        }

        if (event) {
            this.#log(logLevelEnums.DEBUG, "interpretContentMessage, Received event");
            if (close === 1) {
                this.#log(logLevelEnums.DEBUG, "interpretContentMessage, Closing content frame for event");
                this.#closeContentFrame();
            }
            var events = event;
            if (!Array.isArray(events)) {
                if (typeof events === "object") {
                    events = [events];
                } else {
                    this.#log(logLevelEnums.ERROR, "interpretContentMessage, Invalid event type: [" + typeof events + "]");
                    return;
                }
            };
            // event is expected to be an array of events
            for (var i = 0; i < events.length; i++) {
                var contentEvent = events[i];
                this.#showGuideFrame(iframe, contentEvent);
                if (this.#isGuideEventRepeated(contentEvent)) {
                    continue;
                }
                if (contentEvent && typeof contentEvent === "object") {
                    contentEvent.segmentation = this.#withGlobalContentSegmentation(contentEvent.segmentation);
                }
                this.#add_cly_events(contentEvent); // let this method handle the event
            }
        }

        if (link && typeof link === "string") {
            if (close === 1) {
                this.#log(logLevelEnums.DEBUG, "interpretContentMessage, Closing content frame for link");
                this.#closeContentFrame();
            }
            if (!isSafeActionUrl(link)) {
                this.#log(logLevelEnums.WARNING, "interpretContentMessage, Not opening a link with a scheme that is not allowed: [" + link + "]");
            }
            else {
                // noopener keeps the opened page from controlling this one
                window.open(link, "_blank", "noopener");
                this.#log(logLevelEnums.DEBUG, `interpretContentMessage, Opened link in new tab: [${link}]`);
            }
        }

        if (resize_me) {
            this.#log(logLevelEnums.DEBUG, "interpretContentMessage, Resizing iframe");
            const resInfo = this.#getResolution(true);
            if (!resize_me.l || !resize_me.p) {
                this.#log(logLevelEnums.ERROR, "interpretContentMessage, Invalid resize object");
                return;
            }
            var dimensionToUse = resize_me.p;
            if (resInfo.width >= resInfo.height) {
                dimensionToUse = resize_me.l;
            };
            iframe.style.left = dimensionToUse.x + "px";
            iframe.style.top = dimensionToUse.y + "px";
            iframe.style.width = dimensionToUse.w + "px";
            iframe.style.height = dimensionToUse.h + "px";
        }

        if (close === 1) {
            this.#closeContentFrame();
        }
    };

    /**
     *  Stops listening to the messages and the window size changes for the content that was shown
     */
    #removeContentListeners = () => {
        if (this.#contentMessageListener) {
            remove_event_listener(window, 'message', this.#contentMessageListener);
            this.#contentMessageListener = null;
        }
        if (this.#contentResizeListener) {
            remove_event_listener(window, 'resize', this.#contentResizeListener);
            this.#contentResizeListener = null;
        }
    };

    /**
     *  Closes the content frame, and lets the guide or the content that waited for it have its turn
     *  @param {Boolean} [comesBack] - true when the guide in the frame shows again in a moment: content goes on waiting then
     */
    #closeContentFrame = (comesBack) => {
        sdkClearTimeout(this.#contentLoadTimer);
        this.#contentLoadTimer = null;
        this.#removeContentPolicyListener();
        this.#removeContentListeners();
        if (!isBrowser) {
            return;
        }
        const iframe = this.#openContentFrame() || (this.#contentFrameOpen && this.#contentFrameOpen.iframe);
        this.#contentFrameOpen = null;
        if (iframe) {
            iframe.remove();
            iframe.__clyOpen = false;
            this.#log(logLevelEnums.DEBUG, "interpretContentMessage, removed iframe");
            var endedGuide = this.#guideOnScreen;
            this.#guideOnScreen = null;
            if (endedGuide && endedGuide.moveTo !== null) {
                this.#guideMove = { shown: endedGuide, page: endedGuide.moveTo, from: guidePageOf(window.location.href), gone: false, listAsked: false, timer: null };
            }
            if (this.#inContentZone) { // if user did not exit content zone, re-enter
                this.#enterContentZoneInternal(true);
            }
            if (endedGuide) {
                this.#endGuide(endedGuide);
                if (!comesBack) {
                    this.#contentAfterGuide();
                }
            }
            else {
                // a guide that waited for this content can show now
                this.#guides.retry();
            }
        }
    };

    /**
     * Check and send the events to request queue if there are any, empty the event queue
     */
    #sendEventsForced = () => {
        if (this.#eventQueue.length > 0) {
            this.#log(logLevelEnums.DEBUG, "Flushing events");
            this.#toRequestQueue({ events: JSON.stringify(this.#eventQueue) });
            this.#eventQueue = [];
            this.#saveEventQueue();
        }
    }

    /**
     *  Prepare widget data for displaying
     *  @param {Object} currentWidget - widget object
     *  @param {Boolean} hasSticker - if widget has sticker
     */
    #processWidget = (currentWidget, hasSticker) => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "processWidget, window object is not available. Not processing widget.");
            return;
        }
        // prevent widget create process if widget exist with same id
        var isDuplicate = !!document.getElementById("countly-feedback-sticker-" + currentWidget._id);
        if (isDuplicate) {
            this.#log(logLevelEnums.ERROR, "Widget with same ID exists");
            return;
        }
        try {
            // create wrapper div
            var wrapper = document.createElement("div");
            wrapper.className = "countly-iframe-wrapper";
            wrapper.id = "countly-iframe-wrapper-" + currentWidget._id;
            // create close icon for iframe popup
            var closeIcon = document.createElement("span");
            closeIcon.className = "countly-feedback-close-icon";
            closeIcon.id = "countly-feedback-close-icon-" + currentWidget._id;
            closeIcon.innerText = "x";

            // create iframe
            var iframe = document.createElement("iframe");
            iframe.name = "countly-feedback-iframe";
            iframe.id = "countly-feedback-iframe";
            iframe.src = this.#withContentTheme(this.url + "/feedback?widget_id=" + encodeURIComponent(currentWidget._id) + "&app_key=" + encodeURIComponent(this.app_key) + "&device_id=" + encodeURIComponent(this.device_id) + "&sdk_version=" + encodeURIComponent(this.#sdkVersion));
            // inject them to dom
            document.body.appendChild(wrapper);
            wrapper.appendChild(closeIcon);
            wrapper.appendChild(iframe);
            add_event_listener(document.getElementById("countly-feedback-close-icon-" + currentWidget._id), "click", () => {
                document.getElementById("countly-iframe-wrapper-" + currentWidget._id).style.display = "none";
                document.getElementById("cfbg").style.display = "none";
            });
            if (hasSticker) {
                // create svg element
                var svgIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                svgIcon.id = "feedback-sticker-svg";
                svgIcon.setAttribute("aria-hidden", "true");
                svgIcon.setAttribute("data-prefix", "far");
                svgIcon.setAttribute("data-icon", "grin");
                svgIcon.setAttribute("class", "svg-inline--fa fa-grin fa-w-16");
                svgIcon.setAttribute("role", "img");
                svgIcon.setAttribute("xmlns", "http://www.w3.org/2000/svg");
                svgIcon.setAttribute("viewBox", "0 0 496 512");
                // create path for svg
                var svgPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
                svgPath.id = "smileyPathInStickerSvg";
                svgPath.setAttribute("fill", "white");
                svgPath.setAttribute("d", "M248 8C111 8 0 119 0 256s111 248 248 248 248-111 248-248S385 8 248 8zm0 448c-110.3 0-200-89.7-200-200S137.7 56 248 56s200 89.7 200 200-89.7 200-200 200zm105.6-151.4c-25.9 8.3-64.4 13.1-105.6 13.1s-79.6-4.8-105.6-13.1c-9.9-3.1-19.4 5.4-17.7 15.3 7.9 47.1 71.3 80 123.3 80s115.3-32.9 123.3-80c1.6-9.8-7.7-18.4-17.7-15.3zM168 240c17.7 0 32-14.3 32-32s-14.3-32-32-32-32 14.3-32 32 14.3 32 32 32zm160 0c17.7 0 32-14.3 32-32s-14.3-32-32-32-32 14.3-32 32 14.3 32 32 32z");
                // create sticker text wrapper
                var stickerText = document.createElement("span");
                stickerText.innerText = currentWidget.trigger_button_text;
                // create sticker wrapper element
                var sticker = document.createElement("div");
                sticker.style.color = ((currentWidget.trigger_font_color.length < 7) ? "#" + currentWidget.trigger_font_color : currentWidget.trigger_font_color);
                sticker.style.backgroundColor = ((currentWidget.trigger_bg_color.length < 7) ? "#" + currentWidget.trigger_bg_color : currentWidget.trigger_bg_color);
                sticker.className = "countly-feedback-sticker  " + currentWidget.trigger_position + "-" + currentWidget.trigger_size;
                sticker.id = "countly-feedback-sticker-" + currentWidget._id;
                svgIcon.appendChild(svgPath);
                sticker.appendChild(svgIcon);
                sticker.appendChild(stickerText);
                document.body.appendChild(sticker);
                var smileySvg = document.getElementById("smileyPathInStickerSvg");
                if (smileySvg) {
                    smileySvg.style.fill = ((currentWidget.trigger_font_color.length < 7) ? "#" + currentWidget.trigger_font_color : currentWidget.trigger_font_color);
                }
                add_event_listener(document.getElementById("countly-feedback-sticker-" + currentWidget._id), "click", () => {
                    document.getElementById("countly-iframe-wrapper-" + currentWidget._id).style.display = "block";
                    document.getElementById("cfbg").style.display = "block";
                });
            }
            else {
                document.getElementById("countly-iframe-wrapper-" + currentWidget._id).style.display = "block";
                document.getElementById("cfbg").style.display = "block";
            }
        }
        catch (e) {
            this.#log(logLevelEnums.ERROR, "Somethings went wrong while element injecting process: " + e);
        }
    }

    /**
     *  Notify all waiting callbacks that script was loaded and instance created
     */
    #notifyLoaders = () => {
        // notify load waiters
        var i;
        if (typeof this.onload !== "undefined" && this.onload.length > 0) {
            for (i = 0; i < this.onload.length; i++) {
                if (typeof this.onload[i] === "function") {
                    this.onload[i](this);
                }
            }
            this.onload = [];
        }
    }

    /**
     *  Report duration of how long user was on this view
     *  @memberof Countly._internals
     */
    #reportViewDuration = () => {
        if (!this.#lastView) {
            this.#log(logLevelEnums.INFO, "reportViewDuration, No last view, will not report view duration");
            return;
        }
        if (!this.#SCTrackingViews) {
            this.#log(logLevelEnums.INFO, "reportViewDuration, View tracking is disabled by the server config. Not tracking view duration");
            return;
        }
        this.#log(logLevelEnums.INFO, "reportViewDuration, Reporting view duration for: [" + this.#lastView + "]");
        var segments = {
            name: truncateSingleValue(this.#lastView, this.#SCLimitValueSize, "reportViewDuration", this.#log, "w202")
        };

        // track pageview
        if (this.#mayWork(featureEnums.VIEWS)) {
            this.#add_cly_events({
                key: internalEventKeyEnums.VIEW,
                dur: (this.#trackTime) ? getTimestamp() - this.#lastViewTime : this.#lastViewStoredDuration,
                segmentation: segments
            }, this.#currentViewId);
            this.#lastView = null;
        }
    }

    /**
     *  Get last view that user visited
     *  @memberof Countly._internals
     *  @returns {String} view name
     */
    #getLastView = () => {
        this.#log(logLevelEnums.INFO, "getLastView, Getting last view: [" + this.#lastView + "]");
        return this.#lastView;
    }

    /**
     *  Extend session's cookie's time
     */
    #extendSession = () => {
        if (!this.#useSessionCookie) {
            this.#log(logLevelEnums.DEBUG, "Will not extend the session as session cookie is disabled");
            return;
        }
        this.#log(logLevelEnums.DEBUG, "Extending session");

        // if session expired, we should start a new one
        var expire = this.#getValueFromStorage("cly_session");
        if (!expire || parseInt(expire) <= getTimestamp()) {
            this.#sessionStarted = false;
            this.#beginSession(!this.#autoExtend, undefined, true);
        }
        this.#setValueInStorage("cly_session", getTimestamp() + (this.#sessionCookieTimeout * 60));
    }

    /**
     *  Add the parameters that every request of the SDK has: who sends it, for which app, and when. The count of the
     *  waiting requests is added when it is sent
     *  @param {Object} request - request object
     */
    #addBaseParams = (request) => {
        request.app_key = this.app_key;
        request.device_id = this.device_id;
        request.sdk_name = this.#sdkName;
        request.sdk_version = this.#sdkVersion;
        request.t = this.#deviceIdType;
        request.av = this.app_version;
        request.timestamp = getMsTimestamp();
        if (this.#testModeTime) {
            this.#log(logLevelEnums.DEBUG, "addBaseParams, testing timestamp is set to: " + this.#testModeTime);
            request.timestamp = this.#testModeTime;
        }

        var date = new Date();
        request.hour = date.getHours();
        request.dow = date.getDay();
        request.tz = -date.getTimezoneOffset(); // to match android and iOS SDKs its negative value
    }

    /**
     *  Prepare request params by adding common properties to it
     *  @param {Object} request - request object
     */
    #prepareRequest = (request) => {
        this.#addBaseParams(request);

        var currentMetrics = request.metrics ? JSON.parse(request.metrics) : {};
        currentMetrics._ua = currentMetrics._ua || this.#getUA();
        var agent = this.#agentMetric();
        if (agent) {
            currentMetrics._agent = agent;
        }
        request.metrics = JSON.stringify(currentMetrics);

        // the server's "lt" decides while the settings contain it, otherwise disable_location can turn location off
        var locationOn = this.#ltGiven ? this.#SCTrackingLocation : this.#SCTrackingLocation && !this.#locationOffByApp;
        if (this.#mayWork(featureEnums.LOCATION) && locationOn) {
            if (this.country_code) {
                request.country_code = this.country_code;
            }

            if (this.city) {
                request.city = this.city;
            }

            if (this.ip_address !== null) {
                request.ip_address = this.ip_address;
            }

            if (this.#gpsCoordinates) {
                request.location = this.#gpsCoordinates;
            }
        }
        else {
            request.location = "";
        }
    }

    /**
     *  Report whether this environment can do web push at all.
     *  @memberof Countly._internals
     *  @param {Boolean} needsSubscribe - also require the APIs used to create a subscription
     *  @returns {Boolean} true if web push is usable here
     */
    #isPushSupported = (needsSubscribe) => {
        if (!isBrowser || typeof navigator === "undefined") {
            return false;
        }
        try {
            // in a sandboxed iframe the property exists, but reading it throws a SecurityError
            if (!navigator.serviceWorker) {
                return false;
            }
        } catch (e) {
            return false;
        }
        if (!needsSubscribe) {
            return true;
        }
        return typeof window !== "undefined" && "PushManager" in window && typeof Notification !== "undefined";
    }

    /**
     *  Tell whether this app uses Countly push in this browser: a VAPID key was given at init, or
     *  the SDK registered a token for this app here. The SDK sends messages to a service worker only
     *  while this holds, or right after it stopped holding, to take back the details it handed over.
     *  Withdrawing push consent is the exception: it also drops Countly's subscription under the
     *  default scope for an app that does not use push.
     *  @memberof Countly._internals
     *  @returns {Boolean} true when push is in use for this app key
     */
    #isPushConfigured = () => {
        return !!(this.push_vapid_public_key || this.#getPushRecord(pushStorageKeys.endpoint));
    }

    /**
     *  Tell whether a scope a service worker put on its message is the one this app's push runs
     *  under.
     *  @memberof Countly._internals
     *  @param {string} scope - the scope the worker sent, an absolute URL
     *  @returns {Boolean} true when it is this app's scope
     */
    #isOwnPushScope = (scope) => {
        return this.#resolveUrl(scope) === this.#ownPushScope();
    }

    /**
     *  The scope this app's push runs under, as an absolute URL.
     *  @memberof Countly._internals
     *  @returns {string} the resolved scope
     */
    #ownPushScope = () => {
        var registration = this.#pushRegistration || this.push_service_worker_registration;
        var own = (registration && registration.scope) || this.#pushScope();
        return this.#resolveUrl(own);
    }

    /**
     *  Forget the last push subscription this SDK registered. The keys are namespaced by app key,
     *  so they need the storage helper rather than a raw removeItem.
     *  @memberof Countly._internals
     */
    #clearStoredPushSubscription = () => {
        this.#removePushRecord(pushStorageKeys.endpoint);
        this.#removePushRecord(pushStorageKeys.vapidKey);
        this.#removePushRecord(pushStorageKeys.scope);
        this.#removePushRecord(pushStorageKeys.sessionToken);
    }

    /**
     *  Read one entry of what this SDK keeps about push, from storage, or with storage "none" from
     *  this page's memory.
     *  @memberof Countly._internals
     *  @param {string} key - one of pushStorageKeys.endpoint, vapidKey, scope or optOut
     *  @returns {?(string|number)} the value, if any
     */
    #getPushRecord = (key) => {
        if (this.storage === "none") {
            return this.#pushRecordInMemory[key];
        }
        return this.#getValueFromStorage(key);
    }

    /**
     *  Write one entry of what this SDK keeps about push, to storage, or with storage "none" to this
     *  page's memory.
     *  @memberof Countly._internals
     *  @param {string} key - one of pushStorageKeys.endpoint, vapidKey, scope or optOut
     *  @param {string|number} value - the value to keep
     */
    #setPushRecord = (key, value) => {
        if (this.storage === "none") {
            this.#pushRecordInMemory[key] = value;
            return;
        }
        this.#setValueInStorage(key, value);
    }

    /**
     *  Drop one entry of what this SDK keeps about push, wherever it is kept.
     *  @memberof Countly._internals
     *  @param {string} key - one of pushStorageKeys.endpoint, vapidKey, scope or optOut
     */
    #removePushRecord = (key) => {
        delete this.#pushRecordInMemory[key];
        this.#removeValueFromStorage(key);
    }

    /**
     *  Tell whether an existing browser subscription is bound to the given application server key.
     *  Prefers the key the browser reports on the subscription itself and falls back to the last
     *  key this SDK stored when the browser does not expose subscription options.
     *  @memberof Countly._internals
     *  @param {PushSubscription} subscription - subscription to inspect
     *  @param {Uint8Array} keyBytes - decoded configured VAPID public key
     *  @param {?string} savedVapidKey - last VAPID key this SDK registered, if any
     *  @param {string} vapidKey - configured VAPID public key, base64-url encoded
     *  @returns {Boolean} true when the subscription can keep being used
     */
    #pushSubscriptionUsesKey = (subscription, keyBytes, savedVapidKey, vapidKey) => {
        var reported = subscription.options && subscription.options.applicationServerKey;
        if (!reported) {
            // no way to compare, so trust our own record and treat an unknown key as usable
            return !savedVapidKey || savedVapidKey === vapidKey;
        }
        var reportedBytes = new Uint8Array(reported);
        if (reportedBytes.length !== keyBytes.length) {
            return false;
        }
        for (var i = 0; i < reportedBytes.length; i++) {
            if (reportedBytes[i] !== keyBytes[i]) {
                return false;
            }
        }
        return true;
    }

    /**
     *  Tell whether a browser subscription is Countly's own, judged by its endpoint, its VAPID key
     *  or the private registration it is on.
     *  @memberof Countly._internals
     *  @param {PushSubscription} subscription - subscription to inspect
     *  @param {Boolean} privateRegistration - true when the subscription is on Countly's private registration
     *  @returns {Boolean} true when Countly may unsubscribe or replace it
     */
    #isCountlyPushSubscription = (subscription, privateRegistration) => {
        var registeredEndpoint = this.#getPushRecord(pushStorageKeys.endpoint);
        if (subscription.endpoint && subscription.endpoint === registeredEndpoint) {
            return true;
        }
        if (subscription.options && subscription.options.applicationServerKey) {
            var keys = [this.#getPushRecord(pushStorageKeys.vapidKey), this.push_vapid_public_key];
            for (var i = 0; i < keys.length; i++) {
                var keyBytes = keys[i] ? this.#urlBase64ToUint8Array(keys[i]) : null;
                if (keyBytes && this.#pushSubscriptionUsesKey(subscription, keyBytes, null, keys[i])) {
                    return true;
                }
            }
        }
        return privateRegistration === true && !registeredEndpoint;
    }

    /**
     *  Give the browser's part of subscribing a deadline. pushManager.subscribe() has been seen never
     *  settling (iOS 18.7); without a deadline #pushEnableInFlight would hold that dead promise and
     *  hand it to every later enable_push_notifications call until the page is reloaded. On expiry
     *  this attempt resolves with reason "timeout" and the guard is released; should the browser
     *  answer late after all, the chain still registers the token it produced.
     *  @memberof Countly._internals
     *  @param {Promise<Object>} attempt - the subscribe-and-register chain
     *  @param {number} ms - how long to wait
     *  @returns {Promise<Object>} the attempt's result, or { subscribed: false, reason: "timeout" }
     */
    #withPushTimeout = (attempt, ms) => {
        return new Promise((resolve, reject) => {
            var timer = sdkSetTimeout(() => {
                this.#log(logLevelEnums.ERROR, "enable_push_notifications, The browser did not finish subscribing within [" + ms + "] ms, giving up on this attempt");
                resolve({ subscribed: false, reason: "timeout" });
            }, ms);
            attempt.then((result) => {
                sdkClearTimeout(timer);
                resolve(result);
            }, (err) => {
                sdkClearTimeout(timer);
                reject(err);
            });
        });
    };

    /**
     *  Ask for notification permission, tolerating the legacy callback-only form of
     *  Notification.requestPermission still shipped by some browsers.
     *  @memberof Countly._internals
     *  @returns {Promise<string>} resolves to "granted", "denied" or "default"
     */
    #requestNotificationPermission = () => {
        if (Notification.permission === "granted" || Notification.permission === "denied") {
            return Promise.resolve(Notification.permission);
        }
        return new Promise((resolve) => {
            var pending;
            try {
                pending = Notification.requestPermission(resolve);
            } catch (e) {
                this.#log(logLevelEnums.ERROR, "requestNotificationPermission, Failed to request notification permission: " + e);
                resolve("denied");
                return;
            }
            if (pending && typeof pending.then === "function") {
                pending.then(resolve, () => resolve("denied"));
            }
        });
    }

    /**
     *  Build and queue the web-push token_session request. Pass `null` to register the BLACKLISTED
     *  sentinel (unsubscribe path). The same token is queued for the same device ID once per page
     *  load, or once per session while sessions are tracked automatically.
     *
     *  Android delays this by 10 seconds so begin_session is processed before the token write, but
     *  a page timer is not durable — navigating away inside the window would lose a live
     *  subscription the server never heard about. It is not needed here either: the request queue
     *  is FIFO and sends one request at a time, awaiting each response, so a begin_session queued
     *  earlier is already processed server side before this request goes out.
     *  @memberof Countly._internals
     *  @param {?PushSubscription} subscription - subscription to register, or null to blacklist
     *  @param {string} [vapidKey] - the VAPID public key used to create this subscription
     *  @param {string} [scope] - the service worker scope the subscription was created under
     */
    #sendPushToken = (subscription, vapidKey, scope) => {
        var tokenValue = pushConstants.BLACKLISTED_TOKEN;
        if (subscription) {
            try {
                tokenValue = JSON.stringify(subscription.toJSON());
            } catch (e) {
                this.#log(logLevelEnums.ERROR, "sendPushToken, Failed to serialize subscription: " + e);
                return;
            }
        }

        if (subscription && this.#isPushTokenSent(tokenValue, subscription.endpoint)) {
            this.#log(logLevelEnums.DEBUG, "sendPushToken, This token was already queued for this device ID " + (this.#autoSessionTracking ? "in this session" : "on this page") + ", not queueing it again");
        }
        else {
            var req = {
                token_session: 1,
                web_token: tokenValue,
                token_provider: pushConstants.TOKEN_PROVIDER
            };
            if (typeof navigator !== "undefined" && navigator.language) {
                req.locale = navigator.language;
            }
            // a silent drop (opted out, tracking off by server config, no app key yet) must not count as registered
            if (!this.#toRequestQueue(req)) {
                this.#log(logLevelEnums.WARNING, "sendPushToken, The request queue rejected the token, not recording it as registered");
                return;
            }
            this.#lastPushToken = subscription ? { token: tokenValue, deviceId: this.device_id } : null;
            if (subscription) {
                this.#setPushRecord(pushStorageKeys.sessionToken, { endpoint: subscription.endpoint, deviceId: this.device_id });
            }
            else {
                this.#removePushRecord(pushStorageKeys.sessionToken);
            }
        }

        if (subscription) {
            var inUseBefore = this.#isPushConfigured();
            this.#setPushRecord(pushStorageKeys.endpoint, subscription.endpoint);
            if (vapidKey) {
                this.#setPushRecord(pushStorageKeys.vapidKey, vapidKey);
            }
            if (scope) {
                this.#setPushRecord(pushStorageKeys.scope, scope);
            }
            this.#syncPushWorkerConfig();
            if (!inUseBefore) {
                this.#announceToPushWorker();
            }
        }
    }

    /**
     *  Whether a token was already queued for the current device ID: on this page, or while
     *  sessions are tracked automatically, in the current session, which pages that continue it
     *  share through storage.
     *  @memberof Countly._internals
     *  @param {string} tokenValue - the serialized subscription
     *  @param {string} endpoint - the subscription's endpoint
     *  @returns {Boolean} true when it need not be queued again
     */
    #isPushTokenSent = (tokenValue, endpoint) => {
        if (this.#autoSessionTracking) {
            var sent = this.#getPushRecord(pushStorageKeys.sessionToken);
            return !!sent && sent.endpoint === endpoint && sent.deviceId === this.device_id;
        }
        var last = this.#lastPushToken;
        return !!last && last.token === tokenValue && last.deviceId === this.device_id;
    }

    /**
     *  Let a new session send the push token again. A page that already sent it registers it again
     *  right away; a page that has not yet sends it with its own registration.
     *  @memberof Countly._internals
     */
    #renewPushTokenForSession = () => {
        this.#removePushRecord(pushStorageKeys.sessionToken);
        if (this.#autoSessionTracking && this.#lastPushToken) {
            this.#autoRegisterPush(true);
        }
    }

    /**
     *  Decode a base64-url VAPID public key into a Uint8Array, the format Push API expects.
     *  @memberof Countly._internals
     *  @param {string} base64String - base64-url encoded key; surrounding whitespace is ignored
     *  @returns {?Uint8Array} decoded bytes, or null if the input is not valid base64-url
     */
    #urlBase64ToUint8Array = (base64String) => {
        var trimmed = String(base64String).trim();
        // atob skips inner whitespace but the padding counts it, so whitespace would decide whether a key decodes
        if (/\s/.test(trimmed)) {
            this.#log(logLevelEnums.ERROR, "urlBase64ToUint8Array, Value is not valid base64-url: it has whitespace inside the key");
            return null;
        }
        var padding = "=".repeat((4 - trimmed.length % 4) % 4);
        try {
            return base64ToBytes((trimmed + padding).replace(/-/g, "+").replace(/_/g, "/"));
        } catch (e) {
            this.#log(logLevelEnums.ERROR, "urlBase64ToUint8Array, Value is not valid base64-url: " + e);
            return null;
        }
    }

    /**
     *  Add request to request queue
     *  @memberof Countly._internals
     *  @param {Object} request - object with request parameters
     *  @returns {Boolean} true if the request was accepted, false if it was dropped. Callers that
     *  record state about a request having been sent must check this, since a drop is otherwise silent.
     */
    #toRequestQueue = (request) => {
        if (this.ignore_visitor) {
            this.#log(logLevelEnums.DEBUG, "User is opt_out will ignore the request: " + request);
            return false;
        }

        if (!this.#SCTrackingAll) {
            this.#log(logLevelEnums.WARNING, "Tracking is disabled by server config, will not track the request: " + JSON.stringify(request));
            this.#HealthCheck.recordLogCode("w505");
            return false;
        }

        // the new device ID is stored either way, so without its merge the visitor's earlier data would stay with the old one
        if (this.#agentBlocked() && !request.old_device_id) {
            this.#log(logLevelEnums.DEBUG, "Visits with agent evidence are ignored, will not track the request: " + JSON.stringify(request));
            return false;
        }

        if (!this.app_key || !this.device_id) {
            this.#log(logLevelEnums.ERROR, "app_key or device_id is missing ", this.app_key, this.device_id);
            return false;
        }

        this.#prepareRequest(request);
        this.#pageRequests.add(request.timestamp);

        if (this.#consentUndecided()) {
            this.#holdRequest(request);
            return true;
        }

        // Buffer requests while client hints are still resolving. Counts as accepted: the buffer is
        // flushed into the queue as soon as the hints land.
        if (this.#pendingRequestBuffer !== null) {
            this.#pendingRequestBuffer.push(request);
            return true;
        }

        this.#makeRoomForRequest();
        this.#requestQueue.push(request);
        this.#saveRequestQueue();
        if (this.#isOrderSensitive(request) && !request.old_device_id) {
            this.#announceChange();
        }
        this.#noteOrderSensitive([request], true);
        return true;
    }

    /**
     *  Making request making and data processing loop
     *  @memberof Countly._internals
     *  @returns {void} void
     */
    #heartBeat = () => {
        // a halted instance no longer counts as any instance, so it must not take Countly.q or send anything
        if (this.#halted) {
            return;
        }
        this.#notifyLoaders();

        // ignore bots
        if (this.ignore_visitor) {
            this.#hasPulse = false;
            this.#log(logLevelEnums.WARNING, "User opt_out:[" + this.ignore_visitor + "], no heartbeat");
            return;
        }

        this.#hasPulse = true;
        // process queue
        if (this.#global && typeof Countly.q !== "undefined" && Countly.q.length > 0) {
            this.#processAsyncQueue();
        }

        // extend session if needed
        if (this.#sessionStarted && this.#autoExtend && this.#trackTime) {
            var last = getTimestamp();
            if (last - this.#lastBeat > this.#SCIntervalSessionUpdate) {
                if (this.#sessionDuration(last - this.#lastBeat)) {
                    this.#HealthCheck.recordUsage("sessions", "update:a");
                }
                this.#lastBeat = last;
            }
        }

        this.#HealthCheck.saveState(false);

        // the heartbeat saves the pending profile changes, after the events recorded before them
        if (this.#hasPendingUserChanges()) {
            this.userData.save();
        }

        // process event queue
        if (this.#eventQueue.length > 0 && !this.test_mode_eq) {
            if (this.#eventQueue.length <= this.#SCSizeEventBatch) {
                this.#toRequestQueue({ events: JSON.stringify(this.#eventQueue) });
                this.#eventQueue = [];
            }
            else {
                var events = this.#eventQueue.splice(0, this.#SCSizeEventBatch);
                this.#toRequestQueue({ events: JSON.stringify(events) });
            }
            this.#saveEventQueue();
        }

        // a quiet SDK that never fills a batch still reports what it gathered
        if (this.#SCLogGathering.enabled && this.#logBuffer.length > 0 && Date.now() - this.#lastLogFlushTime >= logGatheringDefaultValues.FLUSH_INTERVAL) {
            this.#flushLogBuffer();
        }

        // what this tab cannot send waits in the shared storage, where a crash does not take it, until it is in front and may send
        if (this.#tabStore) {
            this.#takeBackWhenSendable(true);
            if (this.#cannotSendNow() && this.#requestQueue.length) {
                this.#leaveUnsentRequests();
            }
        }
        this.#flushDeferredRequests();

        // Check if we're in back-off period and update status
        var currentTime = getTimestamp();
        var skipRequestProcessing = false;
        
        if (this.#isInBackoff && currentTime < this.#backoffEndTime) {
            skipRequestProcessing = true;
            if (!this.#backOffLogShown) {
                this.#log(logLevelEnums.VERBOSE, "Request back-off active, suspending requests until: " + this.#backoffEndTime + ", current time: " + currentTime);
                this.#backOffLogShown = true;
            }
        }
        else if (this.#isInBackoff && currentTime >= this.#backoffEndTime) {
            this.#log(logLevelEnums.INFO, "Request back-off period ended, resuming normal request processing");
            this.#isInBackoff = false;
            this.#backoffEndTime = 0;
            skipRequestProcessing = false;
            this.#backOffLogShown = false;
        }

        // process request queue with event queue (skip if in back-off)
        if (!skipRequestProcessing && !this.#offlineMode && this.#requestQueue.length > 0 && this.#readyToProcess && getTimestamp() > this.#failTimeout) {
            this.#forRequest(this.#requestQueue[0], () => this.#log(logLevelEnums.DEBUG, "Processing request", this.#requestQueue[0]));
            if (!this.test_mode) {
                this.#sendRequestFromQueue("send_request_queue");
            }
        }

        sdkSetTimeout(() => {
            this.#heartBeat();
        }, this.#beatInterval);
    }

    /**
     * Check if back-off conditions are met and activate back-off if necessary: an answer that took at least bom_at
     * seconds, measured in milliseconds, with at most the accepted share of the request queue left. The request's
     * timestamp is in milliseconds, its age is compared in seconds.
     * @param {Object} parameters - Request parameters to check timestamp
     */
    #checkBackoffConditions = (parameters) => {
        if (!this.#SCBackoffMechanismEnabled) {
            return; // Back-off is disabled, skip checks
        }
        if (this.#isInBackoff) {
            return;
        }

        var responseTimeExceeded = this.#lastRequestDuration >= this.#SCBackoffAcceptedTimeout * 1000;
        if (!responseTimeExceeded) {
            this.#HealthCheck.endBackoffRun();
            return; // No need to check further if response time is acceptable
        }
        
        var queueNotHalfFull = this.#requestQueue.length <= (this.#SCSizeReqQueue * this.#SCBackoffRQPercentage);
        
        var currentTime = getTimestamp();
        var requestTimestamp = parameters && parameters.timestamp ? parameters.timestamp : getMsTimestamp();
        var requestAge = Math.round((getMsTimestamp() - requestTimestamp) / 1000);
        var requestIsYoung = requestAge < (this.#SCBackoffRequestAge * 60 * 60); // 24 hours in seconds
        
        if (responseTimeExceeded && queueNotHalfFull && requestIsYoung) {
            this.#log(logLevelEnums.INFO, "Activating request back-off: response time [" + this.#lastRequestDuration + " ms], queue size [" + this.#requestQueue.length + "/" + this.#SCSizeReqQueue + "], request age [" + requestAge + "s]");
            
            this.#isInBackoff = true;
            this.#backoffEndTime = currentTime + this.#SCBackoffDuration; // 60 seconds from now
            
            this.#log(logLevelEnums.WARNING, "Request back-off started, the server answered slowly");
            this.#HealthCheck.logBackoffRequest();
            
            this.#log(logLevelEnums.INFO, "Request back-off activated until: " + this.#backoffEndTime);
        } else {
            this.#log(logLevelEnums.DEBUG, "No back-off conditions met: response time [" + this.#lastRequestDuration + " ms], queue size [" + this.#requestQueue.length + "/" + this.#SCSizeReqQueue + "], request age [" + requestAge + "s]");
            this.#HealthCheck.endBackoffRun();
        }
    };

    /**
     * Returns generated requests for the instance for testing purposes
     * @returns {Array} - Returns generated requests array of objects { functionName: functionName, url: url, params: params }
     */
    #getGeneratedRequests = () => {
        return this.#generatedRequests;
    };

    /**
     *  Whether a merge request has not been sent yet, in the request queue or in the buffer requests wait in for the client hints
     *  @memberof Countly._internals
     *  @returns {Boolean} true while a request with old_device_id is waiting
     */
    #mergeRequestUnsent = () => {
        return this.#requestQueue.concat(this.#pendingRequestBuffer || []).some((request) => request && request.old_device_id);
    };

    /**
     *  Make the fetches a merged device ID change held back until its merge request was sent: the behavior settings, then remote config
     *  @memberof Countly._internals
     */
    #fetchAfterMerge = () => {
        if (this.#serverConfigAfterMerge) {
            this.#serverConfigAfterMerge = false;
            this.#getAndSetServerConfig();
        }
        if (this.#remoteConfigAfterMerge) {
            this.#remoteConfigAfterMerge = false;
            if (this.remote_config) {
                this.fetch_remote_config(this.remote_config);
            }
        }
    };

    /**
     *  Whether a request changes how the server treats the requests after it: a profile update, a device ID merge or a
     *  consent change
     *  @param {Object} request - request parameters
     *  @returns {Boolean} true for such a request
     */
    #isOrderSensitive = (request) => {
        return !!(request && (request.user_details || request.old_device_id || request.consent));
    };

    /**
     *  Note the newest order-sensitive request among the given ones and start sending the queue up to it
     *  @param {Array} requests - requests that just entered the queue
     *  @param {Boolean} sendNow - false to leave the sending to the heartbeat, which continues it
     */
    #noteOrderSensitive = (requests, sendNow) => {
        for (var i = requests.length - 1; i >= 0; i--) {
            if (this.#isOrderSensitive(requests[i])) {
                this.#sendUpTo(requests[i], sendNow);
                return;
            }
        }
    };

    /**
     *  Send the queue right away, without waiting for the heartbeat, until the given request is out
     *  @param {Object} request - request in the queue to send up to
     *  @param {Boolean} sendNow - false to leave the sending to the heartbeat, which continues it
     */
    #sendUpTo = (request, sendNow) => {
        // the one further back in the queue is the one to send up to
        if (this.#requestQueue.indexOf(request) > this.#requestQueue.indexOf(this.#sendingUpTo)) {
            this.#sendingUpTo = request;
        }
        if (sendNow) {
            this.#sendNextRightAway();
        }
    };

    /**
     *  Send the next request of the queue while it still holds the request noted to send up to, as other tabs send their own
     *  requests meanwhile instead of waiting for this tab's heartbeat
     */
    #sendNextRightAway = () => {
        if (this.#halted || this.test_mode || this.ignore_visitor) {
            return;
        }
        if (this.#requestQueue.indexOf(this.#sendingUpTo) === -1) {
            this.#sendingUpTo = null;
            return;
        }
        this.#sendRequestFromQueue("send_request_queue");
    };

    /**
     *  Remove a request from the queue once the server accepted it
     *  @param {Object} sent - the request that was sent
     *  @param {Boolean} [queueChanged] - true when the queue was changed while the request was on its way
     */
    #removeSentRequest = (sent, queueChanged) => {
        if (!this.#tabStore && !queueChanged) {
            this.#requestQueue.shift();
            return;
        }
        // requests taken over from other tabs go first, so the queue can change while this one is on its way
        var index = this.#requestQueue.indexOf(sent);
        if (index !== -1) {
            this.#requestQueue.splice(index, 1);
        }
    };
    /**
     *  Drop the requests at the front of the queue that are older than the drop old request time (dort, in hours) of the
     *  SDK behavior settings, as each one comes up to be sent, instead of sending them
     */
    #dropOldRequests = () => {
        if (!(this.#SCDropOldRequestTime > 0)) {
            return;
        }
        var oldest = getMsTimestamp() - this.#SCDropOldRequestTime * 60 * 60 * 1000;
        var dropped = 0;
        while (this.#requestQueue.length > 0 && this.#requestQueue[0] && this.#requestQueue[0].timestamp < oldest) {
            this.#requestQueue.shift();
            dropped++;
        }
        if (dropped > 0) {
            this.#log(logLevelEnums.WARNING, "dropOldRequests, Dropped [" + dropped + "] request(s) older than [" + this.#SCDropOldRequestTime + "] hours");
            this.#HealthCheck.recordLogCode("w330", undefined, dropped);
            this.#saveRequestQueue();
        }
    };

    /**
     *  Makes room for one new request in a full request queue: requests older than the drop age go first, then the
     *  oldest ones, at most 100 of the overflow plus one, so that a queue far over its limit shrinks step by step
     */
    #makeRoomForRequest = () => {
        if (this.#requestQueue.length < this.#SCSizeReqQueue) {
            return;
        }
        this.#dropOldRequests();
        var overflow = this.#requestQueue.length - this.#SCSizeReqQueue;
        if (overflow < 0) {
            return;
        }
        var removals = Math.min(overflow, 100) + 1;
        this.#requestQueue.splice(0, removals);
        this.#log(logLevelEnums.WARNING, "makeRoomForRequest, The request queue is full, dropped the oldest [" + removals + "] request(s)");
        this.#HealthCheck.recordLogCode("w310");
    };

    #sendRequestFromQueue = (requestName, onSuccess) => {
        return new Promise((resolve) => {
            if (this.#offlineMode) {
                resolve(false);
                return;
            }

            if (this.#requestQueue.length === 0) {
                resolve(false);
                return;
            }

            if (!this.#readyToProcess || this.#isInBackoff || getTimestamp() <= this.#failTimeout) {
                resolve(false);
                return;
            }

            // checked before the queue is marked busy: no answer comes back while networking is off
            if (!this.#SCNetwork) {
                resolve(false);
                return;
            }

            if (this.#holding()) {
                resolve(false);
                return;
            }

            this.#takeBackWhenSendable(false);
            if (this.#waitingToRetry) {
                resolve(false);
                return;
            }

            this.#dropOldRequests();
            if (this.#requestQueue.length === 0) {
                resolve(false);
                return;
            }

            this.#readyToProcess = false;
            var params = this.#requestQueue[0];
            params.rr = this.#requestQueue.length - 1;
            this.#requestOnItsWay = params;
            this.#saveRequestQueue();
            var queueEpoch = this.#queueEpoch;
            this.#makeNetworkRequest(requestName, this.url + this.#apiPath, params, (err, parameters, status, responseText) => {
                this.#requestOnItsWay = null;
                if (err) {
                    this.#failTimeout = getTimestamp() + this.#failTimeoutAmount;
                    this.#HealthCheck.logFailedNetworkRequest(status, responseText);
                }
                else {
                    this.#removeSentRequest(params, queueEpoch !== this.#queueEpoch);
                    this.#checkBackoffConditions(parameters);
                    if ((this.#serverConfigAfterMerge || this.#remoteConfigAfterMerge) && !this.#mergeRequestUnsent()) {
                        this.#fetchAfterMerge();
                    }
                    this.#flushDeferredRequests();
                    this.#consentTold(params.consent);
                    if (onSuccess) {
                        try {
                            onSuccess(parameters);
                        }
                        catch (e) {
                            this.#log(logLevelEnums.DEBUG, "sendRequestFromQueue, onSuccess handler threw");
                        }
                    }
                }
                this.#saveRequestQueue();
                this.#readyToProcess = true;
                resolve(!err);
                if (!err) {
                    // a microtask, not a timer: background tabs slow timers down, and a fake handler answers synchronously
                    Promise.resolve().then(this.#sendNextRightAway);
                }
                else if (this.#tabStore && document.hidden) {
                    // a tab in the background can be closed without any further event, the shared storage keeps what it could not send
                    this.#handOver();
                }
            }, false);
        });
    }

    /**
     * The time of the call the SDK is running, in seconds: the time it was made for a call that waited in Countly.q before
     * init, otherwise now
     * @returns {number} seconds since epoch
     */
    #callTime = () => (this.#replayTime ? Math.floor(this.#replayTime / 1000) : getTimestamp());

    /**
     * Process queued calls
     * @memberof Countly._internals
     */
    #processAsyncQueue = () => {
        if (typeof Countly === "undefined" || typeof Countly.i === "undefined") {
            this.#log(logLevelEnums.DEBUG, "Countly is not finished initialization yet, will process the queue after initialization is done");
            return;
        }

        const q = Countly.q.splice(0, Countly.q.length);
        // another instance leaves the main instance's calls, unaddressed ones included, for the main instance to run in their order
        var forMainInstance = [];
        for (let i = 0; i < q.length; i++) {
            let req = q[i];
            if (!this.#global && !this.#isForSecondaryInstance(req)) {
                forMainInstance.push(req);
                continue;
            }
            this.#log(logLevelEnums.DEBUG, "Processing queued calls:" + req);
            try {
                if (typeof req === "function") {
                    this.#replayTime = typeof req.clyCalledAt === "number" ? req.clyCalledAt : null;
                    try {
                        req();
                    }
                    finally {
                        this.#replayTime = null;
                    }
                }
                else if (Array.isArray(req) && req.length > 0) {
                    var inst = this;
                    var arg = 0;
                    // check if it is meant for other tracker
                    try {
                        if (Countly.i[req[arg]]) {
                            inst = Countly.i[req[arg]];
                            arg++;
                        }
                    } catch (error) {
                        // possibly first init and no other instance
                        this.#log(logLevelEnums.DEBUG, "No instance found for the provided key while processing async queue");
                        Countly.q.push(req); // return it back to queue and continue to the next one
                        continue;
                    }
                    if (typeof inst[req[arg]] === "function") {
                        inst[req[arg]].apply(inst, req.slice(arg + 1));
                    }
                    // Add interfaces you add to here for async queue to work
                    else if (req[arg].indexOf("userData.") === 0) {
                        var userdata = req[arg].replace("userData.", "");
                        if (typeof inst.userData[userdata] === "function") {
                            inst.userData[userdata].apply(inst, req.slice(arg + 1));
                        }
                    }
                    else if (req[arg].indexOf("content.") === 0) {
                        var contentMethod = req[arg].replace("content.", "");
                        if (typeof inst.content[contentMethod] === "function") {
                            inst.content[contentMethod].apply(inst, req.slice(arg + 1));
                        }
                    }
                    else if (req[arg].indexOf("remoteConfig.") === 0) {
                        var remoteConfigMethod = req[arg].replace("remoteConfig.", "");
                        if (typeof inst.remoteConfig[remoteConfigMethod] === "function") {
                            inst.remoteConfig[remoteConfigMethod].apply(inst, req.slice(arg + 1));
                        }
                    }
                    else if (req[arg].indexOf("feedback.") === 0) {
                        var feedbackMethod = req[arg].replace("feedback.", "");
                        if (typeof inst.feedback[feedbackMethod] === "function") {
                            inst.feedback[feedbackMethod].apply(inst, req.slice(arg + 1));
                        }
                    }
                    else if (typeof Countly[req[arg]] === "function") {
                        Countly[req[arg]].apply(Countly, req.slice(arg + 1));
                    }
                }
            }
            catch (error) {
                this.#log(logLevelEnums.ERROR, "processAsyncQueue, A queued call threw and was skipped: " + error);
                this.#HealthCheck.recordLogCode("e901");
            }
        }
        if (forMainInstance.length > 0) {
            Countly.q.unshift.apply(Countly.q, forMainInstance);
        }
    }

    /**
     * Tells whether a queued call is addressed by its app key to an instance other than the main one
     * @param {*} req - queued call
     * @returns {Boolean} true when the call names another instance's app key first
     */
    #isForSecondaryInstance = (req) => {
        return Array.isArray(req) && typeof req[0] === "string" && req[0] !== Countly.app_key && !!Countly.i[req[0]];
    }

    /**
     *  Get device ID, stored one, or generate new one
     *  @memberof Countly._internals
     *  @returns {String} device id
     */
    #getStoredIdOrGenerateId = () => {
        var storedDeviceId = this.#getValueFromStorage("cly_id");
        if (storedDeviceId) {
            this.#deviceIdType = this.#getValueFromStorage("cly_id_type");
            return storedDeviceId;
        }
        return this.#shownId || generateUUID();
    }

    /**
     *  What a page that is not opened yet can already ask for, as pages put the device ID in links: the ID its visitor will
     *  have, with its type, and the stored remote config. The ID is found in the order of the start, without storing
     *  anything; the start takes an ID that is generated here
     *  @param {Object} ob - the init options
     */
    #showVisitor = (ob) => {
        this.#remoteConfigs = this.#getValueFromStorage("cly_remote_configs") || {};
        var stored = this.clearStoredId ? null : this.#getValueFromStorage("cly_id");
        var inLink = /[?&]cly_device_id=([^&]+)/.exec("&" + (this.getSearchQuery() || ""));
        var given = getConfig("device_id", ob, undefined);
        if (inLink) {
            try {
                inLink = decodeURIComponent(inLink[1]);
            }
            catch (e) {
                this.#log(logLevelEnums.DEBUG, "showVisitor, The device ID in the address is not encoded: " + e);
                inLink = inLink[1];
            }
        }
        if (stored && stored !== "[CLY]_temp_id") {
            this.device_id = stored;
            this.#deviceIdType = this.#getValueFromStorage("cly_id_type") || DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
        }
        else if (inLink && inLink !== "[CLY]_temp_id") {
            this.device_id = inLink;
            this.#deviceIdType = DeviceIdTypeInternalEnums.URL_PROVIDED;
        }
        else if (given) {
            this.device_id = String(given);
            this.#deviceIdType = DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED;
        }
        else if (this.#offlineMode || stored) {
            this.device_id = "[CLY]_temp_id";
            this.#deviceIdType = DeviceIdTypeInternalEnums.TEMPORARY_ID;
        }
        else {
            this.#shownId = generateUUID();
            this.device_id = this.#shownId;
        }
    };

    /**
     *  The device ID and type stored when offline mode started after init, which disable_offline_mode returns to
     *  @returns {?Object} { id, type }, or null when none is stored
     */
    #readIdBeforeOfflineMode = () => {
        var stored = this.#getValueFromStorage("cly_id_before_offline");
        if (!stored || typeof stored.id !== "string" || !stored.id || stored.id === "[CLY]_temp_id") {
            return null;
        }
        return { id: stored.id, type: typeof stored.type === "number" ? stored.type : DeviceIdTypeInternalEnums.DEVELOPER_SUPPLIED };
    }

    /**
     *  Check if value is in UUID format
     *  @memberof Countly._internals
     * @param {string} providedId -  Id to check
     *  @returns {Boolean} true if it is in UUID format
     */
    #isUUID = (providedId) => {
        return /[0-9a-fA-F]{8}\-[0-9a-fA-F]{4}\-4[0-9a-fA-F]{3}\-[0-9a-fA-F]{4}\-[0-9a-fA-F]{12}/.test(providedId);
    }

    /**
     *  Get and return user agentAgent
     *  @memberof Countly._internals
     *  @returns {string} returns userAgent string
     */
    #getUA = () => {
        if (this.metrics && this.metrics._ua) {
            return this.metrics._ua;
        }
        return currentUserAgentString();
    }

    /**
     * Basic browser name/version parsing fallback from UA string.
     * @private
     * @param {string} ua - raw user agent string
     * @returns {{name: string|null, version: string|null}}
     */
    #getBrowserInfoFromUA = (ua) => {
        if (!ua || typeof ua !== "string") {
            return { name: null, version: null };
        }

        var patterns = [
            { name: "Edge", regex: /Edg\/([\d\.]+)/ },
            { name: "Opera", regex: /OPR\/([\d\.]+)/ },
            { name: "Chrome", regex: /Chrome\/([\d\.]+)/ },
            { name: "Firefox", regex: /Firefox\/([\d\.]+)/ },
            { name: "Safari", regex: /Version\/([\d\.]+).*Safari/ }
        ];

        for (var i = 0; i < patterns.length; i++) {
            var match = ua.match(patterns[i].regex);
            if (match && match[1]) {
                return { name: patterns[i].name, version: match[1] };
            }
        }

        return { name: null, version: null };
    }

    /**
     *  Get metrics of the browser or config object
     *  @memberof Countly._internals
     *  @returns {Object} Metrics object
     */
    #getMetrics = () => {
        var metrics = JSON.parse(JSON.stringify(this.metrics || {}));

        // getting app version
        metrics._app_version = metrics._app_version || this.app_version;
        metrics._ua = metrics._ua || currentUserAgentString();

        // getting resolution
        var resolution = this.#getResolution();
        if (resolution) {
            var formattedRes = "" + resolution.width + "x" + resolution.height;
            metrics._resolution = metrics._resolution || formattedRes;
        }

        // getting density ratio
        if (isBrowser && window.devicePixelRatio) {
            metrics._density = metrics._density || window.devicePixelRatio;
        }

        // getting locale
        var locale = navigator.language || navigator.browserLanguage || navigator.systemLanguage || navigator.userLanguage;
        if (typeof locale !== "undefined") {
            metrics._locale = metrics._locale || locale;
        }

        if (isBrowser && navigator.userAgentData && navigator.userAgentData.platform) {
            metrics._os = metrics._os || navigator.userAgentData.platform;
        }

        var detectedDeviceType = userAgentDeviceDetection();
        if (detectedDeviceType === "phone") {
            detectedDeviceType = "mobile";
        }
        metrics._device_type = metrics._device_type || detectedDeviceType;

        if (this.#uaClientHints && typeof this.#uaClientHints === "object") {
            if (this.#uaClientHints.platform) {
                metrics._os = metrics._os || this.#uaClientHints.platform;
            }

            var osVersionFromHints = this.#uaClientHints.windowsVersion || this.#uaClientHints.platformVersion;
            if (osVersionFromHints) {
                metrics._os_version = metrics._os_version || osVersionFromHints;
            }

            if (this.#uaClientHints.model) {
                metrics._device = metrics._device || this.#uaClientHints.model;
            }

            if (this.#uaClientHints.browserName) {
                metrics._browser = metrics._browser || this.#uaClientHints.browserName;
            }

            if (this.#uaClientHints.browserVersion) {
                metrics._browser_version = metrics._browser_version || this.#uaClientHints.browserVersion;
            }

            if (this.#uaClientHints.windowsVersion) {
                metrics._os = metrics._os || "Windows";
                metrics._os_version = metrics._os_version || this.#uaClientHints.windowsVersion;
            }

            this.#log(logLevelEnums.DEBUG, "ua_logic, metrics enriched from hints:[" + JSON.stringify({
                _os: metrics._os,
                _os_version: metrics._os_version,
                _device: metrics._device,
                _device_type: metrics._device_type,
                _browser: metrics._browser,
                _browser_version: metrics._browser_version
            }) + "]");
        }
        else {
            if (this.#uaClientHintsStatus === "pending") {
                this.#log(logLevelEnums.DEBUG, "ua_logic, high-entropy hints are still pending, using fallback metrics for now");
            }
            else {
                this.#log(logLevelEnums.DEBUG, "ua_logic, no high-entropy hints available, using UA fallback parsing");
            }
        }

        if (!metrics._browser || !metrics._browser_version) {
            var browserInfo = this.#getBrowserInfoFromUA(metrics._ua);
            metrics._browser = metrics._browser || browserInfo.name;
            metrics._browser_version = metrics._browser_version || browserInfo.version;
        }

        if (this.#isReferrerUsable()) {
            metrics._store = metrics._store || document.referrer;
        }

        this.#log(logLevelEnums.DEBUG, "Got metrics", metrics);
        return metrics;
    }

    /**
     * returns the resolution of the device
     * @param {bool} getViewPort - get viewport
     * @returns {object} resolution object: {width: 1920, height: 1080, orientation: 0}
     */
    #getResolution = (getViewPort) => {
        this.#log(logLevelEnums.DEBUG, "Getting the resolution of the device");
        if (!isBrowser || !screen) {
            this.#log(logLevelEnums.DEBUG, "No screen available");
            return null;
        };

        var width = (screen.width) ? parseInt(screen.width) : 0;
        var height = (screen.height) ? parseInt(screen.height) : 0;

        if (getViewPort) {
            const viewportWidth = window.innerWidth;
            const viewportHeight = window.innerHeight;
            const layoutWidth = document.documentElement.clientWidth;
            const layoutHeight = document.documentElement.clientHeight;
            const visibleWidth = Math.min(viewportWidth, layoutWidth);
            const visibleHeight = Math.min(viewportHeight, layoutHeight);

            width = visibleWidth ? parseInt(visibleWidth) : width;
            height = visibleHeight ? parseInt(visibleHeight) : height;
        }

        if (width === 0 || height === 0) {
            this.#log(logLevelEnums.DEBUG, "Screen width or height is non existent");
            return null;
        }
        var iOS = !!navigator.platform && /iPad|iPhone|iPod/.test(navigator.platform);
        // the resolution metric is in device pixels like the iOS SDK's; content is placed in CSS pixels
        if (iOS && window.devicePixelRatio && !getViewPort) {
            this.#log(logLevelEnums.VERBOSE, "Mobile Mac device detected, adjusting resolution");
            // ios provides dips, need to multiply
            width = Math.round(width * window.devicePixelRatio);
            height = Math.round(height * window.devicePixelRatio);
        }
        return { width: width, height: height };
    };

    /**
     *  @memberof Countly._internals
     * document.referrer returns the full URL of the page the user was on before they came to your site.
     * If the user open your site from bookmarks or by typing the URL in the address bar, then document.referrer is an empty string.
     * Inside an iframe, document.referrer will initially be set to the same value as the href of the parent window's Window.location. 
     * 
     * @param {string} customReferrer - custom referrer for testing
     * @returns {boolean} true if document.referrer is not empty string, undefined, current host or in the ignore list.
     */
    #isReferrerUsable = (customReferrer) => {
        if (!isBrowser) {
            return false;
        }
        var referrer = customReferrer || document.referrer;
        var isReferrerLegit = false;

        // do not report referrer if it is empty string or undefined
        if (typeof referrer === "undefined" || referrer.length === 0) {
            this.#log(logLevelEnums.DEBUG, "Invalid referrer:[" + referrer + "], ignoring.");
        }
        else {
            // dissect the referrer (check urlParseRE's comments for more info on this process)
            var matches = urlParseRE.exec(referrer); // this can return null
            if (!matches) {
                this.#log(logLevelEnums.DEBUG, "Referrer is corrupt:[" + referrer + "], ignoring.");
            }
            else if (!matches[11]) {
                this.#log(logLevelEnums.DEBUG, "No path found in referrer:[" + referrer + "], ignoring.");
            }
            else if (matches[11] === window.location.hostname) {
                this.#log(logLevelEnums.DEBUG, "Referrer is current host:[" + referrer + "], ignoring.");
            }
            else {
                if (this.#ignoreReferrers && this.#ignoreReferrers.length) {
                    isReferrerLegit = true;
                    for (var k = 0; k < this.#ignoreReferrers.length; k++) {
                        if (referrer.indexOf(this.#ignoreReferrers[k]) >= 0) {
                            this.#log(logLevelEnums.DEBUG, "Referrer in ignore list:[" + referrer + "], ignoring.");
                            isReferrerLegit = false;
                            break;
                        }
                    }
                }
                else {
                    this.#log(logLevelEnums.DEBUG, "Valid referrer:[" + referrer + "]");
                    isReferrerLegit = true;
                }
            }
        }

        return isReferrerLegit;
    }

    /**
     *  Print a log line to the console when debug is on, pass it to the log listener when one is set, and gather it when log gathering wants it and its consent is given
     * @param {string} level - log level (error, warning, info, debug, verbose)
     * @param {string} message - any string message
     * @param {*} [third] - optional value appended to the message, serialized when it is an object
     * @memberof Countly._internals
     */
    #log = (level, message, third) => {
        if (level === logLevelEnums.ERROR) {
            this.#HealthCheck.logError();
        }
        else if (level === logLevelEnums.WARNING) {
            this.#HealthCheck.logWarning();
        }
        var shouldPrint = this.debug && typeof console !== "undefined";
        var levelChar = logLevelToWireChar[level] || "d";
        var shouldCapture = this.#logLineWanted(levelChar);
        if (!shouldPrint && !shouldCapture && !this.#logListener) {
            return;
        }
        // parse the arguments into a string if it is an object
        if (third && typeof third === "object") {
            try {
                third = JSON.stringify(third);
            }
            catch (ex) {
                third = "[unserializable]";
            }
        }
        // append app_key to the start of the message if it is not the first instance (for multi instancing)
        if (!this.#global) {
            message = "[" + this.app_key + "] " + message;
        }
        // if the provided level is not a proper log level re-assign it as [DEBUG]
        if (!level) {
            level = logLevelEnums.DEBUG;
        }
        var body = "[Countly] " + message + (third ? " " + third : "");
        // the gathered line carries its level in its own field, so the prefix is left off
        if (shouldCapture) {
            this.#captureLogLine(levelChar, body, this.#logLineConsent(message));
        }
        if (this.#logListener) {
            try {
                this.#logListener(body, logLevelToListenerName[level] || "debug");
            }
            catch (ex) {
                if (shouldPrint) {
                    // eslint-disable-next-line no-console
                    console.error("[ERROR] [Countly] log, the log listener threw an error: " + ex);
                }
            }
        }
        if (shouldPrint) {
            // eslint-disable-next-line no-shadow
            var log = level + body;
            // decide on the console
            if (level === logLevelEnums.ERROR) {
                // eslint-disable-next-line no-console
                console.error(log);
            }
            else if (level === logLevelEnums.WARNING) {
                // eslint-disable-next-line no-console
                console.warn(log);
            }
            else if (level === logLevelEnums.INFO) {
                // eslint-disable-next-line no-console
                console.info(log);
            }
            else if (level === logLevelEnums.VERBOSE) {
                // eslint-disable-next-line no-console
                console.log(log);
            }
            // if none of the above must be [DEBUG]
            else {
                // eslint-disable-next-line no-console
                console.debug(log);
            }
        }
    }

    /**
     * Tells whether a log line of the given level would be gathered right now.
     * Every level is wanted while the server has not decided yet, so the init lines exist when a
     * directive adopts them; lines produced while a log batch is being enqueued or sent are never
     * wanted, or every batch would describe the previous one.
     * @param {String} levelChar - wire character of the line's level
     * @returns {Boolean} true when the line should be captured
     */
    #logLineWanted = (levelChar) => {
        if (this.#logCaptureInProgress || this.#logTransportInProgress) {
            return false;
        }
        var state = this.#SCLogGathering;
        if (!state.decided) {
            return true;
        }
        return state.enabled && state.levels.indexOf(levelChar) !== -1;
    }

    /**
     * The consent a log line needs to be gathered: that of the method it comes from (logLineConsent).
     * @param {String} message - the message as passed to #log
     * @returns {?String} the feature name, or null for a line of no known method, which needs both "events" and "users" consent
     */
    #logLineConsent = (message) => {
        var text = message + "";
        var end = text.charAt(0) === "[" ? text.indexOf("]") + 1 : text.indexOf(",");
        var method = end > 0 ? text.substring(0, end) : "";
        return Object.prototype.hasOwnProperty.call(logLineConsent, method) ? logLineConsent[method] : null;
    }

    /**
     * Tells whether a log line needing the given consent may be gathered now.
     * @param {?String} need - what #logLineConsent returned for the line
     * @returns {Boolean} true when consent is not required or is given
     */
    #logConsentGiven = (need) => {
        if (!this.#SCEnableConsentRequired) {
            return true;
        }
        return need ? this.#hasConsent(need) : this.#hasConsent(featureEnums.EVENTS) && this.#hasConsent(featureEnums.USERS);
    }

    /**
     * The features a name stands for: the feature itself, or the features of a group and of the groups in it
     * @param {String} name - name of a feature or a group
     * @param {Array<String>} [seen] - the names already looked at, as groups can contain each other
     * @returns {Array<String>} names of features, without the ones the SDK does not know
     */
    #featuresOf = (name, seen) => {
        seen = seen || [];
        if (!this.#consents[name] || seen.indexOf(name) !== -1) {
            return [];
        }
        seen.push(name);
        if (!this.#consents[name].features) {
            return [name];
        }
        return this.#consents[name].features.reduce((all, feature) => all.concat(this.#featuresOf(feature, seen)), []);
    };

    /**
     * Tells whether consent is given for a feature, without the log line check_consent writes. Before the consents are
     * read at start-up, as for a log line the constructor writes, no consent is given.
     * @param {String} feature - name of the feature
     * @returns {Boolean} true when consent is given
     */
    #hasConsent = (feature) => !!(this.#consents && this.#consents[feature] && this.#consents[feature].optin);

    /**
     * Runs fn with log capture paused when the request carries a log batch, so the lines that
     * describe uploading gathered logs are never gathered themselves.
     * @param {Object} params - request parameters
     * @param {Function} fn - work to run
     * @returns {*} whatever fn returns
     */
    #forRequest = (params, fn) => this.#withoutLogCapture(!!(params && params.sdk_logs), fn);

    /**
     * Runs fn without gathering the log lines it produces when pause is true.
     * @param {Boolean} pause - true to pause log capture while fn runs
     * @param {Function} fn - work to run
     * @returns {*} whatever fn returns
     */
    #withoutLogCapture = (pause, fn) => {
        if (!pause) {
            return fn();
        }
        var paused = this.#logTransportInProgress;
        this.#logTransportInProgress = true;
        try {
            return fn();
        }
        finally {
            this.#logTransportInProgress = paused;
        }
    }

    /**
     * Puts log gathering back to its initial state and drops everything gathered.
     * @param {Boolean} decided - true when no directive is expected any more, false to capture speculatively until the server answers
     */
    #resetLogGathering = (decided) => {
        this.#SCLogGathering = {
            enabled: false,
            decided: decided,
            gatherId: null,
            levels: logGatheringDefaultValues.ALLOWED_LEVELS,
            batchSize: logGatheringDefaultValues.BATCH_SIZE
        };
        this.#logBuffer = [];
        this.#logHeld = [];
        this.#logBufferDropped = 0;
        this.#logCaptureInProgress = false;
        this.#logTransportInProgress = false;
        this.#lastLogFlushTime = Date.now();
    }

    /**
     * Drops every gathered line, the lines held for consent and the drop count, logging how many went.
     * @param {String} reason - why the lines are dropped, for the log line
     */
    #dropLogBuffer = (reason) => {
        var count = this.#logBuffer.length + this.#logHeld.length;
        this.#logBuffer = [];
        this.#logHeld = [];
        this.#logBufferDropped = 0;
        if (count > 0) {
            this.#log(logLevelEnums.DEBUG, "dropLogBuffer, " + reason + ", discarding [" + count + "] gathered lines");
        }
    }

    /**
     * Settles the provisional window as "not gathered" when it is certain no directive is coming.
     * @param {String} reason - why the window closed, for the log line
     */
    #resolveProvisionalLogs = (reason) => {
        if (this.#SCLogGathering.decided) {
            return;
        }
        this.#SCLogGathering.decided = true;
        this.#dropLogBuffer(reason);
    }

    /**
     * Apply the operator driven internal log gathering configuration ('lg' key of a live server config response).
     * Starts gathering, drops lines that belong to another gather id and flushes the tail once when gathering is switched off.
     * @param {Object} lg - log gathering object of the server config, absent when the server is not gathering this device
     */
    #applyLogGatheringConfig = (lg) => {
        var previousState = this.#SCLogGathering;
        if (typeof lg === "undefined" || lg === null) {
            lg = { e: false };
        }
        if (typeof lg !== "object" || Array.isArray(lg)) {
            this.#log(logLevelEnums.WARNING, "applyLogGatheringConfig, Ignoring malformed log gathering configuration");
            this.#HealthCheck.recordLogCode("w121");
            return;
        }
        var enabled = lg.e === true;
        var receivedId = (typeof lg.i === "string" && lg.i.length > 0) ? lg.i : null;
        var levels = logGatheringDefaultValues.ALLOWED_LEVELS;
        if (typeof lg.l === "string") {
            levels = "";
            for (var lvl = 0; lvl < lg.l.length; lvl++) {
                if (logGatheringDefaultValues.ALLOWED_LEVELS.indexOf(lg.l[lvl]) !== -1 && levels.indexOf(lg.l[lvl]) === -1) {
                    levels += lg.l[lvl];
                }
            }
            // a level string with nothing usable would arm a gather that captures nothing
            if (levels.length === 0) {
                levels = logGatheringDefaultValues.ALLOWED_LEVELS;
            }
        }
        var batchSize = logGatheringDefaultValues.BATCH_SIZE;
        if (typeof lg.b === "number" && isFinite(lg.b) && lg.b > 0) {
            batchSize = Math.min(Math.max(Math.floor(lg.b), logGatheringDefaultValues.MIN_BATCH_SIZE), logGatheringDefaultValues.MAX_BUFFERED_LINES);
        }
        if (enabled && !receivedId) {
            this.#log(logLevelEnums.WARNING, "applyLogGatheringConfig, Log gathering was enabled without a gather id, will not gather");
            this.#HealthCheck.recordLogCode("w121");
            enabled = false;
        }
        var idChanged = !!receivedId && receivedId !== previousState.gatherId;
        var wasUndecided = !previousState.decided;
        this.#SCLogGathering = {
            enabled: enabled,
            decided: true,
            // a stop carries no id, keep the old one so the tail can still be attributed
            gatherId: receivedId || previousState.gatherId,
            levels: levels,
            batchSize: batchSize
        };
        if (wasUndecided) {
            if (enabled) {
                // provisional lines were captured at every level, apply the filter now that it is known
                var kept = this.#logBuffer.filter((line) => levels.indexOf(line.l) !== -1);
                this.#logBuffer = kept;
                this.#logHeld = this.#logHeld.filter((held) => levels.indexOf(held.line.l) !== -1);
                this.#log(logLevelEnums.INFO, "applyLogGatheringConfig, Adopting [" + kept.length + "] lines captured before the directive arrived, including init, and holding [" + this.#logHeld.length + "] until their consent is given");
            }
            else {
                this.#dropLogBuffer("not gathered");
            }
        }
        else if (idChanged) {
            this.#dropLogBuffer("gathered for the previous gather id");
        }
        if (enabled && (!previousState.enabled || idChanged)) {
            this.#lastLogFlushTime = Date.now();
            this.#log(logLevelEnums.INFO, "applyLogGatheringConfig, Log gathering started for id:[" + this.#SCLogGathering.gatherId + "], levels:[" + levels + "], batch size:[" + batchSize + "]");
        }
        else if (!enabled && previousState.enabled) {
            // the server accepts one tail batch after a stop
            this.#log(logLevelEnums.INFO, "applyLogGatheringConfig, Log gathering stopped, flushing the gathered lines");
            this.#logHeld = [];
            this.#flushLogBuffer();
        }
    }

    /**
     * Buffer a single formatted log line for the ongoing gather, or hold it in memory until its consent is given.
     * The caller has already checked that the line is wanted.
     * @param {String} levelChar - wire character of the line's level
     * @param {String} message - the fully formatted log line
     * @param {?String} need - the consent the line needs, as #logLineConsent returns it
     */
    #captureLogLine = (levelChar, message, need) => {
        var line = message;
        if (message.length > logGatheringDefaultValues.MAX_MESSAGE_LENGTH) {
            // a copy, so the buffered line does not keep the whole original string alive
            line = (" " + message.substring(0, logGatheringDefaultValues.MAX_MESSAGE_LENGTH)).slice(1);
        }
        // not getMsTimestamp, it mutates the shared unique timestamp counter
        var entry = { t: Date.now(), l: levelChar, m: line };
        if (!this.#logConsentGiven(need)) {
            this.#logHeld.push({ line: entry, need: need });
            if (this.#logHeld.length > logGatheringDefaultValues.MAX_BUFFERED_LINES) {
                this.#logHeld.shift();
            }
            return;
        }
        this.#logBuffer.push(entry);
        this.#settleLogBuffer();
    }

    /**
     * Gather the held lines whose consent is given by now, in time order with the lines already buffered.
     */
    #releaseHeldLogLines = () => {
        if (!this.#logHeld || this.#logHeld.length === 0) {
            return;
        }
        var released = [];
        this.#logHeld = this.#logHeld.filter((held) => {
            if (this.#logConsentGiven(held.need)) {
                released.push(held.line);
                return false;
            }
            return true;
        });
        if (released.length > 0) {
            this.#logBuffer = this.#logBuffer.concat(released).sort((a, b) => a.t - b.t);
            this.#settleLogBuffer();
        }
    }

    /**
     * Keep the buffered lines within the line and character caps and move full batches into the request queue. Over the
     * character cap, a gather that can send moves what it holds into the request queue as smaller batches; otherwise the
     * oldest lines go. Dropped lines are counted.
     */
    #settleLogBuffer = () => {
        var buffer = this.#logBuffer;
        // the oldest lines go and the loss travels with the next batch as its drop count
        if (buffer.length > logGatheringDefaultValues.MAX_BUFFERED_LINES) {
            var overflow = buffer.length - logGatheringDefaultValues.MAX_BUFFERED_LINES;
            buffer.splice(0, overflow);
            this.#logBufferDropped += overflow;
        }
        // provisional lines have no gather id to be attributed to yet, so they wait, and so do lines while the SDK stands in for another user
        var canSend = !this.#standingInForAnotherUser && this.#SCLogGathering.decided;
        while (canSend && this.#logBuffer.length && this.#logBufferChars() > logGatheringDefaultValues.MAX_BUFFERED_CHARS) {
            var held = this.#logBuffer.length;
            this.#flushLogBuffer();
            if (this.#logBuffer.length >= held) {
                break;
            }
        }
        while (this.#logBuffer.length && this.#logBufferChars() > logGatheringDefaultValues.MAX_BUFFERED_CHARS) {
            this.#logBuffer.shift();
            this.#logBufferDropped++;
        }
        while (canSend && this.#logBuffer.length >= this.#SCLogGathering.batchSize) {
            var before = this.#logBuffer.length;
            this.#flushLogBuffer();
            if (this.#logBuffer.length >= before) {
                break;
            }
        }
    }

    /**
     * The number of characters the buffered log lines hold
     * @returns {Number} the characters of all buffered messages
     */
    #logBufferChars = () => {
        var chars = 0;
        for (var i = 0; i < this.#logBuffer.length; i++) {
            chars += this.#logBuffer[i].m.length;
        }
        return chars;
    };

    /**
     * Move one batch of gathered log lines into the request queue: at most the batch size, and at most the character cap
     * of the buffer. A batch the queue refuses goes back to the front of the buffer.
     */
    #flushLogBuffer = () => {
        var state = this.#SCLogGathering;
        var buffer = this.#logBuffer;
        if (!state.decided || !state.gatherId || buffer.length === 0) {
            return;
        }
        this.#logCaptureInProgress = true;
        try {
            var count = 0;
            var chars = 0;
            while (count < buffer.length && count < state.batchSize && (count === 0 || chars + buffer[count].m.length <= logGatheringDefaultValues.MAX_BUFFERED_CHARS)) {
                chars += buffer[count].m.length;
                count++;
            }
            var batch = buffer.splice(0, count);
            var dropped = this.#logBufferDropped;
            this.#logBufferDropped = 0;
            this.#lastLogFlushTime = Date.now();
            this.#log(logLevelEnums.INFO, "flushLogBuffer, Sending [" + batch.length + "] gathered log lines, [" + buffer.length + "] still buffered, [" + dropped + "] dropped");
            if (!this.#toRequestQueue({ sdk_logs: JSON.stringify({ i: state.gatherId, d: dropped, l: batch }) })) {
                buffer.unshift(...batch);
                this.#logBufferDropped += dropped;
            }
        }
        finally {
            this.#logCaptureInProgress = false;
        }
    }

    /**
     *  Decides to use which type of request method. A request outside the queue that carries the temporary device ID of
     *  offline mode is not sent, as the server would create a user for that placeholder; the queue holds such requests
     *  until offline mode ends and they get the real device ID
     *  @memberof Countly._internals
     *  @param {String} functionName - Name of the function making the request for more detailed logging
     *  @param {String} url - URL where to make request
     *  @param {Object} params - key value object with URL params
     *  @param {Function} callback - callback when request finished or failed
     *  @param {Boolean} useBroadResponseValidator - if true that means the expected response is either a JSON object or a JSON array, if false only JSON 
     *  @param {Boolean} forced - if true that means the request is forced and should be made regardless of the networking config
     */
    #makeNetworkRequest = (functionName, url, params, callback, useBroadResponseValidator, forced) => this.#forRequest(params, () => {
        // a visitor ignored at init has no device ID, and the server would store "undefined" as a user
        if (params && Object.prototype.hasOwnProperty.call(params, "device_id") && (typeof params.device_id === "undefined" || params.device_id === null || params.device_id === "")) {
            this.#log(logLevelEnums.WARNING, functionName + " Not sending a request without a device ID");
            if (typeof callback === "function") {
                callback(true, params);
            }
            return;
        }
        if (params && params.device_id === "[CLY]_temp_id" && functionName !== "send_request_queue" && functionName !== "journey_trigger_send_request") {
            this.#log(logLevelEnums.WARNING, functionName + " Not sending a request with the temporary device ID of offline mode");
            if (typeof callback === "function") {
                callback(true, params);
            }
            return;
        }
        if (this.#consentUndecided() && functionName !== "send_request_queue" && functionName !== "journey_trigger_send_request") {
            this.#log(logLevelEnums.DEBUG, functionName + " Not sending a request before the visitor decides about the consent");
            if (typeof callback === "function") {
                callback(true, params);
            }
            return;
        }
        if (!this.#SCNetwork && !forced) {
            this.#log(logLevelEnums.DEBUG, "Network request is disabled by the SCNetwork");
            return;
        }
        if (this.#mustWaitForQueue(functionName, params)) {
            this.#log(logLevelEnums.DEBUG, functionName + " Waits until the device ID change is sent");
            this.#deferredRequests.push([functionName, url, params, callback, useBroadResponseValidator, forced]);
            return;
        }
        if (params && typeof params.device_id !== "undefined" && typeof params.rr === "undefined") {
            params.rr = this.#requestQueue.length;
        }
        this.#generatedRequests.push({ functionName: functionName, url: url, params: params });
        
        // Use fake request handler if provided (for testing)
        if (this.#fakeRequestHandler) {
            this.#log(logLevelEnums.DEBUG, functionName + " Using fake request handler");
            try {
                var response = this.#fakeRequestHandler({ functionName: functionName, url: url, params: params });
                // Default to success response if handler returns nothing
                if (response === undefined) {
                    response = { status: 200, responseText: '{"result":"Success"}' };
                }
                // Allow handler to return false to skip callback entirely
                if (response === false) {
                    return;
                }
                var isError = response.status < 200 || response.status >= 300;
                if (typeof callback === "function") {
                    // answered like the real request paths: a failure passes the status code before the answer
                    if (isError) {
                        callback(true, params, response.status, response.responseText);
                    }
                    else {
                        callback(false, params, response.responseText);
                    }
                }
            }
            catch (e) {
                this.#log(logLevelEnums.ERROR, functionName + " Fake request handler error: " + e);
                if (typeof callback === "function") {
                    callback(true, params, "fake_handler_error");
                }
            }
            return;
        }
        
        if (!isBrowser) {
            this.#sendFetchRequest(functionName, url, params, callback, useBroadResponseValidator);
        }
        else if (this.#pageMayEnd() && this.#canSendWithKeepalive(params)) {
            this.#sendFetchRequest(functionName, url, params, callback, useBroadResponseValidator, true);
        }
        else {
            this.#sendXmlHttpRequest(functionName, url, params, callback, useBroadResponseValidator);
        }
    })

    /**
     *  Whether the page may end before a request is finished: the visitor is leaving it, or it is in the background, where
     *  a browser can close it at any time
     *  @returns {Boolean} true when the page may end
     */
    #pageMayEnd = () => {
        return document.hidden === true || (this.#leftAt !== null && getMsTimestamp() - this.#leftAt < leavingPageTime);
    }

    /**
     *  Whether a page can send a request with keepalive, so that the browser finishes it after the page is left. A request
     *  with custom headers can not, as some browsers refuse those together with keepalive, nor can one with a picture,
     *  which is larger than a browser allows. A fetch that the site or one of its tools replaced is not used: it can add
     *  the site's own headers, or answer in another form. Nor is it used where the requests are not kept in the tab's own
     *  storage, as with a storage object of the site: the next page finds the request on its way there and sends it again
     *  @param {Object} params - the request parameters
     *  @returns {Boolean} true when keepalive can be used
     */
    #canSendWithKeepalive = (params) => {
        return this.#tabStore && typeof fetch === "function" && /^function fetch\(\)\s*\{\s*\[native code\]\s*\}$/.test(String(fetch))
            && typeof AbortController === "function" && typeof Request === "function" && "keepalive" in Request.prototype
            && Object.keys(this.headers || {}).length === 0
            && !(params && (params._forceImageUpload || params.__imageUpload || params.imageData));
    }

    /**
     *  Compresses a request body when request compression is on, the current server said it reads gzip, no compressed
     *  request was refused since that answer, and the request URL has no query: the compression marker has to be the
     *  only query of the URL
     *  @memberof Countly._internals
     *  @param {String} body - url encoded request body, checksum included
     *  @param {String} url - URL the request goes to, before the marker is added
     *  @returns {Promise<Uint8Array|null>} the gzip bytes, or null when the body goes plain
     */
    #compressRequestBody = (body, url) => {
        if (!this.#requestCompressionEnabled || this.#requestCompressionBlocked || this.#gzipAcceptingUrl === null || this.#gzipAcceptingUrl !== this.url || url.indexOf("?") !== -1) {
            return Promise.resolve(null);
        }
        return gzipRequestBody(body).then((compressed) => {
            if (compressed) {
                this.#log(logLevelEnums.DEBUG, "The request body is sent gzip-compressed, [" + body.length + "] -> [" + compressed.length + "] bytes");
            }
            return compressed;
        });
    }

    /**
     *  Stops request compression after the server or something in front of it answered a compressed request without
     *  accepting it, until the next behavior settings answer says that the server reads compressed bodies, or the SDK
     *  starts again
     *  @memberof Countly._internals
     */
    #blockRequestCompression = () => {
        if (!this.#requestCompressionBlocked) {
            this.#requestCompressionBlocked = true;
            this.#log(logLevelEnums.INFO, "A compressed request was refused, requests are sent uncompressed until a behavior settings answer says that the server reads compressed bodies, or the SDK starts again");
        }
    }

    /**
     *  Making xml HTTP request
     *  @memberof Countly._internals
     *  @param {String} functionName - Name of the function making the request for more detailed logging
     *  @param {String} url - URL where to make request
     *  @param {Object} params - key value object with URL params
     *  @param {Function} callback - callback when request finished or failed
     *  @param {Boolean} useBroadResponseValidator - if true that means the expected response is either a JSON object or a JSON array, if false only JSON 
     */
    #sendXmlHttpRequest = (functionName, url, params, callback, useBroadResponseValidator) => {
        useBroadResponseValidator = useBroadResponseValidator || false;
        // a browser reports a timed out request both as done and as timed out, the caller hears of it once
        var answered = false;
        var answer = (...args) => {
            if (!answered && typeof callback === "function") {
                answered = true;
                callback(...args);
            }
        };
        try {
            this.#log(logLevelEnums.DEBUG, "Sending XML HTTP request");
            var xhr = new XMLHttpRequest();
            xhr.ontimeout = () => this.#forRequest(params, () => {
                this.#log(logLevelEnums.DEBUG, functionName + " timed out after 30 seconds");
                answer(true, params, 'timeout');
            });
            params = params || {};
            var isImage = params._forceImageUpload || (params.__imageUpload === true) || (params.imageData && (params.imageName || params.imageType));
            var paramSource = params;
            if (isImage) {
                // filter out binary-only keys from salted params
                var filtered = {};
                for (var fk in params) {
                    if (!Object.prototype.hasOwnProperty.call(params, fk)) {
                        continue; 
                    }
                    if (fk === "__imageUpload" || fk === "imageData" || fk === "imageName" || fk === "imageType" || fk === "type") {
                        continue; 
                    }
                    filtered[fk] = params[fk];
                }
                paramSource = filtered;
            }
            (isImage ? prepareFormFields(paramSource, this.salt) : prepareParams(paramSource, this.salt)).then(saltedData => {
                return (isImage ? Promise.resolve(null) : this.#compressRequestBody(saltedData, url)).then(compressedBody => [saltedData, compressedBody]);
            }).then(([saltedData, compressedBody]) => {
                var method = "POST";
                if (this.force_post || saltedData.length >= 2000) {
                    method = "POST";
                }
                if (isImage) {
                    xhr.open("POST", url, true);
                }
                else if (method === "GET") {
                    xhr.open("GET", url + "?" + saltedData, true);
                }
                else {
                    xhr.open("POST", compressedBody ? url + "?" + requestCompressionValues.URL_MARKER : url, true);
                    xhr.setRequestHeader("Content-type", "application/x-www-form-urlencoded");
                }
                try {
                    if ('timeout' in xhr) {
                        xhr.timeout = this.#requestTimeoutDuration;
                    }
                }
                catch (ex) {
                    // for IE11 InvalidStateError
                    this.#log(logLevelEnums.DEBUG, functionName + " could not set xhr.timeout: " + ex);
                }
                for (var header in this.headers) {
                    if (!Object.prototype.hasOwnProperty.call(this.headers, header)) {
                        continue;
                    }
                    if (isImage && header.toLowerCase() === "content-type") {
                        continue;
                    }
                    xhr.setRequestHeader(header, this.headers[header]);
                }
                
                // Track request start time for back-off mechanism
                var requestStartTime = Date.now();
                
                // fallback on error
                xhr.onreadystatechange = () => this.#forRequest(params, () => {
                    if (xhr.readyState === 4) {
                        // Calculate request duration for back-off mechanism
                        var requestEndTime = Date.now();
                        var requestDuration = requestEndTime - requestStartTime;
                        this.#lastRequestDuration = requestDuration;

                        this.#log(logLevelEnums.DEBUG, functionName + " HTTP request completed with status code: [" + xhr.status + "] and response: [" + xhr.responseText + "], duration: [" + requestDuration + "] seconds");
                        // response validation function will be selected to also accept JSON arrays if useBroadResponseValidator is true
                        var isResponseValidated;
                        if (useBroadResponseValidator) {
                            // JSON array/object both can pass
                            isResponseValidated = this.#isResponseValidBroad(xhr.status, xhr.responseText);
                        }
                        else {
                            // only JSON object can pass
                            isResponseValidated = this.#isResponseValid(xhr.status, xhr.responseText);
                        }
                        if (isResponseValidated) {
                            answer(false, params, xhr.responseText);
                        }
                        else {
                            this.#log(logLevelEnums.DEBUG, functionName + " Invalid response from server");
                            if (compressedBody && xhr.status !== 0) {
                                this.#blockRequestCompression();
                            }
                            answer(true, params, xhr.status, xhr.responseText);
                        }
                    }
                });
                if (isImage) {
                    var formData = this.#prepareImageUploadFormData(params, saltedData);
                    if (!formData) {
                        answer(true, params, 'invalid_formdata');
                        return;
                    }
                    xhr.send(formData);
                }
                else if (method === "GET") {
                    xhr.send();
                }
                else {
                    xhr.send(compressedBody || saltedData);
                }
            }).catch((err) => this.#forRequest(params, () => {
                this.#log(logLevelEnums.ERROR, functionName + " Could not make the XML HTTP request: " + err);
                answer(true, params);
            }));
        }
        catch (e) {
            // fallback
            this.#log(logLevelEnums.ERROR, functionName + " Something went wrong while making an XML HTTP request: " + e);
            answer(true, params);
        }
    }


    #createBlobFromBase64 = (base64Data, mimeType) => {
        if (!base64Data) {
            return null;
        }
        try {
            var bytes = base64ToBytes(base64Data);
            if (typeof Blob !== "undefined") {
                return new Blob([bytes], { type: mimeType || "application/octet-stream" });
            }
            if (typeof File !== "undefined") {
                try {
                    return new File([bytes], "avatar", { type: mimeType || "application/octet-stream" });
                }
                catch (fileError) {
                    this.#log(logLevelEnums.DEBUG, "createBlobFromBase64: Unable to create File instance: " + fileError);
                }
            }
        }
        catch (error) {
            this.#log(logLevelEnums.ERROR, "createBlobFromBase64 failed: " + error);
        }
        return null;
    }
    /**
     *  Builds the multipart body of an image upload
     *  @param {Object} params - request params holding the image
     *  @param {Array} fields - [key, value] pairs of the other fields, from prepareFormFields
     *  @returns {FormData|null} the body, or null when the image can not be read
     */
    #prepareImageUploadFormData = (params, fields) => {
        if (!params || !params.imageData) { return null; }
        var blob = this.#createBlobFromBase64(params.imageData, params.imageType);
        if (!blob || typeof FormData === 'undefined') { return null; }
        var fd = new FormData();
        fd.append('user_details[picture]', blob, params.imageName || 'avatar');
        for (var i = 0; i < (fields || []).length; i++) {
            fd.append(fields[i][0], fields[i][1]);
        }
        return fd;
    }

    /**
     *  Make a fetch request
     *  @memberof Countly._internals
     *  @param {String} functionName - Name of the function making the request for more detailed logging
     *  @param {String} url - URL where to make request
     *  @param {Object} params - key value object with URL params
     *  @param {Function} callback - callback when request finished or failed
     *  @param {Boolean} useBroadResponseValidator - if true that means the expected response is either a JSON object or a JSON array, if false only JSON 
     *  @param {Boolean} [keepalive] - true to let the browser finish the request after the page is left
     */
    #sendFetchRequest = (functionName, url, params, callback, useBroadResponseValidator, keepalive) => {
        useBroadResponseValidator = useBroadResponseValidator || false;
        var response;
        var timeoutId = null;
        var answered = false;
        /** Tells the caller once how the request ended, whatever goes wrong after that */
        var answer = function() {
            if (answered) {
                return;
            }
            answered = true;
            sdkClearTimeout(timeoutId);
            if (typeof callback === "function") {
                callback.apply(null, arguments);
            }
        };

        try {
            this.#log(logLevelEnums.DEBUG, "Sending Fetch request");

            // Prepare request options
            var headers = { "Content-type": "application/x-www-form-urlencoded" };
            var body = null;

            params = params || {};
            var isImage = params._forceImageUpload || (params.__imageUpload === true) || (params.imageData && (params.imageName || params.imageType));
            var paramSource = params;
            if (isImage) {
                var filtered = {};
                for (var pk in params) {
                    if (!Object.prototype.hasOwnProperty.call(params, pk)) { continue; }
                    if (pk === '__imageUpload' || pk === 'imageData' || pk === 'imageName' || pk === 'imageType' || pk === 'type') { continue; }
                    filtered[pk] = params[pk];
                }
                paramSource = filtered;
            }
            (isImage ? prepareFormFields(paramSource, this.salt) : prepareParams(paramSource, this.salt)).then(saltedData => {
                return (isImage ? Promise.resolve(null) : this.#compressRequestBody(saltedData, url)).then(compressedBody => [saltedData, compressedBody]);
            }).then(([saltedData, compressedBody]) => {
                if (!isImage) {
                    body = compressedBody || saltedData;
                    if (compressedBody) {
                        url += "?" + requestCompressionValues.URL_MARKER;
                    }
                }

                // Add custom headers
                for (var header in this.headers) {
                    headers[header] = this.headers[header];
                }

                // Track request start time for back-off mechanism
                var requestStartTime = Date.now();

                const controller = new AbortController();
                const signal = controller.signal;
                timeoutId = sdkSetTimeout(() => controller.abort(), this.#requestTimeoutDuration);

                // Make the fetch request
                var fetchBody = body;
                var fetchUrl = url;
                if (isImage) {
                    var formData = this.#prepareImageUploadFormData(params, saltedData);
                    if (!formData) {
                        answer(true, params, 'invalid_formdata');
                        return undefined;
                    }
                    // remove explicit content-type so browser sets boundary
                    if (headers['Content-type']) {
                        delete headers['Content-type']; 
                    }
                    fetchBody = formData;
                    fetchUrl = url.split('?')[0];
                }
                var options = {
                    method: "POST",
                    headers: headers,
                    body: fetchBody,
                    signal: signal
                };
                if (keepalive) {
                    options.keepalive = body.length <= keepaliveBytes;
                }
                return fetch(fetchUrl, options).then((res) => {
                    response = res;
                    return response.text();
                }).then((data) => this.#forRequest(params, () => {
                    var requestEndTime = Date.now();
                    var requestDuration = requestEndTime - requestStartTime;
                    this.#lastRequestDuration = requestDuration;
                    
                    if (isImage) {
                        this.#log(logLevelEnums.DEBUG, functionName + " image Fetch upload completed with status code: [" + response.status + "] and response: [" + data + "], duration: [" + requestDuration + "] seconds");
                    }
                    else {
                        this.#log(logLevelEnums.DEBUG, functionName + " Fetch request completed wit status code: [" + response.status + "] and response: [" + data + "], duration: [" + requestDuration + "] seconds");
                    }
                    var isResponseValidated;
                    if (useBroadResponseValidator) {
                        isResponseValidated = this.#isResponseValidBroad(response.status, data);
                    }
                    else {
                        isResponseValidated = this.#isResponseValid(response.status, data);
                    }

                    if (isResponseValidated) {
                        answer(false, params, data);
                    }
                    else {
                        this.#log(logLevelEnums.DEBUG, functionName + " Invalid response from server");
                        if (compressedBody) {
                            this.#blockRequestCompression();
                        }
                        answer(true, params, response.status, data);
                    }
                }), (error) => this.#forRequest(params, () => {
                    if (error && error.name === 'AbortError') {
                        this.#log(logLevelEnums.DEBUG, functionName + " timed out after 30 seconds");
                        answer(true, params, 'timeout');
                    }
                    else {
                        this.#log(logLevelEnums.DEBUG, functionName + " Failed Fetch request: " + error);
                        answer(true, params);
                    }
                }));
            }).catch((error) => this.#forRequest(params, () => {
                this.#log(logLevelEnums.ERROR, functionName + " Something went wrong with the Fetch request attempt: " + error);
                answer(true, params);
            }));
        }
        catch (e) {
            // fallback
            this.#log(logLevelEnums.ERROR, functionName + " Something went wrong with the Fetch request attempt: " + e);
            answer(true, params);
        }
    }

    /**
     * Check if the http response fits the bill of:
     * 1. The HTTP response code was successful (which is any 2xx code or code between 200 <= x < 300)
     * 2. The returned request is a JSON object
     * @memberof Countly._internals
     * @param {Number} statusCode - http incoming statusCode.
     * @param {String} str - response from server, ideally must be: {"result":"Success"} or should contain at least result field
     * @returns {Boolean} - returns true if response passes the tests 
     */
    #isResponseValid = (statusCode, str) => {
        // status code and response format check
        if (!(statusCode >= 200 && statusCode < 300)) {
            this.#log(logLevelEnums.DEBUG, "Http response status code:[" + statusCode + "] is not within the expected range");
            return false;
        }

        // Try to parse JSON
        try {
            var parsedResponse = JSON.parse(str);

            // check if parsed response is a JSON object, if not the response is not valid
            if (Object.prototype.toString.call(parsedResponse) !== "[object Object]") {
                this.#log(logLevelEnums.DEBUG, "Http response is not JSON Object");
                return false;
            }

            return Object.prototype.hasOwnProperty.call(parsedResponse, "result");
        }
        catch (e) {
            this.#log(logLevelEnums.DEBUG, "Http response is not JSON: " + e);
            return false;
        }
    }

    /**
     * Check if the http response fits the bill of:
     * 1. The HTTP response code was successful (which is any 2xx code or code between 200 <= x < 300)
     * 2. The returned request is a JSON object or JSON Array
     * @memberof Countly._internals
     * @param {Number} statusCode - http incoming statusCode.
     * @param {String} str - response from server, ideally must be: {"result":"Success"} or should contain at least result field
     * @returns {Boolean} - returns true if response passes the tests 
     */
    #isResponseValidBroad = (statusCode, str) => {
        // status code and response format check
        if (!(statusCode >= 200 && statusCode < 300)) {
            this.#log(logLevelEnums.DEBUG, "Http response status code:[" + statusCode + "] is not within the expected range");
            return false;
        }

        // Try to parse JSON
        try {
            var parsedResponse = JSON.parse(str);
            // check if parsed response is a JSON object or JSON array, if not it is not valid 
            if ((Object.prototype.toString.call(parsedResponse) !== "[object Object]") && (!Array.isArray(parsedResponse)) && parsedResponse !== "No content block found!") {
                this.#log(logLevelEnums.DEBUG, "Http response is not JSON Object nor JSON Array");
                return false;
            }

            // request should be accepted even if does not have result field
            return true;
        }
        catch (e) {
            this.#log(logLevelEnums.DEBUG, "Http response is not JSON: " + e);
            return false;
        }
    }

    /**
     *  Get max scroll position
     *  @memberof Countly._internals
     * 
     */
    #processScroll = () => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "processScroll, window object is not available. Not processing scroll.");
            return;
        }
        this.#scrollRegistryTopPosition = Math.max(this.#scrollRegistryTopPosition, window.scrollY, document.body.scrollTop, document.documentElement.scrollTop);
        this.#scrollRegistryWidth = Math.max(this.#scrollRegistryWidth, getDocWidth());
        this.#scrollRegistryHeight = Math.max(this.#scrollRegistryHeight, getDocHeight());
    }

    /**
     *  Start recording the scroll depth of the page shown now, with its address and size, so that the depth is recorded
     *  for this page also when a single-page app has already moved to the next page by the time it is recorded
     */
    #openScrollRegistry = () => {
        this.#isScrollRegistryOpen = true;
        this.#scrollRegistryTopPosition = 0;
        this.#scrollRegistryView = this.getViewUrl();
        this.#scrollRegistryWidth = getDocWidth();
        this.#scrollRegistryHeight = getDocHeight();
    }

    /**
     *  Process scroll data: the deepest scroll position of the page the scroll registry was opened for, with that page's
     *  address and size. While the same page is still shown, its current size counts too, as content can load later
     *  @memberof Countly._internals
     */
    #processScrollView = () => {
        if (!isBrowser) {
            this.#log(logLevelEnums.WARNING, "processScrollView, window object is not available. Not processing scroll view.");
            return;
        }
        if (this.#isScrollRegistryOpen) {
            this.#isScrollRegistryOpen = false;
            var view = this.#scrollRegistryView || this.getViewUrl();
            var height = this.#scrollRegistryHeight;
            var width = this.#scrollRegistryWidth;
            if (view === this.getViewUrl()) {
                height = Math.max(height, getDocHeight());
                width = Math.max(width, getDocWidth());
            }

            var viewportHeight = getViewportHeight();

            if (this.#mayWork(featureEnums.SCROLLS)) {
                var segments = {
                    type: "scroll",
                    y: this.#scrollRegistryTopPosition + viewportHeight,
                    width: width,
                    height: height,
                    view: view
                };
                if (this.track_domains) {
                    segments.domain = window.location.hostname;
                }
                this.#add_cly_events({
                    key: internalEventKeyEnums.ACTION,
                    segmentation: segments
                });
            }
        }
    }

    /**
     *  Fetches the current device Id type
     *  @memberof Countly._internals
     *  @returns {String} token - auth token
     */
    #getInternalDeviceIdType = () => {
        return this.#deviceIdType;
    }

    /**
     *  Set auth token
     *  @memberof Countly._internals
     *  @param {String} token - auth token
     */
    #setToken = (token) => {
        this.#setValueInStorage("cly_token", token);
    }

    /**
     *  Get auth token
     *  @memberof Countly._internals
     *  @returns {String} auth token
     */
    #getToken = () => {
        var token = this.#getValueFromStorage("cly_token");
        this.#removeValueFromStorage("cly_token");
        return token;
    }

    /**
     *  Get event queue
     *  @memberof Countly._internals
     *  @returns {Array} event queue
     */
    #getEventQueue = () => {
        return this.#eventQueue;
    }

    /**
     *  Get request queue
     *  @memberof Countly._internals
     *  @returns {Array} request queue
     */
    #getRequestQueue = () => {
        return this.#requestQueue;
    }

    /**
    * Returns contents of a cookie
    * @param {String} cookieKey - The key, name or identifier for the cookie
    * @returns {Varies} stored value
    */
    #readCookie = (cookieKey) => {
        var cookieID = cookieKey + "=";
        // array of all cookies available
        var cookieArray = document.cookie.split(";");
        for (var i = 0, max = cookieArray.length; i < max; i++) {
            // cookie from the cookie array to be checked
            var cookie = cookieArray[i];
            // get rid of empty spaces at the beginning
            while (cookie.charAt(0) === " ") {
                cookie = cookie.substring(1, cookie.length);
            }
            // return the cookie if it is the one we are looking for
            if (cookie.indexOf(cookieID) === 0) {
                var raw = cookie.substring(cookieID.length, cookie.length);
                // only values written with the prefix are encoded; any other value, also one written by an earlier version, is read as it is
                if (raw.indexOf(this.#encodedCookiePrefix) !== 0) {
                    return raw;
                }
                try {
                    return decodeURIComponent(raw.substring(this.#encodedCookiePrefix.length));
                }
                catch (e) {
                    return raw;
                }
            }
        }
        return null;
    }

    /**
     *  Creates new cookie or removes cookie with negative expiration
     *  @param {String} cookieKey - The key or identifier for the storage
     *  @param {String} cookieVal - Contents to store
     *  @param {Number} exp - Expiration in days
     */
    #createCookie = (cookieKey, cookieVal, exp) => {
        var date = new Date();
        date.setTime(date.getTime() + (exp * 24 * 60 * 60 * 1000));
        // TODO: If we offer the developer the ability to manipulate the expiration date in the future, this part must be reworked
        var expires = "; expires=" + date.toGMTString();
        var value = String(cookieVal);
        // a value is written as earlier versions wrote it, so they can still read it, unless a cookie cannot carry it as it is
        // eslint-disable-next-line no-control-regex
        if (/[;\u0000-\u001f\u007f]|^\s|\s$/.test(value) || value.indexOf(this.#encodedCookiePrefix) === 0) {
            value = this.#encodedCookiePrefix + encodeURIComponent(value);
        }
        document.cookie = cookieKey + "=" + value + expires + "; path=/";
    }

    /**
     *  Storage function that acts as getter, can be used for fetching data from local storage or cookies
     *  @memberof Countly._internals
     *  @param {String} key - storage key
     *  @param {Boolean} useLocalStorage - if false, will fallback to cookie storage
     *  @param {Boolean} useRawKey - if true, raw key will be used without any prefix
     *  @returns {Varies} values stored for key
     */
    #getValueFromStorage = (key, useLocalStorage, useRawKey) => {
        // check if we should use storage at all. If in worker context but no storage is available, return early
        if (this.storage === "none" || (typeof this.storage !== "object" && !isBrowser)) {
            this.#log(logLevelEnums.DEBUG, "Storage is disabled. Value with key: [" + key + "] won't be retrieved");
            return;
        }
        if (this.#heldValues[key]) {
            return this.#heldValues[key].value;
        }

        // apply namespace or app_key
        if (!useRawKey) {
            key = this.#storageAppKey + "/" + key;
            if (this.namespace) {
                key = stripTrailingSlash(this.namespace) + "/" + key;
            }
        }

        var data;
        // use dev provided storage if available
        if (this.storage && typeof this.storage === "object" && typeof this.storage.getItem === "function") {
            data = this.storage.getItem(key);
            return key.endsWith("cly_id") ? data : this.deserialize(data);
        }

        // developer set values takes priority
        if (useLocalStorage === undefined) {
            useLocalStorage = this.#lsSupport;
        }

        try {
            // Get value
            if (useLocalStorage) { // Native support
                data = localStorage.getItem(key);
            }
            else if (this.storage !== "localstorage") { // Use cookie
                data = this.#readCookie(key);
            }
            
            // we return early without parsing if we are trying to get the device ID. This way we are keeping it as a string incase it was numerical.
            if (key.endsWith("cly_id")) {
                return data;
            }
            
            return this.deserialize(data);
        } catch (error) {
            
        }
    }

    /**
     *  Storage function that acts as setter, can be used for setting data into local storage or as cookies
     *  @memberof Countly._internals
     *  @param {String} key - storage key
     *  @param {Varies} value - value to set for key
     *  @param {Boolean} useLocalStorage - if false, will fallback to storing as cookies
     *  @param {Boolean} useRawKey - if true, raw key will be used without any prefix
    */
    #setValueInStorage = (key, value, useLocalStorage, useRawKey) => {
        if (this.#storageDisabled(key) || typeof value === "undefined" || value === null) {
            return;
        }
        if (this.#holdsValue(key)) {
            this.#heldValues[key] = { value: value, useLocalStorage: useLocalStorage };
            return;
        }
        var storageKey = useRawKey ? key : this.#storageKey(key);
        var text;
        try {
            text = this.serialize(value);
        }
        catch (error) {
            this.#storageWriteFailed(storageKey, error);
            return;
        }
        this.#writeToStorage(storageKey, text, useLocalStorage);
    }

    /**
     *  Stores the device ID as it is, without serialize, as the SDK reads it back without deserialize
     *  @param {String} deviceId - the device ID
     */
    #setDeviceIdInStorage = (deviceId) => {
        if (this.#storageDisabled("cly_id") || typeof deviceId === "undefined" || deviceId === null) {
            return;
        }
        this.#writeToStorage(this.#storageKey("cly_id"), deviceId);
    }

    /**
     *  Whether storage is turned off: with storage "none", or outside a page without a storage object of the developer's
     *  @param {String} key - storage key, for the log
     *  @returns {Boolean} true when nothing is stored
     */
    #storageDisabled = (key) => {
        if (this.storage === "none" || (typeof this.storage !== "object" && !isBrowser)) {
            this.#log(logLevelEnums.DEBUG, "Storage is disabled. Value with key: " + key + " won't be stored");
            return true;
        }
        return false;
    }

    /**
     *  Writes text to the storage object of the developer, to localStorage or to a cookie
     *  @param {String} key - the full storage key
     *  @param {String} text - what to store
     *  @param {Boolean} [useLocalStorage] - if false, will fallback to storing as cookies
     */
    #writeToStorage = (key, text, useLocalStorage) => {
        try {
            if (typeof this.storage === "object" && typeof this.storage.setItem === "function") {
                this.storage.setItem(key, text);
            }
            else {
                // developer set values takes priority
                if (useLocalStorage === undefined) {
                    useLocalStorage = this.#lsSupport;
                }
                if (useLocalStorage) { // Native support
                    localStorage.setItem(key, text);
                }
                else if (this.storage !== "localstorage") { // Use Cookie
                    this.#createCookie(key, text, 30);
                }
            }
            this.#storageWriteFailing = false;
        }
        catch (error) {
            this.#storageWriteFailed(key, error);
        }
    }

    /**
     *  Logs and counts a failed storage write
     *  @param {String} key - the full storage key
     *  @param {*} error - why the write failed
     */
    #storageWriteFailed = (key, error) => {
        // counted once for a run of failed writes: each heartbeat writes again and would count the same failure
        if (!this.#storageWriteFailing) {
            this.#storageWriteFailing = true;
            this.#log(logLevelEnums.ERROR, "storage, Storing [" + key + "] failed, the SDK keeps working in memory: " + error);
            this.#HealthCheck.recordLogCode("e501");
        }
    }

    /**
     *  A function that can be used for removing data from local storage or cookies
     *  @memberof Countly._internals
     *  @param {String} key - storage key
     *  @param {Boolean} useLocalStorage - if false, will fallback to removing cookies
     *  @param {Boolean} useRawKey - if true, raw key will be used without any prefix
    */
    #removeValueFromStorage = (key, useLocalStorage, useRawKey) => {
        // check if we should use storage options at all
        if (this.storage === "none" || (typeof this.storage !== "object" && !isBrowser)) {
            this.#log(logLevelEnums.DEBUG, "Storage is disabled. Value with key: " + key + " won't be removed");
            return;
        }
        if (this.#holdsValue(key)) {
            this.#heldValues[key] = { value: null, useLocalStorage: useLocalStorage };
            return;
        }

        // apply namespace
        if (!useRawKey) {
            key = this.#storageAppKey + "/" + key;
            if (this.namespace) {
                key = stripTrailingSlash(this.namespace) + "/" + key;
            }
        }

        try {
            // use dev provided storage if available
            if (typeof this.storage === "object" && typeof this.storage.removeItem === "function") {
                this.storage.removeItem(key);
                return;
            }
            
            // developer set values takes priority
            if (useLocalStorage === undefined) {
                useLocalStorage = this.#lsSupport;
            }
            
            if (useLocalStorage) { // Native support
                localStorage.removeItem(key);
            }
            else if (this.storage !== "localstorage") { // Use cookie
                this.#createCookie(key, "", -1);
            }
        } catch (error) {
            // silent fail   
        }
    }

    /**
     *  Migrate from old storage to new app_key prefixed storage
     */
    #migrate = () => {
        if (this.#getValueFromStorage(this.namespace + "cly_id", false, true)) {
            // old data exists, we should migrate it
            this.#setDeviceIdInStorage(this.#getValueFromStorage(this.namespace + "cly_id", false, true));
            this.#setValueInStorage("cly_id_type", this.#getValueFromStorage(this.namespace + "cly_id_type", false, true));
            this.#setValueInStorage("cly_event", this.#getValueFromStorage(this.namespace + "cly_event", false, true));
            this.#setValueInStorage("cly_session", this.#getValueFromStorage(this.namespace + "cly_session", false, true));

            // filter out requests with correct app_key
            var requests = this.#getValueFromStorage(this.namespace + "cly_queue", false, true);
            if (Array.isArray(requests)) {
                requests = requests.filter((req) => {
                    return req.app_key === this.app_key;
                });
                this.#setValueInStorage("cly_queue", requests);
            }
            if (this.#getValueFromStorage(this.namespace + "cly_cmp_id", false, true)) {
                this.#setValueInStorage("cly_cmp_id", this.#getValueFromStorage(this.namespace + "cly_cmp_id", false, true));
                this.#setValueInStorage("cly_cmp_uid", this.#getValueFromStorage(this.namespace + "cly_cmp_uid", false, true));
            }
            if (this.#getValueFromStorage(this.namespace + "cly_ignore", false, true)) {
                this.#setValueInStorage("cly_ignore", this.#getValueFromStorage(this.namespace + "cly_ignore", false, true));
            }

            // now deleting old data, so we won't migrate again
            this.#removeValueFromStorage("cly_id", false, true);
            this.#removeValueFromStorage("cly_id_type", false, true);
            this.#removeValueFromStorage("cly_event", false, true);
            this.#removeValueFromStorage("cly_session", false, true);
            this.#removeValueFromStorage("cly_queue", false, true);
            this.#removeValueFromStorage("cly_cmp_id", false, true);
            this.#removeValueFromStorage("cly_cmp_uid", false, true);
            this.#removeValueFromStorage("cly_ignore", false, true);
        }
    }

    /**
     *  The storage key of a value of this instance, with its app key and namespace
     *  @param {String} key - key of the value
     *  @returns {String} the prefixed key
     */
    #storageKey = (key) => {
        var prefixed = this.#storageAppKey + "/" + key;
        return this.namespace ? stripTrailingSlash(this.namespace) + "/" + prefixed : prefixed;
    };

    /**
     *  Whether this page can keep its queues in its own tab's storage: a browser page with sessionStorage, neither with
     *  storage "none" nor with a storage object of the developer's
     *  @returns {Boolean} true when the queues can be kept per tab
     */
    #canUseTabStore = () => {
        if (!isBrowser || this.storage === "none" || typeof this.storage === "object") {
            return false;
        }
        try {
            window.sessionStorage.setItem("cly_tab_check", "1");
            window.sessionStorage.removeItem("cly_tab_check");
            return true;
        }
        catch (e) {
            return false;
        }
    };

    /**
     *  Read a value this tab keeps in its own storage
     *  @param {String} key - key of the value
     *  @returns {Varies} the stored value, or undefined
     */
    #getTabValue = (key) => {
        try {
            return this.deserialize(window.sessionStorage.getItem(this.#storageKey(key)));
        }
        catch (e) {
            return undefined;
        }
    };

    /**
     *  Keep a value in this tab's own storage
     *  @param {String} key - key of the value
     *  @param {Varies} value - value to keep
     */
    #setTabValue = (key, value) => {
        try {
            window.sessionStorage.setItem(this.#storageKey(key), this.serialize(value));
        }
        catch (e) {
            this.#log(logLevelEnums.WARNING, "setTabValue, Could not keep [" + key + "] in this tab's storage: " + e);
        }
    };

    /**
     *  Save the request queue: in this tab's own storage, or in localStorage where there is none
     */
    #saveRequestQueue = () => {
        if (this.#tabStore) {
            this.#setTabValue("cly_queue", this.#requestQueue);
        }
        else {
            this.#setValueInStorage("cly_queue", this.#requestQueue, true);
        }
    };

    /**
     *  Save the event queue: in this tab's own storage, or where the storage setting puts it where there is none
     */
    #saveEventQueue = () => {
        if (this.#consentUndecided() && this.#eventQueue.length) {
            return;
        }
        if (this.#tabStore) {
            this.#setTabValue("cly_event", this.#eventQueue);
        }
        else {
            this.#setValueInStorage("cly_event", this.#eventQueue);
        }
    };

    /**
     *  Leave this tab's unsent events and requests in the shared storage when its page is left, or when it cannot send
     *  them while in the background, for the tab in front or the next page to send
     */
    #handOver = () => {
        if (!this.#tabStore || this.#halted) {
            return;
        }
        this.#flushPendingRequestBuffer();
        this.#sendEventsForced();
        this.#leaveUnsentRequests();
    };

    /**
     *  Move this tab's unsent requests into the shared storage, where they outlast the tab, for the tab in front or the
     *  next page to send; until this tab takes them back it sends nothing of its own, which would overtake them
     *  @param {Boolean} [forChangingTab] - true when they are left for a tab changing the device ID or the profile, which
     *  takes them, so this tab does not wait to take them back
     */
    #leaveUnsentRequests = (forChangingTab) => {
        // a request on its way has almost always reached the server already, handing it over would send it twice
        var unsent = this.#requestQueue.filter((request) => request !== this.#requestOnItsWay);
        if (unsent.length) {
            var waiting = this.#getValueFromStorage("cly_queue", true);
            var list = (Array.isArray(waiting) ? waiting : []).concat(unsent);
            if (list.length > this.#SCSizeReqQueue) {
                list = list.slice(-this.#SCSizeReqQueue);
            }
            try {
                window.localStorage.setItem(this.#storageKey("cly_queue"), this.serialize(list));
                this.#log(logLevelEnums.DEBUG, "leaveUnsentRequests, Left [" + unsent.length + "] unsent request(s) for the tab in front or the next page");
                unsent = [];
                if (!forChangingTab) {
                    this.#waitingToRetry = true;
                }
            }
            catch (e) {
                // with nowhere to leave them they stay in this tab's storage, for its next page
                this.#log(logLevelEnums.WARNING, "leaveUnsentRequests, Could not leave the unsent requests for other tabs: " + e);
            }
        }
        this.#requestQueue = unsent;
        this.#saveRequestQueue();
    };

    /**
     *  Send everything this tab holds when it is left for another tab or app: the browser slows a tab in the background
     *  down, and a phone can close it without any further event
     */
    #sendWhenLeft = () => {
        if (this.#halted) {
            return;
        }
        if (this.#global && typeof Countly.q !== "undefined" && Countly.q.length > 0) {
            this.#processAsyncQueue();
        }
        if (!this.test_mode_eq) {
            this.#sendEventsForced();
        }
        if (!this.#requestQueue.length) {
            return;
        }
        if (this.#cannotSendNow()) {
            this.#handOver();
            return;
        }
        this.#sendUpTo(this.#requestQueue[this.#requestQueue.length - 1], true);
    };

    /**
     *  Whether this tab cannot send for now: its last send failed, as without a connection, it is in offline mode, or what
     *  it left in the shared storage waits to be taken back first
     *  @returns {Boolean} true while sending is held back for one of these reasons
     */
    #cannotSendNow = () => {
        return this.#offlineMode || getTimestamp() <= this.#failTimeout || this.#waitingToRetry;
    };

    /**
     *  Take back what this tab left in the shared storage while it could not send, once it is in front and may send again
     *  @param {Boolean} sendNow - false to leave the sending to the caller or the heartbeat
     */
    #takeBackWhenSendable = (sendNow) => {
        if (this.#waitingToRetry && !this.#offlineMode && getTimestamp() > this.#failTimeout && !document.hidden) {
            this.#takeHandedOver(sendNow);
        }
    };

    /**
     *  Tell the site's other tabs that this tab is about to change the device ID or the profile, so they leave what they
     *  have not sent in the shared storage, and collect that for a moment to send it before the change
     *  @param {String} [newId] - the device ID after a device ID change
     *  @param {Number} [newType] - the type of that device ID
     *  @param {Boolean} [merge] - true when the user stays the same under the new ID
     */
    #announceChange = (newId, newType, merge) => {
        if (!this.#tabStore || this.#halted) {
            return;
        }
        var signal = { at: getMsTimestamp() };
        if (typeof newId === "string") {
            signal.id = newId;
            signal.t = newType;
            if (merge) {
                signal.m = 1;
            }
        }
        try {
            window.localStorage.setItem(this.#storageKey("cly_handover"), JSON.stringify(signal));
        }
        catch (e) {
            this.#log(logLevelEnums.WARNING, "announceChange, Could not tell the other tabs: " + e);
            return;
        }
        this.#collectUntil = signal.at + tabHandoverTimes.COLLECT;
        sdkClearTimeout(this.#collectTimer);
        this.#collectTimer = sdkSetTimeout(() => {
            this.#collectTimer = null;
            this.#collectUntil = 0;
            if (this.#halted) {
                return;
            }
            // a tab in the background takes nothing, it leaves its own requests behind those of the other tabs
            if (document.hidden) {
                this.#leaveUnsentRequests();
                return;
            }
            this.#takeHandedOver(true);
            this.#sendNextRightAway();
        }, tabHandoverTimes.COLLECT);
    };

    /**
     *  React to another tab that is about to change the device ID or the profile: leave what this tab has not sent for it,
     *  and on a device ID change take the new ID and hold back for a moment, so the change reaches the server first
     *  @param {String} value - the other tab's signal, with the new device ID and its type on a device ID change
     */
    #onOtherTabChange = (value) => {
        if (!this.#tabStore || !value) {
            return;
        }
        var signal = null;
        try {
            signal = JSON.parse(value);
        }
        catch (e) {
            return;
        }
        this.#leaveForChangingTab();
        if (signal && typeof signal.id === "string" && signal.id !== this.device_id) {
            this.#pauseForOtherTab();
            this.#followDeviceIdOfOtherTab(signal.id, signal.t, signal.m === 1);
        }
    };

    /**
     *  Take the device ID another tab changed to. The placeholder of offline mode puts this tab in offline mode too, so it
     *  sends nothing under the placeholder, and a real ID ends offline mode and gets what this tab recorded meanwhile. The
     *  guides are personal: another user gets their own, and those of the previous one go
     *  @param {String} newId - the device ID of the other tab
     *  @param {Number} [newType] - the type of that device ID
     *  @param {Boolean} [merge] - true when it is the same user
     */
    #followDeviceIdOfOtherTab = (newId, newType, merge) => {
        var anotherUser = newId !== this.device_id && !merge;
        if (newId === "[CLY]_temp_id") {
            if (!this.#offlineMode) {
                this.#offlineMode = true;
                this.#idBeforeOfflineMode = this.#readIdBeforeOfflineMode();
            }
            this.#deviceIdType = DeviceIdTypeInternalEnums.TEMPORARY_ID;
        }
        else if (newId && this.#offlineMode) {
            this.#offlineMode = false;
            this.#idBeforeOfflineMode = null;
        }
        this.device_id = newId;
        if (typeof newType === "number") {
            this.#deviceIdType = newType;
        }
        if (newId && !this.#offlineMode) {
            this.#giveTemporaryIdRequestsToCurrentId();
        }
        if (anotherUser) {
            this.#forgetGuides();
            this.#guides.refresh();
        }
    };

    /**
     *  Leave what this tab has not sent in the shared storage, its pending events packed under its current device ID, for
     *  the tab changing the device ID or the profile to send before its change
     */
    #leaveForChangingTab = () => {
        if (!this.#tabStore || this.#halted) {
            return;
        }
        this.#flushPendingRequestBuffer();
        if (!this.test_mode_eq) {
            this.#sendEventsForced();
        }
        this.#leaveUnsentRequests(true);
    };

    /**
     *  Send nothing of this tab's own for a moment after another tab changed the device ID, so that tab's change goes out first
     */
    #pauseForOtherTab = () => {
        if (!this.#tabStore || this.#halted) {
            return;
        }
        this.#pausedUntil = getMsTimestamp() + tabHandoverTimes.PAUSE;
        sdkClearTimeout(this.#pauseTimer);
        this.#pauseTimer = sdkSetTimeout(() => {
            this.#pauseTimer = null;
            this.#pausedUntil = 0;
            if (this.#halted) {
                return;
            }
            // what was held back goes out at once, one request per heartbeat would keep a busy background tab behind
            if (this.#requestQueue.length) {
                this.#sendUpTo(this.#requestQueue[this.#requestQueue.length - 1], true);
            }
            this.#flushDeferredRequests();
        }, tabHandoverTimes.PAUSE);
    };

    /**
     *  Whether this tab holds back its own sending around a device ID or profile change: while it collects what the other
     *  tabs leave, or while another tab changes the device ID
     *  @returns {Boolean} true while it holds back
     */
    #holding = () => {
        var now = getMsTimestamp();
        return now < this.#collectUntil || now < this.#pausedUntil;
    };

    /**
     *  Whether a request outside the queue has to wait, as a request for a device ID the server has not seen creates that
     *  user: while a merge into its device ID is unsent, here or in the shared storage, and while another tab changes the
     *  device ID
     *  @param {String} functionName - name of the request
     *  @param {Object} params - request parameters
     *  @returns {Boolean} true when it has to wait
     */
    #mustWaitForQueue = (functionName, params) => {
        if (functionName === "send_request_queue" || functionName === "journey_trigger_send_request" || this.test_mode || !params) {
            return false;
        }
        if (getMsTimestamp() < this.#pausedUntil) {
            return true;
        }
        var shared = this.#waitingToRetry ? this.#getValueFromStorage("cly_queue", true) : null;
        var unsent = this.#requestQueue.concat(this.#pendingRequestBuffer || [], Array.isArray(shared) ? shared : []);
        return unsent.some((request) => request && request.old_device_id && request.device_id === params.device_id);
    };

    /**
     *  Make the requests that waited for a device ID change to be sent, in the order they were made; any that still have to
     *  wait go back to waiting
     */
    #flushDeferredRequests = () => {
        if (!this.#deferredRequests.length) {
            return;
        }
        var waiting = this.#deferredRequests;
        this.#deferredRequests = [];
        waiting.forEach((args) => this.#makeNetworkRequest(args[0], args[1], args[2], args[3], args[4], args[5]));
    };

    /**
     *  Take over the requests and events other tabs left in the shared storage, to be sent before this tab's own
     *  @param {Boolean} sendNow - false at start, where requests from a temporary device ID still get the real one
     */
    #takeHandedOver = (sendNow) => {
        if (!this.#tabStore || this.#halted) {
            return;
        }
        this.#waitingToRetry = false;
        var requests = this.#getValueFromStorage("cly_queue", true);
        if (this.#unreadableQueue(requests, "cly_queue")) {
            this.#removeValueFromStorage("cly_queue", true);
        }
        if (Array.isArray(requests) && requests.length) {
            this.#removeValueFromStorage("cly_queue", true);
            this.#log(logLevelEnums.DEBUG, "takeHandedOver, Taking over [" + requests.length + "] request(s) other tabs left");
            this.#requestQueue = requests.concat(this.#requestQueue);
            if (this.#requestQueue.length > this.#SCSizeReqQueue) {
                this.#requestQueue = this.#requestQueue.slice(-this.#SCSizeReqQueue);
            }
            // what a tab left in offline mode goes out with this tab's device ID, as at start, where it is not known yet
            if (this.device_id && this.device_id !== "[CLY]_temp_id") {
                this.#giveTemporaryIdRequestsToCurrentId();
            }
            this.#saveRequestQueue();
            this.#noteOrderSensitive(requests, sendNow);
        }
        // events are only left there by SDK versions that shared the event queue between tabs
        var events = this.#getValueFromStorage("cly_event");
        if (this.#unreadableQueue(events, "cly_event")) {
            this.#removeValueFromStorage("cly_event");
        }
        if (Array.isArray(events) && events.length) {
            this.#removeValueFromStorage("cly_event");
            this.#eventQueue = events.concat(this.#eventQueue);
            this.#saveEventQueue();
        }
    };

    /**
     *  Hand over what this tab has not sent when its page is left, and take over what other tabs left whenever this
     *  tab comes to the front
     */
    #listenForTabChanges = () => {
        add_event_listener(window, "onpagehide" in window ? "pagehide" : "unload", () => {
            this.#processScrollView();
            this.userData.save();
            this.#handOver();
        });
        add_event_listener(window, "pageshow", (event) => {
            if (event && event.persisted && !document.hidden) {
                this.#takeHandedOver(true);
                this.#continueRestoredPage();
            }
        });
        add_event_listener(document, "visibilitychange", () => {
            if (document.hidden) {
                this.#sendWhenLeft();
            }
            else {
                this.#takeHandedOver(true);
            }
        });
    };

    /**
     *  Go on after the browser shows this page again for the back or the forward button, without loading it: with
     *  automatic sessions the session continues, or begins when the earlier one expired, and with automatic view tracking
     *  the page is a new visit, as on a page load
     */
    #continueRestoredPage = () => {
        if (this.#autoSessionTracking && !this.#sessionStarted) {
            // the time until the page was left has been reported
            this.#storedDuration = 0;
            this.#beginSession(undefined, undefined, true);
        }
        this.#lastViewUrl = null;
        this.#trackAutomaticView();
    };

    /**
     *  Whether what this tab's storage holds is a copy of the page that opened this tab: a tab opened by script starts with
     *  a copy of its opener's storage, while the opener keeps and sends its own unsent data
     *  @returns {Boolean} true on a new visit of a tab another page opened, false otherwise or when the browser cannot tell
     */
    #isOpenersCopy = () => {
        try {
            if (!window.opener) {
                return false;
            }
            var entries = typeof performance.getEntriesByType === "function" ? performance.getEntriesByType("navigation") : [];
            if (entries && entries.length) {
                return entries[0].type === "navigate";
            }
            // older browsers number the type, 0 being a new visit
            return !!(performance.navigation && performance.navigation.type === 0);
        }
        catch (e) {
            return false;
        }
    };

    /**
     *  Apply modified storage changes
     *  @param {String} key - key of storage modified
     *  @param {Varies} newValue - new value for storage
     */
    #onStorageChange = (key, newValue) => {
        this.#log(logLevelEnums.DEBUG, "onStorageChange, Applying storage changes for key:", key);
        // another tab's request queue can carry log batches, which must not be gathered a second time
        this.#withoutLogCapture(key === "cly_queue", () => this.#log(logLevelEnums.DEBUG, "onStorageChange, Applying storage changes for value:", newValue));
        switch (key) {
            // queue of requests
            case "cly_queue":
                if (this.#tabStore) {
                    // another tab left its unsent requests: the tab in front sends them, only one window has the focus
                    if (newValue && !document.hidden && document.hasFocus()) {
                        this.#takeHandedOver(true);
                    }
                }
                else {
                    var mirroredRequests = this.deserialize(newValue || "[]");
                    this.#requestQueue = Array.isArray(mirroredRequests) ? mirroredRequests : [];
                }
                break;
            // queue of events
            case "cly_event":
                if (!this.#tabStore) {
                    var mirroredEvents = this.deserialize(newValue || "[]");
                    this.#eventQueue = Array.isArray(mirroredEvents) ? mirroredEvents : [];
                }
                break;
            case "cly_remote_configs":
                this.#remoteConfigs = this.deserialize(newValue || "{}");
                break;
            case "cly_ignore":
                this.ignore_visitor = this.deserialize(newValue);
                this.#ignoredByChoice = !!this.ignore_visitor;
                this.#syncGuides();
                this.#syncContentWithVisitor();
                break;
            case "cly_config":
                this.#serverConfigCache = this.deserialize(newValue || "{}");
                this.#populateServerConfig(this.#serverConfigCache);
                // a live server response always carries 'lg', so a mirrored config that has one came from another tab's fetch
                if (this.#serverConfigCache && typeof this.#serverConfigCache.lg !== "undefined") {
                    this.#applyLogGatheringConfig(this.#serverConfigCache.lg);
                }
                break;
            case "cly_id":
                // another tab changed the device ID: what this tab has not sent goes out first, under the previous one
                if (newValue !== this.device_id) {
                    this.#leaveForChangingTab();
                    this.#pauseForOtherTab();
                }
                this.#followDeviceIdOfOtherTab(newValue);
                break;
            case "cly_handover":
                this.#onOtherTabChange(newValue);
                break;
            case "cly_id_type":
                this.#deviceIdType = this.deserialize(newValue);
                break;
            default:
            // do nothing
        }
    };

    /**
    *  Clear queued data for testing purposes
    *  @memberof Countly._internals
    */
    #clearQueue = () => {
        this.#requestQueue = [];
        this.#setValueInStorage("cly_queue", []);
        this.#eventQueue = [];
        this.#setValueInStorage("cly_event", []);
        if (this.#tabStore) {
            this.#saveRequestQueue();
            this.#saveEventQueue();
        }
    };

    /**
     * For testing purposes only
     * @returns {Object} - returns the local queues
     */
    #getLocalQueues = () => {
        return {
            eventQ: this.#eventQueue,
            requestQ: this.#heldRequests.length ? this.#requestQueue.concat(this.#heldRequests) : this.#requestQueue
        };
    };

    /**
    * Expose internal methods to end user for usability
    * @namespace Countly._internals
    * @name Countly._internals
    */
    _internals = {
        store: this.#setValueInStorage,
        getDocWidth: getDocWidth,
        getDocHeight: getDocHeight,
        getViewportHeight: getViewportHeight,
        get_page_coord: get_page_coord,
        get_event_target: get_event_target,
        add_event_listener: add_event_listener,
        createNewObjectFromProperties: createNewObjectFromProperties,
        truncateObject: truncateObject,
        truncateSingleValue: truncateSingleValue,
        stripTrailingSlash: stripTrailingSlash,
        parseUrlParts: parseUrlParts,
        prepareParams: prepareParams,
        sendXmlHttpRequest: this.#sendXmlHttpRequest,
        isResponseValid: this.#isResponseValid,
        getInternalDeviceIdType: this.#getInternalDeviceIdType,
        getMsTimestamp: getMsTimestamp,
        getTimestamp: getTimestamp,
        isResponseValidBroad: this.#isResponseValidBroad,
        secureRandom: secureRandom,
        log: this.#log,
        checkIfLoggingIsOn: checkIfLoggingIsOn,
        getMetrics: this.#getMetrics,
        getUA: this.#getUA,
        prepareRequest: this.#prepareRequest,
        generateUUID: generateUUID,
        sendEventsForced: this.#sendEventsForced,
        isUUID: this.#isUUID,
        calculateChecksum: calculateChecksum,
        isReferrerUsable: this.#isReferrerUsable,
        getId: this.#getStoredIdOrGenerateId,
        heartBeat: this.#heartBeat,
        toRequestQueue: this.#toRequestQueue,
        reportViewDuration: this.#reportViewDuration,
        loadJS: loadJS,
        loadCSS: loadCSS,
        getLastView: this.#getLastView,
        setToken: this.#setToken,
        getToken: this.#getToken,
        showLoader: showLoader,
        hideLoader: hideLoader,
        startForVisitor: this.#startForVisitor,
        setValueInStorage: this.#setValueInStorage,
        getValueFromStorage: this.#getValueFromStorage,
        removeValueFromStorage: this.#removeValueFromStorage,
        add_cly_events: this.#add_cly_events,
        processScrollView: this.#processScrollView,
        processScroll: this.#processScroll,
        currentUserAgentString: currentUserAgentString,
        currentUserAgentDataString: currentUserAgentDataString,
        userAgentDeviceDetection: userAgentDeviceDetection,
        userAgentSearchBotDetection: userAgentSearchBotDetection,
        detectAutomationEvidence: detectAutomationEvidence,
        watchAgentBehavior: watchAgentBehavior,
        getRequestQueue: this.#getRequestQueue,
        getEventQueue: this.#getEventQueue,
        sendFetchRequest: this.#sendFetchRequest,
        processAsyncQueue: this.#processAsyncQueue,
        makeNetworkRequest: this.#makeNetworkRequest,
        onStorageChange: this.#onStorageChange,
        clearQueue: this.#clearQueue,
        getLocalQueues: this.#getLocalQueues,
        testingGetRequests: this.#getGeneratedRequests,
        setFakeRequestHandler: (handler) => { this.#fakeRequestHandler = handler; },
        getFakeRequestHandler: () => this.#fakeRequestHandler,
        closeContent: () => this.#closeContentFrame(),
        getLogBuffer: () => this.#logBuffer,
        getLogGatheringState: () => this.#SCLogGathering,
        getDroppedLogCount: () => this.#logBufferDropped,
        flushLogBuffer: () => this.#flushLogBuffer(),
        sendPushToken: this.#sendPushToken,
        urlBase64ToUint8Array: this.#urlBase64ToUint8Array,
        isPushSupported: this.#isPushSupported
    };

    /**
     * Health Check Interface:
     * {sendInstantHCRequest} Sends the health check of the page as an immediate request, once
     * {logWarning} / {logError} Count a warning or an error log line
     * {logFailedNetworkRequest} Keeps the status code and the answer of the last queued request the server refused
     * {logBackoffRequest} Counts a backoff and extends the current run of backoffs in a row
     * {endBackoffRun} Ends the current run of backoffs, when a request was answered in time
     * {recordUsage} Counts a call of a session, event, view or crash method
     * {recordLogCode} Counts a known problem
     * {snapshot} The counters as the health check reports them
     * {clearSentValues} Takes away what a delivered health check reported
     * {saveState} Stores the counters, at most once per session update interval unless asked to store them now
     * {loadState} Adds the stored counters to the ones counted so far
     * {resetCounters} Clears every counter
     */
    #HealthCheck = {
        sendInstantHCRequest: () => {
            if (this.#disableHealthCheck) {
                this.#log(logLevelEnums.DEBUG, "sendInstantHCRequest, Health check is disabled with disable_health_check. Not sending health check request.");
                return;
            }
            if (this.#offlineMode) {
                this.#log(logLevelEnums.DEBUG, "sendInstantHCRequest, Offline mode is active. Not sending health check request.");
                this.#shouldSendHC = true;
                return;
            }
            if (this.#hcSent) {
                this.#log(logLevelEnums.DEBUG, "sendInstantHCRequest, The health check of this page was already sent.");
                return;
            }
            if (this.#consentUndecided()) {
                this.#log(logLevelEnums.DEBUG, "sendInstantHCRequest, The visitor has not decided about the consent yet, so the health check is sent later.");
                this.#shouldSendHC = true;
                return;
            }
            if (this.#agentBlocked()) {
                this.#log(logLevelEnums.DEBUG, "sendInstantHCRequest, Visits with agent evidence are ignored, not sending the health check.");
                return;
            }
            // a site gives its label with set_agent before init or right after it, and both run after the automatic session began
            if (this.#SCIgnoreAgents && !this.#firstCallsRan) {
                this.#log(logLevelEnums.DEBUG, "sendInstantHCRequest, Visits with agent evidence are ignored, the health check waits for the calls made around init.");
                this.#healthCheckHeld = true;
                return;
            }
            this.#hcSent = true;
            if (!this.#SCNetwork) {
                this.#log(logLevelEnums.DEBUG, "sendInstantHCRequest, Networking is disabled by the SDK behavior settings, the counters wait for the next page.");
                return;
            }
            var snapshot = this.#HealthCheck.snapshot();
            var request = { hc: JSON.stringify(snapshot) };
            if (this.#mayWork(featureEnums.METRICS)) {
                request.metrics = JSON.stringify({ _app_version: this.metrics._app_version || this.app_version });
            }
            this.#prepareRequest(request);
            this.#makeNetworkRequest("[healthCheck]", this.url + this.#apiPath, request, (err) => {
                if (err) {
                    this.#log(logLevelEnums.DEBUG, "sendInstantHCRequest, The health check was not delivered, the counters are kept.");
                    return;
                }
                this.#HealthCheck.clearSentValues(snapshot);
            }, false);
        },
        logWarning: () => {
            this.hcWarningCount = (this.hcWarningCount || 0) + 1;
            this.#hcDirty = true;
        },
        logError: () => {
            this.hcErrorCount = (this.hcErrorCount || 0) + 1;
            this.#hcDirty = true;
        },
        /**
         * Keeps the HTTP status code and the answer of the last queued request the server answered with a failure. A request
         * that got no HTTP answer, such as one sent while offline or blocked, has no status code to keep.
         * @param {Number} status - HTTP status code
         * @param {String} responseText - response body
         */
        logFailedNetworkRequest: (status, responseText) => {
            if (!(status > 0 && status < 1000)) {
                return;
            }
            var text = typeof responseText === "string" ? responseText : (responseText === undefined || responseText === null ? "" : String(responseText));
            this.hcStatusCode = status;
            this.hcErrorMessage = text.length > 1000 ? text.substring(0, 1000) : text;
            this.#hcDirty = true;
        },
        /**
         * Counts a backoff and extends the current run of backoffs in a row. The longest run is raised right away, so no
         * save has to end the run to keep it. Records log code w320, and w321 when the backoff continues a run
         */
        logBackoffRequest: () => {
            var continuesRun = this.#hcBackoffRun > 0;
            this.hcBackoffCount = (this.hcBackoffCount || 0) + 1;
            this.#hcBackoffRun++;
            this.hcConsecutiveBackoffCount = Math.max(this.hcConsecutiveBackoffCount || 0, this.#hcBackoffRun);
            this.#HealthCheck.addLogCode("w320", 1);
            if (continuesRun) {
                this.#HealthCheck.addLogCode("w321", 1);
            }
            this.#hcDirty = true;
        },
        endBackoffRun: () => {
            this.#hcBackoffRun = 0;
        },
        /**
         * Counts a call of a method of the session, event, view or crash feature. Nothing is counted while consent is
         * required and the feature has no consent, since knowing which methods a site calls is tracking information
         * @param {String} area - feature area: sessions, events, views or crashes
         * @param {String} method - method name, with ":a" for a call the SDK made by itself
         */
        recordUsage: (area, method) => {
            if (!area || !method || !this.#HealthCheck.hasConsentForArea(area)) {
                return;
            }
            var methods = this.#hcMethodUsage[area] || (this.#hcMethodUsage[area] = {});
            methods[method] = Math.min((methods[method] || 0) + 1, configurationDefaultValues.HC_COUNT_CAP);
            this.#hcDirty = true;
        },
        /**
         * Counts a known problem. A code a method of a feature area records passes the area and is counted only while that
         * feature has consent
         * @param {String} code - log code, a level letter and three digits
         * @param {String=} area - feature area of the method that recorded it
         * @param {Number=} count - how many times the condition occurred, 1 by default
         */
        recordLogCode: (code, area, count) => {
            if (!code || (area && !this.#HealthCheck.hasConsentForArea(area))) {
                return;
            }
            this.#HealthCheck.addLogCode(code, count || 1);
            this.#hcDirty = true;
        },
        addLogCode: (code, count) => {
            this.#hcLogCodes[code] = Math.min((this.#hcLogCodes[code] || 0) + count, configurationDefaultValues.HC_COUNT_CAP);
        },
        hasConsentForArea: (area) => {
            var feature = { sessions: featureEnums.SESSIONS, events: featureEnums.EVENTS, views: featureEnums.VIEWS, crashes: featureEnums.CRASHES }[area];
            if (!feature) {
                return false;
            }
            if (!this.#SCEnableConsentRequired) {
                return true;
            }
            return !!(this.#consents[feature] && this.#consents[feature].optin);
        },
        snapshot: () => ({
            el: this.hcErrorCount || 0,
            wl: this.hcWarningCount || 0,
            sc: this.hcStatusCode,
            em: this.hcErrorMessage || "",
            bom: this.hcBackoffCount || 0,
            cbom: this.hcConsecutiveBackoffCount || 0,
            fu: JSON.parse(JSON.stringify(this.#hcMethodUsage)),
            lc: Object.assign({}, this.#hcLogCodes)
        }),
        /**
         * Takes away what a health check the server accepted reported, so what was counted while it was on its way is
         * reported next time. The last failed request and the longest run are cleared only when they did not change since
         * @param {Object} sent - the snapshot the delivered health check was built from
         */
        clearSentValues: (sent) => {
            this.hcErrorCount = Math.max(0, (this.hcErrorCount || 0) - sent.el);
            this.hcWarningCount = Math.max(0, (this.hcWarningCount || 0) - sent.wl);
            this.hcBackoffCount = Math.max(0, (this.hcBackoffCount || 0) - sent.bom);
            if (this.hcConsecutiveBackoffCount === sent.cbom) {
                this.hcConsecutiveBackoffCount = 0;
            }
            if (this.hcStatusCode === sent.sc && this.hcErrorMessage === sent.em) {
                this.hcStatusCode = -1;
                this.hcErrorMessage = "";
            }
            Object.keys(sent.fu).forEach((area) => {
                var counted = this.#hcMethodUsage[area];
                if (!counted) {
                    return;
                }
                Object.keys(sent.fu[area]).forEach((method) => {
                    var left = (counted[method] || 0) - sent.fu[area][method];
                    if (left > 0) {
                        counted[method] = left;
                    }
                    else {
                        delete counted[method];
                    }
                });
                if (Object.keys(counted).length === 0) {
                    delete this.#hcMethodUsage[area];
                }
            });
            Object.keys(sent.lc).forEach((code) => {
                var left = (this.#hcLogCodes[code] || 0) - sent.lc[code];
                if (left > 0) {
                    this.#hcLogCodes[code] = left;
                }
                else {
                    delete this.#hcLogCodes[code];
                }
            });
            this.#hcDirty = true;
            this.#HealthCheck.saveState(true);
        },
        /**
         * Stores the counters when they changed: right away when asked to, otherwise at most once per session update
         * interval. Nothing is stored before the stored counters were read, so that they are not overwritten
         * @param {Boolean} now - true to store right away, as when the page is hidden or closed
         */
        saveState: (now) => {
            if (!this.#hcDirty || !this.#hcCountersLoaded) {
                return;
            }
            if (!now && getTimestamp() - this.#hcSavedAt < this.#SCIntervalSessionUpdate) {
                return;
            }
            this.#hcDirty = false;
            this.#hcSavedAt = getTimestamp();
            this.#setValueInStorage(healthCheckCounterEnum.errorCount, this.hcErrorCount || 0);
            this.#setValueInStorage(healthCheckCounterEnum.warningCount, this.hcWarningCount || 0);
            this.#setValueInStorage(healthCheckCounterEnum.statusCode, this.hcStatusCode);
            this.#setValueInStorage(healthCheckCounterEnum.errorMessage, this.hcErrorMessage || "");
            this.#setValueInStorage(healthCheckCounterEnum.backoffCount, this.hcBackoffCount || 0);
            this.#setValueInStorage(healthCheckCounterEnum.consecutiveBackoffCount, this.hcConsecutiveBackoffCount || 0);
            this.#setValueInStorage(healthCheckCounterEnum.methodUsage, this.#hcMethodUsage);
            this.#setValueInStorage(healthCheckCounterEnum.logCodes, this.#hcLogCodes);
        },
        /**
         * Adds the counters an earlier page stored to the ones counted so far, which may include warnings logged before
         * the stored counters could be read. A stored value of the wrong type is skipped
         */
        loadState: () => {
            var storedNumber = (key, fallback) => {
                var value = this.#getValueFromStorage(key);
                return typeof value === "number" ? value : fallback;
            };
            this.hcErrorCount = storedNumber(healthCheckCounterEnum.errorCount, 0) + (this.hcErrorCount || 0);
            this.hcWarningCount = storedNumber(healthCheckCounterEnum.warningCount, 0) + (this.hcWarningCount || 0);
            this.hcStatusCode = storedNumber(healthCheckCounterEnum.statusCode, -1);
            var storedMessage = this.#getValueFromStorage(healthCheckCounterEnum.errorMessage);
            this.hcErrorMessage = typeof storedMessage === "string" ? storedMessage : "";
            this.hcBackoffCount = storedNumber(healthCheckCounterEnum.backoffCount, 0);
            this.hcConsecutiveBackoffCount = storedNumber(healthCheckCounterEnum.consecutiveBackoffCount, 0);
            var storedUsage = this.#getValueFromStorage(healthCheckCounterEnum.methodUsage);
            if (storedUsage && typeof storedUsage === "object") {
                Object.keys(storedUsage).forEach((area) => {
                    if (!storedUsage[area] || typeof storedUsage[area] !== "object") {
                        return;
                    }
                    Object.keys(storedUsage[area]).forEach((method) => {
                        var count = storedUsage[area][method];
                        if (typeof count === "number" && count > 0) {
                            var methods = this.#hcMethodUsage[area] || (this.#hcMethodUsage[area] = {});
                            methods[method] = Math.min((methods[method] || 0) + count, configurationDefaultValues.HC_COUNT_CAP);
                        }
                    });
                });
            }
            var storedCodes = this.#getValueFromStorage(healthCheckCounterEnum.logCodes);
            if (storedCodes && typeof storedCodes === "object") {
                Object.keys(storedCodes).forEach((code) => {
                    if (typeof storedCodes[code] === "number" && storedCodes[code] > 0) {
                        this.#HealthCheck.addLogCode(code, storedCodes[code]);
                    }
                });
            }
            this.#hcBackoffRun = 0;
            this.#hcCountersLoaded = true;
        },
        resetCounters: () => {
            this.hcErrorCount = 0;
            this.hcWarningCount = 0;
            this.hcStatusCode = -1;
            this.hcErrorMessage = "";
            this.hcBackoffCount = 0;
            this.hcConsecutiveBackoffCount = 0;
            this.#hcBackoffRun = 0;
            this.#hcMethodUsage = {};
            this.#hcLogCodes = {};
            this.#hcDirty = false;
        }
    };
}
export default CountlyClass;