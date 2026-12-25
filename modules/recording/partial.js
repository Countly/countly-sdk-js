// Shows the start or the end of the page's texts and hides the rest, for the projects that ask for it
// (rec_mask "partial", rec_part "start" or "end").
import { BLOCK, labelFound, markAlone } from "./sensitive.js";

/** At most a third of a text shows, and never more than this many characters of it. */
var MOST_SHOWN = 10;
/** A text with fewer characters than this is a name or a number more often than not: none of it shows. */
var LEAST_LENGTH = 6;
// what findSensitive found is recorded as its kind, so its characters stay as markFound left them
var FOUND = /[﷐-﷟]/;

/**
 * @param {string} text - text, as markFound leaves it
 * @param {boolean} fromEnd - its end shows, not its start
 * @returns {string} as long, with "*" for what is hidden: digits, and all but a few characters at one side
 */
function partOf(text, fromEnd) {
    return partOfAll([text], fromEnd)[0];
}

/**
 * The same for the parts of one text: "Welcome <b>Jane</b>" is one, so that a name in it is not the start of its own.
 * @param {Array} texts - the text of each part
 * @param {boolean} fromEnd - as partOf's
 * @returns {Array} each part as it is recorded, as long as it was
 */
function partOfAll(texts, fromEnd) {
    var parts = texts.map(function(text) {
        return Array.from(text);
    });
    var length = parts.reduce(function(sum, chars) {
        return sum + chars.filter(function(c) {
            return /\S/.test(c);
        }).length;
    }, 0);
    var left = length < LEAST_LENGTH ? 0 : Math.min(MOST_SHOWN, Math.floor(length / 3));
    if (fromEnd) {
        // everything but the last ones is hidden
        left = length - left;
    }
    return parts.map(function(chars) {
        return chars.map(function(c) {
            if (/\s/.test(c)) {
                return c;
            }
            var isFirst = left > 0;
            left--;
            return FOUND.test(c) || (isFirst !== fromEnd && !/\p{N}/u.test(c)) ? c : new Array(c.length + 1).join("*");
        }).join("");
    });
}

/**
 * @param {string} text - a text that is on its own
 * @param {boolean} fromEnd - as partOf's
 * @returns {string} the text as an event may carry it
 */
function partOfText(text, fromEnd) {
    return labelFound(partOf(markAlone(text), fromEnd));
}

/**
 * @param {Array} pieces - the page's text nodes in order, and BLOCK where a text ends
 * @param {Map} marked - text node -> its text with what is sensitive in it marked (markTexts)
 * @param {boolean} fromEnd - as partOf's
 * @returns {Object} {get(text node)}: its text as it is recorded, on its own when it is none of the pieces
 */
function partTexts(pieces, marked, fromEnd) {
    var shown = new Map();
    var nodes = [];
    var end = function() {
        var texts = partOfAll(nodes.map(function(node) {
            return marked.get(node) || node.nodeValue;
        }), fromEnd);
        nodes.forEach(function(node, i) {
            shown.set(node, texts[i]);
        });
        nodes = [];
    };
    pieces.forEach(function(piece) {
        if (piece === BLOCK) {
            end();
        }
        else {
            nodes.push(piece);
        }
    });
    end();
    return {
        get: function(node) {
            return shown.has(node) ? shown.get(node) : partOf(markAlone(node.nodeValue), fromEnd);
        }
    };
}

export { partOf, partOfText, partTexts };
