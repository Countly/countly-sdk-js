// The screens the project hides more of (the server's rec_scr): which rule holds now, by the page's address.

/**
 * What is hidden on a screen: what the privacy settings hide, what reads as sensitive too, every text but for a part of
 * it, every text, or all of it.
 */
var HIDES = { NOTHING: 0, SENSITIVE: 1, PART: 2, TEXT: 3, ALL: 4 };
var LEVELS = { sensitive: HIDES.SENSITIVE, partial: HIDES.PART, text: HIDES.TEXT, all: HIDES.ALL };
// a page can draw the next screen a little before or after its address changes
var CHANGE_MS = 1000;
// a screen is gone once no more than this share of it is left, or after this long when some of it is
var MOST_LEFT = 0.2;
var LONGEST_HOLD_MS = 30000;
var MOST_RULES = 50;

/**
 * Does a pattern name this text? "*" stands for anything. Read part by part: many "*" make a regular expression slow.
 * @param {string} pattern - "/checkout/*" style URL pattern
 * @param {string} text - location path
 * @returns {boolean} true when it does
 */
function matchesScope(pattern, text) {
    var parts = pattern.split("*");
    if (parts.length === 1) {
        return text === pattern;
    }
    var last = parts.pop();
    var at = 0;
    for (var i = 0; i < parts.length; i++) {
        var found = text.indexOf(parts[i], at);
        if (found === -1 || (i === 0 && found > 0)) {
            return false;
        }
        at = found + parts[i].length;
    }
    return text.length - last.length >= at && text.slice(text.length - last.length) === last;
}

/**
 * @param {string} path - a path or a pattern
 * @returns {string} the same without what says nothing of the page: how it is encoded, and a "/" at its end
 */
function plainPath(path) {
    var plain = path;
    try {
        plain = decodeURI(path);
    }
    catch {
        // not encoded as an address should be: read as it is
    }
    return plain.length > 1 && plain[plain.length - 1] === "/" ? plain.slice(0, -1) : plain;
}

/**
 * What an address can be called in a rule: its path, and what follows its "#", also as the path it often is
 * ("/app#/pin"). The server and the player read rules the same way.
 * @param {Object} location - {pathname, hash}
 * @returns {Array} names
 */
function namesOf(location) {
    var path = plainPath(location.pathname);
    var route = plainPath((location.hash || "").replace(/^#!?/, "").split(/[?&]/)[0]);
    return [path].concat(route ? ["#" + route, path + "#" + route] : [], route[0] === "/" ? [route] : []);
}

/**
 * @param {string} pattern - a rule's pattern: "/checkout/*" is also "/checkout"
 * @param {Array} names - from namesOf
 * @returns {boolean} true when it names the page
 */
function isNamed(pattern, names) {
    var plain = plainPath(pattern.replace(/^https?:\/\/[^/]+(?=\/)/i, ""));
    return names.some(function(name) {
        return matchesScope(plain, name) || (plain.slice(-2) === "/*" && name === plain.slice(0, -2));
    });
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
 * The screens the page's own options hide more of, as rules like the server's. An entry without a level this version knows
 * hides all of its screen, in whichever of the two lists it is. The level "inputs" hides nothing more, so it makes no rule.
 * @param {Array} masked - the option masked_screens: [{screen: pattern, level: "sensitive", "partial" or "strict"}]
 * @param {Array} blocked - the option blocked_screens: [pattern]
 * @param {Function} onInvalid - (option), for an entry that is not written like this
 * @returns {Array} as from readRules
 */
function rulesOf(masked, blocked, onInvalid) {
    var rules = [];
    var add = function(option, entry, hides) {
        var screen = typeof entry === "string" ? entry : Object(entry).screen;
        var hasName = typeof screen === "string" && screen !== "";
        if (hasName) {
            rules.push({ v: screen, m: hides || "all" });
        }
        if (!hasName || !hides) {
            onInvalid(option);
        }
    };
    masked.forEach(function(entry) {
        var level = Object(entry).level;
        if (level === "inputs") {
            onInvalid("masked_screens");
            return;
        }
        add("masked_screens", entry, level === "strict" ? "text" : level === "sensitive" || level === "partial" ? level : null);
    });
    blocked.forEach(function(entry) {
        add("blocked_screens", entry, typeof entry === "string" ? "all" : null);
    });
    return rules;
}

/**
 * @param {Array} rules - from readRules
 * @param {Object} location - {pathname, hash}
 * @returns {number} one of HIDES: the most a rule for this address hides
 */
function hiddenOn(rules, location) {
    var names = rules.length ? namesOf(location) : [];
    return rules.reduce(function(most, rule) {
        return LEVELS[rule.m] > most && isNamed(rule.v, names) ? LEVELS[rule.m] : most;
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
 * Follows what is hidden as the address changes. More is hidden at once, less only once the screen left behind is gone:
 * a page can take long to draw the next one.
 * @param {Object} options - {rules(): from readRules, location, clock, page: from createLeftovers}
 * @returns {Object} {now(): one of HIDES, look(): the page was drawn, isSettling(): less will be hidden once the screen is gone}
 */
function followScreens(options) {
    var held = null;
    var heldSince = -Infinity;
    var lessSince = null;
    var isGone = function(time) {
        var left = time >= CHANGE_MS ? options.page.left() : 1;
        return left <= MOST_LEFT || (time >= LONGEST_HOLD_MS && left < 1);
    };
    var hides = function() {
        var now = hiddenOn(options.rules(), options.location);
        if (held === null || now >= held) {
            heldSince = now > held ? options.clock() : heldSince;
            held = now;
            lessSince = null;
        }
        else if (lessSince === null) {
            lessSince = options.clock();
        }
        else if (isGone(options.clock() - lessSince)) {
            held = now;
            lessSince = null;
        }
        return held;
    };
    return {
        now: hides,
        look: function() {
            var level = hides();
            if (lessSince === null && options.rules().length) {
                options.page.note(level, options.clock(), heldSince - CHANGE_MS);
            }
        },
        isSettling: function() {
            return lessSince !== null;
        }
    };
}

export { HIDES, CHANGE_MS, matchesScope, readRules, rulesOf, hiddenOn, hidesAsMuchAs, hiddenOfText, followScreens };
