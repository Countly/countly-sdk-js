import { preInitCallLimit, preInitPromiseResults, preInitQueuedFunctions, preInitValueFunctions } from "./Constants.js";

/**
 * Marks a function as a stand-in that init replaces, so that a queued call never runs it a second time
 * @param {Function} fn - the stand-in
 * @returns {Function} fn
 */
function markPreInit(fn) {
    Object.defineProperty(fn, "clyPreInit", { value: true });
    return fn;
}

/**
 * What a function that gives a promise gives for a call made before init that does not run: a promise of its failed
 * result, with the reason as its error text
 * @param {string} path - the function's name, nested ones as "object.function"
 * @param {string} why - why the call does not run
 * @returns {Promise<Object>|undefined} the settled promise, or undefined for a function that gives nothing
 */
function notRunResult(path, why) {
    var flag = preInitPromiseResults[path];
    if (!flag || typeof Promise !== "function") {
        return undefined;
    }
    var result = { reason: "error", error: why };
    result[flag] = false;
    return Promise.resolve(result);
}

/**
 * The counts of the calls made before init: kept and ignored ones. They are kept on the Countly object itself, so that
 * the loader and the SDK, which can be built apart, share them.
 * @param {Object} countly - the Countly object
 * @returns {Object} kept and ignored counts
 */
function preInitCalls(countly) {
    if (!countly.clyPreInitCalls) {
        Object.defineProperty(countly, "clyPreInitCalls", { value: { kept: 0, ignored: 0 } });
    }
    return countly.clyPreInitCalls;
}

/**
 * Gives the Countly object the SDK's public functions before init, which replaces them with the SDK's own. A function
 * that returns a value returns the one it has before init. A call to any other one waits in Countly.q and runs after
 * init, in order, as browser SDKs keep calls made before init, up to preInitCallLimit of them; each keeps the time it
 * was made, which the events it records carry. A function that gives a promise gives one before init too, which settles
 * with what the call gives once it runs. Where neither a page nor a web worker runs the SDK, as on a server that renders
 * pages, the SDK is never initialized, so such a call is ignored.
 * Functions that are already there, such as those of the quick async loader, are kept.
 * @param {Object} countly - the Countly object, the SDK's or the one the loader makes
 * @param {boolean} keepsCalls - whether calls wait for init, as they do in a page or a web worker
 * @param {Object} [later] - for an object that stands for an instance that starts later: "countly", whose q its calls
 * wait in, and "find", which gives the instance once it runs; from then on the functions run on it at once
 */
function addPreInitFunctions(countly, keepsCalls, later) {
    var waitsIn = later ? later.countly : countly;
    var find = later ? later.find : function () {
        return countly;
    };
    var counts = preInitCalls(waitsIn);
    waitsIn.q = waitsIn.q || [];
    preInitQueuedFunctions.forEach(function (path) {
        var parts = path.split(".");
        var name = parts.pop();
        var group = parts[0];
        var owner = countly;
        if (group) {
            owner = countly[group] = countly[group] || {};
        }
        if (typeof owner[name] === "function") {
            return;
        }
        owner[name] = markPreInit(function () {
            var started = later && find();
            if (started) {
                var startedOwner = group ? started[group] : started;
                return startedOwner[name].apply(startedOwner, arguments);
            }
            if (!keepsCalls) {
                if (countly.debug) {
                    console.warn("[WARNING] [Countly] " + path + ", The SDK is not initialized, so this call is ignored");
                }
                return notRunResult(path, "The SDK is not initialized, so this call is ignored");
            }
            if (counts.kept >= preInitCallLimit) {
                counts.ignored++;
                if (countly.debug) {
                    console.warn("[WARNING] [Countly] " + path + ", " + preInitCallLimit + " calls made before init are waiting already, so this call is ignored");
                }
                return notRunResult(path, preInitCallLimit + " calls made before init are waiting already, so this call is ignored");
            }
            counts.kept++;
            var args = Array.prototype.slice.call(arguments);
            var settle = null;
            var result = preInitPromiseResults[path] && typeof Promise === "function" ? new Promise(function (resolve) {
                settle = resolve;
            }) : undefined;
            var call = function () {
                var instance = find();
                if (!instance) {
                    // the instance of another app started first
                    waitsIn.q.push(call);
                    return;
                }
                var target = group ? instance[group] : instance;
                var fn = target && target[name];
                var value;
                try {
                    if (typeof fn === "function" && !fn.clyPreInit) {
                        value = fn.apply(target, args);
                    }
                }
                finally {
                    if (settle) {
                        settle(value || notRunResult(path, "The call did not run"));
                    }
                }
            };
            call.clyCalledAt = Date.now();
            call.clyName = path;
            waitsIn.q.push(call);
            return result;
        });
    });
    Object.keys(preInitValueFunctions).forEach(function (path) {
        var parts = path.split(".");
        var name = parts.pop();
        var group = parts[0];
        var owner = countly;
        if (group) {
            owner = countly[group] = countly[group] || {};
        }
        if (typeof owner[name] !== "function") {
            owner[name] = markPreInit(function () {
                var started = later && find();
                if (started) {
                    var startedOwner = group ? started[group] : started;
                    return startedOwner[name].apply(startedOwner, arguments);
                }
                return preInitValueFunctions[path];
            });
        }
    });
}

export { addPreInitFunctions, markPreInit, preInitCalls };
