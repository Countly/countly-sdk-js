// Watches the requests a page makes with fetch and XMLHttpRequest. What a request does is left as it is: its answer is
// never read or copied, and a failure in here never reaches it.

import { getZoneJsOriginal } from "../Utils.js";

var methods = ["GET", "HEAD", "POST", "PUT", "DELETE", "CONNECT", "OPTIONS", "TRACE", "PATCH", "QUERY"];
var TRACE_HEADER = "traceparent";
// what fetch reads from its second argument, which can also be a Request or an object that inherits them
var initMembers = [
    "method", "body", "mode", "credentials", "cache", "redirect", "referrer", "referrerPolicy", "integrity", "keepalive",
    "signal", "duplex", "priority"
];

/**
 * The address a request goes to
 * @param {*} url - a URL, absolute or relative to the page, as text or as an object
 * @returns {URL|null} the absolute URL, or null when it is not valid
 */
function absoluteUrl(url) {
    try {
        return new URL(String(url), typeof document !== "undefined" ? document.baseURI : globalThis.location && globalThis.location.href);
    }
    catch {
        return null;
    }
}

/**
 * A URL path that is the same for every record of a kind: numbers, UUIDs and long keys in it become {id}
 * @param {string} path - the path of a URL
 * @returns {string} the path to name a span with
 */
function pathTemplate(path) {
    return path.split("/").map(function (part) {
        var isId = /^\d+$/.test(part) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(part) || (/^[\w~%.-]{16,}$/.test(part) && /\d/.test(part) && !/\.[a-z]{1,5}$/i.test(part)) || (/^[0-9a-f]{8,}$/i.test(part) && /\d/.test(part));
        return isId ? "{id}" : part;
    }).join("/");
}

/**
 * How OpenTelemetry names the method of a request
 * @param {*} method - the method as the page gave it
 * @returns {string} one of the known methods, or _OTHER
 */
function knownMethod(method) {
    var upper = String(method || "GET").toUpperCase();
    return methods.indexOf(upper) === -1 ? "_OTHER" : upper;
}

/**
 * What stopped a request
 * @param {*} error - what fetch was rejected with
 * @param {AbortSignal=} signal - the signal the page gave the request
 * @returns {Object} aborted when the page stopped it itself, otherwise the error
 */
function failureOf(error, signal) {
    var name = error && error.name;
    if (name === "AbortError" || (signal && signal.aborted && name !== "TimeoutError")) {
        return { aborted: true };
    }
    return { error: name || "Error", message: error && error.message };
}

/**
 * The arguments of a fetch call with the trace header added, unless the page sends one already. Everything else about
 * the request stays as the page made it.
 * @param {*} input - the first argument of the call
 * @param {Object=} init - the second one, which stays as it is
 * @param {string} value - the header's value
 * @returns {Array|null} the arguments to call fetch with, or null to leave the call as it is
 */
function withTraceHeader(input, init, value) {
    var isRequest = typeof Request === "function" && input instanceof Request;
    var copy = Object.assign({}, init);
    initMembers.forEach(function (name) {
        if (init && typeof init[name] !== "undefined") {
            copy[name] = init[name];
        }
    });
    var headers = new Headers((init && init.headers) || (isRequest ? input.headers : undefined));
    if (headers.has(TRACE_HEADER)) {
        return null;
    }
    if (isRequest && !(init && init.headers) && !Object.keys(copy).length) {
        // a second argument would reset the referrer policy of the Request, so the header goes on a Request like it
        var request = new Request(input);
        request.headers.set(TRACE_HEADER, value);
        return [request];
    }
    headers.set(TRACE_HEADER, value);
    copy.headers = headers;
    return [input, copy];
}

/**
 * Calls a function that must not disturb the page
 * @param {Function} fn - the function
 * @returns {*} what it gives, or undefined when it threw
 */
function quietly(fn) {
    try {
        return fn();
    }
    catch {
        return undefined;
    }
}

/**
 * Watches the calls of fetch
 * @param {Function} start - called with the method and the URL object of each request; gives null for one that is not
 *  watched, or an object with traceHeader, the header to send or null, and end, which takes what came of the request:
 *  status, or aborted, or error and message
 * @returns {Function} stops watching
 */
function watchFetch(start) {
    var original = globalThis.fetch;
    if (typeof original !== "function") {
        return function () {};
    }
    var watched = function (input, init) {
        var args = arguments;
        var isRequest = typeof Request === "function" && input instanceof Request;
        var request = quietly(function () {
            var url = absoluteUrl(isRequest ? input.url : input);
            return url && start((init && init.method) || (isRequest ? input.method : "GET"), url);
        });
        if (!request) {
            return original.apply(this, args);
        }
        if (request.traceHeader) {
            args = quietly(function () {
                return withTraceHeader(input, init, request.traceHeader);
            }) || args;
        }
        var answer = original.apply(this, args);
        // the page gets the promise that follows: a failure it does not handle is then still reported as unhandled
        return quietly(function () {
            return answer.then(function (response) {
                quietly(function () {
                    request.end({ status: response.status });
                });
                return response;
            }, function (error) {
                quietly(function () {
                    request.end(failureOf(error, (init && init.signal) || (isRequest ? input.signal : undefined)));
                });
                throw error;
            });
        }) || answer;
    };
    Object.defineProperty(watched, "clyOriginal", { value: original });
    globalThis.fetch = watched;
    return function () {
        start = function () {
            return null;
        };
        // another script may have put its own function around this one, which then stays and only passes calls on
        if (globalThis.fetch === watched) {
            globalThis.fetch = original;
        }
    };
}

/**
 * Watches the requests made with XMLHttpRequest
 * @param {Function} start - as for watchFetch
 * @returns {Function} stops watching
 */
function watchXhr(start) {
    if (typeof XMLHttpRequest !== "function") {
        return function () {};
    }
    var proto = XMLHttpRequest.prototype;
    var open = proto.open;
    var send = proto.send;
    var setRequestHeader = proto.setRequestHeader;
    var opened = new WeakMap();

    /**
     * Ends the request an XMLHttpRequest object made, once
     * @param {XMLHttpRequest} xhr - the object
     * @param {Object} result - as the end function of start takes it
     */
    var finish = function (xhr, result) {
        var call = opened.get(xhr);
        if (call && call.request) {
            var request = call.request;
            call.request = null;
            request.end(result);
        }
    };
    var watchedOpen = function (method, url) {
        // opening an object again stops the request it was making
        finish(this, { aborted: true });
        var earlier = opened.get(this);
        opened.set(this, { method: method, url: url, request: null, listens: !!earlier && earlier.listens, hasTrace: false });
        return open.apply(this, arguments);
    };
    var watchedSetRequestHeader = function (name) {
        var call = opened.get(this);
        if (call && String(name).toLowerCase() === TRACE_HEADER) {
            call.hasTrace = true;
        }
        return setRequestHeader.apply(this, arguments);
    };
    /**
     * Ends the requests of an XMLHttpRequest object as its events tell, added once as an object can be used again. The
     * page may open the object again in a listener that runs before these: what still comes of the earlier request then
     * finds the object in another state and is passed over.
     * @param {XMLHttpRequest} xhr - the object
     */
    var listenTo = function (xhr) {
        var listen = function (type, resultOf) {
            getZoneJsOriginal(xhr, "addEventListener").call(xhr, type, function () {
                var result = xhr.readyState === 4 && resultOf();
                if (result) {
                    finish(xhr, result);
                }
            }, true);
        };
        listen("readystatechange", function () {
            return xhr.status > 0 && { status: xhr.status };
        });
        listen("load", function () {
            return { status: xhr.status };
        });
        listen("error", function () {
            return { error: "NetworkError" };
        });
        listen("timeout", function () {
            return { error: "TimeoutError" };
        });
        listen("abort", function () {
            return { aborted: true };
        });
    };
    var watchedSend = function () {
        var xhr = this;
        var call = opened.get(xhr);
        quietly(function () {
            var url = call && absoluteUrl(call.url);
            call.request = url && start(call.method, url);
            if (!call.request) {
                return;
            }
            if (call.request.traceHeader && !call.hasTrace) {
                // a second value would be joined to the one the page has set, which makes the header invalid
                xhr.setRequestHeader(TRACE_HEADER, call.request.traceHeader);
            }
            if (!call.listens) {
                call.listens = true;
                listenTo(xhr);
            }
        });
        try {
            return send.apply(xhr, arguments);
        }
        catch (error) {
            // a synchronous request tells its failure by throwing
            finish(xhr, failureOf(error));
            throw error;
        }
    };
    proto.open = watchedOpen;
    proto.send = watchedSend;
    proto.setRequestHeader = watchedSetRequestHeader;
    return function () {
        start = function () {
            return null;
        };
        if (proto.open === watchedOpen) {
            proto.open = open;
        }
        if (proto.send === watchedSend) {
            proto.send = send;
        }
        if (proto.setRequestHeader === watchedSetRequestHeader) {
            proto.setRequestHeader = setRequestHeader;
        }
    };
}

/**
 * The browser's own fetch, without the functions zone.js and watchFetch put around it
 * @returns {Function|undefined} fetch, or undefined in a browser without it
 */
function browserFetch() {
    var fetch = getZoneJsOriginal(globalThis, "fetch");
    while (fetch && fetch.clyOriginal) {
        fetch = fetch.clyOriginal;
    }
    return fetch;
}

export { absoluteUrl, browserFetch, knownMethod, pathTemplate, watchFetch, watchXhr };
