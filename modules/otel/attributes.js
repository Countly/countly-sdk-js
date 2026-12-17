// Prepares what an app gives telemetry for the wire: attribute values, log bodies, URLs and times.

import { logLevelEnums } from "../Constants.js";
import { isPlainObject } from "./otelConfig.js";

// stack traces and log bodies are cut here, as the limit for ordinary values would leave too little of them
var LONG_TEXT_LIMIT = 16384;
var STACK_TRACE_KEY = "exception.stacktrace";
var MAX_DEPTH = 5;
// the most one record carries over all of its lists and objects, as their limits for each level still allow far more
var MAX_RECORD_VALUES = 10000;
var MAX_RECORD_TEXT = 512 * 1024;
var REDACTED = "REDACTED";

var urlKeys = ["url.full", "url.original", "url.query", "http.url", "http.target"];
// what an error says can have the address of the page or of a request in it
var errorTextKeys = ["exception.message", STACK_TRACE_KEY];

/**
 * Names of query parameters whose values are secrets, in lower case without "-" and "_": whole names that mean one, and
 * the ends of names such as reset_token and x-api-key
 */
var secretNames = ["auth", "authorization", "session", "sid", "key", "sig", "code", "otp", "samlresponse", "samlrequest"];
var secretEnds = /(token|secret|password|passwd|pwd|passcode|passphrase|apikey|appkey|accesskey|accesskeyid|privatekey|secretkey|signature|credentials?|jwt|sessionid)$/;

/**
 * Tells whether the value of a query parameter is a secret
 * @param {string} name - the name as the URL has it
 * @returns {boolean} true when it is
 */
function isSecretName(name) {
    var plain = decode(name).toLowerCase().replace(/[-_.\s]/g, "");
    return secretNames.indexOf(plain) !== -1 || secretEnds.test(plain);
}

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
        if (isSecretName(name)) {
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
 * Takes the secrets out of the URLs in a text, such as an error message or a stack trace, which keeps its line numbers
 * @param {string} text - the text
 * @returns {string} the text with REDACTED in place of each secret
 */
function redactText(text) {
    return text.replace(/[^\s"'`<>()[\]{}|]+/g, function (word) {
        if (!/\/\/|[?#]/.test(word)) {
            return word;
        }
        var position = /(?::\d+){1,2}$/.exec(word);
        var end = position ? position.index : word.length;
        return redactUrl(word.slice(0, end).replace(/\/\/[^/@]*@/g, "//" + REDACTED + "@")) + word.slice(end);
    });
}

/**
 * Cuts a text to a length. Half of a character that takes two places, such as an emoji, is replaced, also when the app
 * gave the text like that: a server may be unable to read the whole request for it.
 * @param {string} text - the text
 * @param {number} limit - the most characters it may keep
 * @returns {string} the text, shortened when it is longer
 */
function cut(text, limit) {
    var short = text.length > limit ? text.slice(0, limit) : text;
    return short.replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]/g, function (character) {
        return character.length === 2 ? character : "\ufffd";
    });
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
 * What is left of the values and the text one record may carry
 * @returns {Object} values and text, which cleanValue counts down, and within, the lists and objects it is in
 */
function newBudget() {
    return { values: MAX_RECORD_VALUES, text: MAX_RECORD_TEXT, within: [] };
}

/**
 * Reads a member of an object of the app, which can throw
 * @param {Object} object - a list or an object
 * @param {string|number} key - the member
 * @returns {*} its value, or undefined when it cannot be read
 */
function read(object, key) {
    try {
        return object[key];
    }
    catch {
        return undefined;
    }
}

/**
 * A value as telemetry can carry it: text, finite numbers and booleans, and lists and objects of them. A list or an
 * object inside itself, what cannot be read and what is too much for one record are left out.
 * @param {*} value - any value
 * @param {number} textLimit - the most characters a text keeps
 * @param {number} countLimit - the most entries a list or an object keeps
 * @param {Object=} budget - what the record it belongs to may still carry, a full one by default
 * @returns {*} the value, or undefined when telemetry cannot carry it
 */
function cleanValue(value, textLimit, countLimit, budget) {
    budget = budget || newBudget();
    if (--budget.values < 0) {
        return undefined;
    }
    if (typeof value === "string") {
        var text = cut(value, Math.min(textLimit, budget.text));
        budget.text -= text.length;
        return text || !value ? text : undefined;
    }
    if (typeof value === "boolean" || (typeof value === "number" && isFinite(value))) {
        return value;
    }
    if (value instanceof Date && !isNaN(value.getTime())) {
        return value.toISOString();
    }
    var isList = Array.isArray(value);
    if (budget.within.length >= MAX_DEPTH || budget.within.indexOf(value) !== -1 || !(isList || isPlainObject(value))) {
        return undefined;
    }
    var cleaned = isList ? [] : {};
    budget.within.push(value);
    (isList ? value.slice(0, countLimit) : Object.keys(value).slice(0, countLimit)).forEach(function (member) {
        var entry = cleanValue(isList ? member : read(value, member), textLimit, countLimit, budget);
        if (typeof entry === "undefined") {
            return;
        }
        if (isList) {
            cleaned.push(entry);
        }
        else if (member) {
            cleaned[member] = entry;
        }
    });
    budget.within.pop();
    return cleaned;
}

/**
 * Takes the secrets out of a text attribute that holds a URL or what an error says
 * @param {string} key - attribute name
 * @param {string} text - its value
 * @returns {string} the value, unchanged for any other attribute
 */
function withoutSecrets(key, text) {
    if (key === "url.query") {
        return redactQuery(text, 0);
    }
    if (urlKeys.indexOf(key) !== -1) {
        return redactUrl(text);
    }
    return errorTextKeys.indexOf(key) === -1 ? text : redactText(cut(text, LONG_TEXT_LIMIT));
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
    var budget = newBudget();
    Object.keys(attributes).forEach(function (key) {
        var given;
        var value;
        try {
            given = attributes[key];
            value = typeof given === "string" ? withoutSecrets(key, given) : given;
            value = cleanValue(value, key === STACK_TRACE_KEY ? LONG_TEXT_LIMIT : config.attributeValueLengthLimit, config.attributeCountLimit, budget);
        }
        catch (e) {
            // an object of the app can throw when it is read, which costs this attribute only
            log(logLevelEnums.WARNING, caller + ", could not read the attribute [" + key + "], ignoring it: " + show(e));
            return;
        }
        if (typeof given === "undefined" || given === null) {
            return;
        }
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

export { LONG_TEXT_LIMIT, cleanAttributes, cleanValue, cut, exceptionAttributes, redactText, redactUrl, show, toHrTime };
