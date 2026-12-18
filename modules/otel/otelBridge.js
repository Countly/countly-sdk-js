// The telemetry of one Countly instance, built on the official OpenTelemetry packages: their tracer, meter and logger
// record the signals and their serializers write OTLP JSON, while the gates, the identity and the delivery are the SDK's.
// Nothing is registered as the page's global OpenTelemetry provider, so an app's own OpenTelemetry setup keeps working.
// Only the OpenTelemetry build (Countly.otel.js) has this module, the other builds never import it.

import { ROOT_CONTEXT, SeverityNumber, SpanKind, SpanStatusCode, TraceFlags, trace } from "@opentelemetry/api";
import { LoggerProvider } from "@opentelemetry/sdk-logs";
import { AggregationTemporality, MeterProvider, MetricReader } from "@opentelemetry/sdk-metrics";
import { ParentBasedSampler, TraceIdRatioBasedSampler, TracerProvider } from "@opentelemetry/sdk-trace";
import { DeviceIdTypeInternalEnums, featureEnums, logLevelEnums, SDK_VERSION } from "../Constants.js";
import { Countly, isBrowser } from "../Platform.js";
import { getZoneJsOriginal } from "../Utils.js";
import { LONG_TEXT_LIMIT, cleanAttributes, cleanValue, cut, exceptionAttributes, redactText, show, toHrTime } from "./attributes.js";
import { startInstrumentation } from "./autoInstrument.js";
import { Delivery } from "./delivery.js";
import { absoluteUrl, browserFetch } from "./network.js";
import { readOtelConfig } from "./otelConfig.js";
import { ShareSampler, TraceHold } from "./traceHold.js";
import { attributeNames } from "./semconv.js";

var SCOPE = "countly-otel-web";
var APP_KEY_HEADER = "X-Countly-App-Key";
var MAX_INSTRUMENTS = 1000;
// the paths of the SDK's own requests on the Countly server
var sdkPaths = /^\/(([io]|feedback)([/?#]|$)|(v2\/v1|_external|star-rating|surveys)\/)/;
var metricName = /^[a-z][-_./a-z0-9]{0,254}$/i;

var kinds = {
    internal: SpanKind.INTERNAL,
    server: SpanKind.SERVER,
    client: SpanKind.CLIENT,
    producer: SpanKind.PRODUCER,
    consumer: SpanKind.CONSUMER
};
var statuses = { unset: SpanStatusCode.UNSET, ok: SpanStatusCode.OK, error: SpanStatusCode.ERROR };
var severities = {
    trace: SeverityNumber.TRACE,
    debug: SeverityNumber.DEBUG,
    info: SeverityNumber.INFO,
    warn: SeverityNumber.WARN,
    error: SeverityNumber.ERROR,
    fatal: SeverityNumber.FATAL
};

// every running telemetry of the page, so that none records the requests of another
var running = [];

/**
 * The entry of an object for a name in any letter case
 * @param {Object} values - values by lower-case name
 * @param {*} name - the name asked for
 * @returns {*} the value, or undefined when there is none
 */
function valueFor(values, name) {
    var key = typeof name === "string" ? name.toLowerCase() : "";
    return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : undefined;
}

/**
 * Tells whether a value can be a time
 * @param {*} time - milliseconds since the epoch
 * @returns {boolean} true for a positive number
 */
function isTime(time) {
    return typeof time === "number" && isFinite(time) && time > 0;
}

/**
 * Makes trace and span IDs of the browser's cryptographic random numbers
 */
var idGenerator = {
    generateTraceId: function () {
        return randomHex(16);
    },
    generateSpanId: function () {
        return randomHex(8);
    }
};

/**
 * Random bytes as text
 * @param {number} length - how many bytes
 * @returns {string} two lower-case hex digits for each byte, not all zero
 */
function randomHex(length) {
    var bytes = new Uint8Array(length);
    globalThis.crypto.getRandomValues(bytes);
    if (!bytes.some(Boolean)) {
        bytes[length - 1] = 1;
    }
    return Array.prototype.map.call(bytes, function (byte) {
        return (byte < 16 ? "0" : "") + byte.toString(16);
    }).join("");
}

/**
 * Gives the metrics recorded since the last collection, when asked for them
 */
class DeltaReader extends MetricReader {
    /**
     * Sets the reader up for delta counters, as a page keeps no totals over its loads
     */
    constructor() {
        super({
            aggregationTemporalitySelector: function () {
                return AggregationTemporality.DELTA;
            }
        });
    }
    /**
     * Nothing to do, the bridge collects when it sends
     * @returns {Promise} settled
     */
    onForceFlush() {
        return Promise.resolve();
    }
    /**
     * Nothing to do, the reader holds nothing of its own
     * @returns {Promise} settled
     */
    onShutdown() {
        return Promise.resolve();
    }
}

/**
 * A span of the app. Its functions give the span back, so that calls can be chained, and do nothing once it ended.
 * @param {Object} otelSpan - the OpenTelemetry span
 * @param {OtelBridge} bridge - the telemetry it belongs to
 */
function CountlySpan(otelSpan, bridge) {
    this._span = otelSpan;
    this._bridge = bridge;
}

/**
 * Sets one attribute
 * @param {string} key - attribute name
 * @param {*} value - text, a number, a boolean, or a list or an object of them
 * @returns {CountlySpan} this span
 */
CountlySpan.prototype.setAttribute = function (key, value) {
    var attributes = {};
    attributes[key] = value;
    return this.setAttributes(attributes);
};

/**
 * Sets several attributes
 * @param {Object} attributes - values by name
 * @returns {CountlySpan} this span
 */
CountlySpan.prototype.setAttributes = function (attributes) {
    this._span.setAttributes(this._bridge._clean(attributes, "otel.span.setAttributes"));
    return this;
};

/**
 * Tells how what the span measures went
 * @param {string} code - "ok", "error" or "unset"
 * @param {string=} message - what went wrong, kept for "error" only
 * @returns {CountlySpan} this span
 */
CountlySpan.prototype.setStatus = function (code, message) {
    var status = valueFor(statuses, code);
    if (typeof status === "undefined") {
        this._bridge._warn("otel.span.setStatus, the status must be ok, error or unset, ignoring:[" + show(code) + "]");
        return this;
    }
    this._span.setStatus({ code: status, message: typeof message === "string" ? redactText(cut(message, this._bridge.config.attributeValueLengthLimit)) : undefined });
    return this;
};

/**
 * Notes something that happened during the span
 * @param {string} name - what happened
 * @param {Object=} attributes - values by name
 * @param {number=} timeMs - when, in milliseconds since the epoch, now by default
 * @returns {CountlySpan} this span
 */
CountlySpan.prototype.addEvent = function (name, attributes, timeMs) {
    if (typeof name !== "string" || !name) {
        this._bridge._warn("otel.span.addEvent, the name must be a non-empty text, ignoring the event");
        return this;
    }
    this._span.addEvent(cut(name, this._bridge.config.attributeValueLengthLimit), this._bridge._clean(attributes, "otel.span.addEvent"), this._bridge._time(timeMs, "otel.span.addEvent"));
    return this;
};

/**
 * Notes an error and gives the span the status "error"
 * @param {*} error - an Error, or any other thrown value
 * @returns {CountlySpan} this span
 */
CountlySpan.prototype.recordException = function (error) {
    if (typeof error === "undefined" || error === null) {
        this._bridge._warn("otel.span.recordException, there is no error to record");
        return this;
    }
    var attributes = exceptionAttributes(error);
    this.addEvent("exception", attributes);
    return this.setStatus("error", attributes["exception.message"]);
};

/**
 * The span as the W3C traceparent header, which lets the spans of a server join its trace
 * @returns {string} the header value, empty for a span that is not recorded without consent
 */
CountlySpan.prototype.traceparent = function () {
    var context = this._span.spanContext();
    return "00-" + context.traceId + "-" + context.spanId + "-0" + (context.traceFlags & 1);
};

/**
 * Ends the span, which is sent only then
 * @param {number=} endTimeMs - when, in milliseconds since the epoch, now by default
 */
CountlySpan.prototype.end = function (endTimeMs) {
    this._span.end(this._bridge._time(endTimeMs, "otel.span.end"));
};

/**
 * Stands in for a span while telemetry may not be recorded: it takes every call and keeps nothing
 */
function NoopSpan() {}
["setAttribute", "setAttributes", "setStatus", "addEvent", "recordException"].forEach(function (name) {
    NoopSpan.prototype[name] = function () {
        return this;
    };
});
NoopSpan.prototype.traceparent = function () {
    return "";
};
NoopSpan.prototype.end = function () {};

/**
 * The telemetry of one Countly instance
 * @param {Object} instance - the Countly instance
 * @param {*} given - the `otel` init option
 */
function OtelBridge(instance, given) {
    var self = this;
    this.instance = instance;
    this._log = instance._internals.log;
    this.config = readOtelConfig(given, this._log);
    this._signals = null;
    this._earlier = [];
    this._withoutId = [];
    this._consentPeriod = 0;
    this._stopInstrumentation = null;
    this._stops = [];
    this._stopped = false;
    if (this.config.enabled && (typeof browserFetch() !== "function" || !globalThis.crypto || typeof globalThis.crypto.getRandomValues !== "function")) {
        this._warn("otel.init, this browser lacks fetch or cryptographic random numbers, telemetry is off");
        this.config.enabled = false;
    }
    this._delivery = new Delivery({
        log: this._log,
        maxQueueSize: this.config.maxQueueSize,
        maxBatchSize: Math.min(this.config.maxBatchSize, this.config.maxQueueSize),
        scheduledDelayMillis: this.config.scheduledDelayMillis,
        fetch: browserFetch,
        target: function (appKey) {
            return self._target(appKey);
        },
        maySend: function () {
            return self._maySend();
        },
        canReach: function () {
            return self._canReach();
        },
        hasMetrics: function () {
            return self._hasMetrics();
        },
        collectMetrics: function () {
            return self._collectMetrics();
        }
    });
    if (!this.config.enabled) {
        return;
    }
    running.push(this);
    this._followInstance();
    this._followPage();
    this._instrument();
    this._log(logLevelEnums.DEBUG, "otel.init, Telemetry is on, sending to:[" + this._base() + "]");
}

/**
 * Logs a warning
 * @param {string} message - the text, the function it is about first
 */
OtelBridge.prototype._warn = function (message) {
    this._log(logLevelEnums.WARNING, message);
};

/**
 * Attributes of the app, ready for the wire
 * @param {*} attributes - values by name, or nothing
 * @param {string} caller - the function they were given to
 * @returns {Object} new attributes
 */
OtelBridge.prototype._clean = function (attributes, caller) {
    try {
        return cleanAttributes(attributes, this.config, this._log, caller);
    }
    catch (e) {
        // an object of the app can throw when its values are read
        this._warn(caller + ", could not read the attributes, ignoring them: " + e);
        return {};
    }
};

/**
 * A time of the app in OpenTelemetry's form
 * @param {*} time - milliseconds since the epoch, or nothing for now
 * @param {string} caller - the function it was given to
 * @returns {Array<number>|undefined} the time, or undefined for now
 */
OtelBridge.prototype._time = function (time, caller) {
    if (isTime(time)) {
        return toHrTime(time);
    }
    if (typeof time !== "undefined" && time !== null) {
        this._warn(caller + ", a time must be a number of milliseconds since 1970, using the current time instead of:[" + show(time) + "]");
    }
    return undefined;
};

/**
 * Where telemetry goes: the endpoint of the app, or the Countly server
 * @returns {string} the base URL, to which "/v1/" and the signal are added
 */
OtelBridge.prototype._base = function () {
    return this.config.endpoint || this.instance.url + "/v2";
};

/**
 * Where the telemetry of an app goes. Only the Countly server gets the app key, another endpoint gets the headers the
 * app gave for it.
 * @param {string} appKey - the app key
 * @returns {Object} url and headers
 */
OtelBridge.prototype._target = function (appKey) {
    var base = this._base();
    var headers = {};
    if (!this.config.endpoint || base === this.instance.url + "/v2") {
        headers[APP_KEY_HEADER] = appKey;
    }
    Object.assign(headers, this.config.headers);
    return { url: base, headers: headers };
};

/**
 * Tells whether a request is one the SDK makes itself, for any Countly instance of the page
 * @param {string} href - the absolute URL
 * @returns {boolean} true for a request of the SDK
 */
OtelBridge.prototype.isSdkRequest = function (href) {
    var instances = Countly.i || {};
    return Object.keys(instances).some(function (key) {
        var server = absoluteUrl(instances[key].url);
        var base = server ? server.href.replace(/\/+$/, "") : null;
        return base && href.indexOf(base + "/") === 0 && sdkPaths.test(href.slice(base.length));
    }) || running.some(function (bridge) {
        var endpoint = absoluteUrl(bridge._base());
        return endpoint && href.indexOf(endpoint.href.replace(/\/+$/, "") + "/v1/") === 0;
    });
};

/**
 * The server's behavior settings that decide over all tracking and all requests of the SDK, as the SDK holds them, also
 * where it stores nothing
 * @returns {Object} tracking and networking, each false when the server turned it off
 */
OtelBridge.prototype._switches = function () {
    return this.instance._internals.getServerSwitches();
};

/**
 * Tells whether telemetry may be recorded now: it is on, the visitor is not ignored, the server did not turn tracking
 * off and the apm consent is given, or none is required
 * @returns {boolean} true when it may
 */
OtelBridge.prototype.isActive = function () {
    var instance = this.instance;
    return this.config.enabled && !this._stopped && !!instance.app_key && !instance.ignore_visitor && this._switches().tracking !== false && instance.check_consent(featureEnums.APM) === true;
};

/**
 * Tells whether telemetry may be sent now. What may no longer be recorded is dropped here.
 * @returns {boolean} true when it may
 */
OtelBridge.prototype._maySend = function () {
    if (!this.isActive()) {
        this._discard(false);
        return false;
    }
    return this._canReach();
};

/**
 * Tells whether the server can be reached now: its behavior settings allow requests, the SDK is not in offline mode and
 * has a device ID, and the browser is online
 * @returns {boolean} true when it can
 */
OtelBridge.prototype._canReach = function () {
    if (this._switches().networking === false || this._hasTemporaryId() || !this.instance.device_id || (typeof navigator !== "undefined" && navigator.onLine === false)) {
        return false;
    }
    this._giveDeviceId();
    return true;
};

/**
 * Tells whether the SDK is in offline mode, where the device ID is a placeholder and nothing is sent
 * @returns {boolean} true in offline mode
 */
OtelBridge.prototype._hasTemporaryId = function () {
    return this.instance._internals.getInternalDeviceIdType() === DeviceIdTypeInternalEnums.TEMPORARY_ID;
};

/**
 * The tracer, meter and logger for the current app key and device ID. They are made anew when either changes, so that
 * what was recorded before keeps the app and the device it was recorded for. What was recorded in offline mode has
 * no device ID yet and gets the one the SDK has when it leaves that mode.
 * @returns {Object} the signals
 */
OtelBridge.prototype._current = function () {
    var appKey = this.instance.app_key;
    var deviceId = this._hasTemporaryId() ? null : this.instance.device_id || null;
    this._giveDeviceId();
    var signals = this._signals;
    if (signals && signals.appKey === appKey && signals.deviceId === deviceId) {
        return signals;
    }
    if (signals && signals.hasMetrics) {
        this._earlier.push(signals);
    }
    this._signals = this._newSignals(appKey, deviceId);
    if (deviceId === null) {
        this._withoutId.push(this._signals);
    }
    return this._signals;
};

/**
 * Gives what was recorded in offline mode the device ID the SDK has since it left that mode, and waits while it has none
 */
OtelBridge.prototype._giveDeviceId = function () {
    var deviceId = this.instance.device_id;
    if (!deviceId || this._hasTemporaryId()) {
        return;
    }
    this._withoutId.forEach(function (signals) {
        signals.deviceId = deviceId;
        signals.resource.attributes[attributeNames.DEVICE_ID] = String(deviceId);
    });
    this._withoutId = [];
};

/**
 * Something that is the same as long as the app key and the device ID stay
 * @returns {Object} the identity
 */
OtelBridge.prototype.identity = function () {
    return this._current();
};

/**
 * Builds the OpenTelemetry providers for an app key and a device ID
 * @param {string} appKey - the app key
 * @param {string|null} deviceId - the device ID, null in offline mode
 * @returns {Object} the signals
 */
OtelBridge.prototype._newSignals = function (appKey, deviceId) {
    var self = this;
    var config = this.config;
    var ratio = new TraceIdRatioBasedSampler(config.sampleRate);
    var resource = { attributes: this._resourceAttributes(deviceId) };
    var signals = { appKey: appKey, deviceId: deviceId, resource: resource, hasMetrics: false, instruments: {}, instrumentCount: 0, consentPeriod: this._consentPeriod, discarded: false };
    var accept = function (signal) {
        return function (record) {
            if (signals.consentPeriod === self._consentPeriod && self.isActive()) {
                self._delivery.add(signal, record, signals.appKey);
            }
        };
    };
    var nothing = function () {
        return Promise.resolve();
    };
    var sendSpan = accept("traces");
    // a trace begun elsewhere is kept or left as the ratio says for its ID, so that all of its spans agree
    var sampler = new ParentBasedSampler({ root: ratio, remoteParentSampled: ratio, remoteParentNotSampled: ratio });
    var onEnd = sendSpan;
    if (config.sampleRate < 1) {
        signals.hold = new TraceHold(config.keepSlowerThanMs, sendSpan);
        sampler = new ShareSampler(config.sampleRate);
        onEnd = function (span) {
            if (span.spanContext().traceFlags & TraceFlags.SAMPLED) {
                sendSpan(span);
            }
            else {
                signals.hold.add(span);
            }
        };
    }
    signals.tracer = new TracerProvider({
        resource: resource,
        idGenerator: idGenerator,
        sampler: sampler,
        spanLimits: { attributeCountLimit: config.attributeCountLimit, attributePerEventCountLimit: config.attributeCountLimit },
        spanProcessors: [{ onStart: function () {}, onEnd: onEnd, forceFlush: nothing, shutdown: nothing }]
    }).getTracer(SCOPE, SDK_VERSION);
    signals.logger = new LoggerProvider({
        resource: resource,
        logRecordLimits: { attributeCountLimit: config.attributeCountLimit },
        processors: [{ onEmit: accept("logs"), forceFlush: nothing, shutdown: nothing }]
    }).getLogger(SCOPE, SDK_VERSION);
    signals.reader = new DeltaReader();
    signals.meter = new MeterProvider({ resource: resource, readers: [signals.reader] }).getMeter(SCOPE, SDK_VERSION);
    return signals;
};

/**
 * What every record says about where it comes from
 * @param {string|null} deviceId - the device ID, null in offline mode
 * @returns {Object} attributes of the resource
 */
OtelBridge.prototype._resourceAttributes = function (deviceId) {
    var attributes = {};
    attributes[attributeNames.SERVICE_NAME] = (globalThis.location && globalThis.location.hostname) || "unknown_service";
    attributes[attributeNames.SERVICE_VERSION] = String(this.instance.app_version);
    Object.assign(attributes, this._clean(this.config.resourceAttributes, "otel.init, resourceAttributes"));
    attributes[attributeNames.SDK_NAME] = SCOPE;
    attributes[attributeNames.SDK_VERSION] = SDK_VERSION;
    attributes[attributeNames.SDK_LANGUAGE] = "webjs";
    delete attributes[attributeNames.DEVICE_ID];
    if (deviceId) {
        attributes[attributeNames.DEVICE_ID] = String(deviceId);
    }
    return attributes;
};

/**
 * Follows what happens to the Countly instance: a consent that is removed or given, the end of offline mode, a change of
 * the device ID, and its end
 */
OtelBridge.prototype._followInstance = function () {
    var self = this;
    var instance = this.instance;
    var nothing = function () {};
    var follow = function (name, then, before) {
        var original = instance[name];
        var wrapped = function () {
            (before || nothing).apply(null, arguments);
            var result = original.apply(instance, arguments);
            then.apply(null, arguments);
            return result;
        };
        instance[name] = wrapped;
        // the functions of the first instance are those of Countly itself too
        if (Countly[name] === original) {
            Countly[name] = wrapped;
        }
        self._stops.push(function () {
            if (instance[name] === wrapped) {
                instance[name] = original;
            }
            if (Countly[name] === wrapped) {
                Countly[name] = original;
            }
        });
    };
    var isApm = function (feature) {
        return feature === featureEnums.APM || (Array.isArray(feature) && feature.indexOf(featureEnums.APM) !== -1);
    };
    // the app removes a consent with true; without it the SDK does, as a device ID change begins a new user
    follow("remove_consent_internal", function (feature, byApp) {
        if (!isApm(feature) || self.isActive()) {
            return;
        }
        if (byApp) {
            self._discard(true);
        }
        else {
            // what the user before the change consented to still goes out, as their events do
            self._delivery.leave(true);
            self._endSignals();
        }
    });
    follow("add_consent", function () {
        self._instrument();
    });
    // what was recorded offline belongs to the ID that ends offline mode, not to one that follows it
    var giveDeviceId = function () {
        self._giveDeviceId();
    };
    follow("disable_offline_mode", giveDeviceId);
    follow("change_id", nothing, giveDeviceId);
    follow("halt", function () {
        self.stop();
    });
};

/**
 * Follows what happens to the page: it is hidden or left, and the browser is online again
 */
OtelBridge.prototype._followPage = function () {
    var self = this;
    if (typeof globalThis.addEventListener !== "function") {
        return;
    }
    var listen = function (type, listener) {
        getZoneJsOriginal(globalThis, "addEventListener").call(globalThis, type, listener);
        self._stops.push(function () {
            getZoneJsOriginal(globalThis, "removeEventListener").call(globalThis, type, listener);
        });
    };
    listen("online", function () {
        self._delivery.resume();
    });
    if (isBrowser) {
        // on window these run after the listeners on the document, which record the last web vitals
        listen("visibilitychange", function () {
            if (document.visibilityState === "hidden") {
                self._decideHeld();
                self._delivery.leave(false, true);
            }
        });
        listen("pagehide", function () {
            self._decideHeld();
            self._delivery.leave();
        });
    }
};

/**
 * Starts the automatic recording the app asked for, once the visitor consents to telemetry. It also starts while the
 * server has tracking turned off: what it sees is recorded only while telemetry is active, so recording begins as soon
 * as the server turns tracking on.
 */
OtelBridge.prototype._instrument = function () {
    var self = this;
    var instance = this.instance;
    if (!this.config.instrument || this._stopInstrumentation || this._stopped || instance.ignore_visitor || instance.check_consent(featureEnums.APM) !== true) {
        return;
    }
    this._stopInstrumentation = startInstrumentation(this, this.config.instrument, function (name, error) {
        self._warn("otel.init, could not start recording " + name + ": " + error);
    });
};

/**
 * Cancels the spans that run now: they are never sent, also when the consent comes back before they end
 */
OtelBridge.prototype._endSignals = function () {
    this._decideHeld();
    this._consentPeriod++;
    this._signals = null;
};

/**
 * Judges every trace held outside the sampled share as it stands, so that the ones that went wrong are sent too
 */
OtelBridge.prototype._decideHeld = function () {
    if (this._signals && this._signals.hold) {
        this._signals.hold.decideAll();
    }
};

/**
 * Forgets what was recorded and not sent, and cancels the spans that run now
 * @param {boolean} stopRequests - true to also stop the requests on their way
 */
OtelBridge.prototype._discard = function (stopRequests) {
    this._earlier.concat(this._signals || []).forEach(function (signals) {
        signals.discarded = true;
        if (signals.hold) {
            signals.hold.clear();
        }
    });
    this._earlier = [];
    this._withoutId = [];
    this._endSignals();
    this._delivery.clear(stopRequests);
};

/**
 * Tells whether metrics were recorded since the last collection
 * @returns {boolean} true when there are some
 */
OtelBridge.prototype._hasMetrics = function () {
    return this._earlier.length > 0 || (this._signals !== null && this._signals.hasMetrics);
};

/**
 * Puts the metrics recorded so far in the delivery's queue
 * @returns {Promise} settles when they are there, never rejects
 */
OtelBridge.prototype._collectMetrics = function () {
    var self = this;
    var withMetrics = this._earlier.concat(this._signals && this._signals.hasMetrics ? this._signals : []);
    this._earlier = [];
    return Promise.all(withMetrics.map(function (signals) {
        signals.hasMetrics = false;
        return signals.reader.collect().then(function (collected) {
            if (!signals.discarded && collected.resourceMetrics.scopeMetrics.length) {
                self._delivery.add("metrics", collected.resourceMetrics, signals.appKey);
            }
        }).catch(function (error) {
            self._warn("otel.recordMetric, could not collect the metrics: " + error);
        });
    }));
};

/**
 * Starts a span
 * @param {string} name - what it measures
 * @param {Object=} options - kind, parent, traceId with parentSpanId, attributes and startTimeMs
 * @returns {CountlySpan|NoopSpan} the span, one that is not recorded while telemetry may not be
 */
OtelBridge.prototype.startSpan = function (name, options) {
    options = options || {};
    if (typeof name !== "string" || !name) {
        this._warn("otel.startSpan, the name must be a non-empty text, the span is not recorded");
        return new NoopSpan();
    }
    if (!this.isActive()) {
        this._log(logLevelEnums.DEBUG, "otel.startSpan, telemetry may not be recorded now, the span is not recorded");
        return new NoopSpan();
    }
    var kind = valueFor(kinds, options.kind);
    if (typeof kind === "undefined" && typeof options.kind !== "undefined") {
        this._warn("otel.startSpan, the kind must be internal, server, client, producer or consumer, using internal instead of:[" + show(options.kind) + "]");
    }
    var context = ROOT_CONTEXT;
    if (options.parent instanceof CountlySpan) {
        context = trace.setSpan(context, options.parent._span);
    }
    else if (options.traceId || options.parentSpanId) {
        var parent = { traceId: String(options.traceId).toLowerCase(), spanId: String(options.parentSpanId).toLowerCase(), traceFlags: 1, isRemote: true };
        if (trace.isSpanContextValid(parent)) {
            context = trace.setSpanContext(context, parent);
        }
        else {
            this._warn("otel.startSpan, traceId must have 32 hex digits and parentSpanId 16, the span starts a new trace");
        }
    }
    return new CountlySpan(this._current().tracer.startSpan(cut(name, this.config.attributeValueLengthLimit), {
        kind: typeof kind === "undefined" ? SpanKind.INTERNAL : kind,
        attributes: this._clean(options.attributes, "otel.startSpan"),
        startTime: this._time(options.startTimeMs, "otel.startSpan")
    }, context), this);
};

/**
 * Records a value of a metric
 * @param {string} name - metric name
 * @param {number} value - the value of a gauge, or what to add to a counter
 * @param {Object=} options - type, "gauge" or "counter", unit, description and attributes
 */
OtelBridge.prototype.recordMetric = function (name, value, options) {
    options = options || {};
    var type = typeof options.type === "undefined" ? "gauge" : options.type;
    var problem = null;
    if (typeof name !== "string" || !metricName.test(name)) {
        problem = "the name must start with a letter and have only letters, digits and _ . - / in it, 255 at most";
    }
    else if (typeof value !== "number" || !isFinite(value)) {
        problem = "the value must be a finite number";
    }
    else if (type !== "gauge" && type !== "counter") {
        problem = "the type must be gauge or counter";
    }
    else if (type === "counter" && value < 0) {
        problem = "a counter only goes up, use a gauge for a value that can fall";
    }
    if (problem) {
        this._warn("otel.recordMetric, " + problem + ", ignoring [" + show(name) + "]:[" + show(value) + "]");
        return;
    }
    if (!this.isActive()) {
        this._log(logLevelEnums.DEBUG, "otel.recordMetric, telemetry may not be recorded now, ignoring the value");
        return;
    }
    var signals = this._current();
    var unit = typeof options.unit === "string" ? options.unit : "";
    var key = [type, unit, name].join(" ");
    var instrument = signals.instruments[key];
    if (!instrument) {
        if (signals.instrumentCount >= MAX_INSTRUMENTS) {
            this._warn("otel.recordMetric, there are " + MAX_INSTRUMENTS + " metrics already, ignoring a new one:[" + name + "]");
            return;
        }
        signals.instrumentCount++;
        var about = { unit: unit, description: typeof options.description === "string" ? options.description : "" };
        instrument = signals.instruments[key] = type === "counter" ? signals.meter.createCounter(name, about) : signals.meter.createGauge(name, about);
    }
    var attributes = this._clean(options.attributes, "otel.recordMetric");
    Object.keys(attributes).slice(this.config.attributeCountLimit).forEach(function (extra) {
        delete attributes[extra];
    });
    if (type === "counter") {
        instrument.add(value, attributes);
    }
    else {
        instrument.record(value, attributes);
    }
    signals.hasMetrics = true;
    this._delivery.plan("metrics");
};

/**
 * Records a log line
 * @param {*} body - the text, an Error, or a number, a boolean, a list or an object
 * @param {Object=} options - severity, severityNumber, attributes, span, eventName and timeMs
 */
OtelBridge.prototype.emitLog = function (body, options) {
    options = options || {};
    var isError = body instanceof Error;
    var text = isError ? body.message || body.name : body;
    var cleanBody = cleanValue(text, LONG_TEXT_LIMIT, this.config.attributeCountLimit);
    if (typeof cleanBody === "string" && (isError || options.eventName === "exception")) {
        cleanBody = redactText(cleanBody);
    }
    if (typeof cleanBody === "undefined" || cleanBody === "") {
        this._warn("otel.emitLog, there is nothing to log, ignoring the call");
        return;
    }
    if (!this.isActive()) {
        this._log(logLevelEnums.DEBUG, "otel.emitLog, telemetry may not be recorded now, ignoring the log line");
        return;
    }
    var number = valueFor(severities, options.severity);
    if (typeof number === "undefined" && typeof options.severity !== "undefined") {
        this._warn("otel.emitLog, the severity must be trace, debug, info, warn, error or fatal, using info instead of:[" + show(options.severity) + "]");
    }
    var severity = typeof number === "undefined" ? "info" : options.severity.toLowerCase();
    var given = options.severityNumber;
    if (typeof given === "number" && given >= 1 && given <= 24 && Math.floor(given) === given) {
        number = given;
        severity = typeof options.severity === "string" ? severity : Object.keys(severities)[Math.floor((given - 1) / 4)];
    }
    else if (typeof given !== "undefined") {
        this._warn("otel.emitLog, severityNumber must be a whole number from 1 to 24, ignoring:[" + show(given) + "]");
    }
    var attributes = isError ? Object.assign(exceptionAttributes(body), options.attributes) : options.attributes;
    this._current().logger.emit({
        body: cleanBody,
        severityNumber: typeof number === "undefined" ? severities.info : number,
        severityText: severity.toUpperCase(),
        attributes: this._clean(attributes, "otel.emitLog"),
        eventName: typeof options.eventName === "string" ? options.eventName : undefined,
        timestamp: this._time(options.timeMs, "otel.emitLog"),
        context: options.span instanceof CountlySpan ? trace.setSpan(ROOT_CONTEXT, options.span._span) : ROOT_CONTEXT
    });
};

/**
 * Records a performance trace in the form report_trace takes as a span. It does not send the trace to the server's
 * performance monitoring, as report_trace does.
 * @param {Object} traceGiven - type, name, stz, etz, apm_metrics and apm_attr
 * @param {Object=} parent - traceId and parentSpanId of the span it belongs to
 */
OtelBridge.prototype.reportTrace = function (traceGiven, parent) {
    if (!traceGiven || typeof traceGiven !== "object" || !isTime(traceGiven.stz) || !isTime(traceGiven.etz)) {
        this._warn("otel.reportTrace, the trace must have a name, stz and etz, ignoring it");
        return;
    }
    var isNetwork = traceGiven.type === "network";
    var metrics = traceGiven.apm_metrics || {};
    var attributes = Object.assign({}, traceGiven.apm_attr);
    Object.keys(metrics).forEach(function (name) {
        attributes["apm." + name] = metrics[name];
    });
    var span = this.startSpan(traceGiven.name, {
        kind: isNetwork ? "client" : "internal",
        traceId: parent && parent.traceId,
        parentSpanId: parent && parent.parentSpanId,
        attributes: attributes,
        startTimeMs: traceGiven.stz
    });
    if (isNetwork && metrics.response_code >= 100) {
        span.setAttribute(attributeNames.HTTP_STATUS, metrics.response_code);
        if (metrics.response_code >= 400) {
            span.setStatus("error");
        }
    }
    span.end(traceGiven.etz);
};

/**
 * Sends what was recorded right away
 * @returns {Promise} settles when every request has its answer, never rejects
 */
OtelBridge.prototype.flush = function () {
    this._decideHeld();
    return this._delivery.flush();
};

/**
 * Ends the telemetry of the instance: what waits is dropped and what was put on the page is taken off
 */
OtelBridge.prototype.stop = function () {
    if (this._stopped) {
        return;
    }
    this._stopped = true;
    running = running.filter(function (bridge) {
        return bridge !== this;
    }, this);
    if (this._stopInstrumentation) {
        this._stopInstrumentation();
        this._stopInstrumentation = null;
    }
    this._stops.forEach(function (stop) {
        stop();
    });
    this._discard(true);
    this._delivery.stop();
};

export { CountlySpan, NoopSpan, OtelBridge };
