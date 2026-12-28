import { isBrowser, Countly } from "./Platform.js";
import { agentBehaviorRule, agentEvidenceEnums, automationGlobals, logLevelEnums, requestCompressionValues, urlParseRE } from "./Constants.js";
import { sha256 } from "./Sha256.js";

/**
 *  Get selected values from multi select input
 *  @param {HTMLElement} input - select with multi true option
 *  @returns {String} coma concatenated values
 */
function getMultiSelectValues(input) {
    var values = [];
    if (typeof input.options !== "undefined") {
        for (var j = 0; j < input.options.length; j++) {
            if (input.options[j].selected) {
                values.push(input.options[j].value);
            }
        }
    }
    return values.join(", ");
}

/**
 * Return a crypto-safe random string
 * @memberof Countly._internals
 * @returns {string} - random string
 */
function secureRandom() {
    var id = "xxxxxxxx";
    id = replacePatternWithRandomValues(id, "[x]");

    // timestamp in milliseconds
    var timestamp = Date.now().toString();

    return (id + timestamp);
}

/**
 *  Generate random UUID value
 *  @memberof Countly._internals
 *  @returns {String} random UUID value
 */
function generateUUID() {
    var uuid = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx";
    uuid = replacePatternWithRandomValues(uuid, "[xy]");
    return uuid;
}

/**
 * Generate random value based on pattern
 * 
 * @param {string} str - string to replace
 * @param {string} pattern - pattern to replace
 * @returns {string} - replaced string
*/
function replacePatternWithRandomValues(str, pattern) {
    var d = new Date().getTime();
    var regex = new RegExp(pattern, "g");
    return str.replace(regex, function (c) {
        var r = (d + Math.random() * 16) % 16 | 0;
        return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
    });
}

/**
 *  Get unix timestamp
 *  @memberof Countly._internals
 *  @returns {Number} unix timestamp
 */
function getTimestamp() {
    return Math.floor(new Date().getTime() / 1000);
}

var lastMsTs = 0;
/**
 *  Get unique timestamp in milliseconds
 *  @memberof Countly._internals
 *  @returns {Number} milliseconds timestamp
 */
function getMsTimestamp() {
    var ts = new Date().getTime();
    if (lastMsTs >= ts) {
        lastMsTs++;
    }
    else {
        lastMsTs = ts;
    }
    return lastMsTs;
}

/**
 *  Get config value from multiple sources
 *  like config object, global object or fallback value
 *  @param {String} key - config key
 *  @param {Object} ob - config object
 *  @param {Varies} override - fallback value
 *  @returns {Varies} value to be used as config
 */
function getConfig(key, ob, override) {
    if (ob && Object.keys(ob).length) {
        if (typeof ob[key] !== "undefined") {
            return ob[key];
        }
    }
    else if (typeof Countly[key] !== "undefined") {
        return Countly[key];
    }
    return override;
}

/**
 *  Dispatch errors to instances that lister to errors
 *  @param {Error} error - Error object
 *  @param {Boolean} fatality - fatal if false and nonfatal if true
 *  @param {Object} segments - custom crash segments
 */
function dispatchErrors(error, fatality, segments) {
    // Check each instance like Countly.i[app_key_1], Countly.i[app_key_2] ...
    for (var app_key in Countly.i) {
        // If track_errors is enabled for that instance
        if (Countly.i[app_key].tracking_crashes) {
            // Trigger recordError function for that instance
            Countly.i[app_key].recordError(error, fatality, segments, true);
        }
    }
}

/**
 *  Convert JSON object to URL encoded query parameter string
 *  @memberof Countly._internals
 *  @param {Object} params - object with query parameters
 *  @param {String} salt - salt to be used for checksum calculation
 *  @returns {String} URL encode query string
 */
function prepareParams(params, salt) {
    var str = [];
    // deterministic ordering for checksum stability
    var keys = Object.keys(params || {}).sort();
    for (var k = 0; k < keys.length; k++) {
        var i = keys[k];
        str.push(i + "=" + encodeURIComponent(params[i]));
    }
    var data = str.join("&");
    if (salt) {
        return calculateChecksum(data, salt).then(checksum => {
            data += "&checksum256=" + checksum.toUpperCase();
            return data;
        });
    }
    return Promise.resolve(data);
}

/**
 *  Makes the multipart body of a request with a file: the text fields in their order, their checksum, and the file last.
 *  It is ready at once, as a page that is going away gets no answer of the browser's Web Crypto any more
 *  @memberof Countly._internals
 *  @param {Object} fields - key value object of the text fields
 *  @param {Object} file - {field: the name of its field, name: the name of the file, blob: its bytes with their type}
 *  @param {String} salt - salt to sign the text fields with, if any
 *  @returns {FormData} the body
 */
function prepareForm(fields, file, salt) {
    var form = new FormData();
    // the server signs the plain values again as it gets them, as key=value pairs joined with "&"
    var data = Object.keys(fields).map((key) => {
        // a browser sends each line break as CRLF
        var value = String(fields[key]).replace(/\r\n?|\n/g, "\r\n");
        form.append(key, value);
        return key + "=" + value;
    }).join("&");
    if (salt) {
        form.append("checksum256", sha256(data + salt));
    }
    form.append(file.field, file.blob, file.name);
    return form;
}

/**
 *  Checks that a value is a whole number of at least the given minimum
 *  @param {Varies} value - the value to check
 *  @param {Number} min - the lowest valid value
 *  @returns {Boolean} true for a whole number of at least min
 */
function isWholeNumberFrom(value, min) {
    return typeof value === "number" && isFinite(value) && Math.floor(value) === value && value >= min;
}

/**
 * The absolute address of a server, without trailing slashes, which the paths of the requests are added to. An address
 * without "http://" or "https://" is read as the browser reads a link on the page: "/countly" and "countly" are paths of
 * the site, or of the page's base element, and "//host" has the page's protocol
 * @param {*} address - the address as the site gives it, a string or a URL object
 * @returns {string|null} null when it is not an http or https address
 */
function absoluteServerUrl(address) {
    var url = address === undefined || address === null ? "" : String(address).trim();
    if (url && !/^https?:\/\//i.test(url)) {
        var page = typeof document === "undefined" ? (typeof location === "undefined" ? "" : location.href) : document.baseURI;
        if (url.indexOf("//") === 0 && !/^https?:/i.test(page)) {
            page = "https:" + url;
        }
        try {
            url = new URL(url, page).href;
        }
        catch {
            return null;
        }
    }
    if (!/^https?:\/\/[^\s/?#]/i.test(url)) {
        return null;
    }
    var end = url.length;
    while (url.charAt(end - 1) === "/") {
        end--;
    }
    return url.slice(0, end);
}

/**
 *  Removing trailing slashes
 *  @memberof Countly._internals
 *  @param {String} str - string from which to remove trailing slash
 *  @returns {String} modified string
 */
function stripTrailingSlash(str) {
    if (typeof str === "string") {
        if (str.substring(str.length - 1) === "/") {
            return str.substring(0, str.length - 1);
        }
    }
    return str;
}

/**
 *  Retrieve only specific properties from object
 *  @memberof Countly._internals
 *  @param {Object} orig - original object
 *  @param {Array} props - array with properties to get from object
 *  @returns {Object} new object with requested properties
 */
function createNewObjectFromProperties(orig, props) {
    var ob = {};
    var prop;
    for (var i = 0, len = props.length; i < len; i++) {
        prop = props[i];
        if (typeof orig[prop] !== "undefined") {
            ob[prop] = orig[prop];
        }
    }
    return ob;
}

/**
 *  Add specified properties to an object from another object
 *  @memberof Countly._internals
 *  @param {Object} orig - original object
 *  @param {Object} transferOb - object to copy values from
 *  @param {Array} props - array with properties to get from object
 *  @returns {Object} original object with additional requested properties
 */
function addNewProperties(orig, transferOb, props) {
    if (!props) {
        return;
    }
    var prop;
    for (var i = 0, len = props.length; i < len; i++) {
        prop = props[i];
        if (typeof transferOb[prop] !== "undefined") {
            orig[prop] = transferOb[prop];
        }
    }
    return orig;
}

/**
 * Returns a copy of a value that JSON can always encode, with the JSON the original gives wherever it can be encoded.
 * BigInt numbers become strings, so IDs keep every digit. A value JSON still cannot encode, such as an object that refers
 * back to itself (a React click event holds the window), is left out and logged as an error, so it can never stop the SDK
 * from turning its queues into JSON later.
 * @param {*} value - value to copy
 * @param {string} errorLog - prefix for error log
 * @param {function} logCall - internal logging function
 * @param {string=} name - key of the value, for the log line
 * @returns {*} the value, its copy, or undefined when JSON cannot encode it
 */
function makeJsonSafe(value, errorLog, logCall, name) {
    if (typeof value === "bigint") {
        return value.toString();
    }
    if (value === null || typeof value !== "object") {
        return value;
    }
    try {
        var json = JSON.stringify(value, function(key, v) {
            return typeof v === "bigint" ? v.toString() : v;
        });
        return typeof json === "undefined" ? undefined : JSON.parse(json);
    }
    catch (ex) {
        logCall(logLevelEnums.WARNING, errorLog + ", A value JSON cannot encode was left out" + (name ? ", key: [" + name + "]" : "") + ": [" + ex + "]");
        recordLogCode(logCall, "w206");
        return undefined;
    }
}

/**
 * What segmentation sends of a value. null, functions and numbers that are not finite say nothing, so they are left out,
 * also from a list. An object is sent as it is: the server keeps it with the event, although the dashboard can not show it
 * @param {*} value - the value, safe for JSON
 * @returns {*} the value to send, or undefined for one that is left out
 */
function segmentationValue(value) {
    if (Array.isArray(value)) {
        return value.filter((item) => typeof segmentationValue(item) !== "undefined");
    }
    if (value === null || (typeof value === "number" && !isFinite(value))) {
        return undefined;
    }
    return ["string", "number", "boolean", "object"].indexOf(typeof value) === -1 ? undefined : value;
}

/**
 * Truncates an object's key/value pairs to a certain length
 * @param {Object} obj - original object to be truncated
 * @param {Number} keyLimit - limit for key length
 * @param {Number} valueLimit - limit for value length
 * @param {Number} segmentLimit - limit for segments pairs
 * @param {string} errorLog - prefix for error log
 * @param {function} logCall - internal logging function
 * @param {boolean=} anyValue - keep also the values that say nothing in segmentation, such as null
 * @returns {Object} - the new truncated object
 */
function truncateObject(obj, keyLimit, valueLimit, segmentLimit, errorLog, logCall, anyValue) {
    var ob = {};
    if (obj) {
        if (Object.keys(obj).length > segmentLimit) {
            logCall(logLevelEnums.WARNING, errorLog + ", The segmentation has more than [" + segmentLimit + "] pairs, the extra pairs are dropped");
            recordLogCode(logCall, "w203");
            var resizedObj = {};
            var i = 0;
            for (var e in obj) {
                if (i < segmentLimit) {
                    resizedObj[e] = obj[e];
                    i++;
                }
            }
            obj = resizedObj;
        }
        for (var key in obj) {
            var safeValue = makeJsonSafe(obj[key], errorLog, logCall, key);
            if (typeof safeValue === "undefined" && typeof obj[key] !== "undefined") {
                continue;
            }
            if (!anyValue && typeof safeValue !== "undefined") {
                var sent = segmentationValue(safeValue);
                if (typeof sent === "undefined" || (Array.isArray(sent) && sent.length < safeValue.length)) {
                    logCall(logLevelEnums.WARNING, errorLog + ", Left out " + (sent ? "a value in the list of" : "the value of") + " [" + key + "], segmentation accepts strings, numbers, booleans and lists of those");
                    recordLogCode(logCall, "w206");
                }
                if (typeof sent === "undefined") {
                    continue;
                }
                if ([].concat(sent).some((item) => typeof item === "object")) {
                    logCall(logLevelEnums.WARNING, errorLog + ", The value of [" + key + "] is or has an object, which the dashboard can only show as [object Object]");
                }
                safeValue = sent;
            }
            var newKey = truncateSingleValue(key, keyLimit, errorLog, logCall, "w201");
            var newValue = truncateSingleValue(safeValue, valueLimit, errorLog, logCall, "w202");
            ob[newKey] = newValue;
        }
    }
    return ob;
}

/**
 * Truncates a single string to a certain length, a value of another type stays as it is
 * @param {*} str - original value to be truncated
 * @param {Number} limit - limit length
 * @param {string} errorLog - prefix for error log
 * @param {function} logCall - internal logging function
 * @param {string=} logCode - health check log code to record when the value is cut, "w201" for a key, "w202" for a value
 * @returns {*} - the new truncated value
 */
function truncateSingleValue(str, limit, errorLog, logCall, logCode) {
    if (typeof str === "string" && str.length > limit) {
        logCall(logLevelEnums.WARNING, errorLog + ", Key: [ " + str + " ] is longer than accepted length. It will be truncated.");
        recordLogCode(logCall, logCode);
        return str.substring(0, limit);
    }
    return str;
}

/**
 * Records a health check log code through the logging function of the instance, which carries the instance's recorder
 * @param {function} logCall - internal logging function of the instance
 * @param {string=} logCode - the log code, nothing is recorded without one
 */
function recordLogCode(logCall, logCode) {
    if (logCode && logCall && typeof logCall.recordLogCode === "function") {
        logCall.recordLogCode(logCode);
    }
}

/**
 * Calculates the checksum of the data with the given salt
 * Uses SHA-256 algorithm with web crypto API
 * Implementation based on https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/digest
 * TODO: Turn to async function when we drop support for older browsers
 * @param {string} data - data to be used for checksum calculation (concatenated query parameters)
 * @param {string} salt - salt to be used for checksum calculation
 * @returns {string} checksum in hex format
 */
function calculateChecksum(data, salt) {
    if (typeof crypto === "undefined" || !crypto.subtle || typeof TextEncoder === "undefined") {
        return Promise.resolve(sha256(data + salt));
    }
    const msgUint8 = new TextEncoder().encode(data + salt); // encode as (utf-8) Uint8Array
    return crypto.subtle.digest("SHA-256", msgUint8).then((hashBuffer) => { // hash the message
        const hashArray = Array.from(new Uint8Array(hashBuffer)); // convert buffer to byte array
        const hashHex = hashArray
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(""); // convert bytes to hex string (lowercase)
        return hashHex.toUpperCase();
    }); 
}

/**
 * Compresses a request body with gzip, for sending it with the request compression marker in the URL.
 * @param {String} body - url encoded request body, checksum included
 * @returns {Promise<Uint8Array|null>} the gzip bytes, or null when the body is smaller than requestCompressionValues.MIN_BYTES
 * or larger than requestCompressionValues.MAX_BYTES, the runtime has no CompressionStream, compressing fails, or the
 * result is not smaller than the body
 */
function gzipRequestBody(body) {
    if (typeof body !== "string" || typeof CompressionStream === "undefined" || typeof TextEncoder === "undefined" || typeof Response === "undefined" || typeof Blob === "undefined") {
        return Promise.resolve(null);
    }
    var plain = new TextEncoder().encode(body);
    if (plain.length < requestCompressionValues.MIN_BYTES || plain.length > requestCompressionValues.MAX_BYTES) {
        return Promise.resolve(null);
    }
    return Promise.resolve().then(() => new Response(new Blob([plain]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()).then((buffer) => {
        var compressed = new Uint8Array(buffer);
        return compressed.length < plain.length ? compressed : null;
    }, () => null);
}

/**
 * Decodes standard base64 text into bytes, with atob or, in runtimes without it, Buffer.
 * Buffer is read from globalThis: Parcel replaces a bare Buffer in browser bundles with the npm buffer package, which
 * every site would then have to install.
 * @param {String} base64 - standard base64 text
 * @returns {Uint8Array} the decoded bytes
 * @throws when atob rejects the text, or when the runtime has neither atob nor Buffer
 */
function base64ToBytes(base64) {
    if (typeof atob === "function") {
        var binary = atob(base64);
        var bytes = new Uint8Array(binary.length);
        for (var i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }
    if (typeof globalThis.Buffer !== "undefined") {
        return new Uint8Array(globalThis.Buffer.from(base64, "base64"));
    }
    throw new Error("No base64 decoder in this runtime");
}

/**
 *  Polyfill to get closest parent matching nodeName
 *  @param {HTMLElement} el - element from which to search
 *  @param {String} nodeName - tag/node name
 *  @returns {HTMLElement} closest parent element
 */
function get_closest_element(el, nodeName) {
    nodeName = nodeName.toUpperCase();
    while (el) {
        if (el.nodeName.toUpperCase() === nodeName) {
            return el;
        }
        el = el.parentElement;
    }
};

/**
 * The value a property had before zone.js patched it. Angular apps load zone.js, which wraps timers and event
 * listeners so that each of them runs Angular's change detection and keeps the app from being stable while it is
 * pending. The SDK's own background timers and listeners use the originals, so that they do neither. zone.js keeps
 * each original under the name Zone.__symbol__ gives; without zone.js, or for what it did not patch, this is the
 * property itself.
 * @memberof Countly._internals
 * @param {Object} target - the object holding the property, for example the global object
 * @param {string} name - the property name, for example "setTimeout"
 * @returns {*} the original value
 */
function getZoneJsOriginal(target, name) {
    var zone = globalThis.Zone;
    var original;
    if (zone && typeof zone.__symbol__ === "function") {
        original = target[zone.__symbol__(name)];
    }
    return original || target[name];
}

/**
 * setTimeout for the SDK's own work, outside any zone.js zone (see getZoneJsOriginal)
 * @memberof Countly._internals
 * @param {Function} callback - function to run
 * @param {number} delay - milliseconds to wait
 * @returns {*} the timer id
 */
function sdkSetTimeout(callback, delay) {
    return getZoneJsOriginal(globalThis, "setTimeout").call(globalThis, callback, delay);
}

/**
 * clearTimeout for timers started with sdkSetTimeout
 * @memberof Countly._internals
 * @param {*} id - the timer id
 */
function sdkClearTimeout(id) {
    getZoneJsOriginal(globalThis, "clearTimeout").call(globalThis, id);
}

/**
 * setInterval for the SDK's own work, outside any zone.js zone (see getZoneJsOriginal)
 * @memberof Countly._internals
 * @param {Function} callback - function to run
 * @param {number} delay - milliseconds between the runs
 * @returns {*} the timer id
 */
function sdkSetInterval(callback, delay) {
    return getZoneJsOriginal(globalThis, "setInterval").call(globalThis, callback, delay);
}

/**
 * clearInterval for timers started with sdkSetInterval
 * @memberof Countly._internals
 * @param {*} id - the timer id
 */
function sdkClearInterval(id) {
    getZoneJsOriginal(globalThis, "clearInterval").call(globalThis, id);
}

/**
 *  Listen to specific browser event, outside any zone.js zone (see getZoneJsOriginal)
 *  @memberof Countly._internals
 *  @param {HTMLElement} element - HTML element that should listen to event
 *  @param {String} type - event name or action
 *  @param {Function} listener - callback when event is fired
 *  @param {Boolean|Object} [options] - true to listen in the capture phase, before the page's own listeners, or addEventListener options such as capture and passive
 */
function add_event_listener(element, type, listener, options) {
    if (!isBrowser) {
        return;
    }
    if (element === null || typeof element === "undefined") { // element can be null so lets check it first
        if (checkIfLoggingIsOn()) {
            // eslint-disable-next-line no-console
            console.warn("[WARNING] [Countly] add_event_listener, Can't bind [" + type + "] event to nonexisting element");
        }
        return;
    }
    if (typeof element.addEventListener !== "undefined") {
        getZoneJsOriginal(element, "addEventListener").call(element, type, listener, options || false);
    }
    // for old browser use attachEvent instead
    else {
        element.attachEvent("on" + type, listener);
    }
};

/**
 * Name of the event the SDK dispatches on window after history.pushState and history.replaceState ran, the calls
 * single-page apps use to move to another page without loading one
 * @memberof Countly._internals
 */
var locationChangeEvent = "cly_locationchange";

/**
 * Makes history.pushState and history.replaceState dispatch locationChangeEvent on window after they ran, once per
 * page. The browser fires no event of its own for these calls: popstate is only for the back and forward buttons.
 * @memberof Countly._internals
 */
function watchHistory() {
    if (!isBrowser || !window.history || window.history.__clyWatched) {
        return;
    }
    ["pushState", "replaceState"].forEach(function (name) {
        var original = window.history[name];
        if (typeof original !== "function") {
            return;
        }
        window.history[name] = function () {
            var result = original.apply(this, arguments);
            var event;
            if (typeof Event === "function") {
                event = new Event(locationChangeEvent);
            }
            else {
                event = document.createEvent("Event");
                event.initEvent(locationChangeEvent, false, false);
            }
            window.dispatchEvent(event);
            return result;
        };
    });
    Object.defineProperty(window.history, "__clyWatched", { value: true });
}

/**
 *  Stop listening to an event added with add_event_listener
 *  @memberof Countly._internals
 *  @param {HTMLElement} element - HTML element the listener was added to
 *  @param {String} type - event name or action
 *  @param {Function} listener - the listener that was added
 *  @param {Boolean|Object} [options] - what it was added with, of which capture must match
 */
function remove_event_listener(element, type, listener, options) {
    if (!isBrowser || element === null || typeof element === "undefined") {
        return;
    }
    if (typeof element.removeEventListener !== "undefined") {
        getZoneJsOriginal(element, "removeEventListener").call(element, type, listener, options || false);
    }
    else if (typeof element.detachEvent !== "undefined") {
        element.detachEvent("on" + type, listener);
    }
};

/**
 *  Get element that fired event
 *  @memberof Countly._internals
 *  @param {Event} event - event that was filed
 *  @returns {HTMLElement} HTML element that caused event to fire
 */
function get_event_target(event) {
    if (!event) {
        return window.event.srcElement;
    }
    if (typeof event.target !== "undefined") {
        return event.target;
    }
    return event.srcElement;
};

/**
 *  Returns raw user agent string
 *  @memberof Countly._internals
 *  @param {string} uaOverride - a string value to pass instead of ua value
 *  @returns {string} currentUserAgentString - raw user agent string
 */
function currentUserAgentString(uaOverride) {
    if (uaOverride) {
        return uaOverride;
    }

    var ua_raw = navigator.userAgent;
    // check if userAgentData is supported and userAgent is not available, then use it
    if (!ua_raw) {
        ua_raw = currentUserAgentDataString();
    }
    // RAW USER AGENT STRING
    return ua_raw;
}

/**
 *  Forms user agent string from userAgentData by concatenating brand, version, mobile and platform
 *  @memberof Countly._internals
 *  @param {string} uaOverride - a string value to pass instead of ua value
 *  @returns {string} currentUserAgentString - user agent string from userAgentData
 */
function currentUserAgentDataString(uaOverride) {
    if (uaOverride) {
        return uaOverride;
    }

    var ua = "";
    if (navigator.userAgentData) {
        // turn brands array into string
        ua = navigator.userAgentData.brands.map(function (e) {
            return e.brand + ":" + e.version;
        }).join();
        // add mobile info
        ua += (navigator.userAgentData.mobile ? " mobi " : " ");
        // add platform info
        ua += navigator.userAgentData.platform;
    }
    return ua;
}

/**
 * Parse Windows version from UA-CH platformVersion
 * Chromium based browsers use platformVersion major >= 13 for Windows 11 and lower values for Windows 10.
 *
 * @param {string} platformVersion - platformVersion value from userAgentData.getHighEntropyValues
 * @returns {string|null} "11", "10" or null if not parsable
 */
function parseWindowsVersionFromPlatformVersion(platformVersion) {
    if (typeof platformVersion !== "string" || !platformVersion) {
        return null;
    }

    var major = parseInt(platformVersion.split(".")[0], 10);
    if (isNaN(major)) {
        return null;
    }

    return major >= 13 ? "11" : "10";
}

/**
 * Retrieve User-Agent Client Hints (high entropy values) when available.
 *
 * @param {Object} uaDataOverride - optional userAgentData override for testing
 * @returns {Promise<Object|null>} resolved hints object or null
 */
function getUserAgentClientHintsInternal(uaData) {
    if (!uaData || typeof uaData.getHighEntropyValues !== "function") {
        return Promise.resolve(null);
    }

    return uaData.getHighEntropyValues([
        "platform",
        "platformVersion",
        "architecture",
        "bitness",
        "model",
        "uaFullVersion",
        "fullVersionList"
    ]).then((values) => {
        if (!values || typeof values !== "object") {
            return null;
        }

        var browserName = null;
        var browserVersion = null;
        var versionList = Array.isArray(values.fullVersionList) ? values.fullVersionList : [];
        var fallbackList = Array.isArray(uaData.brands) ? uaData.brands : [];

        var normalizeBrand = (brand) => {
            return typeof brand === "string" ? brand.toLowerCase().replace(/[^a-z0-9]/g, "") : "";
        };

        var isGreaseBrand = (brand) => {
            var normalized = normalizeBrand(brand);
            return normalized === "notabrand" || normalized === "notabrand99" || normalized.indexOf("notabrand") === 0;
        };

        var isChromiumBrand = (brand) => normalizeBrand(brand) === "chromium";

        var pickEntry = (list, allowChromiumFallback) => list.find((entry) => {
            if (!entry || !entry.brand) {
                return false;
            }
            if (isGreaseBrand(entry.brand)) {
                return false;
            }
            if (!allowChromiumFallback && isChromiumBrand(entry.brand)) {
                return false;
            }
            return true;
        });

        var browserEntry = pickEntry(versionList, false)
            || pickEntry(fallbackList, false)
            || pickEntry(versionList, true)
            || pickEntry(fallbackList, true);

        if (browserEntry) {
            browserName = browserEntry.brand || null;
            browserVersion = browserEntry.version || null;
        }

        var parsed = {
            platform: values.platform || uaData.platform || null,
            platformVersion: values.platformVersion || null,
            architecture: values.architecture || null,
            bitness: values.bitness || null,
            model: values.model || null,
            uaFullVersion: values.uaFullVersion || null,
            fullVersionList: values.fullVersionList || null,
            browserName: browserName,
            browserVersion: browserVersion,
            windowsVersion: null
        };

        if (parsed.platform && parsed.platform.toLowerCase() === "windows") {
            parsed.windowsVersion = parseWindowsVersionFromPlatformVersion(parsed.platformVersion);
        }

        return parsed;
    }).catch(() => null);
}

var prefetchedUserAgentClientHintsPromise = null;
if (isBrowser && typeof navigator !== "undefined" && navigator.userAgentData && typeof navigator.userAgentData.getHighEntropyValues === "function") {
    prefetchedUserAgentClientHintsPromise = getUserAgentClientHintsInternal(navigator.userAgentData);
}

function getUserAgentClientHints(uaDataOverride) {
    if (uaDataOverride) {
        return getUserAgentClientHintsInternal(uaDataOverride);
    }

    if (prefetchedUserAgentClientHintsPromise) {
        return prefetchedUserAgentClientHintsPromise;
    }

    if (isBrowser && typeof navigator !== "undefined" && navigator.userAgentData && typeof navigator.userAgentData.getHighEntropyValues === "function") {
        prefetchedUserAgentClientHintsPromise = getUserAgentClientHintsInternal(navigator.userAgentData);
        return prefetchedUserAgentClientHintsPromise;
    }

    return Promise.resolve(null);
}

/**
 *  Returns device type information according to user agent string
 *  @memberof Countly._internals
 *  @param {string} uaOverride - a string value to pass instead of ua value
 *  @returns {string} userAgentDeviceDetection - current device type (desktop, tablet, phone)
 */
function userAgentDeviceDetection(uaOverride) {
    var userAgent;
    // TODO: refactor here
    if (uaOverride) {
        userAgent = uaOverride;
    }
    else if (navigator.userAgentData && navigator.userAgentData.mobile) {
        return "phone";
    }
    else {
        userAgent = currentUserAgentString();
    }
    // make it lowercase for regex to work properly
    userAgent = userAgent.toLowerCase();

    // assign the default device
    var device = "desktop";

    // regexps corresponding to tablets or phones that can be found in userAgent string
    var tabletCheck = /(ipad|tablet|(android(?!.*mobile))|(windows(?!.*phone)(.*touch))|kindle|playbook|silk|(puffin(?!.*(IP|AP|WP))))/;
    var phoneCheck = /(mobi|ipod|phone|blackberry|opera mini|fennec|minimo|symbian|psp|nintendo ds|archos|skyfire|puffin|blazer|bolt|gobrowser|iris|maemo|semc|teashark|uzard)/;

    // check whether the regexp values corresponds to something in the user agent string
    if (tabletCheck.test(userAgent)) {
        device = "tablet";
    }
    else if (phoneCheck.test(userAgent)) {
        device = "phone";
    }

    // set the device type
    return device;
}

/**
 *  Returns information regarding if the current user is a search bot or not
 *  @memberof Countly._internals
 *  @param {string} uaOverride - a string value to pass instead of ua value
 *  @returns {boolean} userAgentSearchBotDetection - if a search bot is reaching the site or not
 */
function userAgentSearchBotDetection(uaOverride) {
    // search bot regexp
    const searchBotRE = /(CountlySiteBot|nuhk|Googlebot|GoogleSecurityScanner|Yammybot|Openbot|Slurp|MSNBot|Ask Jeeves\/Teoma|ia_archiver|bingbot|Google Web Preview|Mediapartners-Google|AdsBot-Google|Baiduspider|Ezooms|YahooSeeker|AltaVista|AVSearch|Mercator|Scooter|InfoSeek|Ultraseek|Lycos|Wget|YandexBot|Yandex|YaDirectFetcher|SiteBot|Exabot|AhrefsBot|MJ12bot|TurnitinBot|magpie-crawler|Nutch Crawler|CMS Crawler|rogerbot|Domnutch|ssearch_bot|XoviBot|netseer|digincore|fr-crawler|wesee|AliasIO|contxbot|PingdomBot|BingPreview|HeadlessChrome|Lighthouse)/;

    // check override first
    if (uaOverride) {
        return searchBotRE.test(uaOverride);
    }

    // check both userAgent and userAgentData, as one of them might be containing the information we are looking for
    const ua_bot = searchBotRE.test(currentUserAgentString());
    const uaData_bot = searchBotRE.test(currentUserAgentDataString());

    return ua_bot || uaData_bot;
}

/**
 *  Reads what the page alone can tell about software driving it: the WebDriver flag, a headless browser's user agent
 *  or brands, and globals that automation tools add to the page
 *  @memberof Countly._internals
 *  @param {Navigator} nav - the navigator to read
 *  @param {Window} win - the window to read
 *  @returns {Array<string>} evidence tokens from agentEvidenceEnums, empty when nothing shows
 */
function detectAutomationEvidence(nav, win) {
    var tokens = [];
    if (!nav || !win) {
        return tokens;
    }
    try {
        if (nav.webdriver === true) {
            tokens.push(agentEvidenceEnums.WEBDRIVER);
        }
        var brands = nav.userAgentData && Array.isArray(nav.userAgentData.brands) ? nav.userAgentData.brands : [];
        var headlessBrand = false;
        for (var i = 0; i < brands.length; i++) {
            if (brands[i] && brands[i].brand === "HeadlessChrome") {
                headlessBrand = true;
            }
        }
        if (headlessBrand || /HeadlessChrome/.test(nav.userAgent || "")) {
            tokens.push(agentEvidenceEnums.HEADLESS);
        }
        for (var j = 0; j < automationGlobals.length; j++) {
            // an element's id or name is readable on window too, but not as the window's own property
            if (Object.prototype.hasOwnProperty.call(win, automationGlobals[j]) && typeof win[automationGlobals[j]] !== "undefined") {
                tokens.push(agentEvidenceEnums.AUTOMATION);
                break;
            }
        }
    }
    catch {
        // a page can redefine these properties with getters that throw; what was read so far still counts
    }
    return tokens;
}

/**
 *  Watches the page's input for what only software makes, as an AI agent that drives the browser through its debugging
 *  interface does: mouse clicks at several places while the pointer never moved, and text that arrived in one piece
 *  without a key (agentBehaviorRule). Only events the browser itself made count. Pointer movement, a key, a touch, a
 *  pen and text composition end the watch for good, and pages in a frame or on a touch device are not watched.
 *  @memberof Countly._internals
 *  @param {Window} win - the page's window
 *  @param {Function} found - called once, when the input matches the rule
 *  @param {Function=} ended - called once, when the page's input showed a person and the watch ended for good
 *  @returns {Function|null} stops the watch; null when this page is not watched
 */
function watchAgentBehavior(win, found, ended) {
    var doc;
    try {
        doc = win && win.document;
        var nav = win && win.navigator;
        // window.parent is the window itself only at the top level
        if (!doc || win.parent !== win || typeof win.PointerEvent !== "function" || !nav || nav.maxTouchPoints > 0
            || (typeof win.matchMedia === "function" && win.matchMedia("(any-pointer: coarse)").matches)) {
            return null;
        }
    }
    catch {
        return null;
    }
    var options = { capture: true, passive: true };
    var personEvents = ["mousemove", "pointermove", "keydown", "touchstart", "compositionstart"];
    var clicks = 0;
    var lastX = 0;
    var lastY = 0;
    var typed = false;
    var stopped = false;

    /**
     *  Removes the watch's listeners, once
     */
    function stop() {
        if (stopped) {
            return;
        }
        stopped = true;
        for (var i = 0; i < personEvents.length; i++) {
            remove_event_listener(doc, personEvents[i], onPerson, options);
        }
        remove_event_listener(doc, "pointerdown", onPointerDown, options);
        remove_event_listener(doc, "click", onClick, options);
        remove_event_listener(doc, "input", onInput, options);
    }

    /**
     *  Ends the watch for good, because the page's input showed a person or could not be read
     */
    function end() {
        if (stopped) {
            return;
        }
        stop();
        if (typeof ended === "function") {
            ended();
        }
    }

    /**
     *  Whether an event can count toward the rule: the browser made it while the page was shown
     *  @param {Event} event - the event
     *  @returns {boolean} true when it counts
     */
    function counts(event) {
        return !!event && event.isTrusted === true && doc.visibilityState !== "hidden";
    }

    /**
     *  Reports the match once both the clicks and the text are there
     */
    function check() {
        if (clicks >= agentBehaviorRule.MOUSE_CLICKS && typed) {
            stop();
            found();
        }
    }

    /**
     *  Ends the watch on input only a person's devices make
     *  @param {Event} event - pointer movement, a key, a touch or a composition
     */
    function onPerson(event) {
        if (event && event.isTrusted === true) {
            end();
        }
    }

    /**
     *  Ends the watch when a touch screen or a pen is used
     *  @param {PointerEvent} event - the pointerdown event
     */
    function onPointerDown(event) {
        if (event && event.isTrusted === true && event.pointerType !== "mouse") {
            end();
        }
    }

    /**
     *  Counts a mouse click away from the one before; keyboard and assistive technology clicks have no pointer type
     *  @param {PointerEvent} event - the click event
     */
    function onClick(event) {
        try {
            if (!counts(event) || event.pointerType !== "mouse" || !(event.detail >= 1)) {
                return;
            }
            var x = Number(event.clientX) || 0;
            var y = Number(event.clientY) || 0;
            if (clicks > 0 && Math.sqrt((x - lastX) * (x - lastX) + (y - lastY) * (y - lastY)) < agentBehaviorRule.CLICK_DISTANCE_PX) {
                return;
            }
            clicks++;
            lastX = x;
            lastY = y;
            check();
        }
        catch {
            end();
        }
    }

    /**
     *  Notes text typed in one insertion; paste, drop, autofill and composition come with other input types
     *  @param {InputEvent} event - the input event
     */
    function onInput(event) {
        try {
            if (counts(event) && event.inputType === "insertText" && !event.isComposing && typeof event.data === "string" && event.data.length >= agentBehaviorRule.TEXT_LENGTH) {
                typed = true;
                check();
            }
        }
        catch {
            end();
        }
    }

    for (var i = 0; i < personEvents.length; i++) {
        add_event_listener(doc, personEvents[i], onPerson, options);
    }
    add_event_listener(doc, "pointerdown", onPointerDown, options);
    add_event_listener(doc, "click", onClick, options);
    add_event_listener(doc, "input", onInput, options);
    return stop;
}

/**
 *  Modify event to set standard coordinate properties if they are not available
 *  @memberof Countly._internals
 *  @param {Event} e - event object
 *  @returns {Event} modified event object
 */
function get_page_coord(e) {
    // checking if pageY and pageX is already available
    if (typeof e.pageY === "undefined"
        && typeof e.clientX === "number"
        && document.documentElement) {
        // if not, then add scrolling positions
        e.pageX = e.clientX + document.body.scrollLeft + document.documentElement.scrollLeft;
        e.pageY = e.clientY + document.body.scrollTop + document.documentElement.scrollTop;
    }
    // return e which now contains pageX and pageY attributes
    return e;
}

/**
 *  The element whose size counts next to the root element's: the body, or the root element itself while the page has no
 *  body yet, as when a script in the head measures it
 *  @returns {HTMLElement} the body or the root element
 */
function getSizedElement() {
    return document.body || document.documentElement;
}

/**
 *  Get height of whole document
 *  @memberof Countly._internals
 *  @returns {Number} height in pixels
 */
function getDocHeight() {
    var D = document;
    var sized = getSizedElement();
    return Math.max(
        Math.max(sized.scrollHeight, D.documentElement.scrollHeight),
        Math.max(sized.offsetHeight, D.documentElement.offsetHeight),
        Math.max(sized.clientHeight, D.documentElement.clientHeight)
    );
}

/**
 *  Get width of whole document
 *  @memberof Countly._internals
 *  @returns {Number} width in pixels
 */
function getDocWidth() {
    var D = document;
    var sized = getSizedElement();
    return Math.max(
        Math.max(sized.scrollWidth, D.documentElement.scrollWidth),
        Math.max(sized.offsetWidth, D.documentElement.offsetWidth),
        Math.max(sized.clientWidth, D.documentElement.clientWidth)
    );
}

/**
 *  Get height of viewable area
 *  @memberof Countly._internals
 *  @returns {Number} height in pixels
 */
function getViewportHeight() {
    var D = document;
    var sized = getSizedElement();
    return Math.min(
        Math.min(sized.clientHeight, D.documentElement.clientHeight),
        Math.min(sized.offsetHeight, D.documentElement.offsetHeight),
        window.innerHeight
    );
}

/**
 *  Get device's orientation
 *  @returns {String} device orientation
 */
function getOrientation() {
    return window.innerWidth > window.innerHeight ? "landscape" : "portrait";
}



/**
 *  Load external js files
 *  @param {String} tag - Tag/node name to load file in
 *  @param {String} attr - Attribute name for type
 *  @param {String} type - Type value
 *  @param {String} src - Attribute name for file path
 *  @param {String} data - File path
 *  @param {Function} callback - callback when done
 */
function loadFile(tag, attr, type, src, data, callback) {
    var fileRef = document.createElement(tag);
    var loaded;
    fileRef.setAttribute(attr, type);
    fileRef.setAttribute(src, data);
    var callbackFunction = function () {
        if (!loaded) {
            callback();
        }
        loaded = true;
    };
    if (callback) {
        fileRef.onreadystatechange = callbackFunction;
        fileRef.onload = callbackFunction;
    }
    document.getElementsByTagName("head")[0].appendChild(fileRef);
}

/**
 *  Load external js files
 *  @memberof Countly._internals
 *  @param {String} js - path to JS file
 *  @param {Function} callback - callback when done
 */
function loadJS(js, callback) {
    loadFile("script", "type", "text/javascript", "src", js, callback);
}

/**
 *  Load external css files
 *  @memberof Countly._internals
 *  @param {String} css - path to CSS file
 *  @param {Function} callback - callback when done
 */
function loadCSS(css, callback) {
    loadFile("link", "rel", "stylesheet", "href", css, callback);
}

/**
 *  Show loader UI when loading external data
 *  @memberof Countly._internals
 */
function showLoader() {
    if (!isBrowser) {
        return;
    }
    var loader = document.getElementById("cly-loader");
    if (!loader) {
        var css = "#cly-loader {height: 4px; width: 100%; position: absolute; z-index: 99999; overflow: hidden; background-color: #fff; top:0px; left:0px;}"
            + "#cly-loader:before{display: block; position: absolute; content: ''; left: -200px; width: 200px; height: 4px; background-color: #2EB52B; animation: cly-loading 2s linear infinite;}"
            + "@keyframes cly-loading { from {left: -200px; width: 30%;} 50% {width: 30%;} 70% {width: 70%;} 80% { left: 50%;} 95% {left: 120%;} to {left: 100%;}}";
        var head = document.head || document.getElementsByTagName("head")[0];
        var style = document.createElement("style");
        style.type = "text/css";
        if (style.styleSheet) {
            style.styleSheet.cssText = css;
        }
        else {
            style.appendChild(document.createTextNode(css));
        }
        head.appendChild(style);
        loader = document.createElement("div");
        loader.setAttribute("id", "cly-loader");
        window.addEventListener("load", () => {
            if (Countly.showLoaderProtection) {
                if (checkIfLoggingIsOn()) {
                    console.warn("[WARNING] [Countly] showLoader, Loader is already on");
                }
                return;
            }
            try {
                document.body.appendChild(loader);
            } catch (e) {
                if (checkIfLoggingIsOn()) {
                    console.error("[ERROR] [Countly] showLoader, Body is not loaded for loader to append: " + e);
                }
            }
        });

    }
    loader.style.display = "block";
}

/**
 *  Checks if debug is true and console is available in Countly object
 *  @memberof Countly._internals 
 * @returns {Boolean} true if debug is true and console is available in Countly object
 */
function checkIfLoggingIsOn() {
    // check if logging is enabled
    if (Countly && Countly.debug && typeof console !== "undefined") {
        return true;
    }
    return false;
}

/**
 *  Hide loader UI
 *  @memberof Countly._internals
 */
function hideLoader() {
    if (!isBrowser) {
        return;
    }
    // Inform showLoader that it should not append the loader
    Countly.showLoaderProtection = true;
    var loader = document.getElementById("cly-loader");
    if (loader) {
        loader.style.display = "none";
    }
}

/**
 * Split a URL string into its parts using the shared urlParseRE regex. Kept regex-based
 * (rather than the URL constructor) to preserve IE11 support, and it needs no DOM access.
 * Relative URLs (no scheme/host) return an empty origin and everything in pathname.
 * @memberof Countly._internals
 * @param {String} urlString - URL to parse
 * @returns {Object} object with origin, pathname, search and hash string properties
 */
function parseUrlParts(urlString) {
    var parts = { origin: "", pathname: "", search: "", hash: "" };
    if (typeof urlString !== "string") {
        return parts;
    }
    var matches = urlParseRE.exec(urlString);
    if (!matches) {
        return parts;
    }
    // matches[4] = "protocol:", matches[10] = "host[:port]", matches[13] = path,
    // matches[16] = "?query", matches[17] = "#hash" (see urlParseRE comments in Constants.js)
    if (matches[4] && matches[10]) {
        parts.origin = matches[4] + "//" + matches[10];
    }
    parts.pathname = matches[13] || "";
    parts.search = matches[16] || "";
    parts.hash = matches[17] || "";
    return parts;
}

/**
 * Schemes a content link may never open, in any form: they run script, load a document that inherits an
 * origin, reach the local machine or an OS handler. The same list the Countly server applies to content.
 */
var BLOCKED_LINK_SCHEMES = ["javascript", "vbscript", "livescript", "mocha", "data", "blob", "filesystem", "jar", "file", "view-source", "about", "intent", "ms-msdt", "search-ms", "ms-search", "smb", "nfs", "chrome", "chrome-extension", "moz-extension", "moz-icon", "resource", "ftp", "ws", "wss"];

/**
 * Schemes that carry a recipient rather than a host, allowed for contact links.
 */
var CONTACT_LINK_SCHEMES = ["mailto", "tel", "sms", "geo", "facetime", "skype"];

var LINK_SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

/**
 * Tells whether a content link may be opened: web links, contact links, relative links and app deep links in
 * scheme:// form pass; anything that would execute where it is opened does not.
 * @param {*} value - the link
 * @returns {Boolean} true when the link may be opened
 */
function isSafeActionUrl(value) {
    if (typeof value !== "string") {
        return false;
    }
    var authored = value.trim();
    // browsers drop control characters and spaces while parsing a URL, so "java\tscript:" still runs
    // eslint-disable-next-line no-control-regex
    var url = authored.replace(/[\u0000- ]/g, "");
    if (!url) {
        return false;
    }
    var scheme = LINK_SCHEME_RE.exec(url);
    if (!scheme) {
        return true;
    }
    var name = scheme[1].toLowerCase();
    if (BLOCKED_LINK_SCHEMES.indexOf(name) !== -1) {
        return false;
    }
    if (name === "http" || name === "https" || CONTACT_LINK_SCHEMES.indexOf(name) !== -1) {
        return true;
    }
    // an unknown scheme passes only in the deep link shape as written, which the stripping above must not create
    var authoredScheme = LINK_SCHEME_RE.exec(authored);
    return authoredScheme !== null && authored.slice(authoredScheme[0].length, authoredScheme[0].length + 2) === "//";
}

/**
 * Parts of a form field's name or label that mark it as holding a secret or payment, bank or identity data,
 * found anywhere in the lowercased name without separators
 */
var SENSITIVE_FIELD_PARTS = ["password", "passwd", "passwort", "passcode", "passphrase", "cardnum", "ccnum", "ccexp", "cardexp", "creditcard", "debitcard", "cardholder", "nameoncard", "securitycode", "securitynum", "seccode", "verificationcode", "onetimecode", "authcode", "iban", "routingnum", "sortcode", "accountnum", "bankaccount", "socialsec", "socsec", "nationalid", "taxid", "taxnum", "passport", "driverlicen", "driverslicen", "apikey", "privatekey", "clientsecret", "accesstoken", "authtoken", "csrf", "xsrf"];

/**
 * Short words that mark a sensitive field only as a whole word of its name, so "pin_code" matches and "shipping" does not
 */
var SENSITIVE_FIELD_WORDS = ["pass", "pwd", "pw", "pin", "otp", "cc", "cvv", "cvc", "csc", "cvn", "exp", "expiry", "pan", "ssn", "bic", "swift", "token", "secret", "auth"];

/**
 * Parts and whole words of a form field's name or label that mark it as a phone number field
 */
var PHONE_FIELD_PARTS = ["phone", "mobile", "telefon", "msisdn"];
var PHONE_FIELD_WORDS = ["tel", "cell", "gsm"];

/**
 * Tells whether a form field's name, id or label contains one of the given parts, or one of the given words as a
 * whole word (words split at separators, digits and camelCase humps)
 * @param {*} text - name, id or label text of the field
 * @param {Array<String>} parts - parts matched anywhere
 * @param {Array<String>} words - words matched as whole words
 * @returns {Boolean} true when the text matches
 */
function fieldNameMatches(text, parts, words) {
    if (typeof text !== "string" || !text) {
        return false;
    }
    var joined = text.toLowerCase().replace(/[^a-z0-9]/g, "");
    for (var i = 0; i < parts.length; i++) {
        if (joined.indexOf(parts[i]) !== -1) {
            return true;
        }
    }
    var split = text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/);
    for (var j = 0; j < split.length; j++) {
        if (words.indexOf(split[j]) !== -1) {
            return true;
        }
    }
    return false;
}

/**
 * Tells whether a form field's name, id or label marks it as holding a secret or payment, bank or identity data
 * @param {*} text - name, id or label text of the field
 * @returns {Boolean} true when the field looks sensitive
 */
function isSensitiveFieldName(text) {
    return fieldNameMatches(text, SENSITIVE_FIELD_PARTS, SENSITIVE_FIELD_WORDS);
}

/**
 * Tells whether a form field's name, id or label marks it as a phone number field
 * @param {*} text - name, id or label text of the field
 * @returns {Boolean} true when the field looks like a phone number field
 */
function isPhoneFieldName(text) {
    return fieldNameMatches(text, PHONE_FIELD_PARTS, PHONE_FIELD_WORDS);
}

/**
 * Tells whether a value holds a payment card number: a run of 13 to 19 digits, single spaces or dashes allowed
 * between them, that passes the Luhn check
 * @param {*} value - form field value
 * @returns {Boolean} true when a card number is found in the value
 */
function looksLikeCardNumber(value) {
    if (typeof value !== "string") {
        return false;
    }
    var runs = /\d(?:[ -]?\d)*/g;
    var run;
    while ((run = runs.exec(value)) !== null) {
        // card numbers are never written after a "+", international phone numbers are
        if (run.index > 0 && value.charAt(run.index - 1) === "+") {
            continue;
        }
        var digits = run[0].replace(/\D/g, "");
        if (digits.length < 13 || digits.length > 19) {
            continue;
        }
        var sum = 0;
        for (var i = 0; i < digits.length; i++) {
            var digit = +digits.charAt(digits.length - 1 - i);
            if (i % 2 === 1) {
                digit *= 2;
                if (digit > 9) {
                    digit -= 9;
                }
            }
            sum += digit;
        }
        if (sum % 10 === 0) {
            return true;
        }
    }
    return false;
}

/**
 * Tells whether a whole value is shaped like a US social security number, 123-45-6789 or 123456789
 * @param {*} value - form field value
 * @returns {Boolean} true when the value is SSN-shaped
 */
function looksLikeSsn(value) {
    // the separators must match, so a ZIP+4 code such as 12345-6789 is not taken for one
    return typeof value === "string" && /^\d{3}([ -]?)\d{2}\1\d{4}$/.test(value.trim());
}

/**
 * Tells whether a whole value is shaped like a phone number: digits, spaces and ( ) . / - signs with an optional
 * leading +, holding 5 to 15 digits
 * @param {*} value - form field value
 * @returns {Boolean} true when the value is phone-shaped
 */
function isPhoneShaped(value) {
    if (typeof value !== "string" || !/^\+?[\d\s()./-]+$/.test(value.trim())) {
        return false;
    }
    var digitCount = value.replace(/\D/g, "").length;
    return digitCount >= 5 && digitCount <= 15;
}

/**
 * Tells whether a whole value is one email address
 * @param {*} value - form field value
 * @returns {Boolean} true when the value is one email address
 */
function isWholeEmail(value) {
    return typeof value === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());
}

export {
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
    replacePatternWithRandomValues,
    getTimestamp,
    getMsTimestamp,
    getConfig,
    dispatchErrors,
    prepareParams,
    prepareForm,
    absoluteServerUrl,
    stripTrailingSlash,
    isWholeNumberFrom,
    createNewObjectFromProperties,
    addNewProperties,
    makeJsonSafe,
    truncateObject,
    truncateSingleValue,
    get_closest_element,
    getZoneJsOriginal,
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
    currentUserAgentDataString,
    getUserAgentClientHints,
    parseWindowsVersionFromPlatformVersion,
    calculateChecksum,
    gzipRequestBody,
    base64ToBytes,
    parseUrlParts
};