// The screens the project hides more of (the server's rec_scr): which rule holds now, by the page's address.

/**
 * What is hidden on a screen: what the privacy settings hide, what reads as sensitive too, every text but for a part of
 * it, every text, or all of it.
 */
var HIDES = { NOTHING: 0, SENSITIVE: 1, PART: 2, TEXT: 3, ALL: 4 };
var LEVELS = { sensitive: HIDES.SENSITIVE, partial: HIDES.PART, text: HIDES.TEXT, all: HIDES.ALL };
// a page can draw the next screen a little before or after its address changes
var CHANGE_MS = 1000;
var MOST_RULES = 50;

/**
 * Does a pattern name this path?
 * @param {string} pattern - "/checkout/*" style URL pattern
 * @param {string} path - location path
 * @returns {boolean} true when the path matches
 */
function matchesScope(pattern, path) {
    var re = new RegExp("^" + pattern.split("*").map(function(part) {
        return part.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }).join(".*") + "$");
    return re.test(path);
}

/**
 * The server's rules as the module uses them. Something to hide this version does not know counts as all.
 * @param {*} value - rec_scr
 * @returns {Array} [{v: pattern, m: "sensitive", "partial", "text" or "all"}]
 */
function readRules(value) {
    return (Array.isArray(value) ? value : []).filter(function(rule) {
        return rule && typeof rule.v === "string" && rule.v;
    }).slice(0, MOST_RULES).map(function(rule) {
        return { v: rule.v, m: Object.keys(LEVELS).indexOf(rule.m) !== -1 ? rule.m : "all" };
    });
}

/**
 * The paths an address stands for: its own, and that of a route after the "#" ("/#/checkout/pay").
 * @param {Object} location - {pathname, hash}
 * @returns {Array} paths
 */
function pathsOf(location) {
    var route = /^#!?(\/[^?&]*)/.exec(location.hash || "");
    return route ? [location.pathname, route[1]] : [location.pathname];
}

/**
 * @param {Array} rules - from readRules
 * @param {Object} location - {pathname, hash}
 * @returns {number} one of HIDES: the most a rule for this address hides
 */
function hiddenOn(rules, location) {
    var paths = pathsOf(location);
    return rules.reduce(function(most, rule) {
        var holds = paths.some(function(path) {
            return matchesScope(rule.v, path);
        });
        return holds ? Math.max(most, LEVELS[rule.m]) : most;
    }, HIDES.NOTHING);
}

/**
 * Does one list of rules hide everything another one does?
 * @param {Array|undefined} rules - from readRules
 * @param {Array|undefined} wanted - from readRules
 * @returns {boolean} true when it does
 */
function hidesAsMuchAs(rules, wanted) {
    return (wanted || []).every(function(want) {
        return (rules || []).some(function(rule) {
            return rule.v === want.v && LEVELS[rule.m] >= LEVELS[want.m];
        });
    });
}

/**
 * What the project hides on every screen.
 * @param {Object} privacy - {maskAllText, maskTextPart, maskSensitiveText}
 * @returns {number} one of HIDES
 */
function hiddenEverywhere(privacy) {
    return privacy.maskAllText ? HIDES.TEXT : privacy.maskTextPart ? HIDES.PART : privacy.maskSensitiveText ? HIDES.SENSITIVE : HIDES.NOTHING;
}

/**
 * What is hidden of a text. What the page asks to show (cly-show) lifts what the project hides everywhere, but for what
 * is sensitive, and never what it hides on the screen.
 * @param {Object} privacy - {maskAllText, maskTextPart, maskSensitiveText}
 * @param {number} onScreen - one of HIDES: what the project hides on this screen
 * @param {boolean} [isShown] - the page asks to show the text
 * @returns {number} one of HIDES
 */
function hiddenOfText(privacy, onScreen, isShown) {
    var everywhere = hiddenEverywhere(privacy);
    return Math.max(isShown ? Math.min(everywhere, HIDES.SENSITIVE) : everywhere, onScreen);
}

/**
 * Follows what is hidden as the address changes. More is hidden at once, less only a moment later: the
 * screen left behind can still be there.
 * @param {Object} options - {rules(): from readRules, location, clock}
 * @returns {Object} {now(): one of HIDES, isSettling(): less will be hidden in a moment}
 */
function followScreens(options) {
    var held = null;
    var lessSince = null;
    var hides = function() {
        var now = hiddenOn(options.rules(), options.location);
        if (held === null || now >= held) {
            held = now;
            lessSince = null;
        }
        else if (lessSince === null) {
            lessSince = options.clock();
        }
        else if (options.clock() - lessSince >= CHANGE_MS) {
            held = now;
            lessSince = null;
        }
        return held;
    };
    return {
        now: hides,
        isSettling: function() {
            return lessSince !== null;
        }
    };
}

export { HIDES, CHANGE_MS, matchesScope, readRules, hiddenOn, hidesAsMuchAs, hiddenOfText, followScreens };
