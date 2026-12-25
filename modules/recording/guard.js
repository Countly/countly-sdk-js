// What goes wrong in the recorder stays in it: an error thrown into the page's own calls, or into its timers and
// listeners, would break the page or be reported as one of the page's crashes.

// a recorder that fails this often does not record this page
var MOST_FAILURES = 10;
var failures = 0;
var report = null;
var guarded = new WeakMap();

/**
 * @param {Function} handler - (error, isLast): isLast when the recorder is to give up on the page
 */
function onFailure(handler) {
    report = handler;
}

/**
 * @param {Function} fn - a function of the recorder that something else calls
 * @param {*} [otherwise] - what it answers when it fails
 * @returns {Function} the same one for the same function
 */
function guard(fn, otherwise) {
    if (!guarded.has(fn)) {
        guarded.set(fn, function() {
            try {
                return fn.apply(this, arguments);
            }
            catch (e) {
                failures++;
                try {
                    if (report) {
                        report(e, failures === MOST_FAILURES);
                    }
                }
                catch (_e) {
                    // nothing more to do for it
                }
                return otherwise;
            }
        });
    }
    return guarded.get(fn);
}

/**
 * @param {Object} api - functions of the recorder that something else calls
 * @param {Object} [otherwise] - by name: what each answers when it fails
 * @returns {Object} the same, guarded
 */
function guardAll(api, otherwise) {
    var out = {};
    Object.keys(api).forEach(function(name) {
        out[name] = guard(api[name], otherwise && otherwise[name]);
    });
    return out;
}

export { guard, guardAll, onFailure };
