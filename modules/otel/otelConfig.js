// Reads the `otel` init option of the OpenTelemetry build and checks every value in it.

import { logLevelEnums } from "../Constants.js";
import { isWholeNumberFrom } from "../Utils.js";

var MAX_SAFE_HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;
var HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * The whole number options: their defaults and the smallest values they take
 */
var numberOptions = {
    maxQueueSize: { value: 2048, min: 1 },
    maxBatchSize: { value: 512, min: 1 },
    // a timer of the browser holds 24 days at most and fires at once for more
    scheduledDelayMillis: { value: 5000, min: 1000, max: 24 * 60 * 60 * 1000 },
    attributeCountLimit: { value: 128, min: 1 },
    attributeValueLengthLimit: { value: 1024, min: 1 },
    keepSlowerThanMs: { value: 3000, min: 1 }
};

/**
 * What autoInstrument: true collects, and what it collects only when asked for by name
 */
var instrumentDefaults = {
    documentLoad: true,
    spaNavigation: true,
    instrumentFetch: true,
    instrumentXhr: true,
    webVitals: true,
    captureErrors: true,
    deviceMetrics: true,
    longTasks: false,
    resourceTiming: false,
    userInteractions: false,
    propagateTraceHeaders: false
};

/**
 * Tells whether a value is an object with named values, not an array, a date or another special object
 * @param {*} value - any value
 * @returns {boolean} true for a plain object
 */
function isPlainObject(value) {
    return Object.prototype.toString.call(value) === "[object Object]";
}

/**
 * An absolute http or https URL without its trailing slashes
 * @param {*} value - the URL given
 * @returns {string|null} the URL, or null when it is not one, or has credentials, a query or a fragment
 */
function baseUrl(value) {
    if (typeof value !== "string" || !/^https?:\/\//i.test(value)) {
        return null;
    }
    try {
        var url = new URL(value);
        if (url.username || url.password || url.search || url.hash) {
            return null;
        }
        return value.replace(/\/+$/, "");
    }
    catch {
        return null;
    }
}

/**
 * The headers option without the entries a request cannot carry
 * @param {*} headers - the option as given
 * @param {Function} warn - takes the text of a warning
 * @returns {Object} header values by name
 */
function readHeaders(headers, warn) {
    var read = {};
    if (typeof headers === "undefined" || headers === null) {
        return read;
    }
    if (!isPlainObject(headers)) {
        warn("headers must be an object, ignoring it");
        return read;
    }
    Object.keys(headers).forEach(function (name) {
        if (HEADER_NAME.test(name) && typeof headers[name] === "string" && MAX_SAFE_HEADER_VALUE.test(headers[name])) {
            read[name] = headers[name];
        }
        else {
            // the value can be a secret, so only the name is logged
            warn("the header [" + name + "] has an invalid name or value, ignoring it");
        }
    });
    return read;
}

/**
 * The targets that get the trace header besides the page's own origin
 * @param {*} targets - the propagateTargets option as given
 * @param {Function} warn - takes the text of a warning
 * @returns {Array<Object>} {host}, {origin, path} or {pattern} for each valid target
 */
function readTargets(targets, warn) {
    if (typeof targets === "undefined" || targets === null) {
        return [];
    }
    if (!Array.isArray(targets)) {
        warn("autoInstrument.propagateTargets must be an array, ignoring it");
        return [];
    }
    return targets.map(function (target) {
        if (target instanceof RegExp) {
            return { pattern: target };
        }
        if (typeof target === "string" && baseUrl(target)) {
            var url = new URL(target);
            return { origin: url.origin, path: url.pathname.replace(/\/+$/, "") };
        }
        if (typeof target === "string" && /^[a-z0-9.-]+(:\d+)?$/i.test(target)) {
            return { host: target.toLowerCase() };
        }
        warn("autoInstrument.propagateTargets takes host names, http or https URLs and regular expressions, ignoring:[" + target + "]");
        return null;
    }).filter(Boolean);
}

/**
 * What to collect automatically
 * @param {*} value - the autoInstrument option as given
 * @param {Function} warn - takes the text of a warning
 * @returns {Object|null} true or false for each kind, with propagateTargets, or null to collect nothing automatically
 */
function readInstrument(value, warn) {
    if (typeof value === "undefined" || value === null || value === false) {
        return null;
    }
    if (value !== true && !isPlainObject(value)) {
        warn("autoInstrument must be true, false or an object, nothing is collected automatically");
        return null;
    }
    var given = value === true ? {} : value;
    var read = { propagateTargets: readTargets(given.propagateTargets, warn) };
    Object.keys(instrumentDefaults).forEach(function (name) {
        read[name] = instrumentDefaults[name];
        if (typeof given[name] === "boolean") {
            read[name] = given[name];
        }
        else if (typeof given[name] !== "undefined") {
            warn("autoInstrument." + name + " must be true or false, using:[" + read[name] + "]");
        }
    });
    Object.keys(given).forEach(function (name) {
        if (name !== "propagateTargets" && !Object.prototype.hasOwnProperty.call(instrumentDefaults, name)) {
            warn("autoInstrument has no option [" + name + "], ignoring it");
        }
    });
    return read;
}

/**
 * The `otel` option with every value checked. An invalid value is left out with a warning and its default is used,
 * except an invalid endpoint: it turns telemetry off, so that no data goes to a server the app did not name.
 * @param {*} given - the option as given to init: an object, true for the defaults, or false for off
 * @param {Function} log - the SDK's logger
 * @returns {Object} the settings telemetry runs with
 */
function readOtelConfig(given, log) {
    var warn = function (message) {
        log(logLevelEnums.WARNING, "otel.init, " + message);
    };
    var config = { enabled: given !== false, endpoint: null, sampleRate: 1 };
    if (given !== true && given !== false && typeof given !== "undefined" && given !== null && !isPlainObject(given)) {
        log(logLevelEnums.ERROR, "otel.init, the otel option must be an object, true or false, telemetry is off");
        config.enabled = false;
    }
    var options = isPlainObject(given) ? given : {};
    if (typeof options.enabled === "boolean") {
        config.enabled = options.enabled;
    }
    else if (typeof options.enabled !== "undefined") {
        warn("enabled must be true or false, using:[true]");
    }
    if (typeof options.endpoint !== "undefined" && options.endpoint !== null) {
        config.endpoint = baseUrl(options.endpoint);
        if (config.endpoint === null) {
            log(logLevelEnums.ERROR, "otel.init, endpoint must be an absolute http or https URL without credentials, query and fragment, telemetry is off");
            config.enabled = false;
        }
    }
    if (typeof options.sampleRate === "number" && options.sampleRate >= 0 && options.sampleRate <= 1) {
        config.sampleRate = options.sampleRate;
    }
    else if (typeof options.sampleRate !== "undefined") {
        warn("sampleRate must be a number from 0 to 1, using:[1]");
    }
    Object.keys(numberOptions).forEach(function (name) {
        var range = numberOptions[name];
        config[name] = range.value;
        if (isWholeNumberFrom(options[name], range.min) && !(options[name] > range.max)) {
            config[name] = options[name];
        }
        else if (typeof options[name] !== "undefined") {
            warn(name + " must be a whole number of at least " + range.min + (range.max ? " and at most " + range.max : "") + ", using:[" + config[name] + "]");
        }
    });
    config.headers = readHeaders(options.headers, warn);
    config.resourceAttributes = isPlainObject(options.resourceAttributes) ? options.resourceAttributes : {};
    if (typeof options.resourceAttributes !== "undefined" && !isPlainObject(options.resourceAttributes)) {
        warn("resourceAttributes must be an object, ignoring it");
    }
    config.instrument = readInstrument(options.autoInstrument, warn);
    var known = ["enabled", "endpoint", "sampleRate", "headers", "resourceAttributes", "autoInstrument"].concat(Object.keys(numberOptions));
    Object.keys(options).forEach(function (name) {
        if (known.indexOf(name) === -1) {
            warn("there is no option [" + name + "], ignoring it");
        }
    });
    return config;
}

export { isPlainObject, readOtelConfig };
