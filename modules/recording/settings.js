// Which value each setting of the recorder has. The page's own options and the settings of the server go through one check.

// the least and the most a number can be, as in the dashboard, which does not have keyframe_interval
var RANGES = {
    window: [5, 600], after: [0, 600], max_duration: [10, 3600], max_bytes: [100000, 50000000], max_per_day: [1, 1000], sample_rate: [0, 1],
    keyframe_interval: [1, 3600]
};
var WORDS = { masking_level: ["inputs", "sensitive", "partial", "strict"], shown_part: ["start", "end"] };

/**
 * @param {*} value - anything
 * @returns {string} its type, "list" for a list
 */
function typeOf(value) {
    return Array.isArray(value) ? "list" : typeof value;
}

/**
 * @param {string} key - the setting
 * @param {*} value - what is given for it
 * @param {*} usual - another value it can have
 * @returns {boolean} true when it can have the given one
 */
function isValid(key, value, usual) {
    var range = RANGES[key];
    return typeOf(value) === typeOf(usual) && (!range || (value >= range[0] && value <= range[1])) && (!WORDS[key] || WORDS[key].indexOf(value) !== -1);
}

/**
 * Takes each setting that is given and valid, and for the others what holds without them. A masking level this version does not
 * know hides every text: a wrong word may not show more than somebody wanted.
 * @param {*} given - settings, written like the options
 * @param {Object} otherwise - what holds without them, for each setting
 * @param {Function} [onInvalid] - (name, what comes of it), for each value that is not valid
 * @param {string} [group] - the name of the group they are in
 * @returns {Object} a value for each setting
 */
function choose(given, otherwise, onInvalid, group) {
    var chosen = {};
    Object.keys(otherwise).forEach(function(key) {
        var name = group ? group + "." + key : key;
        var value = Object(given)[key];
        chosen[key] = otherwise[key];
        if (value === undefined) {
            return;
        }
        if (isValid(key, value, otherwise[key])) {
            chosen[key] = typeOf(value) === "object" ? choose(value, otherwise[key], onInvalid, name) : value;
            return;
        }
        var result = "it is ignored" + (RANGES[key] ? ", as it can be " + RANGES[key].join(" to ") : "");
        if (key === "masking_level") {
            chosen[key] = "strict";
            result = "every text is hidden";
        }
        if (onInvalid) {
            onInvalid(name, result);
        }
    });
    return chosen;
}

export { choose };
