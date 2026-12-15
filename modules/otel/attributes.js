// Prepares what an app gives telemetry for the wire: attribute values, log bodies, URLs and times.

import { logLevelEnums } from "../Constants.js";
import { isPlainObject } from "./otelConfig.js";

// stack traces and log bodies are cut here, as the limit for ordinary values would leave too little of them
var LONG_TEXT_LIMIT = 16384;
var STACK_TRACE_KEY = "exception.stacktrace";
var MAX_DEPTH = 5;
var REDACTED = "REDACTED";

var urlKeys = ["url.full", "url.original", "url.query", "http.url", "http.target"];

/**
 * Query parameters whose values are secrets, in lower case without "-" and "_"
 */
var secretParameters = [
    "appkey", "apikey", "authtoken", "token", "accesstoken", "refreshtoken", "idtoken", "password", "passwd", "pwd",
    "secret", "clientsecret", "auth", "authorization", "jwt", "session", "sessionid", "sid", "key", "privatekey",
    "signature", "sig", "code", "otp", "xamzsignature", "xamzcredential", "xamzsecuritytoken", "xgoogsignature",
    "xgoogcredential", "awsaccesskeyid"
];

/**
 * Decodes a part of a URL
 * @param {string} text - percent-encoded text
 * @returns {string} the decoded text, or the text itself when it is not valid percent-encoding
 */
function decode(text) {
    try {
        return decodeURIComponent(text.replace(/\+/g, " "));
    }
    catch {
        return text;
    }
}

/**
 * Replaces the values of secret parameters in a query or a fragment, also in URLs carried as a parameter's value
 * @param {string} query - "a=b" pairs joined with "&", each "?" or "#" starts a new list of them
 * @param {number} depth - how many URLs this one is carried in
 * @returns {string} the query with REDACTED in place of each secret
 */
function redactQuery(query, depth) {
    return query.replace(/(^|[?#&])([^=&#?]+)=([^&#]*)/g, function (pair, separator, name, value) {
        if (secretParameters.indexOf(decode(name).toLowerCase().replace(/[-_\s]/g, "")) !== -1) {
            return separator + name + "=" + (value ? REDACTED : "");
        }
        if (depth >= 2) {
            return pair;
        }
        var plain = decode(value);
        var redacted = redactUrl(plain, depth + 1);
        if (redacted === plain) {
            return pair;
        }
        return separator + name + "=" + (plain === value ? redacted : encodeURIComponent(redacted));
    });
}

/**
 * Takes the secrets out of a URL: the user name and password before the host, and the values of query and fragment
 * parameters such as token or password. Everything else stays as it is.
 * @param {string} url - an absolute or relative URL
 * @param {number=} depth - how many URLs this one is carried in
 * @returns {string} the URL with REDACTED in place of each secret
 */
function redactUrl(url, depth) {
    var start = url.search(/[?#]/);
    var address = (start === -1 ? url : url.slice(0, start)).replace(/^([a-z][a-z0-9+.-]*:)?\/\/[^/@]*@/i, "$1//" + REDACTED + "@");
    return start === -1 ? address : address + redactQuery(url.slice(start), depth || 0);
}

/**
 * Cuts a text to a length
 * @param {string} text - the text
 * @param {number} limit - the most characters it may keep
 * @returns {string} the text, shortened when it is longer
 */
function cut(text, limit) {
    return text.length > limit ? text.slice(0, limit) : text;
}

/**
 * A value of the app as text for a warning
 * @param {*} value - any value
 * @returns {string} its text, shortened, or its type when it has none
 */
function show(value) {
    try {
        return cut(String(value), 100);
    }
    catch {
        return typeof value;
    }
}

/**
 * A value as telemetry can carry it: text, finite numbers and booleans, and lists and objects of them
 * @param {*} value - any value
 * @param {number} textLimit - the most characters a text keeps
 * @param {number} countLimit - the most entries a list or an object keeps
 * @param {number=} depth - how many lists and objects this value is in
 * @returns {*} the value, or undefined when telemetry cannot carry it
 */
function cleanValue(value, textLimit, countLimit, depth) {
    depth = depth || 0;
    if (typeof value === "string") {
        return cut(value, textLimit);
    }
    if (typeof value === "boolean" || (typeof value === "number" && isFinite(value))) {
        return value;
    }
    if (value instanceof Date && !isNaN(value.getTime())) {
        return value.toISOString();
    }
    if (depth >= MAX_DEPTH) {
        return undefined;
    }
    if (Array.isArray(value)) {
        return value.slice(0, countLimit).map(function (entry) {
            return cleanValue(entry, textLimit, countLimit, depth + 1);
        }).filter(function (entry) {
            return typeof entry !== "undefined";
        });
    }
    if (isPlainObject(value)) {
        var cleaned = {};
        Object.keys(value).slice(0, countLimit).forEach(function (key) {
            var entry = cleanValue(value[key], textLimit, countLimit, depth + 1);
            if (key && typeof entry !== "undefined") {
                cleaned[key] = entry;
            }
        });
        return cleaned;
    }
    return undefined;
}

/**
 * The attributes an app gives, ready for the wire: values telemetry cannot carry are left out with a warning, long
 * texts are cut and secrets are taken out of URLs. The object given stays as it is.
 * @param {*} attributes - attribute values by name, or nothing
 * @param {Object} config - the settings, for their limits
 * @param {Function} log - the SDK's logger
 * @param {string} caller - the function the attributes were given to, for the warnings
 * @returns {Object} new attributes
 */
function cleanAttributes(attributes, config, log, caller) {
    var cleaned = {};
    if (typeof attributes === "undefined" || attributes === null) {
        return cleaned;
    }
    if (!isPlainObject(attributes)) {
        log(logLevelEnums.WARNING, caller + ", attributes must be an object, ignoring them");
        return cleaned;
    }
    Object.keys(attributes).forEach(function (key) {
        var given = attributes[key];
        if (typeof given === "undefined" || given === null) {
            return;
        }
        var isUrl = typeof given === "string" && urlKeys.indexOf(key) !== -1;
        var value = key === "url.query" && isUrl ? redactQuery(given, 0) : (isUrl ? redactUrl(given) : given);
        value = cleanValue(value, key === STACK_TRACE_KEY ? LONG_TEXT_LIMIT : config.attributeValueLengthLimit, config.attributeCountLimit);
        if (!key || typeof value === "undefined") {
            log(logLevelEnums.WARNING, caller + ", the attribute [" + key + "] has no name or a value that cannot be sent, ignoring it");
            return;
        }
        cleaned[key] = value;
    });
    return cleaned;
}

/**
 * What an error says, as OpenTelemetry names it
 * @param {*} error - an Error, or any other value that was thrown
 * @returns {Object} exception.type, exception.message and exception.stacktrace, those the error has
 */
function exceptionAttributes(error) {
    var attributes = {};
    try {
        if (error && typeof error === "object") {
            if (error.name) {
                attributes["exception.type"] = String(error.name);
            }
            attributes["exception.message"] = String(error.message || (error.name ? "" : error));
            if (typeof error.stack === "string") {
                attributes[STACK_TRACE_KEY] = error.stack;
            }
        }
        else {
            attributes["exception.message"] = String(error);
        }
    }
    catch {
        attributes["exception.message"] = "Unknown error";
    }
    return attributes;
}

/**
 * A time in the two-part form OpenTelemetry uses, which keeps it exact
 * @param {number} milliseconds - since the epoch, fractions included
 * @returns {Array<number>} whole seconds and nanoseconds
 */
function toHrTime(milliseconds) {
    var seconds = Math.floor(milliseconds / 1000);
    var nanoseconds = Math.round((milliseconds - seconds * 1000) * 1e6);
    return nanoseconds >= 1e9 ? [seconds + 1, 0] : [seconds, nanoseconds];
}

export { LONG_TEXT_LIMIT, cleanAttributes, cleanValue, cut, exceptionAttributes, redactUrl, show, toHrTime };
