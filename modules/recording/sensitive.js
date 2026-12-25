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
var FOUND_PARTS_ALL = /[\uFDD0-\uFDDF]+/;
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
    // 8 (912) 345-67-89
    "8" + PHONE_GAP + "?\\(?\\d{3}\\)?" + PHONE_GAP + "?\\d{3}" + PHONE_GAP + "\\d{2}" + PHONE_GAP + "\\d{2}",
    // (555) 123-4567, 555 123 45 67, 1-555-123-4567
    "(?:1" + PHONE_GAP + ")?(?:\\([2-9]\\d{2}\\)" + PHONE_GAP + "?|[2-9]\\d{2}" + PHONE_GAP + ")\\d{3}" + PHONE_GAP + "\\d{2}" + PHONE_GAP + "?\\d{2}",
    // 05321234567
    "0[1-9]\\d{8,9}",
    // 0171 2345678, 01632 960001
    "0[1-9]\\d{1,4}" + PHONE_GAP + "\\d{5,8}",
    // (11) 98765-4321
    "\\(\\d{2}\\)" + PHONE_GAP + "?\\d{4,5}" + PHONE_GAP + "\\d{4}",
    // 98765 43210
    "[6-9]\\d{4}" + PHONE_GAP + "\\d{5}",
    // 138 0013 8000
    "1[3-9]\\d" + PHONE_GAP + "\\d{4}" + PHONE_GAP + "\\d{4}",
    // 612 34 56 78
    "[67]\\d{2}(?:" + PHONE_GAP + "\\d{2}){3}"
].map(function(form) {
    return new RegExp(form + ENDS, "gu");
});
// one that is still being typed, at the end of its text or before the marks for what is missing ("4111 1111 1••• ••••")
var REST_TO_TYPE = "(?=[\\s\u2022\u25cf\u00b7*_#xX\\-]*$)";
var TYPED_CARD = new RegExp("(?:\\d{4}(?:[ \\-]\\d{4}){1,2}[ \\-]\\d{1,4}|3[47]\\d{2}[ \\-]\\d{6}(?:[ \\-]\\d{1,4})?)" + REST_TO_TYPE);
var TYPED_IBAN = new RegExp("[A-Z]{2}\\d{2}(?: [A-Z\\d]{4})+(?: [A-Z\\d]{1,3})?" + REST_TO_TYPE);
var TYPED_EMAIL = /[\p{L}\p{N}._%+*'\-]{0,63}[\p{L}\p{N}_*+\-]@(?:\p{L}[\p{L}\p{N}.\-]{0,63})?$/u;
// (the first digits of a card number name its bank, no person)
var LEAST_TYPED_DIGITS = 9;
var LONGEST_TYPED = 80;
// how long an IBAN is, by its country
var IBAN_LENGTHS = {};
("AD24AE23AL28AT20AZ28BA20BE16BG22BH22BR29BY28CH21CR22CY28CZ24DE22DK18DO28EE20EG29ES24FI18FO18FR27GB22GE22GI23GL18GR27GT28HR21HU28IE22IL23IQ23IS26IT27JO30KW30KZ20LB28LC32"
    + "LI21LT20LU20LV21LY25MC27MD24ME22MK19MR27MT31MU30NL18NO15PK24PL28PS29PT25QA29RO24RS22SA24SC31SE24SI19SK24SM27ST25SV28TN24TR26UA29VA22VG24XK20").replace(/([A-Z]{2})(\d\d)/g, function(_all, country, length) {
    IBAN_LENGTHS[country] = Number(length);
});
// characters that show nothing, and the zeros of other scripts' digits
var UNSEEN = "\\u00ad\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff";
var ZEROS = [0x0660, 0x06F0, 0x0966, 0x09E6, 0x0E50, 0xFF10];
var NOT_PLAIN = new RegExp("[" + UNSEEN + "\\u0660-\\u0669\\u06f0-\\u06f9\\u0966-\\u096f\\u09e6-\\u09ef\\u0e50-\\u0e59\\uff01-\\uff5e]|[" + SPACES + "]{2}");
var IS_UNSEEN = new RegExp("[" + UNSEEN + "]");
var IS_SPACE = new RegExp("[" + SPACES + "]");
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
                // (what comes after it can check too)
                last = j;
                break;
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
 * A text as it reads: no characters that show nothing, one space for several, and digits and signs of other scripts
 * and widths as the usual ones.
 * @param {string} text - text
 * @returns {Object} {text, at: where in the text each of its characters is, null when nothing changed}
 */
function asRead(text) {
    if (!NOT_PLAIN.test(text)) {
        return { text: text, at: null };
    }
    var out = [];
    var at = [];
    for (var i = 0; i < text.length; i++) {
        var c = text[i];
        var code = text.charCodeAt(i);
        if (code > 0x7F || c === " ") {
            if (IS_UNSEEN.test(c) || (IS_SPACE.test(c) && out.length && IS_SPACE.test(out[out.length - 1]))) {
                continue;
            }
            for (var z = 0; z < ZEROS.length; z++) {
                if (code >= ZEROS[z] && code <= ZEROS[z] + 9) {
                    c = String(code - ZEROS[z]);
                }
            }
            c = code >= 0xFF01 && code <= 0xFF5E ? String.fromCharCode(code - 0xFEE0) : c;
        }
        out.push(c);
        at.push(i);
    }
    return { text: out.join(""), at: at };
}

/**
 * What of a text to hide.
 * @param {string} text - text
 * @returns {Array} [{kind, from, to}] in order, none over another
 */
function findSensitive(text) {
    var read = asRead(text);
    var found = findIn(read.text);
    return !read.at ? found : found.map(function(part) {
        return { kind: part.kind, from: read.at[part.from], to: read.at[part.to - 1] + 1 };
    });
}

/**
 * The start of a card number, an IBAN or an email that is still being typed.
 * @param {string} text - from asRead
 * @returns {Object|null} {kind, from, to}
 */
function findTyped(text) {
    var start = Math.max(text.length - LONGEST_TYPED, 0);
    var end = text.slice(start);
    var found = null;
    [["card", TYPED_CARD], ["iban", TYPED_IBAN], ["email", TYPED_EMAIL]].some(function(one) {
        var match = one[1].exec(end);
        if (!match) {
            return false;
        }
        var digits = match[0].replace(/\D/g, "").length;
        var before = text.slice(0, start + match.index);
        var isOne = one[0] === "card" ? digits >= LEAST_TYPED_DIGITS && digits < 16 && CARD_START.test(match[0]) && !IN_WORD.test(before) && !/\d[ \-]$/.test(before)
            : one[0] === "iban" ? match[0].replace(/ /g, "").length < (IBAN_LENGTHS[match[0].slice(0, 2)] || 0) && !IN_WORD.test(before)
                : !IN_WORD.test(before);
        if (isOne) {
            found = { kind: one[0], from: start + match.index, to: start + match.index + match[0].length };
        }
        return isOne;
    });
    return found;
}

/**
 * As findSensitive, in a text from asRead.
 * @param {string} text - text
 * @returns {Array} [{kind, from, to}]
 */
function findIn(text) {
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
    var typed = findTyped(text);
    if (typed) {
        add(typed.kind, typed.from, typed.to);
    }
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

// what of a typed value says the same however it is written: letters, digits and the signs of an email
var NOT_TYPED = /[^\p{L}\p{N}@._+]/gu;
var LEAST_TYPED = 3;

/**
 * What a field holds, when it is or can become something sensitive: the page often shows it a second time, on a drawing
 * of a card or in "We will write to ...", also while it is typed.
 * @param {string} value - what is typed
 * @param {string} hint - the field's type and autocomplete
 * @returns {Object|null} {kind, text: the value without what is between its parts}
 */
function readTyped(value, hint) {
    var text = asRead(value.slice(0, LONGEST_TYPED)).text.replace(NOT_TYPED, "").toLowerCase();
    var digits = text.replace(/\D/g, "").length;
    var isNumber = !/[^\d+]/.test(text);
    var kind = /email/i.test(hint) || text.indexOf("@") > 0 ? "email"
        : /cc-number/i.test(hint) ? "card"
            : /\btel/i.test(hint) ? "phone"
                : digits >= LEAST_TYPED_DIGITS && isNumber ? (CARD_START.test(text) ? "card" : "phone")
                    : digits >= LEAST_TYPED_DIGITS && IBAN_LENGTHS[text.slice(0, 2).toUpperCase()] && /^..\d\d/.test(text) ? "iban" : null;
    // (the first few characters say nothing yet, and are in many texts)
    return kind && text.length >= (kind === "email" ? LEAST_TYPED : LEAST_TYPED_DIGITS) ? { kind: kind, text: text } : null;
}

/**
 * @param {string} text - a text of the page, as markFound leaves it
 * @param {Array} typed - from readTyped
 * @returns {string} as long, with what is a copy of what was typed marked too: whole, or as one of its parts ("1111")
 */
function markTyped(text, typed) {
    var read = asRead(text);
    var plain = "";
    var at = [];
    for (var i = 0; i < read.text.length; i++) {
        if (/[\p{L}\p{N}@._+]/u.test(read.text[i])) {
            plain += read.text[i].toLowerCase();
            at.push(read.at ? read.at[i] : i);
        }
    }
    if (plain.length < LEAST_TYPED || plain.length !== at.length) {
        return text;
    }
    var found = [];
    typed.forEach(function(one) {
        if (/^\d{4,}$/.test(plain) && one.kind !== "email" && one.text.indexOf(plain) !== -1) {
            found.push({ kind: one.kind, from: at[0], to: at[at.length - 1] + 1 });
            return;
        }
        for (var from = plain.indexOf(one.text); from !== -1; from = plain.indexOf(one.text, from + one.text.length)) {
            var start = at[from];
            var end = at[from + one.text.length - 1] + 1;
            // (not a part of another word)
            if (!IN_WORD.test(text.slice(0, start)) && !/^[\p{L}\p{N}]/u.test(text.slice(end))) {
                found.push({ kind: one.kind, from: start, to: end });
            }
        }
    });
    var last = 0;
    return !found.length ? text : markFound(text, found.sort(function(a, b) {
        return a.from - b.from;
    }).filter(function(part) {
        var isFree = part.from >= last;
        last = isFree ? part.to : last;
        return isFree;
    }));
}

/**
 * @param {string} text - from markFound
 * @returns {Array} what is left of it between the parts found
 */
function besideFound(text) {
    return text.split(FOUND_PARTS_ALL);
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

export { BLOCK, besideFound, hasLabel, labelFound, markTyped, readTyped, markAlone, hideSensitive, hideInPath, markTexts };
