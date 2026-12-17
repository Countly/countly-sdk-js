// What the OpenTelemetry build records by itself when the app asks for it with autoInstrument: the page load, route
// changes, requests, web vitals, errors and the resources of the device. A source the browser lacks is left out.

import { onCLS, onFCP, onINP, onLCP, onTTFB } from "web-vitals";
import { isBrowser } from "../Platform.js";
import { getZoneJsOriginal, locationChangeEvent, sdkClearInterval, sdkSetInterval, sdkSetTimeout, watchHistory } from "../Utils.js";
import { exceptionAttributes, redactUrl } from "./attributes.js";
import { registerDeviceMetrics } from "./deviceMetrics.js";
import { absoluteUrl, knownMethod, pathTemplate, watchFetch, watchXhr } from "./network.js";
import { attributeNames, metricNames, spanNames } from "./semconv.js";

var DEVICE_METRICS_INTERVAL = 60000;
var LONGEST_SPAN_NAME = 200;

// web-vitals cannot stop watching, so it is started once for a page and its values go to the instances there are then
var vitalListeners = null;

/**
 * Runs a function in no zone of zone.js, so that the timers and listeners a library starts in it do not run Angular's
 * change detection
 * @param {Function} fn - the function
 * @returns {*} what it gives
 */
function outsideZones(fn) {
    var zone = globalThis.Zone;
    return zone && zone.root && typeof zone.root.run === "function" ? zone.root.run(fn) : fn();
}

/**
 * Listens to an event outside zone.js, in the capture phase
 * @param {Object} target - window, document or a worker's global object
 * @param {string} type - event name
 * @param {Function} listener - called with the event
 * @returns {Function} stops listening
 */
function listen(target, type, listener) {
    getZoneJsOriginal(target, "addEventListener").call(target, type, listener, true);
    return function () {
        getZoneJsOriginal(target, "removeEventListener").call(target, type, listener, true);
    };
}

/**
 * Watches the entries of the browser's performance timeline, those from before the call included
 * @param {string} type - entry type
 * @param {Function} onEntry - called with each entry
 * @returns {Function} stops watching
 */
function observe(type, onEntry) {
    if (typeof PerformanceObserver !== "function" || (PerformanceObserver.supportedEntryTypes || []).indexOf(type) === -1) {
        return function () {};
    }
    var observer = new PerformanceObserver(function (list) {
        list.getEntries().forEach(onEntry);
    });
    observer.observe({ type: type, buffered: true });
    return function () {
        observer.disconnect();
    };
}

/**
 * Calls a function after the browser painted what the page shows now, or soon in a hidden page, which is not painted
 * @param {Function} fn - the function
 */
function afterPaint(fn) {
    var nextFrame = getZoneJsOriginal(globalThis, "requestAnimationFrame");
    if (typeof nextFrame !== "function" || document.visibilityState === "hidden") {
        sdkSetTimeout(fn, 0);
        return;
    }
    nextFrame.call(globalThis, function () {
        sdkSetTimeout(fn, 0);
    });
}

/**
 * The path of the page, which metrics and errors are grouped by
 * @returns {Object} the attribute, or none without a page
 */
function pageAttributes() {
    var attributes = {};
    if (isBrowser) {
        attributes[attributeNames.URL_PATH] = location.pathname;
    }
    return attributes;
}

/**
 * Records the load of the page as a span from the start of the navigation to the end of the load event
 * @param {Object} bridge - the telemetry of a Countly instance
 * @returns {Function} stops waiting for the load
 */
function recordPageLoad(bridge) {
    var stopped = false;
    var stopListening = function () {};
    var record = function () {
        var entry = performance.getEntriesByType && performance.getEntriesByType("navigation")[0];
        if (stopped || !entry || !(entry.loadEventEnd > 0)) {
            return;
        }
        var at = function (time) {
            return performance.timeOrigin + time;
        };
        var attributes = pageAttributes();
        attributes[attributeNames.URL_FULL] = location.href;
        attributes[attributeNames.USER_AGENT] = navigator.userAgent;
        if (entry.responseStatus > 0) {
            attributes[attributeNames.HTTP_STATUS] = entry.responseStatus;
        }
        // a page rendered ahead of its visit loads for the visitor from the moment it is shown
        var start = Math.min(entry.activationStart || 0, entry.loadEventEnd);
        var span = bridge.startSpan(spanNames.PAGE_LOAD, { attributes: attributes, startTimeMs: at(start) });
        ["requestStart", "responseStart", "responseEnd", "domInteractive", "domContentLoadedEventEnd"].forEach(function (mark) {
            if (entry[mark] > 0) {
                span.addEvent(mark, undefined, at(entry[mark]));
            }
        });
        span.end(at(entry.loadEventEnd));
    };
    var afterLoad = function () {
        // the end of the load event is known only once its listeners have run
        sdkSetTimeout(record, 0);
    };
    if (document.prerendering) {
        // a page rendered ahead may never be visited, and only the visit tells how long the visitor waited
        stopListening = listen(document, "prerenderingchange", afterLoad);
    }
    else if (document.readyState === "complete") {
        afterLoad();
    }
    else {
        stopListening = listen(globalThis, "load", afterLoad);
    }
    return function () {
        stopped = true;
        stopListening();
    };
}

/**
 * The part of the page address that names a route: the path, and the fragment when it holds one, as "#/cart" does
 * @returns {string} the route
 */
function currentRoute() {
    return location.pathname + (/^#!?\//.test(location.hash) ? location.hash.split("?")[0] : "");
}

/**
 * Records each route change of a single-page app as a span that ends with the next paint
 * @param {Object} bridge - the telemetry of a Countly instance
 * @returns {Function} stops recording
 */
function recordRouteChanges(bridge) {
    var route = currentRoute();
    var onChange = function () {
        var next = currentRoute();
        if (next === route) {
            return;
        }
        route = next;
        var attributes = pageAttributes();
        attributes[attributeNames.URL_FULL] = location.href;
        var span = bridge.startSpan(spanNames.ROUTE_CHANGE, { attributes: attributes });
        afterPaint(function () {
            span.end();
        });
    };
    watchHistory();
    var stops = [locationChangeEvent, "popstate", "hashchange"].map(function (type) {
        return listen(globalThis, type, onChange);
    });
    return function () {
        stops.forEach(function (stop) {
            stop();
        });
    };
}

/**
 * The attributes of a request
 * @param {string} method - as OpenTelemetry names it
 * @param {URL} url - where it goes
 * @returns {Object} the attributes
 */
function requestAttributes(method, url) {
    var attributes = {};
    var port = Number(url.port) || (url.protocol === "https:" ? 443 : 80);
    attributes[attributeNames.HTTP_METHOD] = method;
    attributes[attributeNames.URL_FULL] = url.href;
    attributes[attributeNames.SERVER_ADDRESS] = url.hostname;
    attributes[attributeNames.SERVER_PORT] = port;
    return attributes;
}

/**
 * Writes the status of an answer on a span, as an error from 400 on
 * @param {Object} span - the span of the request
 * @param {number} status - HTTP status, 0 when the page is not allowed to see it
 */
function setHttpStatus(span, status) {
    if (status > 0) {
        span.setAttribute(attributeNames.HTTP_STATUS, status);
    }
    if (status >= 400) {
        span.setAttribute(attributeNames.ERROR_TYPE, String(status));
        span.setStatus("error");
    }
}

/**
 * Tells whether a request may carry the trace header: one to the page's own origin or to a target the app named
 * @param {URL} url - where it goes
 * @param {Array<Object>} targets - the targets, as otelConfig.js reads them
 * @returns {boolean} true when it may
 */
function mayCarryTrace(url, targets) {
    if (globalThis.location && url.origin === globalThis.location.origin) {
        return true;
    }
    return targets.some(function (target) {
        if (target.pattern) {
            target.pattern.lastIndex = 0;
            return target.pattern.test(url.href);
        }
        if (target.host) {
            return url.host === target.host || url.hostname === target.host;
        }
        return url.origin === target.origin && (url.pathname === target.path || url.pathname.indexOf(target.path + "/") === 0);
    });
}

/**
 * Records the requests of the page as spans, without those the SDK makes itself
 * @param {Object} bridge - the telemetry of a Countly instance
 * @param {Object} what - the autoInstrument settings
 * @returns {Array<Function>} stop recording
 */
function recordRequests(bridge, what) {
    var start = function (givenMethod, url) {
        if (!/^https?:$/.test(url.protocol) || bridge.isSdkRequest(url.href) || !bridge.isActive()) {
            return null;
        }
        var method = knownMethod(givenMethod);
        var name = (method === "_OTHER" ? "HTTP" : method) + " " + pathTemplate(url.pathname);
        var attributes = requestAttributes(method, url);
        if (method === "_OTHER") {
            attributes[attributeNames.HTTP_METHOD_ORIGINAL] = String(givenMethod);
        }
        var span = bridge.startSpan(name.slice(0, LONGEST_SPAN_NAME), { kind: "client", attributes: attributes });
        return {
            traceHeader: what.propagateTraceHeaders && mayCarryTrace(url, what.propagateTargets) ? span.traceparent() : null,
            end: function (result) {
                if (result.aborted) {
                    span.addEvent("abort");
                }
                else if (result.error) {
                    span.setAttribute(attributeNames.ERROR_TYPE, result.error);
                    span.setStatus("error", result.message);
                }
                else {
                    setHttpStatus(span, result.status);
                }
                span.end();
            }
        };
    };
    return [what.instrumentFetch && watchFetch(start), what.instrumentXhr && watchXhr(start)].filter(Boolean);
}

/**
 * Records the files a page loads, such as scripts, styles and images, as spans. Requests of fetch and XMLHttpRequest
 * are left to recordRequests.
 * @param {Object} bridge - the telemetry of a Countly instance
 * @returns {Function} stops recording
 */
function recordResources(bridge) {
    return observe("resource", function (entry) {
        var url = absoluteUrl(entry.name);
        if (!url || !/^https?:$/.test(url.protocol) || ["fetch", "xmlhttprequest", "beacon"].indexOf(entry.initiatorType) !== -1 || bridge.isSdkRequest(url.href)) {
            return;
        }
        var span = bridge.startSpan(spanNames.RESOURCE + " " + (entry.initiatorType || "other"), {
            kind: "client",
            attributes: requestAttributes("GET", url),
            startTimeMs: performance.timeOrigin + entry.startTime
        });
        setHttpStatus(span, entry.responseStatus || 0);
        span.end(performance.timeOrigin + entry.responseEnd);
    });
}

/**
 * The page a web vital is about. Its value is final only once the visitor interacts or leaves, and a single-page app
 * may show another page by then.
 * @param {Object} vital - the value from the web vitals library
 * @returns {Object} the attribute with the page's path
 */
function vitalAttributes(vital) {
    var attributes = pageAttributes();
    // a page that comes back from the browser's cache shows what it showed when it was left, not what it loaded with
    var loaded = vital.navigationType !== "back-forward-cache" && vital.navigationURL ? absoluteUrl(vital.navigationURL) : null;
    if (loaded) {
        attributes[attributeNames.URL_PATH] = loaded.pathname;
    }
    attributes[attributeNames.VITAL_RATING] = vital.rating;
    return attributes;
}

/**
 * Records the web vitals as gauges, each when its value for the page is final
 * @param {Object} bridge - the telemetry of a Countly instance
 * @returns {Function} stops recording
 */
function recordWebVitals(bridge) {
    var onVital = function (vital) {
        bridge.recordMetric(metricNames.VITAL + vital.name.toLowerCase(), vital.value, {
            unit: vital.name === "CLS" ? "1" : "ms",
            attributes: vitalAttributes(vital)
        });
    };
    if (!vitalListeners) {
        vitalListeners = [];
        outsideZones(function () {
            [onCLS, onFCP, onINP, onLCP, onTTFB].forEach(function (watch) {
                watch(function (vital) {
                    vitalListeners.forEach(function (listener) {
                        listener(vital);
                    });
                });
            });
        });
    }
    vitalListeners.push(onVital);
    return function () {
        vitalListeners = vitalListeners.filter(function (listener) {
            return listener !== onVital;
        });
    };
}

/**
 * Records uncaught errors and unhandled promise rejections as log records
 * @param {Object} bridge - the telemetry of a Countly instance
 * @returns {Function} stops recording
 */
function recordErrors(bridge) {
    var record = function (attributes) {
        var page = pageAttributes();
        Object.keys(page).forEach(function (name) {
            attributes[name] = page[name];
        });
        bridge.emitLog(attributes["exception.message"] || attributes["exception.type"] || "Unknown error", { severity: "error", eventName: "exception", attributes: attributes });
    };
    var stopErrors = listen(globalThis, "error", function (event) {
        // a file that failed to load also raises an error event, on its element and without a message
        if (typeof event.message !== "string") {
            return;
        }
        var attributes = event.error ? exceptionAttributes(event.error) : { "exception.message": event.message };
        if (!attributes["exception.stacktrace"] && event.filename) {
            attributes["exception.stacktrace"] = event.message + "\n    at " + redactUrl(event.filename) + ":" + event.lineno + ":" + event.colno;
        }
        record(attributes);
    });
    var stopRejections = listen(globalThis, "unhandledrejection", function (event) {
        record(exceptionAttributes(event.reason));
    });
    return function () {
        stopErrors();
        stopRejections();
    };
}

/**
 * Counts the time long tasks keep the page from answering, as browsers do not tell how busy the processor is
 * @param {Object} bridge - the telemetry of a Countly instance
 * @returns {Function} stops counting
 */
function recordLongTasks(bridge) {
    return observe("longtask", function (entry) {
        bridge.recordMetric(metricNames.BLOCKED_TIME, entry.duration, { type: "counter", unit: "ms", attributes: pageAttributes() });
    });
}

/**
 * Records clicks as spans that end with the next paint. They name the element by its tag and id, never by its text.
 * @param {Object} bridge - the telemetry of a Countly instance
 * @returns {Function} stops recording
 */
function recordClicks(bridge) {
    return listen(document, "click", function (event) {
        var element = event.target;
        if (!element || !element.tagName) {
            return;
        }
        var attributes = pageAttributes();
        attributes[attributeNames.ELEMENT_TAG] = String(element.tagName).toLowerCase();
        if (typeof element.id === "string" && element.id) {
            attributes[attributeNames.ELEMENT_ID] = element.id;
        }
        var span = bridge.startSpan(spanNames.CLICK, { attributes: attributes });
        afterPaint(function () {
            span.end();
        });
    });
}

/**
 * Records the resources of the device now and then once a minute while the page is visible
 * @param {Object} bridge - the telemetry of a Countly instance
 * @returns {Function} stops recording
 */
function recordDeviceMetrics(bridge) {
    var sample = registerDeviceMetrics(bridge);
    sample();
    var timer = sdkSetInterval(function () {
        if (!isBrowser || document.visibilityState !== "hidden") {
            sample();
        }
    }, DEVICE_METRICS_INTERVAL);
    return function () {
        sdkClearInterval(timer);
    };
}

/**
 * Starts everything the app asked for. What fails to start is left out and logged.
 * @param {Object} bridge - the telemetry of a Countly instance
 * @param {Object} what - the autoInstrument settings, as otelConfig.js reads them
 * @param {Function} onFailure - called with the name of what failed to start and the error
 * @returns {Function} stops all of it
 */
function startInstrumentation(bridge, what, onFailure) {
    var stops = [];
    var start = function (name, fn) {
        try {
            stops = stops.concat(fn(bridge, what));
        }
        catch (e) {
            onFailure(name, e);
        }
    };
    start("requests", recordRequests);
    if (what.captureErrors) {
        start("errors", recordErrors);
    }
    if (what.deviceMetrics) {
        start("device metrics", recordDeviceMetrics);
    }
    if (what.longTasks) {
        start("long tasks", recordLongTasks);
    }
    if (what.resourceTiming) {
        start("resources", recordResources);
    }
    if (isBrowser) {
        if (what.documentLoad) {
            start("page load", recordPageLoad);
        }
        if (what.spaNavigation) {
            start("route changes", recordRouteChanges);
        }
        if (what.webVitals) {
            start("web vitals", recordWebVitals);
        }
        if (what.userInteractions) {
            start("clicks", recordClicks);
        }
    }
    return function () {
        stops.forEach(function (stop) {
            stop();
        });
        stops = [];
    };
}

export { startInstrumentation };
