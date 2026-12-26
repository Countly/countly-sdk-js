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
 * Lets a call wait in Countly.q and run later, in order. Up to preInitCallLimit calls wait, each keeps the time it was
 * made, which the events it records carry
 * @param {Object} countly - the Countly object whose q the call waits in
 * @param {Object} on - the object the call is made on: the Countly object, or an instance
 * @param {string} path - the function's name, nested ones as "object.function"
 * @param {Arguments} given - the arguments of the call
 * @returns {Promise<Object>|undefined} for a function that gives a promise, one that settles with what the call gives
 */
function waitInQueue(countly, on, path, given) {
    var counts = preInitCalls(countly);
    if (counts.kept >= preInitCallLimit) {
        counts.ignored++;
        if (countly.debug) {
            console.warn("[WARNING] [Countly] " + path + ", " + preInitCallLimit + " calls made before init are waiting already, so this call is ignored");
        }
        return notRunResult(path, preInitCallLimit + " calls made before init are waiting already, so this call is ignored");
    }
    counts.kept++;
    var parts = path.split(".");
    var name = parts.pop();
    var group = parts[0];
    var args = Array.prototype.slice.call(given);
    var settle = null;
    var result = preInitPromiseResults[path] && typeof Promise === "function" ? new Promise(function (resolve) {
        settle = resolve;
    }) : undefined;
    var call = function () {
        var target = group ? on[group] : on;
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
    countly.q.push(call);
    return result;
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
 */
function addPreInitFunctions(countly, keepsCalls) {
    preInitCalls(countly);
    countly.q = countly.q || [];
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
            if (!keepsCalls) {
                if (countly.debug) {
                    console.warn("[WARNING] [Countly] " + path + ", The SDK is not initialized, so this call is ignored");
                }
                return notRunResult(path, "The SDK is not initialized, so this call is ignored");
            }
            return waitInQueue(countly, countly, path, arguments);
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
                return preInitValueFunctions[path];
            });
        }
    });
}

/**
 * Lets the calls made on an instance wait in Countly.q, as calls made before init do. Its other members stay as they are
 * @param {Object} countly - the Countly object
 * @param {Object} instance - the instance
 * @returns {Function} ends the waiting: the instance has its own functions again, and a waiting one that the page kept
 * runs them
 */
function holdCalls(countly, instance) {
    var own = [];
    var waits = true;
    preInitQueuedFunctions.forEach(function (path) {
        var parts = path.split(".");
        var name = parts.pop();
        var owner = parts[0] ? instance[parts[0]] : instance;
        var fn = owner && owner[name];
        if (typeof fn !== "function") {
            return;
        }
        own.push(function () {
            owner[name] = fn;
        });
        owner[name] = markPreInit(function () {
            return waits ? waitInQueue(countly, instance, path, arguments) : fn.apply(owner, arguments);
        });
    });
    return function () {
        waits = false;
        own.forEach(function (giveBack) {
            giveBack();
        });
    };
}

export { addPreInitFunctions, holdCalls, markPreInit, preInitCalls };
