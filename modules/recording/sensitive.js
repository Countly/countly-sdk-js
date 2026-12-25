// Finds what reads as an email, a card number, an IBAN or a phone number in the page's texts, for the
// projects that hide it (rec_mask "sensitive"). Only which of them it was leaves the device.

/** What stands in a recording for each kind; a node with one has the SENSITIVE flag. */
var LABELS = { email: "[email]", card: "[card]", iban: "[iban]", phone: "[phone]" };
var KINDS = Object.keys(LABELS);
// characters no page can hold (Unicode noncharacters): the first of a found text says its kind, the rest go on.
// As many as the text has, so that where its lines break can still be measured
var FIRST = 0xFDD0;
var REST = "\uFDDF";
var STARTS = /[\uFDD0-\uFDD3]/;
var FOUND_PARTS = /([\uFDD0-\uFDD3])\uFDDF*|\uFDDF+/g;
// between the texts of two blocks
var BLOCK = "\n";
var SPACES = " \\u00a0\\u2007\\u2009\\u202f";
var DASHES = "\\-\\u2010-\\u2013";

// (no lookbehind: Safari before 16.4 cannot read it. And no part without an end: a long text must not take long)
// also one the page cut short ("jane@exam…")
var EMAIL = /[\p{L}\p{N}._%+*'\-]{0,63}[\p{L}\p{N}_*+\-]@(?:(?:[\p{L}\p{N}\-]{1,63}\.){1,8}\p{L}[\p{L}\p{N}\-]{0,62}|[\p{L}\p{N}][\p{L}\p{N}.\-]{0,63}(?=…|\.\.))/gu;
var IBAN = new RegExp("[a-z]{2}\\d{2}(?:[" + SPACES + DASHES + "\\n]?[a-z\\d]){11,30}", "gi");
var DIGITS = new RegExp("\\d+(?:[" + SPACES + DASHES + ".\\n]\\d+)*", "g");
// the numbers a card can start with
var CARD_START = /^(?:3[04-9]|4|5|6|2[2-7]|81|9792)/;
var PHONE_GAP = "(?:[" + SPACES + "]?[" + DASHES + "./][" + SPACES + "]?|[" + SPACES + "])";
var ENDS = "(?![\\p{L}\\p{N}@]|[.,:\\-]\\d)";
var PHONES = [
    // +90 532 123 45 67, +1 (555) 123-4567
    "\\+\\d(?:" + PHONE_GAP + "?\\(?\\d\\)?){7,14}",
    // 0532 123 45 67, 0 (532) 123 45 67, 020 7946 0958, 0090 532 ...
    "0(?:\\d{2,4}" + PHONE_GAP + "|" + PHONE_GAP + "?\\(\\d{2,4}\\)" + PHONE_GAP + "?)\\d{2,4}(?:" + PHONE_GAP + "\\d{2,4}){1,4}",
    // 01 42 68 53 00
    "0[1-9](?:" + PHONE_GAP + "\\d{2}){4}",
    // (555) 123-4567, 555 123 45 67, 1-555-123-4567
    "(?:1" + PHONE_GAP + ")?(?:\\([2-9]\\d{2}\\)" + PHONE_GAP + "?|[2-9]\\d{2}" + PHONE_GAP + ")\\d{3}" + PHONE_GAP + "\\d{2}" + PHONE_GAP + "?\\d{2}",
    // 05321234567
    "0[1-9]\\d{8,9}"
].map(function(form) {
    return new RegExp(form + ENDS, "gu");
});
// what a number or an IBAN cannot come right after: it would be the end of something longer
var IN_WORD = /[\p{L}\p{N}]$/u;
var IN_NUMBER = /(?:[\p{L}\p{N}@#_]|\d[.,:\-])$/u;
// +12.345.678: an amount
var GROUPED = /^\+?\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/;

/**
 * @param {string} digits - digits
 * @returns {boolean} true when the last one checks the others, as a card number's does (Luhn)
 */
function checksAsCard(digits) {
    var sum = 0;
    for (var i = 0; i < digits.length; i++) {
        var digit = Number(digits[digits.length - 1 - i]);
        var twice = digit * 2;
        sum += i % 2 ? (twice > 9 ? twice - 9 : twice) : digit;
    }
    return sum % 10 === 0;
}

/**
 * @param {string} text - letters and digits
 * @returns {boolean} true when its two check digits are right, as an IBAN's are
 */
function checksAsIban(text) {
    var rest = 0;
    (text.slice(4) + text.slice(0, 4)).toUpperCase().split("").forEach(function(c) {
        var value = parseInt(c, 36);
        rest = (rest * (value > 9 ? 100 : 10) + value) % 97;
    });
    return rest === 1;
}

/**
 * The card numbers in a run of digits: each on its own, or in groups of which the first has four.
 * @param {string} run - digits and what is between them
 * @returns {Array} [from, to] of each in the run
 */
function cardsIn(run) {
    var cards = [];
    var groups = [];
    run.replace(/\d+/g, function(digits, at) {
        groups.push({ digits: digits, at: at, end: at + digits.length });
        return "";
    });
    for (var i = 0; i < groups.length; i++) {
        if (!CARD_START.test(groups[i].digits) || (groups[i].digits.length < 4)) {
            continue;
        }
        var last = -1;
        var all = "";
        for (var j = i; j < groups.length && all.length < 19; j++) {
            // (in groups: only the last can be short)
            if (j > i && (groups[i].digits.length > 6 || (j > i + 1 && groups[j - 1].digits.length < 4))) {
                break;
            }
            all += groups[j].digits;
            if (all.length >= 13 && all.length <= 19 && checksAsCard(all)) {
                last = j;
            }
        }
        if (last !== -1) {
            cards.push([groups[i].at, groups[last].end]);
            i = last;
        }
    }
    return cards;
}

/**
 * What of a text to hide.
 * @param {string} text - text
 * @returns {Array} [{kind, from, to}] in order, none over another
 */
function findSensitive(text) {
    var found = [];
    if (!/@|\d/.test(text)) {
        return found;
    }
    // (kept in order: a long page can hold thousands)
    var add = function(kind, from, to) {
        var lo = 0;
        var hi = found.length;
        while (lo < hi) {
            var mid = (lo + hi) >> 1;
            if (found[mid].to <= from) {
                lo = mid + 1;
            }
            else {
                hi = mid;
            }
        }
        if (lo === found.length || found[lo].from >= to) {
            found.splice(lo, 0, { kind: kind, from: from, to: to });
        }
    };
    var each = function(pattern, after, use) {
        pattern.lastIndex = 0;
        for (var match = pattern.exec(text); match; match = pattern.exec(text)) {
            if (after && after.test(text.slice(Math.max(match.index - 2, 0), match.index))) {
                pattern.lastIndex = match.index + 1;
            }
            else {
                use(match[0], match.index);
            }
        }
    };
    if (text.indexOf("@") !== -1) {
        each(EMAIL, null, function(match, at) {
            add("email", at, at + match.length);
        });
    }
    each(IBAN, IN_WORD, function(match, at) {
        // it can run on into the words after it: the longest part that checks
        for (var end = match.length; end >= 15; end--) {
            var part = match.slice(0, end);
            var plain = part.replace(/[^a-z\d]/gi, "");
            if (plain.replace(/\D/g, "").length >= 10 && plain.length >= 15 && /[a-z\d]$/i.test(part) && !/^[a-z\d]/i.test(text.slice(at + end)) && checksAsIban(plain)) {
                add("iban", at, at + end);
                return;
            }
        }
    });
    each(DIGITS, null, function(match, at) {
        cardsIn(match).forEach(function(card) {
            add("card", at + card[0], at + card[1]);
        });
    });
    PHONES.forEach(function(pattern) {
        each(pattern, IN_NUMBER, function(match, at) {
            var digits = match.replace(/\D/g, "").length;
            // (all ten digits in order are the ones a rolling counter turns through)
            if (digits >= 8 && digits <= 15 && !GROUPED.test(match) && match !== "0123456789") {
                add("phone", at, at + match.length);
            }
        });
    });
    return found;
}

/**
 * @param {string} text - text
 * @param {Array} found - from findSensitive, in order, or parts of it: {kind, from, to, goesOn: it began before}
 * @returns {string} as long as the text, with characters no page can hold where something was found
 */
function markFound(text, found) {
    var at = 0;
    return found.map(function(part) {
        var first = part.goesOn ? REST : String.fromCharCode(FIRST + KINDS.indexOf(part.kind));
        var before = text.slice(at, part.from);
        at = part.to;
        return before + first + new Array(part.to - part.from).join(REST);
    }).join("") + text.slice(at);
}

/**
 * @param {string} text - text
 * @returns {boolean} true when something found starts in it: its label is there
 */
function hasLabel(text) {
    return STARTS.test(text);
}

/**
 * @param {string} text - from markFound
 * @returns {string} the text as it is recorded: each part found as its kind, once
 */
function labelFound(text) {
    return text.replace(FOUND_PARTS, function(_all, first) {
        return first ? LABELS[KINDS[first.charCodeAt(0) - FIRST]] : "";
    });
}

/**
 * @param {string} text - a text that is on its own
 * @returns {string} as markFound's
 */
function markAlone(text) {
    return markFound(text, findSensitive(text));
}

/**
 * @param {string} text - a text that is on its own
 * @returns {string} what is sensitive in it as its kind
 */
function hideSensitive(text) {
    return labelFound(markAlone(text));
}

/**
 * @param {string} path - parts between slashes
 * @returns {string} the path, with "*" for the parts that hold something sensitive
 */
function hideInPath(path) {
    return path.split("/").map(function(part) {
        var plain = part;
        try {
            plain = decodeURIComponent(part);
        }
        catch (e) {
            // not encoded as an address should be: read as it is
        }
        return findSensitive(plain).length ? "*" : part;
    }).join("/");
}

var LETTER = /[\p{L}\p{N}]/gu;

/**
 * Whether a number in several blocks is one: they stand together, with nothing else beside them.
 * @param {Array} nodes - the text nodes it is in
 * @returns {boolean} true when it is
 */
function standAlone(nodes) {
    var around = nodes[0].parentNode;
    var last = nodes[nodes.length - 1];
    while (around && !around.contains(last)) {
        around = around.parentNode;
    }
    // (counted no further than needed: what is around them can be the whole page)
    var countIn = function(text, most) {
        var count = 0;
        LETTER.lastIndex = 0;
        while (count <= most && LETTER.exec(text)) {
            count++;
        }
        return count;
    };
    var own = countIn(nodes.map(function(node) {
        return node.nodeValue;
    }).join(""), Infinity);
    return !!around && countIn(around.textContent || "", own) === own;
}

/**
 * Reads the page's texts together, as one can be in several elements: "<b>jane</b>@example.com", or a card
 * number in four boxes.
 * @param {Array} pieces - the page's text nodes in order, and "\n" where a block starts or ends
 * @param {WeakMap} known - text node -> {value, marked}: what was found in each on its own before
 * @param {Function} areBeside - whether text nodes are drawn beside each other, as the parts of one number are
 * @returns {Map} text node -> its text from markFound, for those with something in them
 */
function markTexts(pieces, known, areBeside) {
    var marked = new Map();
    var texts = [];
    var length = 0;
    var places = [];
    pieces.forEach(function(piece) {
        if (piece === BLOCK) {
            if (length && texts[texts.length - 1] !== BLOCK) {
                texts.push(BLOCK);
                length++;
            }
            return;
        }
        var value = piece.nodeValue;
        var was = known.get(piece);
        if (!was || was.value !== value) {
            // (a line break in the page's source is a space)
            was = { value: value, marked: markFound(value, findSensitive(value.replace(/[\n\r\t\f]/g, " "))) };
            known.set(piece, was);
        }
        if (was.marked !== value) {
            marked.set(piece, was.marked);
        }
        if (value) {
            places.push({ node: piece, at: length });
            texts.push(was.marked.replace(/[\n\r\t\f]/g, " "));
            length += value.length;
        }
    });
    var all = texts.join("");
    var next = 0;
    findSensitive(all).forEach(function(part) {
        while (next < places.length - 1 && places[next + 1].at <= part.from) {
            next++;
        }
        var over = [];
        for (var i = next; i < places.length && places[i].at < part.to; i++) {
            over.push(places[i]);
        }
        var nodes = over.map(function(place) {
            return place.node;
        });
        // (parts beside each other are texts of their own, with nothing else in them)
        var isWhole = !/\S/.test(all.slice(over[0].at, part.from) + all.slice(part.to, over[over.length - 1].at + nodes[nodes.length - 1].nodeValue.length));
        if (all.slice(part.from, part.to).indexOf(BLOCK) !== -1 && !standAlone(nodes) && !(isWhole && areBeside(nodes))) {
            return;
        }
        over.forEach(function(place, i) {
            var text = marked.get(place.node) || place.node.nodeValue;
            var from = Math.max(part.from - place.at, 0);
            var to = Math.min(part.to - place.at, text.length);
            if (to > from) {
                marked.set(place.node, markFound(text, [{ kind: part.kind, from: from, to: to, goesOn: i > 0 }]));
            }
        });
    });
    return marked;
}

export { BLOCK, hasLabel, labelFound, markAlone, hideSensitive, hideInPath, markTexts };
