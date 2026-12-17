// The OpenTelemetry build of the SDK: the whole SDK, and Countly.otel, which records traces, metrics and logs with the
// official OpenTelemetry packages. Only this build has them, the other builds never import modules/otel.
//
//   Countly.init({ app_key: "...", url: "https://example.count.ly", otel: { autoInstrument: true } });
//   var span = Countly.otel.startSpan("checkout", { attributes: { "cart.size": 3 } });
//   span.end();
//
// Telemetry goes to the Countly server given at init, or to the OpenTelemetry collector given as otel.endpoint.

import Countly from "./Countly.js";
import { NoopSpan, OtelBridge } from "./modules/otel/otelBridge.js";
import { isPlainObject } from "./modules/otel/otelConfig.js";
import { logLevelEnums, preInitCallLimit } from "./modules/Constants.js";
import { isBrowser } from "./modules/Platform.js";
import { preInitCalls } from "./modules/PreInit.js";

var keepsCalls = isBrowser || (typeof WorkerGlobalScope !== "undefined" && globalThis instanceof WorkerGlobalScope);
var bridges = new WeakMap();
var initOptions = {};
// the option of a page that configures the SDK with properties of Countly instead of the argument of init
var pageOption;

/**
 * The telemetry of a Countly instance, set up with the otel option of its init on the first use
 * @param {Object} instance - the Countly instance
 * @returns {OtelBridge} its telemetry
 */
function bridgeOf(instance) {
    var bridge = bridges.get(instance);
    if (!bridge) {
        bridge = new OtelBridge(instance, initOptions[instance.app_key]);
        bridges.set(instance, bridge);
    }
    return bridge;
}

/**
 * Does something with the telemetry of an instance without ever failing the app that asked for it
 * @param {Object|undefined} instance - the Countly instance, undefined before init
 * @param {*} otherwise - what to give before init and after a failure
 * @param {Function} use - takes the telemetry
 * @returns {*} what use gives
 */
function withBridge(instance, otherwise, use) {
    if (!instance) {
        return otherwise;
    }
    try {
        return use(bridgeOf(instance));
    }
    catch (e) {
        instance._internals.log(logLevelEnums.ERROR, "otel, telemetry failed: " + e);
        return otherwise;
    }
}

/**
 * The instance Countly's own functions work on, the first one that was initialized
 * @returns {Object|undefined} the instance, or undefined before init
 */
function mainInstance() {
    return Countly.i && Countly.i[Countly.app_key];
}

/**
 * Lets a call made before init wait in Countly.q and run at init, as the SDK's other functions do
 * @param {string} name - the function of Countly.otel
 * @param {Array} args - its arguments
 */
function keepForInit(name, args) {
    var counts = preInitCalls(Countly);
    if (!keepsCalls) {
        return;
    }
    if (counts.kept >= preInitCallLimit) {
        counts.ignored++;
        return;
    }
    counts.kept++;
    var call = function () {
        telemetry[name].apply(telemetry, args);
    };
    call.clyCalledAt = Date.now();
    call.clyName = "otel." + name;
    Countly.q.push(call);
}

/**
 * Makes the functions of Countly.otel for one instance
 * @param {Function} instanceOf - gives the instance, or undefined before init
 * @returns {Object} the functions
 */
function makeTelemetry(instanceOf) {
    return {
        /**
         * Starts a span: an operation with a duration, such as a checkout. It is sent once it ends.
         * @param {string} name - what it measures
         * @param {Object=} options - settings of the span
         * @param {string=} options.kind - "internal" (default), "server", "client", "producer" or "consumer"
         * @param {Object=} options.parent - the span this one is a part of
         * @param {string=} options.traceId - trace of a span made elsewhere that this one is a part of, 32 hex digits
         * @param {string=} options.parentSpanId - that span, 16 hex digits
         * @param {Object=} options.attributes - values by name
         * @param {number=} options.startTimeMs - when it started, in milliseconds since the epoch, now by default
         * @returns {Object} the span; before init, or while telemetry may not be recorded, one that records nothing
         */
        startSpan: function (name, options) {
            return withBridge(instanceOf(), new NoopSpan(), function (bridge) {
                return bridge.startSpan(name, options);
            });
        },

        /**
         * Records a value of a metric
         * @param {string} name - metric name, such as "cart.size"
         * @param {number} value - the value of a gauge, or what to add to a counter
         * @param {Object=} options - settings of the metric
         * @param {string=} options.type - "gauge" (default), a value of its own, or "counter", which adds up
         * @param {string=} options.unit - its unit, such as "ms" or "By"
         * @param {string=} options.description - what it measures
         * @param {Object=} options.attributes - values by name
         */
        recordMetric: function (name, value, options) {
            var instance = instanceOf();
            if (!instance) {
                keepForInit("recordMetric", [name, value, options]);
            }
            withBridge(instance, undefined, function (bridge) {
                bridge.recordMetric(name, value, options);
            });
        },

        /**
         * Records a log line
         * @param {*} body - the text, an Error, or a number, a boolean, a list or an object
         * @param {Object=} options - settings of the log line
         * @param {string=} options.severity - "trace", "debug", "info" (default), "warn", "error" or "fatal"
         * @param {number=} options.severityNumber - OpenTelemetry's number for a finer severity, 1 to 24
         * @param {Object=} options.attributes - values by name
         * @param {Object=} options.span - the span it belongs to
         */
        emitLog: function (body, options) {
            var instance = instanceOf();
            if (!instance) {
                keepForInit("emitLog", [body, Object.assign({ timeMs: Date.now() }, options)]);
            }
            withBridge(instance, undefined, function (bridge) {
                bridge.emitLog(body, options);
            });
        },

        /**
         * Records a performance trace in the form report_trace takes as a span
         * @param {Object} trace - type, name, stz, etz, apm_metrics and apm_attr, as for report_trace
         * @param {Object=} parent - traceId and parentSpanId of the span it is a part of
         */
        reportTrace: function (trace, parent) {
            var instance = instanceOf();
            if (!instance) {
                keepForInit("reportTrace", [trace, parent]);
            }
            withBridge(instance, undefined, function (bridge) {
                bridge.reportTrace(trace, parent);
            });
        },

        /**
         * Sends what was recorded right away instead of with the next batch
         * @returns {Promise} settles when the server answered, never rejects
         */
        flush: function () {
            return withBridge(instanceOf(), Promise.resolve(), function (bridge) {
                return bridge.flush();
            });
        },

        /**
         * Tells whether telemetry is recorded now: it is on, and the "apm" consent is given or none is required
         * @returns {boolean} true when it is
         */
        isActive: function () {
            return withBridge(instanceOf(), false, function (bridge) {
                return bridge.isActive();
            });
        }
    };
}

/**
 * Gives an object the functions under the names a call in Countly.q has, such as ["otel.recordMetric", "cart.size", 3]
 * @param {Object} owner - Countly or an instance
 * @param {Object} functions - the functions of its telemetry
 */
function nameForQueue(owner, functions) {
    Object.keys(functions).forEach(function (name) {
        Object.defineProperty(owner, "otel." + name, { value: functions[name], configurable: true });
    });
}

/**
 * Puts Countly.otel in place. A page that configures the SDK with properties of Countly may have put the otel option
 * there, which is then kept for init.
 */
function placeTelemetry() {
    if (Countly.otel !== telemetry) {
        if (typeof Countly.otel === "boolean" || isPlainObject(Countly.otel)) {
            pageOption = Countly.otel;
        }
        Countly.otel = telemetry;
    }
}

var telemetry = makeTelemetry(mainInstance);

// another copy of this build on the page has its functions in place already, and its init sets up every instance, also
// when a copy of the SDK that loads later puts its own init on Countly
if (!Countly.otel || typeof Countly.otel.startSpan !== "function") {
    placeTelemetry();
    nameForQueue(Countly, telemetry);
    var initWithoutTelemetry = Countly.init;

    /**
     * Initializes the SDK, and its telemetry when the options have otel
     * @param {Object=} conf - the options of init, and otel
     * @returns {Object|undefined} the instance, as init gives it
     */
    var initWithTelemetry = function (conf) {
        placeTelemetry();
        var isGiven = !!conf && Object.keys(conf).length > 0;
        var appKey = (conf && conf.app_key) || Countly.app_key;
        var isRunning = !!(Countly.i && Countly.i[appKey]);
        if (!isRunning) {
            initOptions[appKey] = isGiven ? conf.otel : pageOption;
        }
        var instance = initWithoutTelemetry.apply(this, arguments);
        if (instance && !isRunning) {
            instance.otel = instance === mainInstance() ? telemetry : makeTelemetry(function () {
                return instance;
            });
            nameForQueue(instance, instance.otel);
            if (typeof initOptions[appKey] !== "undefined") {
                withBridge(instance, undefined, function () {});
            }
            else {
                instance._internals.log(logLevelEnums.DEBUG, "otel.init, no otel option was given, telemetry starts with the first call of Countly.otel");
            }
            delete initOptions[appKey];
        }
        return instance;
    };
    Object.defineProperty(Countly, "init", {
        configurable: true,
        enumerable: true,
        get: function () {
            return initWithTelemetry;
        },
        set: function (init) {
            initWithoutTelemetry = init;
        }
    });
}

export default Countly;
