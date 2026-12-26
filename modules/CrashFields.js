/** The most characters of a crash's error text, whatever the stack trace limits allow */
var crashTextLimit = 20000;

/** The bit that each field of a crash sets in "_ob" when the crash filter changed it; the other fields are metrics, bit 2 */
var changedFieldBits = { _nonfatal: 1, _logs: 4, _custom: 8, _error: 16, _type: 32, _name: 64 };
var changedMetricsBit = 2;

/**
 * The fields of a crash as text, to compare them later: one text for each field with a bit of its own, one for all metrics
 * @param {Object} crash - the crash object
 * @returns {Object} the texts by field, the metrics under "metrics"
 */
function crashFieldTexts(crash) {
    var texts = {};
    Object.keys(changedFieldBits).forEach((field) => {
        var empty = field === "_custom" ? {} : "";
        texts[field] = JSON.stringify(crash[field] === undefined || crash[field] === null ? empty : crash[field]);
    });
    var metrics = Object.keys(crash).filter((field) => !changedFieldBits[field] && field !== "_ob" && typeof crash[field] !== "undefined").sort();
    texts.metrics = JSON.stringify(metrics.map((field) => [field, crash[field]]));
    return texts;
}

/**
 * Tells the server which fields of a crash the crash filter changed
 * @param {Object} before - crashFieldTexts of the crash before the filter
 * @param {Object} after - crashFieldTexts of the crash after it
 * @returns {Number} the sum of the bits of the changed fields, 0 when nothing changed
 */
function changedCrashFields(before, after) {
    var changed = before.metrics === after.metrics ? 0 : changedMetricsBit;
    Object.keys(changedFieldBits).forEach((field) => {
        if (before[field] !== after[field]) {
            changed += changedFieldBits[field];
        }
    });
    return changed;
}

export { changedCrashFields, crashFieldTexts, crashTextLimit };
