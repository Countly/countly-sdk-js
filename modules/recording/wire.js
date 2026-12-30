// cly-wire/1 recorder: draws the page as a scene of boxes, colours and (masked) text,
// not as a copy of its DOM. Based on the Echo experiment's scene model: every frame is
// a diff of the visible scene against the previous one; a keyframe is the full scene.
//
// Chunk data (one per chunk, see packChunk):
//   { ordered: 1, styles: [style...], frames: [[t, full, docW, docH, upserts, removes]] }
//   upsert = [id, parent, kind, x, y, w, h, style, text, flags, after]
//     after: only in a diff, for a node that is new or whose place in the paint order changed: the
//            id of the node it is painted right after (0: it is painted first)
//     kind:  0 surface, 1 text, 2 button, 3 field, 4 image, 5 media, 6 blocked, 7 frame
//     x, y:  page coordinates (fixed elements: viewport coordinates, flag 1)
//     style: index into styles: [background, color, border, radius, fontSize, fontWeight, fontFamily, textAlign, opacity, shadow, lineHeight, decoration, direction, sides, padding, turn, backdrop, cut, blur, tilt]
//            (the fields from lineHeight on were added later, and the last eight are left out when
//            they say nothing: a player reads ten to twenty fields)
//            background: a CSS background, a colour or gradients over one; never an address
//            border: the top one; sides: all four, "top;right;bottom;left", when they are not the same
//            decoration: "italic", "underline", "line-through", space separated, or ""
//            direction: "rtl", or "" for left to right; padding: a field's, "left right" in pixels
//            turn: "90" for a text that runs downwards, "-90" for one that runs upwards
//            radius: one for all corners, or "top-left top-right bottom-right bottom-left"
//            backdrop: what a see-through box does to what is behind it, e.g. "blur(16px)"
//            padding: a field's, "left right" or, when its text is not in the middle, "left right top bottom"
//            shadow: with the ring drawn around the box (an outline), as a shadow without a blur
//            cut: where the page cuts the box's shadow or its text, "top right bottom left" in pixels from
//            the box's own sides, negative outside it
//            blur: how far the box itself is blurred, e.g. "blur(40px)" (a glow behind the page)
//            tilt: how far the box is turned around its middle, in degrees, when not by a right angle, e.g. "-4";
//            x, y, w and h are then the box before it is turned
//     text:  visible text, masked on the device when the privacy rules say so (null when none)
//     An element whose own text does not start at its box's corner (padding, a child block on the
//     first line, centred text) gets that text as a text node (kind 1) of its own, child of the
//     element, placed on the text's line boxes; the element then carries no text.
//     An element whose own text runs over several lines, or around child elements (a paragraph
//     with links in it), gets one text node per line of each piece of its text, each where the
//     page drew it: a replay cannot lay such a text out again, as it has neither the page's font
//     nor what the text flowed around.
//     Text and boxes a stylesheet adds to an element (::before, ::after), and a list item's marker,
//     are nodes of their own. A web component is drawn from its own markup (an open shadow root).
//     A box an ancestor cuts is recorded as the part that shows, without a border where it is cut.
//     flags: 1 fixed, 2 text masked, 4 field (value never recorded), 8 checked,
//            16 text cut at the end of its box, 64 cut with an ellipsis,
//            128 a video (another node of kind 5 is a canvas or a sound),
//            256 a picture fills the box, under its contents; as with every picture, only that it is there,
//            2048 the box stands for a whole screen the project does not record,
//            4096 what was sensitive in the text is there as its kind, as "[email]",
//            8192 only the start or the end of the text shows, "*" stands for each other character,
//            512 a drawing (an svg, or a picture the pointer goes through): what is behind it shows where
//            nothing is drawn,
//            1024 a picture in its own size is somewhere in a large box, once or repeated: how much of it, the page
//            does not say; the text on it may need it
//     Sizes in a style are as drawn: in a part of the page that is scaled or zoomed, so are they.
//     A frame's nodes are in paint order, as CSS defines it: a stacking context's own box, what is
//     placed behind its contents, its flow in the order of its markup, then what is placed over them, by
//     z-index. A node of a layer is a child of its context's node. "ordered" says so: older recordings
//     have fixed nodes anywhere, and a player draws those over the page.
// The format's renderer is in the Countly dashboard (session-replays plugin).

import { CHANGE_MS, HIDES, hiddenOfText } from "./screens.js";
import { partOf, partTexts } from "./partial.js";
import { BLOCK, besideFound, hasLabel, labelFound, markAlone, markTexts, markTyped, readTyped } from "./sensitive.js";
import * as zoneFree from "./zone-free.js";
import { guard } from "./guard.js";
import { isTypedEditor, isEditorGutter } from "./code-editors.js";
import { isHiding, isMasked as isMaskedByPage } from "./hidden-places.js";

var VERSION = "0.1.0";
// a page of text is a node per line: a long article in the band is over a thousand of them
var MAX_NODES = 3000;
// a whole paragraph: a replay that cut text at a few hundred characters ended answers and posts mid-word
var MAX_TEXT = 2000;
// How far beyond the viewport the scene reaches, in viewports: enough to scroll without gaps.
var BAND = 1.5;

var KIND = { SURFACE: 0, TEXT: 1, BUTTON: 2, FIELD: 3, IMAGE: 4, MEDIA: 5, BLOCKED: 6, FRAME: 7 };
var FLAG = { FIXED: 1, MASKED: 2, FIELD: 4, CHECKED: 8, CLIP: 16, ELLIPSIS: 64, VIDEO: 128, PICTURE: 256, DRAWING: 512, TEXTURE: 1024, HIDDEN_SCREEN: 2048, SENSITIVE: 4096, PART: 8192 };
// the flags that say how much of a text is hidden
var HIDDEN_TEXT = FLAG.MASKED | FLAG.PART;
// the flags that say how a node looks
var LOOKS = FLAG.CHECKED | FLAG.PICTURE | FLAG.DRAWING | FLAG.TEXTURE;

// where a node's opacity and what cuts its text are in its style
var OPACITY = 8;
var TEXT_CUT = 17;
// a hidden box up to this size that grows, shrinks or moves this little is one that is pressed
var PRESSED_SIZE = 200;
var PRESSED_SCALE = 0.25;
var PRESSED_SHIFT = 4;

// the words on a clicked element have at most this many characters
var MOST_WORDS = 64;

// a code that is typed has this many characters
var LEAST_CODE = 4;
var LONGEST_CODE = 12;
// a shorter value is in many texts
var LEAST_COPY = 3;

// an animation longer than this is part of the page (a slideshow), not something opening
var LONGEST_ANIMATION = 3000;
// how many times a change is looked at again for its animations: a page can start a new one each time one ends
var MOST_LOOKS = 2;
// how often the address is looked at while the project hides screens, in ms
var LOOK_INTERVAL = 250;
// how far a text can sit from its box's corner, in pixels, and still be drawn at it
var TEXT_OFFSET = 1.5;
// how text in a code editor is masked: its line numbers are left as they are
var IN_EDITOR = "editor";
var WATCH = { childList: true, subtree: true, attributes: true, characterData: true };

var TRANSPARENT = /^(transparent|rgba\(0, 0, 0, 0\))$/;

/**
 * @param {string} text - text to mask
 * @returns {string} same length, letters and digits replaced
 */
function maskText(text) {
    return text.replace(/[^\s]/g, "*");
}

var SECRET_TEXT = "********";

// fields once seen as secret: a "show password" button makes one an ordinary text field
var secrets = new WeakSet();

/**
 * @param {Object} el - a form field
 * @returns {boolean} true for a password or a code, whose length must not show either, also while the page shows it
 */
function isSecretField(el) {
    if (el.type === "password" || /(^|\s)(one-time-code|new-password|current-password)(\s|$)/.test(String(el.autocomplete || ""))) {
        secrets.add(el);
    }
    return secrets.has(el);
}

/**
 * @param {Object} el - a form field with a value
 * @returns {string} placeholders for what was typed: as many as its length, always the same number for a secret
 */
function maskedValue(el) {
    return isSecretField(el) ? SECRET_TEXT : maskText(String(el.value).slice(0, MAX_TEXT));
}

/**
 * @param {Object} node - a text node
 * @param {Map|null} marked - the texts with something sensitive in them (markTexts), when that is hidden
 * @returns {string} its text, as long as the page's
 */
function valueOf(node, marked) {
    return (marked && marked.get(node)) || node.nodeValue;
}

// elements that a text goes on through: what is around any other is a text of its own
var IN_TEXT = /^(A|ABBR|B|BDI|BDO|BIG|CITE|CODE|DATA|DEL|EM|FONT|I|INS|KBD|LABEL|MARK|NOBR|Q|S|SAMP|SLOT|SMALL|SPAN|STRONG|SUB|SUP|TIME|TSPAN|TT|U|VAR|WBR|.*-.*)$/i;
var NO_TEXT = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|SELECT|TEXTAREA|IFRAME)$/;

/**
 * @param {Element} el - an element
 * @returns {boolean|null} whether a text goes on through it as the page draws it, null when it is not drawn
 */
function goesOnAsDrawn(el) {
    var display = window.getComputedStyle(el).display;
    return display === "none" ? null : /^(inline|contents|ruby)/.test(display);
}

/**
 * @param {Function} [goesOnThrough] - whether a text goes on through an element, null for one to leave out; else its tag says so
 * @returns {Array} the page's text nodes in order, and BLOCK where an element starts or ends that a text does not go on through
 */
function pageTexts(goesOnThrough) {
    var pieces = [];
    var read = function(node) {
        if (node.nodeType === 3) {
            pieces.push(node);
        }
        if (node.nodeType !== 1 || NO_TEXT.test(node.tagName)) {
            return;
        }
        var goesOn = goesOnThrough ? goesOnThrough(node) : IN_TEXT.test(node.tagName);
        if (goesOn === null) {
            return;
        }
        if (!goesOn) {
            pieces.push(BLOCK);
        }
        Array.prototype.forEach.call(drawnChildren(node), read);
        if (!goesOn) {
            pieces.push(BLOCK);
        }
    };
    read(document.documentElement);
    return pieces;
}

// how far apart the parts of one number are at most, in heights of their text
var MOST_GAP = 2.5;

/**
 * @param {Array} nodes - text nodes
 * @returns {boolean} true when they are drawn in one row, close together, and are not the cells of a table
 */
function areBeside(nodes) {
    var range = document.createRange();
    var before = null;
    return nodes.every(function(node) {
        // (white space between them)
        if (!/\S/.test(node.nodeValue)) {
            return true;
        }
        selectText(node, range);
        var box = range.getBoundingClientRect();
        var high = before ? Math.max(box.height, before.height) : 0;
        var beside = !before || (Math.abs(box.top + box.bottom - before.top - before.bottom) <= high
            && Math.max(box.left - before.right, before.left - box.right) <= high * MOST_GAP);
        before = box;
        return beside && !(node.parentElement && node.parentElement.closest("td,th,[role=cell],[role=gridcell]"));
    });
}

/**
 * An element's children as the page draws them: a web component's own (its open shadow root), and
 * in a slot what the page put there.
 * @param {Element} el - element
 * @returns {Object} a list of nodes
 */
function drawnChildren(el) {
    if (el.shadowRoot) {
        return el.shadowRoot.childNodes;
    }
    if (el.tagName === "SLOT" && typeof el.assignedNodes === "function") {
        var assigned = el.assignedNodes();
        if (assigned.length) {
            return assigned;
        }
    }
    return el.childNodes;
}

/**
 * The range of a text node's text, without the white space around it, which its box may or may not hold.
 * @param {Object} node - a text node with some text
 * @param {Object} range - the range to set
 */
function selectText(node, range) {
    range.setStart(node, node.nodeValue.search(/\S/));
    range.setEnd(node, node.nodeValue.replace(/\s+$/, "").length);
}

/**
 * The element's own text: its direct text nodes, collapsed.
 * @param {Element} el - element
 * @param {Map|null} [marked] - as valueOf's
 * @returns {string} text, or ""
 */
function ownText(el, marked) {
    var text = "";
    var nodes = drawnChildren(el);
    for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].nodeType === 3) {
            text += valueOf(nodes[i], marked);
        }
    }
    return collapsed(text).slice(0, MAX_TEXT);
}

/**
 * A text with its white space as a browser draws it: runs of it are one space, but a no-break space is kept.
 * @param {string} text - the text
 * @returns {string} the text, "" when there is nothing but white space
 */
function collapsed(text) {
    return /\S/.test(text) ? text.replace(/[ \t\r\n\f]+/g, " ").replace(/^ | $/g, "") : "";
}

/**
 * Where an element's own text sits: the line boxes of its direct text nodes, in viewport
 * coordinates, clipped to the element when it clips its content. A text node's client rects
 * are its glyph boxes; a line box is taller by the line height's leading, half above, half below.
 * @param {Element} el - element
 * @param {DOMRect} rect - the element's box
 * @param {CSSStyleDeclaration} style - its computed style
 * @param {Range} range - a range to measure with
 * @param {number} ratio - how much bigger the element is drawn than its style says
 * @returns {Object|null} {left, top, right, bottom, cut}, or null when the text has no box;
 *   cut: the text runs on past the end of the box, where the element cuts it
 */
function textBox(el, rect, style, range, ratio) {
    var left = Infinity;
    var top = Infinity;
    var right = -Infinity;
    var bottom = -Infinity;
    var firstHeight = 0;
    var lastHeight = 0;
    var nodes = drawnChildren(el);
    for (var c = 0; c < nodes.length; c++) {
        if (nodes[c].nodeType !== 3 || !/\S/.test(nodes[c].nodeValue)) {
            continue;
        }
        selectText(nodes[c], range);
        var rects = range.getClientRects();
        for (var i = 0; i < rects.length; i++) {
            var r = rects[i];
            if (!r.width || !r.height) {
                continue;
            }
            if (r.top < top) {
                top = r.top;
                firstHeight = r.height;
            }
            if (r.bottom > bottom) {
                bottom = r.bottom;
                lastHeight = r.height;
            }
            left = Math.min(left, r.left);
            right = Math.max(right, r.right);
        }
    }
    if (left === Infinity) {
        return null;
    }
    var lineHeight = parseFloat(style.lineHeight) * ratio;
    if (lineHeight > 0) {
        top -= Math.max(0, (lineHeight - firstHeight) / 2);
        bottom += Math.max(0, (lineHeight - lastHeight) / 2);
    }
    var cut = false;
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
        cut = isCut(left, right, rect.left, rect.right, style.direction);
        left = Math.max(left, rect.left);
        top = Math.max(top, rect.top);
        right = Math.min(right, rect.right);
        bottom = Math.min(bottom, rect.bottom);
        if (right <= left || bottom <= top) {
            return null;
        }
    }
    return { left: left, top: top, right: right, bottom: bottom, cut: cut };
}

/**
 * @param {number} left - a text's left edge
 * @param {number} right - its right edge
 * @param {number} from - the left edge of the box that cuts it
 * @param {number} to - the right edge of that box
 * @param {string} direction - the text's direction
 * @returns {boolean} true when the text starts inside the box and runs on past its end
 */
function isCut(left, right, from, to, direction) {
    return direction === "rtl" ? left < from - 1 && right <= to + 1 : right > to + 1 && left >= from - 1;
}

/**
 * @param {Object} style - computed style
 * @returns {boolean} true when any side has a border
 */
function hasBorder(style) {
    return style.borderTopWidth !== "0px" || style.borderBottomWidth !== "0px" || style.borderLeftWidth !== "0px" || style.borderRightWidth !== "0px";
}

/**
 * The four borders, when they are not the same: the style's border says the top one only.
 * @param {Object} style - computed style
 * @param {Object} [cut] - the sides an ancestor cuts away (cutOf)
 * @returns {string} "top;right;bottom;left", a side without a border empty, or "" when all are the same
 */
function sidesOf(style, cut) {
    if (!hasBorder(style)) {
        return "";
    }
    var sides = ["Top", "Right", "Bottom", "Left"].map(function(side) {
        var width = style["border" + side + "Width"];
        var line = style["border" + side + "Style"];
        return cut && cut[side] || !width || width === "0px" || line === "none" || line === "hidden" ? "" : width + " " + line + " " + style["border" + side + "Color"];
    });
    return sides[1] === sides[0] && sides[2] === sides[0] && sides[3] === sides[0] ? "" : sides.join(";");
}

/**
 * The sides of a box that lie outside the box an ancestor cuts its contents to.
 * @param {Object} rect - the box
 * @param {Object|null} clip - the ancestor's box, if any cuts
 * @returns {Object|null} {Top, Right, Bottom, Left} as booleans, or null when the whole box shows
 */
function cutOf(rect, clip) {
    if (!clip) {
        return null;
    }
    var cut = { Top: rect.top < clip.top - 0.5, Right: rect.right > clip.right + 0.5, Bottom: rect.bottom > clip.bottom + 0.5, Left: rect.left < clip.left - 0.5 };
    return cut.Top || cut.Right || cut.Bottom || cut.Left ? cut : null;
}

/**
 * @param {Object} style - computed style
 * @param {Object} [cut] - the sides an ancestor cuts away (cutOf)
 * @returns {string} the radius of all corners, or of each when they are not the same
 */
function radiusOf(style, cut) {
    var corners = [["Top", "Left"], ["Top", "Right"], ["Bottom", "Right"], ["Bottom", "Left"]].map(function(at) {
        // a corner can have two radii: across and down
        return cut && (cut[at[0]] || cut[at[1]]) ? "0px" : String(style["border" + at[0] + at[1] + "Radius"] || "0px").split(" ")[0];
    });
    return corners[1] === corners[0] && corners[2] === corners[0] && corners[3] === corners[0] ? corners[0] : corners.join(" ");
}

/**
 * @param {Object} style - computed style
 * @returns {string} what a see-through box does to what is behind it, or ""
 */
function backdropOf(style) {
    var filter = String(style.backdropFilter || style.webkitBackdropFilter || "none");
    return filter === "none" || filter.length > 120 || /url\(/.test(filter) ? "" : filter;
}

/**
 * The text a stylesheet adds before or after an element's contents.
 * @param {string} content - computed content, e.g. '"[" / ""' (what follows the slash is read out, not drawn)
 * @returns {string} the text, or "" for none, a picture, a counter or an icon font's glyph
 */
function generatedText(content) {
    var strings = /^(?:"(?:[^"\\]|\\.)*"\s*)+(?=\/|$)/.exec(String(content || ""));
    if (!strings) {
        return "";
    }
    var text = strings[0].match(/"(?:[^"\\]|\\.)*"/g).map(function(part) {
        return part.slice(1, -1).replace(/\\(.)/g, "$1");
    }).join("").replace(/\s+/g, " ").slice(0, MAX_TEXT);
    return /\S/.test(text) && !/[\uE000-\uF8FF]/.test(text) ? text : "";
}

var BULLETS = { disc: "\u2022", circle: "\u25e6", square: "\u25aa", "disclosure-closed": "\u25b8", "disclosure-open": "\u25be" };

/**
 * The marker a list item is drawn with.
 * @param {string} type - computed list-style-type
 * @param {number} number - the item's number in its list
 * @returns {string} e.g. "\u2022" or "3.", or "" for none and for a kind not known here
 */
function markerOf(type, number) {
    if (BULLETS[type]) {
        return BULLETS[type];
    }
    if (type === "decimal") {
        return number + ".";
    }
    if (/^(lower|upper)-(alpha|latin)$/.test(type) && number > 0) {
        var letters = "";
        for (var n = number; n > 0; n = Math.floor((n - 1) / 26)) {
            letters = String.fromCharCode(97 + (n - 1) % 26) + letters;
        }
        return (type.charAt(0) === "u" ? letters.toUpperCase() : letters) + ".";
    }
    return generatedText(type).trim();
}

/**
 * @param {Element} item - a list item
 * @returns {number} its number in its list
 */
function numberOf(item) {
    var step = 0;
    for (var el = item; el; el = el.previousElementSibling) {
        if (el.tagName === "LI") {
            if (el.hasAttribute("value")) {
                return el.value + step;
            }
            step++;
        }
    }
    var list = item.parentElement;
    return (list && list.tagName === "OL" ? list.start : 1) + step - 1;
}

/**
 * @param {string} text - a text drawn where a field is
 * @param {string} value - what the field holds
 * @returns {boolean} true when one is a part of the other, however the page spaces or punctuates it
 */
function isCopyOf(text, value) {
    var plain = function(t) {
        return t.replace(/[\s!-/:-@[-`{-~]/g, "").toLowerCase();
    };
    var b = plain(value);
    // (what was found to be sensitive in it is marked: the rest says whether it is one)
    var parts = besideFound(text);
    if (parts.length > 1) {
        return parts.every(function(part) {
            return b.indexOf(plain(part)) !== -1;
        });
    }
    var a = plain(text);
    return a && b ? b.indexOf(a) !== -1 || a.indexOf(b) !== -1 : value.indexOf(text) !== -1;
}

/**
 * @param {Element} el - element
 * @returns {boolean} true when it is a field for text
 */
function isTypedField(el) {
    return el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !/^(checkbox|radio|button|submit|reset|file|range|color|image|hidden)$/i.test(el.type));
}

// where the script of a page writes what was chosen in a list it draws itself
var CHOSEN = /(^|[\s_-])(single|multi)-?value/i;
// a text blurred this far is one the page keeps from view
var UNREADABLE_BLUR = 3;

/**
 * Whether what an element says was chosen or typed by the visitor, or the page keeps it from view.
 * @param {Element} el - element
 * @param {Object} style - its computed style
 * @returns {boolean} true when its text is as private as a field's
 */
function isPrivateText(el, style) {
    var role = el.getAttribute("role");
    return ((role === "combobox" || el.getAttribute("aria-haspopup") === "listbox") && !el.querySelector("input,textarea,[contenteditable]"))
        || role === "textbox" || role === "searchbox"
        || CHOSEN.test(el.getAttribute("class") || "")
        || /^(disc|circle|square)$/.test(String(style.webkitTextSecurity || ""))
        || blurOf(style) >= UNREADABLE_BLUR;
}

/**
 * Whether a field holds typed text it does not show itself: the page draws a copy of it in the same
 * place (a coloured search query), and that copy is as private as the field.
 * @param {Element} el - element
 * @param {Object} style - its computed style
 * @returns {boolean} true when it does
 */
function isMirrored(el, style) {
    if (!isTypedField(el) || !el.value || el.readOnly || el.getAttribute("aria-readonly") === "true") {
        return false;
    }
    var clear = /^(transparent|rgba\(.*, 0\))$/;
    return style.opacity === "0" || clear.test(style.color) || clear.test(String(style.webkitTextFillColor || ""));
}

/**
 * A style as its fields, without the last ones that say nothing.
 * @param {Array} fields - the fields every style has
 * @param {Array} more - direction, sides, padding, turn, backdrop, cut, blur, tilt
 * @returns {Array} the style
 */
function styleOf(fields, more) {
    var out = fields.concat(more);
    while (out.length > fields.length && !out[out.length - 1]) {
        out.pop();
    }
    return out;
}

/**
 * Is the box of a node the one it had, as it is drawn while it is pressed?
 * @param {Array} was - the node as it was recorded last
 * @param {Array} node - as it is now
 * @returns {boolean} true when its box can stay as it was
 */
function isPressedBox(was, node) {
    return [0, 1].every(function(axis) {
        var size = was[5 + axis];
        return Math.max(size, node[5 + axis]) <= PRESSED_SIZE && Math.abs(node[5 + axis] - size) <= size * PRESSED_SCALE &&
            Math.abs(node[3 + axis] + node[5 + axis] / 2 - was[3 + axis] - size / 2) <= PRESSED_SHIFT;
    });
}

/**
 * @param {Array} node - a node
 * @returns {boolean} true when it is as small as a key, or as a row of a list, at least across or down
 */
function isSmall(node) {
    return Math.min(node[5], node[6]) <= PRESSED_SIZE;
}

/**
 * @param {Array} a - a node
 * @param {Array} b - another one
 * @returns {boolean} true when they lie over each other, by half of the smaller one or more
 */
function areOver(a, b) {
    var across = Math.min(a[3] + a[5], b[3] + b[5]) - Math.max(a[3], b[3]);
    var down = Math.min(a[4] + a[6], b[4] + b[6]) - Math.max(a[4], b[4]);
    return across > 0 && down > 0 && across * down * 2 >= Math.min(a[5] * a[6], b[5] * b[6]);
}

/**
 * A node with the look it had.
 * @param {Array} node - as it is now
 * @param {Array} was - as it was recorded last
 * @returns {Array} the node to record
 */
function withLookOf(node, was) {
    if ((node[2] === KIND.BLOCKED) !== (was[2] === KIND.BLOCKED) || (node[8] === null) !== (was[8] === null)) {
        return node;
    }
    var held = node.slice();
    var look = was[7].slice();
    while (look.length <= TEXT_CUT) {
        look.push("");
    }
    // (one first seen while it faded in is shown in full once it is)
    look[OPACITY] = Number(node[7][OPACITY]) > Number(look[OPACITY]) ? node[7][OPACITY] : look[OPACITY];
    look[TEXT_CUT] = node[7][TEXT_CUT] || "";
    held[2] = was[2];
    held[7] = styleOf(look.slice(0, 12), look.slice(12));
    held[9] = node[9] & ~LOOKS | was[9] & LOOKS;
    if (node[8] === was[8] && isPressedBox(was, node)) {
        [3, 4, 5, 6].forEach(function(at) {
            held[at] = was[at];
        });
    }
    return held;
}

/**
 * Keeps the look of what the page hides as it was first recorded: a key that looks pressed tells what is
 * entered. Its texts, and where it is, still follow the page.
 * @param {Map} scene - id -> node, changed in place
 * @param {Set} hidden - the ids of the nodes that are masked or blocked; one drawn again gets the id it had
 * @param {Map} previous - the scene recorded last
 * @param {Set} [hiddenBefore] - the ids of those that were hidden in it
 */
function holdLooks(scene, hidden, previous, hiddenBefore) {
    var stayed = [];
    var fresh = [];
    hidden.forEach(function(id) {
        var node = scene.get(id);
        if (node && previous.has(id)) {
            stayed.push(id);
            scene.set(id, withLookOf(node, previous.get(id)));
        }
        else if (node) {
            fresh.push(id);
        }
    });
    if (!stayed.length || !fresh.length) {
        return;
    }
    // an element made again for its other look, in the place of the one that is gone. (Many are another screen)
    var gone = fresh.length > stayed.length ? [] : Array.from(hiddenBefore || []).filter(function(id) {
        return previous.has(id) && !scene.has(id);
    });
    var renamed = new Map();
    fresh.forEach(function(id) {
        var node = scene.get(id);
        var at = gone.findIndex(function(old) {
            var was = previous.get(old);
            return (node[8] === null) === (was[8] === null) && isPressedBox(was, node);
        });
        if (at !== -1) {
            renamed.set(id, gone[at]);
            hidden.add(gone[at]);
            stayed.push(gone[at]);
            gone.splice(at, 1);
        }
    });
    // what comes up over something small that was there is how it shows a press: a box, or the key's letter drawn large
    var small = stayed.map(function(id) {
        return previous.get(id);
    }).filter(isSmall);
    var dropped = new Map();
    fresh.forEach(function(id) {
        var node = scene.get(id);
        var isMark = node[8] === null ? node[2] === KIND.SURFACE : node[8].trim().length === 1;
        if (!renamed.has(id) && isMark && isSmall(node) && small.some(function(was) {
            return areOver(node, was);
        })) {
            dropped.set(id, node[1]);
        }
    });
    if (!renamed.size && !dropped.size) {
        return;
    }
    var nodes = Array.from(scene.values());
    scene.clear();
    nodes.forEach(function(node) {
        if (dropped.has(node[0])) {
            return;
        }
        var parent = node[1];
        while (dropped.has(parent)) {
            parent = dropped.get(parent);
        }
        var id = renamed.get(node[0]) || node[0];
        parent = renamed.get(parent) || parent;
        if (id !== node[0] || parent !== node[1]) {
            node = node.slice();
            node[1] = parent;
            node[0] = id;
            node = previous.has(id) && hidden.has(id) ? withLookOf(node, previous.get(id)) : node;
        }
        scene.set(id, node);
    });
}

/**
 * @param {Object} first - a text's first rect
 * @param {Object} next - the one after it
 * @returns {boolean} true when the first is a letter drawn over some lines (::first-letter)
 */
function isLargeLetter(first, next) {
    return first.bottom - first.top > (next.bottom - next.top) * 1.8;
}

/**
 * The lines a text node is drawn on: its client rects, those of one line joined.
 * @param {Array} rects - the text node's client rects, in order
 * @returns {Array} [{left, top, right, bottom}] one per line
 */
function linesOf(rects) {
    var lines = [];
    for (var i = 0; i < rects.length; i++) {
        var r = rects[i];
        if (!r.width || !r.height) {
            continue;
        }
        var last = lines[lines.length - 1];
        var middle = (r.top + r.bottom) / 2;
        // (a large first letter is as high as the lines beside it, which are lines still)
        if (last && middle > last.top && middle < last.bottom && !isLargeLetter(last, r)) {
            last.left = Math.min(last.left, r.left);
            last.right = Math.max(last.right, r.right);
            last.top = Math.min(last.top, r.top);
            last.bottom = Math.max(last.bottom, r.bottom);
        }
        else {
            lines.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        }
    }
    return lines;
}

/**
 * The text of each line of a text node: where the page broke it is found by measuring, as the
 * text itself does not say.
 * @param {Object} node - a text node
 * @param {Array} lines - its lines (linesOf), two or more
 * @param {Object} range - a range to measure with
 * @param {Function} [flat] - lays a rect of the page flat, when the lines are (laidFlat)
 * @param {Map|null} [marked] - as valueOf's
 * @param {Array} [wanted] - [first, last]: the lines to read, of a text of which only some are near the screen
 * @returns {Array} one string per line, as written (not collapsed); none for a line that is not wanted
 */
function splitLines(node, lines, range, flat, marked, wanted) {
    var value = valueOf(node, marked);
    var pieces = [];
    var last = wanted ? wanted[1] : lines.length - 1;
    var hasLargeLetter = lines.length > 1 && isLargeLetter(lines[0], lines[1]);
    var isBefore = function(from, to, line) {
        range.setStart(node, from);
        range.setEnd(node, to);
        var reach = flat ? Math.max.apply(null, Array.prototype.map.call(range.getClientRects(), function(rect) {
            return flat(rect).bottom;
        })) : range.getBoundingClientRect().bottom;
        return reach <= (lines[line].bottom + lines[line + 1].bottom) / 2;
    };
    // where the text from a place on reaches the line after this one
    var endOf = function(from, line, guess) {
        var lo = from;
        var hi = from + guess;
        // (looked for near where it should be: measuring the rest of a long text for each line takes long)
        while (hi < value.length && isBefore(from, hi, line)) {
            lo = hi;
            hi = from + (hi - from) * 2;
        }
        hi = Math.min(hi, value.length);
        while (lo < hi) {
            var mid = Math.ceil((lo + hi) / 2);
            if (isBefore(from, mid, line)) {
                lo = mid;
            }
            else {
                hi = mid - 1;
            }
        }
        return lo;
    };
    var first = wanted && !hasLargeLetter ? wanted[0] : 0;
    var start = first ? endOf(0, first - 1, value.length) : 0;
    for (var i = first; i <= last; i++) {
        var end = value.length;
        if (!i && hasLargeLetter) {
            // with the quote or bracket before it
            end = /^\s*[^\p{L}\p{N}]*[\p{L}\p{N}]?/u.exec(value)[0].length;
        }
        else if (i < lines.length - 1 && start < end) {
            end = endOf(start, i, Math.max(Math.ceil(value.length / lines.length), 16));
        }
        pieces[i] = value.slice(start, end);
        start = end;
    }
    return pieces;
}

/**
 * How a text is drawn besides its font: slanted, underlined, struck through.
 * @param {Object} style - computed style
 * @returns {string} e.g. "italic underline", or ""
 */
function decorationOf(style) {
    var out = [];
    if (style.fontStyle === "italic" || /^oblique/.test(String(style.fontStyle))) {
        out.push("italic");
    }
    // (a line in no colour waits for the pointer)
    var line = TRANSPARENT.test(style.textDecorationColor) ? "" : String(style.textDecorationLine || "");
    if (line.indexOf("underline") !== -1) {
        out.push("underline");
    }
    if (line.indexOf("line-through") !== -1) {
        out.push("line-through");
    }
    return out.join(" ");
}

/** @returns {boolean} true when a mask or background image has a picture in it, not only gradients */
function hasPicture(image) {
    // (an address left empty, url(""), shows nothing)
    return /url\((?!\s*(?:""|'')?\s*\))/.test(String(image || ""));
}

/**
 * @param {string} value - a computed value with one part for each layer of a background
 * @returns {Array} the parts, split at the commas that are not in a function
 */
function layersOf(value) {
    return String(value || "").split(/,\s*(?![^()]*(?:\([^()]*\)[^()]*)*\))/);
}

/**
 * What an element's box is filled with. Pictures are left out: their address never leaves the page.
 * @param {Object} style - computed style
 * @returns {string} a colour, or gradients over a colour, as a CSS background
 */
function backgroundOf(style) {
    var image = String(style.backgroundImage || "none");
    // gradients painted through the letters are the text's colour, not the box's
    if (/text/.test(String(style.backgroundClip || style.webkitBackgroundClip || ""))) {
        return "rgba(0, 0, 0, 0)";
    }
    if (image === "none" || !/gradient\(/.test(image) || /url\(/.test(image) || image.length > 600) {
        return style.backgroundColor;
    }
    // each gradient keeps its place and size (a line under a link is one a pixel high)
    var places = layersOf(style.backgroundPosition);
    var sizes = layersOf(style.backgroundSize);
    var repeats = layersOf(style.backgroundRepeat);
    var layer = layersOf(image).map(function(one, at) {
        return one === "none" ? "" : one + " " + places[at % places.length] + " / " + sizes[at % sizes.length] + " " + repeats[at % repeats.length];
    }).filter(Boolean).join(", ");
    return TRANSPARENT.test(style.backgroundColor) ? layer : layer + " " + style.backgroundColor;
}

/**
 * The colour a text is drawn in.
 * @param {Object} style - computed style
 * @returns {string} a colour; for letters filled with a gradient, the one that shows most of the time
 */
function inkOf(style) {
    var ink = style.webkitTextFillColor || style.color;
    if (/text/.test(String(style.backgroundClip || style.webkitBackgroundClip || "")) && /^(transparent|rgba\(.*, 0\))$/.test(ink)) {
        var colours = (/gradient\(/.test(style.backgroundImage) ? String(style.backgroundImage).match(/(?:rgba?|oklch|oklab|lab|lch|color)\([^)]*\)/g) || [] : []).concat(style.backgroundColor || []);
        var seen = colours.filter(function(colour) {
            return !/^(transparent|rgba\(.*, 0(\.\d)?\))$/.test(colour);
        });
        // one that starts with none is an effect that runs over the letters: it leaves them in its last colour
        return (seen[0] === colours[0] ? seen[0] : seen[seen.length - 1]) || ink;
    }
    return ink;
}

/**
 * A text in the letters the page draws it in, which its markup may not have.
 * @param {string} text - the text
 * @param {string} transform - computed text-transform
 * @param {Element} el - its element, for its language
 * @returns {string} the text as drawn
 */
function transformText(text, transform, el) {
    if (!text || !transform || transform === "none") {
        return text;
    }
    var holder = el.closest ? el.closest("[lang]") : null;
    var lang = holder && holder.getAttribute("lang") || undefined;
    try {
        if (/uppercase/.test(transform)) {
            return text.toLocaleUpperCase(lang);
        }
        if (/lowercase/.test(transform)) {
            return text.toLocaleLowerCase(lang);
        }
        if (/capitalize/.test(transform)) {
            return text.replace(/(^|\s)(\S)/g, function(_all, space, letter) {
                return space + letter.toLocaleUpperCase(lang);
            });
        }
    }
    catch {
        // a page can name a language there is none of
    }
    return text;
}

/**
 * Where an element is painted, when that is not in its place in the flow.
 * @param {Object} style - computed style
 * @param {boolean} inFlex - its parent lays it out as a flex or grid item, which z-index applies to as well
 * @param {boolean} near - it is near the screen: the rarer reasons are looked at too
 * @returns {Object|null} {z, context}: its z-index, and whether what is in it is layered on its own;
 *   null for an element painted in the flow
 */
function layerOf(style, inFlex, near) {
    var placed = style.position !== "static";
    var z = placed || inFlex ? parseInt(style.zIndex, 10) : NaN;
    var context = !isNaN(z) || style.position === "fixed" || style.position === "sticky" || parseFloat(style.opacity) < 1;
    if (!context && near) {
        context = (!!style.transform && style.transform !== "none") || (!!style.filter && style.filter !== "none")
            || style.isolation === "isolate" || (!!style.mixBlendMode && style.mixBlendMode !== "normal")
            || /transform|opacity|filter/.test(style.willChange || "");
    }
    return placed || context ? { z: z || 0, context: context } : null;
}

// over any z-index a page can give
var TOP_LAYER = 3000000000;

/**
 * Whether an element is in the browser's top layer: an open modal dialog or popover, or what fills the screen.
 * It is painted over the whole page, whatever it is in.
 * @param {Element} el - element
 * @returns {boolean} true when it is
 */
function isOnTop(el) {
    var ask = el.tagName === "DIALOG" ? ":modal" : (el.hasAttribute("popover") ? ":popover-open" : "");
    try {
        return !!ask && el.matches(ask);
    }
    catch {
        // an older browser has no such selector, nor popovers; its dialogs are fixed or absolute boxes
        return false;
    }
}

/**
 * @param {Object} layer - {z}
 * @returns {boolean} true when it is painted behind its context's flow
 */
function isBehind(layer) {
    return layer.z < 0;
}

/**
 * How long the animations now running on a page have to go. One a script runs says nothing when it ends.
 * @param {Array} roots - the document and the shadow roots, which each know only their own
 * @returns {number} milliseconds until the last of them ends, 0 when none runs; one that never ends, or
 *   follows the scroll, does not count
 */
function animationsLeft(roots) {
    var left = 0;
    roots.forEach(function(root) {
        (typeof root.getAnimations === "function" ? root.getAnimations() : []).forEach(function(animation) {
            var timing = animation.effect && animation.effect.getComputedTiming ? animation.effect.getComputedTiming() : null;
            var rest = timing && animation.playState === "running" && animation.playbackRate > 0 ? (timing.endTime - animation.currentTime) / animation.playbackRate : 0;
            if (rest > left && rest < LONGEST_ANIMATION) {
                left = rest;
            }
        });
    });
    return left;
}

/**
 * Whether an element shows nothing of itself, though it has a box: how pages hide what is there for
 * screen readers only (a "skip to content" link).
 * @param {Object} style - computed style
 * @returns {boolean} true when its clip leaves nothing of it
 */
function isClippedAway(style) {
    if (style.position === "absolute" || style.position === "fixed") {
        // top, right, bottom, left, all from the box's top left corner
        var cut = /^rect\(([-\d.]+)px,? ([-\d.]+)px,? ([-\d.]+)px,? ([-\d.]+)px\)$/.exec(String(style.clip || ""));
        if (cut && (Number(cut[3]) <= Number(cut[1]) || Number(cut[2]) <= Number(cut[4]))) {
            return true;
        }
    }
    var inset = /^inset\(([\d.]+)%\)$/.exec(String(style.clipPath || ""));
    return !!inset && Number(inset[1]) >= 50;
}

/**
 * As insetOf, for a clip path of polygon(): the box around its corners.
 * @param {string} clipPath - computed clip-path
 * @param {Object} rect - the element's box
 * @param {number} ratio - see ratioOf
 * @returns {Object|null} {left, top, right, bottom}, or null for another clip path
 */
function cornersOf(clipPath, rect, ratio) {
    var said = /^polygon\((?:(?:nonzero|evenodd), )?([^()]*)\)$/.exec(String(clipPath || ""));
    if (!said) {
        return null;
    }
    var across = [];
    var down = [];
    said[1].split(",").forEach(function(corner) {
        corner.trim().split(/\s+/).forEach(function(value, i) {
            var length = parseFloat(value);
            (i ? down : across).push(/%$/.test(value) ? length / 100 * (i ? rect.bottom - rect.top : rect.right - rect.left) : length * ratio);
        });
    });
    var box = { left: rect.left + Math.min.apply(null, across), top: rect.top + Math.min.apply(null, down), right: rect.left + Math.max.apply(null, across), bottom: rect.top + Math.max.apply(null, down) };
    return isNaN(box.left + box.top + box.right + box.bottom) ? null : box;
}

/**
 * What a clip path of inset() leaves of an element and of all that is in it.
 * @param {string} clipPath - computed clip-path
 * @param {Object} rect - the element's box
 * @param {number} ratio - see ratioOf
 * @returns {Object|null} {left, top, right, bottom}, beyond the box where an inset is negative; null for one that is no box, or none
 */
function insetOf(clipPath, rect, ratio) {
    var said = /^inset\(([^()]*?)(?: round [^()]*)?\)$/.exec(String(clipPath || ""));
    if (!said) {
        return cornersOf(clipPath, rect, ratio);
    }
    var sides = said[1].trim().split(/\s+/);
    var at = [sides[0], sides[1] || sides[0], sides[2] || sides[0], sides[3] || sides[1] || sides[0]].map(function(side, i) {
        var length = parseFloat(side);
        return /%$/.test(side) ? length / 100 * (i % 2 ? rect.right - rect.left : rect.bottom - rect.top) : length * ratio;
    });
    return at.some(isNaN) ? null : { left: rect.left + at[3], top: rect.top + at[0], right: rect.right - at[1], bottom: rect.bottom - at[2] };
}

/**
 * @param {Object|null} a - a box, or null for no limit
 * @param {Object|null} b - another
 * @returns {Object|null} what is in both
 */
function overlapOf(a, b) {
    if (!a || !b) {
        return a || b;
    }
    var both = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
    both.ellipsis = a.ellipsis;
    return both;
}

/**
 * Where a box's shadow is cut, when it reaches past the box the page cuts it to: a shadow as wide as the
 * page, cut above and below, is how some pages colour a full strip.
 * @param {string} shadow - computed box-shadow
 * @param {Object} rect - the box
 * @param {Object|null} clip - what cuts it, if anything
 * @returns {string} "top right bottom left" from the box's own sides, negative outside it, or "" when nothing is cut
 */
function shadowCutOf(shadow, rect, clip) {
    if (!shadow || shadow === "none") {
        return "";
    }
    if (!clip) {
        // one full colour as wide as a page is a strip from edge to edge: not cut, it would hide the page itself
        var strip = /^rgb\([^)]*\) 0px 0px 0px (\d{3,})(?:\.\d+)?px$/.exec(shadow);
        return strip && Number(strip[1]) >= 300 ? "0 -" + strip[1] + " 0 -" + strip[1] : "";
    }
    var reach = [0, 0, 0, 0];
    shadow.replace(/\([^)]*\)/g, "").split(",").forEach(function(one) {
        var px = (one.match(/-?[\d.]+px/g) || []).map(parseFloat);
        if (/inset/.test(one) || px.length < 2) {
            return;
        }
        var spread = (px[2] || 0) + (px[3] || 0);
        [spread - px[1], spread + px[0], spread + px[1], spread - px[0]].forEach(function(far, i) {
            reach[i] = Math.max(reach[i], far);
        });
    });
    var room = [rect.top - clip.top, clip.right - rect.right, clip.bottom - rect.bottom, rect.left - clip.left];
    // the edge of a small shadow is not worth saying
    var over = reach.some(function(far, i) {
        return far > room[i] + 4;
    });
    return over ? room.map(function(space, i) {
        return -Math.round(Math.max(0, Math.min(space, reach[i])));
    }).join(" ").replace(/-0/g, "0") : "";
}

/**
 * Where a text is cut by the box it is in: one that slides past its frame, or starts before it.
 * @param {Object} box - the text's box
 * @param {Object|null} clip - what cuts it, if anything
 * @returns {string} "top right bottom left" from the text's own sides, or "" when all of it shows
 */
function textCutOf(box, clip) {
    if (!clip) {
        return "";
    }
    // (a line is a little higher than what is seen of it)
    var room = box.bottom - box.top > 8 ? 3 : 1;
    var cuts = [clip.top - box.top, box.right - clip.right, box.bottom - clip.bottom, clip.left - box.left].map(function(over, i) {
        return over > (i % 2 ? 1 : room) && isFinite(over) ? Math.round(over) : 0;
    });
    return cuts.some(Boolean) ? cuts.join(" ") : "";
}

/**
 * @param {Object} style - computed style
 * @returns {string} the box's shadow, with the ring the page draws around it (the field in focus), or "none"
 */
function shadowOf(style) {
    var wide = style.outlineStyle && style.outlineStyle !== "none" ? parseFloat(style.outlineWidth) || 0 : 0;
    if (!wide || TRANSPARENT.test(style.outlineColor)) {
        return style.boxShadow;
    }
    var far = -(parseFloat(style.outlineOffset) || 0);
    var line = " 0px 0px 0px ";
    var ring = style.outlineColor + line + wide + "px";
    if (far >= wide) {
        // inside the box, with some of the box's own colour around it
        var ground = String(style.backgroundColor || "");
        ring = far > wide && /^rgb\(/.test(ground)
            ? ground + line + (far - wide) + "px inset, " + style.outlineColor + line + far + "px inset"
            : ring + " inset";
    }
    return style.boxShadow === "none" ? ring : ring + ", " + style.boxShadow;
}

/**
 * The room a field keeps around its text.
 * @param {Object} style - computed style
 * @param {number} ratio - see ratioOf
 * @param {boolean} [over] - its text runs over lines, from its top
 * @returns {string} "left right", or "left right top bottom" then, and when the text is not in the middle (under a label in the field)
 */
function paddingOf(style, ratio, over) {
    var sides = [style.paddingLeft, style.paddingRight, style.paddingTop, style.paddingBottom].map(function(side) {
        return Math.round(parseFloat(side) * ratio || 0);
    });
    return sides.slice(0, over || Math.abs(sides[2] - sides[3]) > 4 ? 4 : 2).join(" ");
}

/**
 * Whether an element is turned away from the viewer and its page hides its back: the other side of a card,
 * the faces of a turning block.
 * @param {Element} el - element
 * @param {Object} style - its computed style
 * @returns {boolean} true when nothing of it shows
 */
function isTurnedAway(el, style) {
    if ((style.backfaceVisibility || style.webkitBackfaceVisibility) !== "hidden") {
        return false;
    }
    var at = matrixOf(style.transform);
    // what it is in turns it too, as long as each keeps its contents in space
    for (var up = el.parentElement; up; up = up.parentElement) {
        var its = window.getComputedStyle(up);
        if (its.transformStyle !== "preserve-3d") {
            break;
        }
        at = productOf(matrixOf(its.transform), at);
    }
    return facesAway(at);
}

/**
 * @param {string} transform - computed transform
 * @returns {Array} its 3 by 3 part, column by column; nothing changed for one it cannot read
 */
function matrixOf(transform) {
    var n = (/^matrix(?:3d)?\(([^)]*)\)$/.exec(String(transform || "")) || ["", ""])[1].split(",").map(Number);
    if (n.length === 16) {
        return [n[0], n[1], n[2], n[4], n[5], n[6], n[8], n[9], n[10]];
    }
    return n.length === 6 ? [n[0], n[1], 0, n[2], n[3], 0, 0, 0, 1] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
}

/** @returns {Array} the matrix that does b, then a */
function productOf(a, b) {
    return [0, 1, 2, 3, 4, 5, 6, 7, 8].map(function(i) {
        var row = i % 3;
        var column = i - row;
        return a[row] * b[column] + a[row + 3] * b[column + 1] + a[row + 6] * b[column + 2];
    });
}

/** @returns {boolean} true when a flat box under the matrix m shows its back */
function facesAway(m) {
    var flat = m[0] * m[4] - m[1] * m[3];
    var whole = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[3] * (m[1] * m[8] - m[2] * m[7]) + m[6] * (m[1] * m[5] - m[2] * m[4]);
    return flat * whole < 0;
}

var SHAPES = "path,rect,circle,ellipse,line,polyline,polygon,text,image,use,foreignObject";

/**
 * @param {Element} svg - an inline drawing
 * @returns {boolean} true when none of its shapes shows: an animation waiting to be played, or one with none yet
 */
function isEmptyDrawing(svg) {
    var shapes = svg.querySelectorAll(SHAPES);
    for (var i = 0; i < shapes.length; i++) {
        var box = shapes[i].getBoundingClientRect();
        // one that is only defined for others to use can have a box, and in older browsers one that is hidden too
        if ((box.width || box.height) && !shapes[i].closest("defs,symbol,clipPath,mask,pattern,marker") && isDisplayed(shapes[i], svg)) {
            return false;
        }
    }
    return true;
}

/**
 * @param {Element} el - an element
 * @param {Element} within - an ancestor of it that is displayed
 * @returns {boolean} true when neither it nor what is between them is set not to be displayed
 */
function isDisplayed(el, within) {
    for (var at = el; at && at !== within; at = at.parentElement) {
        if (window.getComputedStyle(at).display === "none") {
            return false;
        }
    }
    return true;
}

/**
 * @param {Element} el - an element
 * @returns {boolean} true when it holds something laid out in it: not only what is placed apart (a name for screen readers)
 */
function hasFlow(el) {
    var nodes = drawnChildren(el);
    for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].nodeType === 3 ? /\S/.test(nodes[i].nodeValue) : nodes[i].nodeType === 1) {
            var style = nodes[i].nodeType === 1 ? window.getComputedStyle(nodes[i]) : null;
            if (!style || (style.display !== "none" && style.position !== "absolute" && style.position !== "fixed")) {
                return true;
            }
        }
    }
    return false;
}

/**
 * The boxes of an inline element that goes on over lines.
 * @param {Element} el - an inline element
 * @returns {Array|null} its box on each line, or null when it is on one
 */
function stripsOf(el) {
    var rects = Array.prototype.filter.call(el.getClientRects(), function(r) {
        return r.width && r.height;
    });
    return rects.length > 1 && rects.length <= 20 && rects[rects.length - 1].top > rects[0].top + rects[0].height / 2 ? rects : null;
}

/**
 * Whether a text is the name of an icon, which its font draws as one: "search", "arrow_right".
 * @param {string} text - the text
 * @param {string} family - computed font-family
 * @returns {boolean} true when it is
 */
function isIconName(text, family) {
    return /icon|symbol/i.test(String(family || "").split(",")[0]) && /^[a-z][a-z0-9]*([_ -][a-z0-9]+)*$/.test(String(text || "").trim());
}

/**
 * How far an element is blurred itself, with all that is in it: a glow behind the page, a text kept from view.
 * @param {Object} style - computed style
 * @returns {number} pixels, 0 for none
 */
function blurOf(style) {
    var blur = /blur\(([\d.]+)px\)/.exec(String(style.filter || ""));
    return blur ? Number(blur[1]) : 0;
}

/**
 * How much bigger an element is drawn than its style says: 1 unless it, or what it is in, is scaled or zoomed.
 * @param {Element} el - element
 * @param {Object} style - its computed style
 * @param {Object} rect - its box
 * @param {number} around - the same for the element it is in
 * @returns {number} e.g. 0.6
 */
function ratioOf(el, style, rect, around) {
    var transform = style.transform;
    var scaled = (style.scale && style.scale !== "none") || (style.zoom && style.zoom !== "1" && style.zoom !== "normal");
    if (!scaled && (!transform || transform === "none")) {
        return around;
    }
    var matrix = /^matrix\(([^,]+), ([^,]+), ([^,]+), ([^,]+),/.exec(String(transform || ""));
    if (matrix && (Math.abs(matrix[2]) > 0.01 || Math.abs(matrix[3]) > 0.01)) {
        // turned: its box says nothing of its size, its matrix does
        var size = Math.sqrt(matrix[3] * matrix[3] + matrix[4] * matrix[4]);
        return !scaled && size > 0 && Math.abs(size - 1) > 0.02 ? around * size : around;
    }
    if (!scaled && !(matrix && (Math.abs(matrix[1] - 1) > 0.01 || Math.abs(matrix[4] - 1) > 0.01))) {
        return around;
    }
    var ratio = el.offsetHeight ? rect.height / el.offsetHeight : 0;
    return ratio > 0 ? (Math.abs(ratio - 1) < 0.02 ? 1 : ratio) : around;
}

/**
 * @param {string} value - a computed style value with sizes in pixels
 * @param {number} ratio - see ratioOf
 * @returns {string} the value with the sizes as drawn
 */
function drawnSize(value, ratio) {
    return ratio === 1 ? value : String(value).replace(/([\d.]+)px/g, function(_all, size) {
        return Math.round(size * ratio * 100) / 100 + "px";
    });
}

/**
 * @param {Object} style - computed style
 * @param {Object} [rect] - the element's box, for a picture in its own size
 * @returns {boolean} true when a picture is the ground of the element's contents: not a small one beside them
 */
function hasPictureGround(style, rect) {
    if (!hasPicture(style.backgroundImage)) {
        return false;
    }
    var size = String(style.backgroundSize || "");
    var share = /(\d+(?:\.\d+)?)%/.exec(size);
    if (/cover|contain/.test(size) || (!!share && Number(share[1]) >= 50)) {
        return true;
    }
    // as wide as the box, or wider: a skin around the page
    var fixedWidth = /^([\d.]+)px/.exec(size);
    if (rect && fixedWidth && Number(fixedWidth[1]) >= rect.width * 0.9 && Math.min(rect.width, rect.height) >= 200) {
        return true;
    }
    // in its own size, which the page does not say: judged by where it is. Over a colour, the colour is the ground
    if (!rect || !/^auto/.test(size) || !TRANSPARENT.test(style.backgroundColor)) {
        return false;
    }
    if (/^(repeat|round|space)(,|$)/.test(style.backgroundRepeat)) {
        return Math.min(rect.width, rect.height) >= 100 && rect.width * rect.height <= window.innerWidth * window.innerHeight / 2;
    }
    if (Math.min(rect.width, rect.height) < 200) {
        return false;
    }
    // from the corner, with no more room on that side than on the other: an icon has its text next to it
    return /^50% 50%/.test(style.backgroundPosition) || (/^(0%|0px) (0%|0px)/.test(style.backgroundPosition)
        && parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) < 24 && parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) < 24);
}

/**
 * @param {Element} el - an element drawn as a picture
 * @param {Object} style - its computed style
 * @returns {boolean} true when what is behind it is likely to show: a drawing, or one laid over the page for its looks
 */
function isDrawing(el, style) {
    return el.tagName.toLowerCase() === "svg" || style.pointerEvents === "none" || /\.svg(?:$|[?#])|^data:image\/svg/.test(String(el.currentSrc || "").slice(0, 2000));
}

/**
 * @param {Object} style - computed style
 * @param {Object} rect - the element's box
 * @returns {boolean} true when a picture is somewhere in a large box, repeated or once, and may be the ground of its text
 */
function isTexture(style, rect) {
    return hasPicture(style.backgroundImage) && rect.width >= 200 && rect.height >= 24;
}

/**
 * How far a transform only moves a box.
 * @param {string} transform - computed transform
 * @returns {Object|null} {x, y}, or null when it turns, sizes or slants it too
 */
function shiftOf(transform) {
    if (!transform || transform === "none") {
        return { x: 0, y: 0 };
    }
    var m = /^matrix\(1, 0, 0, 1, ([^,]+), ([^)]+)\)$/.exec(transform);
    return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : null;
}

/**
 * The element an absolutely placed one in el is placed in.
 * @param {Element} el - element
 * @param {Object} style - its computed style
 * @returns {Object|null} {el, style}, or null for the page itself
 */
function placedIn(el, style) {
    var at = el;
    var its = style;
    while (its.position === "static" && (!its.transform || its.transform === "none")) {
        at = at.parentElement || (at.getRootNode && at.getRootNode().host);
        if (!at || at === document.body || at === document.documentElement) {
            return null;
        }
        its = window.getComputedStyle(at);
    }
    return { el: at, style: its };
}

/**
 * Puts a stacking context's layers in their place among what it has painted.
 * @param {Array} nodes - the context's nodes so far: its own box, then its flow
 * @param {number} start - where its flow starts
 * @param {Array} layers - [{z, nodes}], in the order of the markup
 * @returns {Array} the nodes in paint order
 */
function settle(nodes, start, layers) {
    if (!layers.length) {
        return nodes;
    }
    var sorted = layers.map(function(layer, at) {
        return { z: layer.z, at: at, nodes: layer.nodes };
    }).sort(function(a, b) {
        return a.z - b.z || a.at - b.at;
    });
    var behind = [];
    var over = [];
    sorted.forEach(function(layer) {
        var side = isBehind(layer) ? behind : over;
        layer.nodes.forEach(function(node) {
            side.push(node);
        });
    });
    return nodes.slice(0, start).concat(behind, nodes.slice(start), over);
}

/**
 * @param {Object} style - computed style
 * @returns {number} how far a box is turned, by its transform and by a rotate of its own, in degrees
 */
function angleOf(style) {
    var m = /^matrix\(([^,]+), ([^,]+), ([^,]+), ([^,]+)/.exec(String(style.transform || ""));
    var own = /^(-?[\d.]+)deg$/.exec(String(style.rotate || ""));
    // (a slanted box is not a turned one)
    var turned = m && Math.abs(m[1] * m[3] + m[2] * m[4]) < 0.001;
    return (turned ? Math.atan2(parseFloat(m[2]), parseFloat(m[1])) * 180 / Math.PI : 0) + (own ? parseFloat(own[1]) : 0);
}

/**
 * @param {number} angle - how far a box is turned, in degrees
 * @returns {number} the same between -180 and 180, or 0 for a right angle, which needs no turning to draw
 */
function tiltOf(angle) {
    var tilt = Math.round((angle - 360 * Math.round(angle / 360)) * 100) / 100;
    return Math.abs(tilt - 90 * Math.round(tilt / 90)) < 0.5 ? 0 : tilt;
}

/**
 * @param {number} x - a point
 * @param {number} y - its other half
 * @param {number} angle - in degrees
 * @returns {Array} the point turned around the screen's corner
 */
function turned(x, y, angle) {
    var a = angle * Math.PI / 180;
    return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
}

/**
 * A tilted box from the rect around it, with the screen turned back so the box is upright.
 * @param {Object} rect - the rect around the box
 * @param {number} tilt - how far it is turned, in degrees
 * @param {number} [high] - about how high it is, for an angle at which the rect does not say; a square when not given
 * @returns {Object} {left, top, right, bottom, width, height}
 */
function laidFlat(rect, tilt, high) {
    var width = rect.right - rect.left;
    var height = rect.bottom - rect.top;
    var c = Math.abs(Math.cos(tilt * Math.PI / 180));
    var s = Math.abs(Math.sin(tilt * Math.PI / 180));
    var part = c * c - s * s;
    var w = (width * c - height * s) / part;
    var h = (height * c - width * s) / part;
    if (Math.abs(part) < 0.35 || w < 0 || h < 0) {
        h = Math.min(high || Math.min(width, height) / (c + s), width / s, height / c);
        w = c > s ? (width - h * s) / c : (height - h * c) / s;
    }
    return boxAround(turned((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2, -tilt), w, h);
}

/**
 * @param {Array} middle - [x, y]
 * @param {number} width - in pixels
 * @param {number} height - in pixels
 * @returns {Object} the rect around that point
 */
function boxAround(middle, width, height) {
    return { left: middle[0] - width / 2, top: middle[1] - height / 2, right: middle[0] + width / 2, bottom: middle[1] + height / 2, width: width, height: height };
}

/**
 * @param {Object} rect - an upright box laidFlat found, or one placed by it
 * @param {number} tilt - the same angle
 * @returns {Object} the box with its middle where the page has it, still upright
 */
function laidBack(rect, tilt) {
    return boxAround(turned((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2, tilt), rect.right - rect.left, rect.bottom - rect.top);
}

/**
 * Which way a text is turned: by its writing mode, its element's rotation, or both.
 * @param {Object} style - computed style
 * @param {number} [around] - how far what it is in is turned, in degrees
 * @returns {string} "90", "-90", or "" for a text that is not turned by a right angle
 */
function turnOf(style, around) {
    var angle = /^(vertical|sideways)-(rl|lr)$/.test(style.writingMode) ? (style.writingMode === "sideways-lr" ? -90 : 90) : 0;
    angle += angleOf(style) + (around || 0);
    var turn = ((Math.round(angle) % 360) + 360) % 360;
    return turn === 90 ? "90" : (turn === 270 ? "-90" : "");
}

/**
 * Which of the nodes that stayed changed their place among each other: the fewest that, taken
 * out, leave the rest in the order they were in.
 * @param {Array} places - each node's place before, in the order they have now
 * @returns {Object} the indexes in places of those that moved, as keys
 */
function movedOf(places) {
    var moved = {};
    var sorted = true;
    for (var i = 1; i < places.length && sorted; i++) {
        sorted = places[i] > places[i - 1];
    }
    if (sorted) {
        return moved;
    }
    // the longest run that rises: tails[n] is the index that ends the best run of n + 1
    var tails = [];
    var before = [];
    for (i = 0; i < places.length; i++) {
        var lo = 0;
        var hi = tails.length;
        while (lo < hi) {
            var mid = (lo + hi) >> 1;
            if (places[tails[mid]] < places[i]) {
                lo = mid + 1;
            }
            else {
                hi = mid;
            }
        }
        before[i] = lo ? tails[lo - 1] : -1;
        tails[lo] = i;
    }
    var stays = {};
    for (i = tails[tails.length - 1]; i >= 0; i = before[i]) {
        stays[i] = true;
    }
    for (i = 0; i < places.length; i++) {
        if (!stays[i]) {
            moved[i] = true;
        }
    }
    return moved;
}

/**
 * The icon of a button that has no text, drawn as its background picture: in the middle of it.
 * @param {Object} style - its computed style
 * @param {Object} rect - its box
 * @returns {Object|null} {left, top, width, height}, or null when it has none
 */
function pictureOf(style, rect) {
    if (!hasPicture(style.backgroundImage)) {
        return null;
    }
    // "14px" and "14px auto" say how big; "auto", "contain" and shares of the box do not
    var said = /^([\d.]+)px(?: ([\d.]+)px)?/.exec(String(style.backgroundSize || ""));
    var side = Math.min(rect.right - rect.left, rect.bottom - rect.top);
    var width = Math.min(said ? parseFloat(said[1]) : side * 0.6, rect.right - rect.left);
    var height = Math.min(said ? parseFloat(said[2] || said[1]) : side * 0.6, rect.bottom - rect.top);
    return width > 0 && height > 0 ? { left: (rect.left + rect.right - width) / 2, top: (rect.top + rect.bottom - height) / 2, width: width, height: height } : null;
}

/**
 * @param {Object} style - computed style
 * @returns {boolean} true when the element is drawn through a mask: an icon in one colour
 */
function isMasked(style) {
    var mask = style.maskImage || style.webkitMaskImage;
    return !!mask && mask !== "none";
}

/**
 * @param {Element} el - element
 * @returns {number} the scene kind
 */
// the CSS generic families, which every viewer has
var GENERIC_FONT = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|math|emoji|fangsong)$/i;

/**
 * The element's font stack as a replay needs it: its first two families and the generic family
 * the page falls back to. A site's own webfont is not where the recording is watched, and the
 * first family alone then falls to the viewer's default font, a serif.
 * @param {string} fontFamily - computed font-family
 * @returns {string} e.g. "Switzer, system-ui, sans-serif"
 */
function fontStack(fontFamily) {
    var families = String(fontFamily || "").split(",").map(function(f) {
        return f.trim();
    }).filter(Boolean);
    var keep = families.slice(0, 2);
    var generic = families.filter(function(f) {
        return GENERIC_FONT.test(f.replace(/["']/g, ""));
    }).pop();
    if (generic && keep.indexOf(generic) === -1) {
        keep.push(generic);
    }
    return keep.join(", ");
}

function kindOf(el) {
    var tag = el.tagName;
    // (whatever role it has: what is in it is typed)
    if (isTypedField(el)) {
        return KIND.FIELD;
    }
    if (tag === "BUTTON" || (tag === "INPUT" && /^(button|submit|reset)$/i.test(el.type)) || el.getAttribute("role") === "button") {
        return KIND.BUTTON;
    }
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return KIND.FIELD;
    }
    if (tag === "IMG" || tag === "SVG" || tag === "svg") {
        return KIND.IMAGE;
    }
    if (tag === "VIDEO" || tag === "CANVAS" || tag === "AUDIO") {
        return KIND.MEDIA;
    }
    if (tag === "IFRAME") {
        return KIND.FRAME;
    }
    return KIND.SURFACE;
}

/**
 * Creates a cly-wire recorder for one document.
 * @param {Object} options - {privacy: {maskAllText, maskTextPart, showsEnd, maskSensitiveText, maskAllInputs}, clock, screens (from followScreens)}
 * @returns {Object} recorder adapter: start, stop, keyframe, recordedIds, wordsOf, packChunk
 */
function createWireRecorder(options) {
    var privacy = (options && options.privacy) || {};
    var clock = (options && options.clock) || Date.now;
    var screens = options && options.screens;
    // what the project hid on the screen when it was read last, one of HIDES
    var hides = HIDES.NOTHING;
    // what is hidden of the texts where the element being read is, one of HIDES, and the texts as they may be recorded
    // there: those with something sensitive in them (markTexts), or a part of each (partTexts)
    var level = HIDES.NOTHING;
    var marked = null;
    var foundIn = new WeakMap();
    var ids = new WeakMap();
    // an element's text, when it is drawn as a node of its own
    var textIds = new WeakMap();
    // a text node's lines: their scene ids, and their texts while the text and its lines stay as they were
    var lineIds = new WeakMap();
    var lineTexts = new WeakMap();
    // what a stylesheet adds to an element: the scene ids of its ::before and ::after
    var generatedIds = new WeakMap();
    // web components whose own markup is watched for changes
    var watched = new WeakSet();
    // elements found to have neither, by the class they had: looked at again at the next keyframe
    var ungenerated = new WeakMap();
    var pen = null;
    // how much bigger the element being read is drawn than its style says (ratioOf)
    var ratio = 1;
    // how far what is being read is turned, by what it is in, in degrees
    var spun = 0;
    // how far the element being read is turned itself, when not by a right angle, and "" or that for its style
    var tilt = 0;
    var tiltSaid = "";
    /**
     * @param {Element} el - an element that is turned as the one being read
     * @param {Object} rect - its box in the page
     * @returns {Object} the box itself, laid flat
     */
    var flatBox = function(el, rect) {
        var flat = laidFlat(rect, tilt);
        return el.offsetWidth && el.offsetHeight ? boxAround([(flat.left + flat.right) / 2, (flat.top + flat.bottom) / 2], el.offsetWidth * ratio, el.offsetHeight * ratio) : flat;
    };
    /**
     * @param {Object} list - client rects of the element being read, or of what is in it
     * @param {number} high - about how high each is
     * @returns {Array} those with a size, laid flat when it is tilted
     */
    var flatRects = function(list, high) {
        var rects = Array.prototype.filter.call(list, function(r) {
            return r.width && r.height;
        });
        return tilt ? rects.map(function(r) {
            return laidFlat(r, tilt, high);
        }) : rects;
    };
    // how far what it is in is blurred, in pixels
    var haze = 0;
    /**
     * @param {CSSStyleDeclaration} style - an element's computed style
     * @returns {string} how far it is drawn blurred, "blur(40px)", or "" for none, or one too small to tell
     */
    var blurred = function(style) {
        var far = Math.max(haze, blurOf(style));
        return far >= 2 ? "blur(" + far + "px)" : "";
    };
    // the box a mask or a clip path of what is being read is in leaves of it, wherever it is placed, if any
    var shape = null;
    // how much of what is being read shows through what it is in, which is see-through: 1 is all of it
    var faded = 1;
    /**
     * @param {string} opacity - an element's own computed opacity
     * @returns {string} how much of it shows, with that of what it is in
     */
    var shownOf = function(opacity) {
        return faded === 1 ? opacity : String(Math.round(faded * (parseFloat(opacity) || 0) * 100) / 100);
    };
    var nextId = 1;
    var previous = new Map();
    var hiddenBefore = new Set();
    // reads the page again once the screen left behind is no longer hidden
    var unhiding = null;
    // looks whether the address is another one now
    var looking = null;
    var sink = null;
    var observer = null;
    var pending = null;
    var settling = null;
    var looks = 0;
    var shadowRoots = [];
    var running = false;
    var listeners = [];

    /**
     * @param {Element} el - element
     * @returns {number} its stable scene id
     */
    function idOf(el) {
        var id = ids.get(el);
        if (!id) {
            id = nextId++;
            ids.set(el, id);
        }
        return id;
    }

    /**
     * @param {Element} el - element
     * @returns {number} the stable scene id of its text node
     */
    function textIdOf(el) {
        var id = textIds.get(el);
        if (!id) {
            id = nextId++;
            textIds.set(el, id);
        }
        return id;
    }

    /**
     * @param {Object} node - a text node
     * @param {number} line - which of its lines
     * @returns {number} the line's stable scene id
     */
    function lineIdOf(node, line) {
        var list = lineIds.get(node);
        if (!list) {
            list = [];
            lineIds.set(node, list);
        }
        if (!list[line]) {
            list[line] = nextId++;
        }
        return list[line];
    }

    /**
     * @param {Object} node - a text node
     * @param {Array} lines - its lines (linesOf)
     * @param {Object} range - a range to measure with
     * @param {number} tab - how many spaces a tab is worth where the page keeps white space as written, 0 where it does not
     * @param {Function} [flat] - as splitLines'
     * @param {Function} isNear - whether a line is near enough to the screen to be recorded
     * @returns {Array} the text of each line that is: collapsed, or as written but for what is before its first line
     */
    function lineTextsOf(node, lines, range, tab, flat, isNear) {
        var value = valueOf(node, marked);
        var key = value + "\n" + tab + "\n" + lines.map(function(l) {
            return Math.round(l.right - l.left);
        }).join(",");
        var known = lineTexts.get(node);
        if (!known || known.key !== key) {
            known = { key: key, texts: [] };
            lineTexts.set(node, known);
        }
        var wanted = null;
        lines.forEach(function(line, at) {
            if (known.texts[at] === undefined && isNear(line)) {
                wanted = [wanted ? wanted[0] : at, at];
            }
        });
        if (wanted) {
            (lines.length > 1 ? splitLines(node, lines, range, flat, marked, wanted) : [value]).forEach(function(piece, at) {
                known.texts[at] = (tab && at ? piece.replace(/^[\r\n]+|\s+$/g, "").replace(/\t/g, new Array(tab + 1).join(" ")) : collapsed(piece)).slice(0, MAX_TEXT);
            });
        }
        return known.texts;
    }

    /**
     * @param {Element} el - element
     * @param {number} which - 0 for ::before, 1 for ::after, 2 for a list item's marker, 3 for a button's own picture, 4 for ::backdrop, 5 and on for its box on each line
     * @returns {number} the stable scene id of that part
     */
    function generatedIdOf(el, which) {
        var pair = generatedIds.get(el);
        if (!pair) {
            pair = [0, 0, 0];
            generatedIds.set(el, pair);
        }
        if (!pair[which]) {
            pair[which] = nextId++;
        }
        return pair[which];
    }

    /**
     * Goes through what is recorded of a node of the page and of what is in it, in reading order.
     * @param {Object} node - the node
     * @param {Function} note - gets each scene id; true when no more are wanted
     * @param {boolean} [ownOnly] - leaves out the elements in it
     * @returns {boolean} true when it was
     */
    function eachIdOf(node, note, ownOnly) {
        var made = generatedIds.get(node) || [];
        var tell = function(id) {
            return !!id && note(id) === true;
        };
        return [made[2], made[0], ids.get(node), textIds.get(node)].concat(lineIds.get(node) || []).some(tell)
            || (node.nodeType === 1 && Array.prototype.some.call(drawnChildren(node), function(child) {
                return !(ownOnly && child.nodeType === 1) && eachIdOf(child, note);
            }))
            || [made[1]].concat(made.slice(3)).some(tell);
    }

    /**
     * @param {string} text - a text the page does not hold as a node, so it cannot be measured in place
     * @param {CSSStyleDeclaration} style - its computed style
     * @returns {number} how wide it is drawn
     */
    function widthOf(text, style) {
        pen = pen || document.createElement("canvas").getContext("2d");
        if (!pen) {
            return 0;
        }
        pen.font = style.fontStyle + " " + style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
        return pen.measureText(text).width * ratio;
    }

    /**
     * What a stylesheet adds to an element (::before, ::after): its text or icon, beside the
     * element's contents, or its box, when it is placed inside the element (a tab's underline).
     * @param {Element} el - element
     * @param {number} which - 0 for ::before, 1 for ::after
     * @param {DOMRect} rect - the element's box
     * @param {CSSStyleDeclaration} style - the element's computed style
     * @param {Object} range - a range to measure with
     * @returns {Object|null} {left, top, width, height, text, style, kind}, null when it draws nothing the scene can hold, undefined when there is none
     */
    function generatedOf(el, which, rect, style, range) {
        var own = window.getComputedStyle(el, which ? "::after" : "::before");
        if (!own || !own.content || own.content === "none" || own.content === "normal") {
            return undefined;
        }
        if (own.display === "none" || own.visibility === "hidden" || own.opacity === "0") {
            return null;
        }
        var text = generatedText(own.content);
        // a length in the style, as drawn
        var px = function(value) {
            return parseFloat(value) * ratio;
        };
        // a picture, a mask, or a letter of an icon font (private use characters)
        var named = !!text && isIconName(text, own.fontFamily);
        text = named ? "" : text;
        var glyph = named || (!text && /^"[^"]*[\uE000-\uF8FF]/.test(own.content));
        var icon = !text && (glyph || hasPicture(own.maskImage || own.webkitMaskImage) || hasPicture(own.backgroundImage) || hasPicture(own.content));
        var width = px(own.width);
        var height = px(own.height);
        // an icon font's letter is as big as its font, in a box as high as its line
        var side = px(own.fontSize);
        var lower = 0;
        if (glyph) {
            lower = own.position === "absolute" && height > side ? (height - side) / 2 : 0;
            width = width > 0 ? Math.min(width, side) : side;
            height = height > 0 ? Math.min(height, side) : side;
        }
        var paints = icon || !TRANSPARENT.test(backgroundOf(own)) || own.borderTopWidth !== "0px" || own.borderBottomWidth !== "0px";
        var onScreen = own.position === "fixed";
        if (own.position === "absolute" || onScreen) {
            var shift = shiftOf(own.transform);
            if ((!text && !paints) || !shift || !(width >= 0) || !(height >= 0)) {
                return null;
            }
            // one fixed to the screen (a veil under a menu) is placed in the screen, unless what it is in is moved
            for (var up = onScreen ? el : null; up; up = up.parentElement) {
                var its = window.getComputedStyle(up);
                if (its.transform !== "none" || (its.filter && its.filter !== "none")) {
                    return null;
                }
            }
            var plain = { el: null, style: { borderLeftWidth: "0px", borderTopWidth: "0px" } };
            var holder = onScreen ? plain : placedIn(el, style) || plain;
            // in no other element: in the screen, or at the page's top
            var place = onScreen ? { left: 0, top: 0 } : holder === plain ? { left: -(window.scrollX || 0), top: -(window.scrollY || 0) } : holder.el === el ? rect : tilt ? flatBox(holder.el, holder.el.getBoundingClientRect()) : holder.el.getBoundingClientRect();
            if (own.boxSizing !== "border-box") {
                width += px(own.borderLeftWidth) + px(own.borderRightWidth) + px(own.paddingLeft) + px(own.paddingRight);
                height += px(own.borderTopWidth) + px(own.borderBottomWidth) + px(own.paddingTop) + px(own.paddingBottom);
            }
            var x = place.left + px(holder.style.borderLeftWidth) + px(own.left) + px(own.marginLeft) + shift.x * ratio;
            var y = place.top + px(holder.style.borderTopWidth) + px(own.top) + px(own.marginTop) + shift.y * ratio + lower;
            return width && height && !isNaN(x + y) ? {
                left: x, top: y, width: width, height: height, style: own, inside: holder.el === el, fixed: onScreen, kind: icon ? KIND.IMAGE : KIND.SURFACE, z: parseInt(own.zIndex, 10) || 0,
                text: text ? transformText(text.trim(), own.textTransform, el) : null,
                // a badge's letter: in the middle of it
                align: text && /flex|grid/.test(own.display) && own.justifyContent === "center" ? "center" : "",
                line: text && /flex|grid/.test(own.display) && own.alignItems === "center" ? height + "px" : ""
            } : null;
        }
        if ((!text && !(paints && width > 0 && height > 0)) || own.position !== "static" && own.position !== "relative" || own.cssFloat !== "none") {
            return null;
        }
        var isRow = /flex/.test(style.display) && /^row/.test(style.flexDirection);
        if (!/^inline/.test(own.display) && !isRow) {
            return /grid/.test(style.display) ? null : generatedBlock(el, which, rect, style, own, text, icon, width, height);
        }
        range.selectNodeContents(el);
        var beside = flatRects(range.getClientRects(), side * 1.2);
        var next = hasFlow(el) ? beside[which ? beside.length - 1 : 0] : null;
        var wide = text ? widthOf(transformText(text, own.textTransform, el), own) : width;
        if (!next && text) {
            // the only text that shows: the element's own has no size (a label a script replaced this way)
            var tall = px(own.lineHeight) || side * 1.25;
            var middle = (/flex|grid/.test(style.display) && style.justifyContent === "center") || style.textAlign === "center";
            var from = rect.left + px(style.borderLeftWidth) + px(style.paddingLeft);
            var room = rect.right - px(style.borderRightWidth) - px(style.paddingRight) - from;
            // the last one comes after the first
            var first = which ? window.getComputedStyle(el, "::before") : null;
            var ahead = first && first.display !== "none" && /^(static|relative)$/.test(first.position) ? generatedText(first.content) : "";
            if (ahead && /^inline/.test(first.display)) {
                from += widthOf(transformText(ahead, first.textTransform, el), first) + px(first.paddingLeft) + px(first.paddingRight) + px(first.marginLeft) + px(first.marginRight) + px(own.marginLeft);
            }
            // longer than its element is wide: over several lines
            var wraps = !ahead && wide > room + 1 && rect.height > tall * 1.8 && !/^(nowrap|pre)$/.test(own.whiteSpace);
            return {
                left: middle && !wraps ? rect.left + (rect.width - wide) / 2 : from,
                top: wraps ? rect.top + px(style.borderTopWidth) + px(style.paddingTop) : rect.top + (rect.height - tall) / 2,
                width: wraps ? room : Math.ceil(wide) + 1,
                height: wraps ? rect.height - px(style.paddingTop) - px(style.paddingBottom) : tall,
                text: transformText(text, own.textTransform, el),
                style: own,
                kind: wraps ? KIND.SURFACE : KIND.TEXT,
                align: wraps ? own.textAlign : ""
            };
        }
        if (!next) {
            // alone in its element: in the middle of it (an icon button)
            return { left: rect.left + (rect.width - wide) / 2, top: rect.top + (rect.height - height) / 2, width: wide, height: height, text: null, style: own, kind: icon ? KIND.IMAGE : KIND.SURFACE };
        }
        var rtl = style.direction === "rtl";
        var high = text ? px(own.lineHeight) || next.height : height;
        // before a text is on its left, and on its right where the page runs right to left
        var onLeft = which === 0 ? !rtl : rtl;
        var gap = px(onLeft ? own.marginRight : own.marginLeft) + px(onLeft ? own.paddingRight : own.paddingLeft) || 0;
        gap += /flex/.test(style.display) && px(style.columnGap) || 0;
        var left = onLeft ? next.left - gap - wide : next.right + gap;
        var top = (next.top + next.bottom - high) / 2;
        // one on its side: around its own middle
        var turn = text ? turnOf(own) : "";
        return {
            left: turn ? left + (wide - high) / 2 : left,
            top: turn ? top + (high - wide) / 2 : top,
            width: turn ? high : text ? Math.ceil(wide) + 1 : wide,
            height: turn ? wide : high,
            text: text ? transformText(text, own.textTransform, el) : null,
            style: own,
            kind: text && !turn ? KIND.TEXT : (icon ? KIND.IMAGE : KIND.SURFACE),
            turn: turn
        };
    }

    /**
     * As generatedOf, for one on lines of its own: over or under the element's contents.
     * @param {Element} el - element
     * @param {number} which - 0 for ::before, 1 for ::after
     * @param {DOMRect} rect - the element's box
     * @param {CSSStyleDeclaration} style - the element's computed style
     * @param {CSSStyleDeclaration} own - its own
     * @param {string} text - its text, if any
     * @param {boolean} icon - it is a picture
     * @param {number} width - how wide it is drawn
     * @param {number} height - how high it is drawn
     * @returns {Object|null} as generatedOf's
     */
    function generatedBlock(el, which, rect, style, own, text, icon, width, height) {
        var px = function(value) {
            return parseFloat(value) * ratio || 0;
        };
        if (!(width > 0) || !(height > 0) || !/^(block|flex)$/.test(own.display) || /reverse|^row/.test(/flex/.test(style.display) ? style.flexDirection : "")) {
            return null;
        }
        // where a column's contents do not start at its top, only its last or first line would say where this is
        if (/flex/.test(style.display) && !/^(normal|flex-start|start)$/.test(style.justifyContent)) {
            return null;
        }
        var from = rect.left + px(style.borderLeftWidth) + px(style.paddingLeft);
        var room = rect.right - px(style.borderRightWidth) - px(style.paddingRight) - from;
        var centred = /flex/.test(style.display) && style.alignItems === "center";
        return {
            left: centred ? from + (room - width) / 2 : from + px(own.marginLeft),
            top: which ? rect.bottom - px(style.borderBottomWidth) - px(style.paddingBottom) - px(own.marginBottom) - height : rect.top + px(style.borderTopWidth) + px(style.paddingTop) + px(own.marginTop),
            width: width,
            height: height,
            text: text ? transformText(text.trim(), own.textTransform, el) : null,
            style: own,
            kind: icon ? KIND.IMAGE : KIND.SURFACE,
            align: text ? own.textAlign : ""
        };
    }

    /**
     * A list item's marker, which is not in the page's markup either: before the item's first line.
     * @param {Element} el - a list item
     * @param {CSSStyleDeclaration} style - its computed style
     * @param {Object} range - a range to measure with
     * @returns {Object|null} as generatedOf's
     */
    function listMarkerOf(el, style, range) {
        var text = style.listStyleImage === "none" ? markerOf(style.listStyleType, style.listStyleType === "decimal" || /alpha|latin/.test(style.listStyleType) ? numberOf(el) : 0) : BULLETS.disc;
        if (!text) {
            return null;
        }
        range.selectNodeContents(el);
        var size = (parseFloat(style.fontSize) || 16) * ratio;
        var first = flatRects(range.getClientRects(), size * 1.2)[0];
        if (!first) {
            return null;
        }
        var high = parseFloat(style.lineHeight) * ratio || size * 1.25;
        var wide = widthOf(text, style);
        var gap = size * (text.length > 1 ? 0.25 : 0.65);
        return {
            left: style.direction === "rtl" ? first.right + gap : first.left - gap - wide,
            top: first.height > high ? first.top : (first.top + first.bottom - high) / 2,
            width: Math.ceil(wide) + 1,
            height: high,
            text: text,
            style: style,
            kind: KIND.TEXT
        };
    }

    /**
     * @param {string} text - a text that is no text node of the page: a button's value, a placeholder
     * @returns {string} the same, marked where something sensitive is in it, when that is hidden
     */
    function shownAlone(text) {
        return !marked ? text : level === HIDES.PART ? partOf(markAlone(text), privacy.showsEnd) : markAlone(text);
    }

    /**
     * Read the visible scene: significant elements in the viewport band, in DOM (paint) order.
     * @param {boolean} full - for a keyframe: look at every element for what a stylesheet adds to it
     * @returns {Map} id -> upsert tuple without the style index resolved (style is a string key)
     */
    function readScene(full) {
        shadowRoots = [];
        ratio = 1;
        spun = 0;
        faded = 1;
        shape = null;
        haze = 0;
        if (hides === HIDES.ALL) {
            var screenId = generatedIdOf(document.documentElement, 3);
            return new Map([[screenId, [
                screenId, 0, KIND.BLOCKED, 0, 0, window.innerWidth, window.innerHeight,
                ["", "", "", "0px", "", "", "", "", "1", "", "", ""], null, FLAG.FIXED | FLAG.HIDDEN_SCREEN
            ]]]);
        }
        var fullscreen = document.fullscreenElement || null;
        // the nodes of the layer being read
        var out = [];
        var scrollX = window.scrollX || 0;
        var scrollY = window.scrollY || 0;
        var vh = window.innerHeight;
        var top = -vh * BAND;
        var bottom = vh * (1 + BAND);
        var shownLevel = hiddenOfText(privacy, hides, true);
        var sensitive = null;
        var parts = null;
        var hideFrom = function(now) {
            level = now;
            if (now === HIDES.SENSITIVE || now === HIDES.PART) {
                sensitive = sensitive || markTexts(pageTexts(), foundIn, areBeside);
            }
            if (now === HIDES.PART) {
                parts = parts || partTexts(pageTexts(goesOnAsDrawn), sensitive, privacy.showsEnd);
            }
            marked = now === HIDES.PART ? parts : now === HIDES.SENSITIVE ? sensitive : null;
        };
        hideFrom(hiddenOfText(privacy, hides));
        var count = 0;
        var range = document.createRange();
        var mirrored = [];
        // the nodes the page asked to show where all text is hidden, and what is typed anywhere, which is not shown there
        var openedIds = new Set();
        var opened = false;
        var values = [];
        var noteOpened = function(nodes, from) {
            for (var n = from; n < nodes.length; n++) {
                openedIds.add(nodes[n][0]);
            }
        };
        // what is typed in a field and can be shown in cells
        var codes = [];
        // what fields hold that is sensitive
        var typed = [];
        // the nodes in what the page masks or blocks, and whether the element being read is in it
        var hidden = new Set();
        var hiding = false;
        var hide = function(nodes, from) {
            for (var n = from; n < nodes.length; n++) {
                hidden.add(nodes[n][0]);
            }
        };
        // the body's background fills the page (CSS moves it to the canvas), and its own box then has none
        var bodyIsCanvas = false;

        /**
         * Notes what a field holds that the page can show in cells of its own, a character in each: a code's, and that of a
         * field nobody sees.
         * @param {Element} el - a field with a value
         * @param {CSSStyleDeclaration|null} its - its computed style, null when it is in something that is not shown
         * @param {DOMRect} [box] - its box
         */
        function noteCode(el, its, box) {
            var isUnseen = !its || isMirrored(el, its) || Math.min(box.width, box.height) <= 2 || box.right + scrollX <= 0 || box.bottom + scrollY <= 0;
            var isCode = /one-time-code/.test(String(el.autocomplete || ""));
            if ((isUnseen || isCode) && String(el.value).length <= LONGEST_CODE && !/\s/.test(el.value)) {
                codes.push(String(el.value));
            }
        }

        /**
         * @param {Element} el - element to visit
         * @param {number} parentId - nearest recorded ancestor
         * @param {boolean|string} masked - inside cly-mask, or IN_EDITOR
         * @param {boolean} fixedAncestor - inside a fixed element
         * @param {Object|null} clip - the box an ancestor cuts its contents to ({left, top, right, bottom}), if any
         * @param {Object|null} outer - the same for an absolutely placed element in it, which only the
         *   ancestors it is placed in can cut (a menu that drops out of a bar is not cut by the bar)
         * @param {Object} context - the stacking context it is in: {id, layers, start}
         * @param {boolean} inFlex - its parent is a flex or grid container
         */
        function visit(el, parentId, masked, fixedAncestor, clip, outer, context, inFlex) {
            if (count >= MAX_NODES || el.nodeType !== 1) {
                return;
            }
            var tag = el.tagName;
            if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE" || tag === "HEAD" || tag === "META" || tag === "LINK") {
                return;
            }
            var style = window.getComputedStyle(el);
            if (isMirrored(el, style)) {
                mirrored.push({ box: el.getBoundingClientRect(), value: isSecretField(el) ? null : String(el.value) });
            }
            if (sensitive && el.value && isTypedField(el) && !isSecretField(el)) {
                var its = readTyped(String(el.value), el.type + " " + (el.autocomplete || ""));
                typed = its ? typed.concat(its) : typed;
            }
            if (el.value && isTypedField(el)) {
                values.push(String(el.value));
                noteCode(el, style, el.getBoundingClientRect());
            }
            if (style.display === "none" || style.opacity === "0" || isClippedAway(style)) {
                if (style.display !== "none" && el.firstElementChild) {
                    Array.prototype.forEach.call(el.querySelectorAll("input"), function(field) {
                        if (field.value && isTypedField(field)) {
                            noteCode(field, null);
                        }
                    });
                }
                return;
            }
            var rect = el.getBoundingClientRect();
            var near = rect.bottom >= top && rect.top <= bottom;
            if (near && isTurnedAway(el, style)) {
                return;
            }
            var spunAround = spun;
            var fadedAround = faded;
            var shapeAround = shape;
            var hazeAround = haze;
            var hidingAround = hiding;
            var levelAround = level;
            var openedAround = opened;
            var start = out.length;
            if (level !== shownLevel && el.classList && el.classList.contains("cly-show")) {
                hideFrom(shownLevel);
                opened = true;
            }
            hiding = hiding || isHiding(el);
            var layer = el === document.body ? null : layerOf(style, inFlex, near);
            if (isOnTop(el) || el === fullscreen) {
                layer = { z: TOP_LAYER, context: true };
                context = page;
                clip = outer = null;
                spun = 0;
                faded = 1;
                shape = null;
                haze = 0;
                drawBackdrop(el);
            }
            var around = ratio;
            ratio = near ? ratioOf(el, style, rect, around) : around;
            // draw() adds the element's own angle to it, and its children start from both
            if (!layer) {
                draw(el, style, rect, parentId, masked, fixedAncestor, clip, outer, context, false);
                if (hiding && !hidingAround) {
                    hide(out, start);
                }
                hiding = hidingAround;
                if (opened && !openedAround) {
                    noteOpened(out, start);
                }
                opened = openedAround;
                hideFrom(levelAround);
                ratio = around;
                spun = spunAround;
                faded = fadedAround;
                shape = shapeAround;
                haze = hazeAround;
                return;
            }
            var before = out;
            var place = { z: layer.z, nodes: out = [] };
            context.layers.push(place);
            var own = layer.context ? { id: context.id, layers: [], start: 0 } : context;
            draw(el, style, rect, context.id, masked, fixedAncestor, clip, outer, own, layer.context);
            hideFrom(levelAround);
            ratio = around;
            spun = spunAround;
            faded = fadedAround;
            shape = shapeAround;
            haze = hazeAround;
            var box = out[own.start - 1];
            // a box that holds its own text, with something placed behind that text: the text goes on its own
            if (layer.context && box && box[8] !== null && own.layers.some(isBehind)) {
                var blank = box[7].slice();
                [2, 9, 13, 16].forEach(function(at) {
                    if (blank.length > at) {
                        blank[at] = "";
                    }
                });
                blank[0] = "rgba(0, 0, 0, 0)";
                var words = box.slice();
                words[0] = textIdOf(el);
                words[1] = box[0];
                words[7] = blank;
                box[8] = null;
                box[9] = box[9] & ~HIDDEN_TEXT;
                out.splice(own.start, 0, words);
            }
            place.nodes = layer.context ? settle(out, own.start, own.layers) : out;
            if (hiding) {
                hide(place.nodes, 0);
            }
            hiding = hidingAround;
            if (opened && !openedAround) {
                noteOpened(place.nodes, 0);
            }
            opened = openedAround;
            out = before;
        }

        /**
         * What a browser draws under an element of the top layer, over the rest of the page.
         * @param {Element} el - the element
         */
        function drawBackdrop(el) {
            var veil = window.getComputedStyle(el, "::backdrop");
            var fill = veil && veil.display !== "none" ? backgroundOf(veil) : "";
            if (!fill || TRANSPARENT.test(fill)) {
                return;
            }
            page.layers.push({ z: TOP_LAYER, nodes: [[
                generatedIdOf(el, 4), page.id, KIND.SURFACE, 0, 0, window.innerWidth, vh,
                styleOf([fill, veil.color, "", "0px", veil.fontSize, veil.fontWeight, "", "left", veil.opacity, "", veil.lineHeight, ""], ["", "", "", "", backdropOf(veil)]),
                null, FLAG.FIXED
            ]] });
            count++;
        }

        /**
         * Reads an element and what is in it into the layer being read. As visit, and:
         * @param {CSSStyleDeclaration} style - its computed style
         * @param {DOMRect} rect - its box
         * @param {boolean} isContext - context is its own
         */
        function draw(el, style, rect, parentId, masked, fixedAncestor, clip, outer, context, isContext) {
            var tag = el.tagName;
            var content = drawnChildren(el);
            if (el.shadowRoot) {
                shadowRoots.push(el.shadowRoot);
            }
            if (el.shadowRoot && observer && !watched.has(el)) {
                watched.add(el);
                observer.observe(el.shadowRoot, WATCH);
            }
            // an element without a box of its own (a slot): its text's
            var boxless = style.display === "contents";
            if (boxless && ownText(el)) {
                rect = textBox(el, rect, { lineHeight: style.lineHeight, overflowX: "visible", overflowY: "visible" }, range, ratio) || rect;
                rect = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.right - rect.left, height: rect.bottom - rect.top };
            }
            var isFixed = fixedAncestor || style.position === "fixed";
            var classList = el.classList;
            var blocked = classList && classList.contains("cly-block");
            // an editor's text is typed, as a field's is: drawn masked, where it is
            var ownMask = masked === true || isMaskedByPage(el) || el.isContentEditable === true || isPrivateText(el, style);
            // a code editor draws what is typed as page text: masked, but for its line numbers
            if (!ownMask) {
                ownMask = (masked === IN_EDITOR || isTypedEditor(el)) && !isEditorGutter(el) ? IN_EDITOR : false;
            }
            var nowMasked = level >= HIDES.TEXT || ownMask;
            var hiddenFlag = nowMasked ? FLAG.MASKED : level === HIDES.PART ? FLAG.PART : 0;
            if (style.position === "fixed") {
                clip = outer = shape;
            }
            else if (style.position === "absolute") {
                clip = outer;
            }
            var clipPath = rect.bottom >= top && rect.top <= bottom ? style.clipPath : "none";
            var inset = clipPath && clipPath !== "none" ? insetOf(clipPath, rect, ratio) : null;
            if (inset) {
                clip = overlapOf(clip, inset);
            }
            // (what is in a hidden element can be set to be visible, so its children are still read)
            var inBand = rect.bottom >= top && rect.top <= bottom && rect.width > 0 && rect.height > 0 && style.visibility === "visible";
            // cut away whole, or but for less than a pixel
            if (clip && (Math.min(rect.bottom, clip.bottom) - Math.max(rect.top, clip.top) < Math.min(1, rect.height / 2) || Math.min(rect.right, clip.right) - Math.max(rect.left, clip.left) < Math.min(1, rect.width / 2))) {
                inBand = false;
            }
            var kind = blocked ? KIND.BLOCKED : kindOf(el);
            if (inBand && kind === KIND.IMAGE && tag.toLowerCase() === "svg" && isEmptyDrawing(el)) {
                inBand = false;
            }
            // an empty box shown through a mask of gradients is a fade or a thin ring: drawn whole, it would cover the page
            if (inBand && kind === KIND.SURFACE && !el.firstElementChild && !el.shadowRoot && isMasked(style) && !hasPicture(style.maskImage || style.webkitMaskImage) && !hasPicture(style.backgroundImage) && Math.max(rect.width, rect.height) > 64 && !/\S/.test(el.textContent || "")) {
                inBand = false;
            }
            // an icon: a mask in one colour, or a picture as the background of an empty element
            var icon = false;
            // (a mask cut from a picture is an icon whatever the element holds: a name for screen readers)
            if (inBand && kind === KIND.SURFACE && hasPicture(style.maskImage || style.webkitMaskImage) && rect.width <= 200 && rect.height <= 200) {
                icon = true;
                kind = KIND.IMAGE;
            }
            else if (inBand && kind === KIND.SURFACE && !el.firstElementChild && !el.shadowRoot && (isMasked(style) || hasPicture(style.backgroundImage))) {
                // written white space with a picture behind it is an editor's indent guide, not an icon
                icon = !/\S/.test(el.textContent || "") && !(el.textContent && /^(pre|break)/.test(style.whiteSpace));
                if (icon) {
                    kind = KIND.IMAGE;
                }
            }
            // a closed <details> shows its summary only: the rest is laid out but not painted
            var closedDetails = tag === "DETAILS" && !el.open;
            // (what is not near the screen is not recorded: its text and its look are not read either)
            var text = !inBand || icon || kind === KIND.FIELD || kind === KIND.MEDIA || blocked || closedDetails || style.fontSize === "0px" ? "" : ownText(el, marked);
            if (text && kind === KIND.SURFACE && !el.firstElementChild && isIconName(level === HIDES.PART ? ownText(el) : text, style.fontFamily)) {
                text = "";
                icon = true;
                kind = KIND.IMAGE;
            }
            // an input button's label is its value, which the page sets, not the user
            if (kind === KIND.BUTTON && el.tagName === "INPUT" && !text) {
                text = shownAlone(String(el.value || "").replace(/\s+/g, " ").trim()).slice(0, MAX_TEXT);
            }
            // (a text set in columns is not laid flat)
            tilt = rect.bottom >= top && rect.top <= bottom && !/^(vertical|sideways)-/.test(style.writingMode) ? tiltOf(spun + angleOf(style)) : 0;
            tiltSaid = tilt ? String(tilt) : "";
            var flatRect = tilt ? flatBox(el, rect) : rect;
            var shadow = inBand ? shadowOf(style) : "none";
            var significant = inBand && (kind !== KIND.SURFACE || text || !TRANSPARENT.test(style.backgroundColor) || hasBorder(style) || shadow !== "none" || style.backgroundImage !== "none");
            var id = parentId;
            var boxAt = out.length;
            if (significant) {
                id = idOf(el);
                var flags = 0;
                if (isFixed) {
                    flags |= FLAG.FIXED;
                }
                var shown = null;
                if (text) {
                    text = transformText(text, style.textTransform, el);
                    shown = nowMasked ? maskText(text) : text;
                    flags |= hiddenFlag;
                }
                if (kind === KIND.FIELD) {
                    flags |= FLAG.FIELD;
                    // looked at while it is still empty, too: it is a secret from then on
                    isSecretField(el);
                    // the value is never recorded; a placeholder is the page's text, not the user's
                    if (el.placeholder && !el.value) {
                        shown = nowMasked ? maskText(el.placeholder) : shownAlone(el.placeholder).slice(0, MAX_TEXT);
                    }
                    else if (tag === "SELECT") {
                        var choice = el.options[el.selectedIndex];
                        var label = choice ? String(choice.text).slice(0, MAX_TEXT) : "";
                        // the first entry without a value is the page's "please select"; any other was chosen
                        shown = (choice && el.selectedIndex === 0 && !el.value && !nowMasked ? shownAlone(label) : maskText(label)) || null;
                    }
                    else if (el.value && el.type !== "checkbox" && el.type !== "radio") {
                        // only the length of what was typed, and not even that for a secret
                        shown = maskedValue(el);
                    }
                    if ((el.type === "checkbox" || el.type === "radio") && el.checked) {
                        flags |= FLAG.CHECKED;
                    }
                }
                var font = fontStack(style.fontFamily);
                var blurHere = blurred(style);
                var decoration = decorationOf(style);
                var ink = inkOf(style);
                // a text turned on its side is drawn in its element's box
                var turn = shown && (kind === KIND.SURFACE || kind === KIND.BUTTON) && !el.firstElementChild ? turnOf(style, spun) : "";
                var direction = style.direction === "rtl" ? "rtl" : "";
                var isTick = el.type === "checkbox" || el.type === "radio";
                // a field without a border says so: a player gives one that says nothing a border of its own
                var sides = kind === KIND.FIELD && !isTick && !hasBorder(style) ? ";;;" : sidesOf(style);
                var padding = kind === KIND.FIELD && !isTick ? paddingOf(style, ratio, tag === "TEXTAREA") : "";
                var fontSize = drawnSize(style.fontSize, ratio);
                var lineHeight = drawnSize(style.lineHeight, ratio);
                var offsetX = isFixed ? 0 : scrollX;
                var offsetY = isFixed ? 0 : scrollY;
                // a text that does not start at the box's corner is drawn where it is, as a node of its own
                var textAt = null;
                // a text over several lines, or in several pieces around child elements: its lines
                var pieces = null;
                // the text runs on past the end of its box, where the page cuts it
                var cutFlags = 0;
                var beside = false;
                if (shown && !turn && (kind === KIND.SURFACE || kind === KIND.BUTTON)) {
                    pieces = [];
                    var letters = parseFloat(fontSize) * 1.2;
                    // the rects around a tilted text's lines lie over each other: its lines are read laid flat
                    var flat = tilt ? function(r) {
                        return laidFlat(r, tilt, letters);
                    } : null;
                    for (var c = 0; c < content.length; c++) {
                        var part = content[c];
                        beside = beside || part.nodeType === 1;
                        if (part.nodeType === 3 && /\S/.test(part.nodeValue)) {
                            selectText(part, range);
                            var partLines = linesOf(tilt ? flatRects(range.getClientRects(), letters) : range.getClientRects());
                            if (partLines.length) {
                                pieces.push({ node: part, lines: partLines });
                            }
                        }
                    }
                    // one piece on one line is drawn in the element's box, unless the element is inline: its
                    // box is as high as its letters, not as its line, and the text would sit lower. Nor when
                    // it shares the box with an element (a button's icon or count), which moves it aside
                    if (!pieces.length || (!tilt && pieces.length < 2 && pieces[0].lines.length < 2 && !beside && !boxless && (style.display !== "inline" || kind === KIND.BUTTON))) {
                        pieces = null;
                    }
                }
                // a button's text the page does not draw in the middle of it
                if (shown && kind === KIND.BUTTON && !pieces && !turn && tag !== "INPUT") {
                    var words = textBox(el, rect, style, range, ratio);
                    if (words && !words.cut && Math.abs(words.left + words.right - rect.left - rect.right) > 8) {
                        textAt = words;
                    }
                }
                if (shown && kind === KIND.SURFACE && !pieces && !turn) {
                    var box = textBox(el, rect, style, range, ratio);
                    // a line an ancestor cuts away, as with the lines of pieces: its middle is outside that box
                    if (box && clip && ((box.top + box.bottom) / 2 < clip.top || (box.top + box.bottom) / 2 > clip.bottom)) {
                        box = null;
                    }
                    // or one with no place in its box: moved out of it, for screen readers only
                    if (!box) {
                        shown = null;
                    }
                    if (box && box.cut) {
                        cutFlags = FLAG.CLIP | (style.textOverflow === "ellipsis" ? FLAG.ELLIPSIS : 0);
                    }
                    if (box && (Math.abs(box.left - rect.left) > TEXT_OFFSET || Math.abs(box.top - rect.top) > TEXT_OFFSET)) {
                        textAt = box;
                    }
                }
                // a box an ancestor cuts: the part of it that shows, unless its text is laid out in it
                var cutAt = !tilt && (kind === KIND.SURFACE || kind === KIND.IMAGE || kind === KIND.MEDIA || kind === KIND.FRAME || kind === KIND.BLOCKED) && (!shown || textAt || pieces) ? cutOf(rect, clip) : null;
                var seen = cutAt ? { left: Math.max(rect.left, clip.left), top: Math.max(rect.top, clip.top), right: Math.min(rect.right, clip.right), bottom: Math.min(rect.bottom, clip.bottom) } : tilt ? laidBack(flatRect, tilt) : rect;
                var fill = (icon && isMasked(style)) || (bodyIsCanvas && el === document.body) ? "rgba(0, 0, 0, 0)" : backgroundOf(style);
                var bordered = hasBorder(style);
                // corners show on a box that draws something, and a blur behind one that is see-through
                var boxed = bordered || shadow !== "none" || !TRANSPARENT.test(fill);
                var backdrop = boxed && /rgba|\/|gradient/.test(fill) ? backdropOf(style) : "";
                var styleKey = styleOf([
                    fill, ink,
                    style.borderTopWidth !== "0px" && !(cutAt && cutAt.Top) ? style.borderTopWidth + " " + style.borderTopStyle + " " + style.borderTopColor : "",
                    boxed || kind !== KIND.SURFACE ? drawnSize(radiusOf(style, cutAt), ratio) : "0px", fontSize, style.fontWeight, font, style.textAlign,
                    shownOf(style.opacity), shadow === "none" ? "" : shadow, lineHeight, decoration
                ], [direction, cutAt && bordered ? sidesOf(style, cutAt) || ";;;" : sides, padding, turn, backdrop, shown && !textAt && !pieces && kind === KIND.SURFACE && textCutOf(rect, clip) || shadowCutOf(shadow, seen, clip), blurHere, tiltSaid]);
                if (tag === "VIDEO") {
                    flags |= FLAG.VIDEO;
                }
                if (kind === KIND.IMAGE && isDrawing(el, style)) {
                    flags |= FLAG.DRAWING;
                }
                if ((kind === KIND.SURFACE || kind === KIND.BUTTON) && hasPictureGround(style, rect)) {
                    flags |= FLAG.PICTURE;
                }
                else if (kind === KIND.SURFACE && isTexture(style, rect)) {
                    flags |= FLAG.TEXTURE;
                }
                // an inline box that goes on over lines (code in a paragraph) is one box on each, not one around them all
                var strips = kind === KIND.SURFACE && style.display === "inline" && !blocked && (bordered || !TRANSPARENT.test(fill)) ? stripsOf(el) : null;
                if (strips) {
                    var stripStyle = styleKey.slice();
                    stripStyle[9] = "";
                    styleKey = styleKey.slice();
                    [0, 2, 9, 13].forEach(function(at) {
                        if (styleKey.length > at) {
                            styleKey[at] = at ? "" : "rgba(0, 0, 0, 0)";
                        }
                    });
                }
                out.push([
                    id, parentId, kind,
                    Math.round(seen.left + offsetX),
                    Math.round(seen.top + offsetY),
                    Math.round(seen.right - seen.left), Math.round(seen.bottom - seen.top),
                    styleKey, textAt || pieces ? null : shown, textAt || pieces ? flags & ~HIDDEN_TEXT : flags | cutFlags
                ]);
                boxAt = out.length;
                for (var s = 0; strips && s < strips.length && count < MAX_NODES; s++) {
                    var strip = tilt ? laidBack(laidFlat(strips[s], tilt, parseFloat(fontSize) * 1.2), tilt) : strips[s];
                    out.push([
                        generatedIdOf(el, 5 + s), id, KIND.SURFACE,
                        Math.round(strip.left + offsetX), Math.round(strip.top + offsetY),
                        Math.round(strip.width), Math.round(strip.height), stripStyle, null, flags & FLAG.FIXED
                    ]);
                    count++;
                }
                if (pieces) {
                    var clips = style.overflowX !== "visible" || style.overflowY !== "visible";
                    var tab = /^(pre|pre-wrap|break-spaces)$/.test(style.whiteSpace) ? parseInt(style.tabSize, 10) || 8 : 0;
                    var leading = parseFloat(lineHeight) || 0;
                    var lineStyles = {};
                    var lineStyleOf = function(cutText, larger) {
                        if (larger) {
                            return styleOf(["rgba(0, 0, 0, 0)", ink, "", "0px", Math.round(parseFloat(fontSize) * larger) + "px", style.fontWeight, font, direction ? "right" : "left", shownOf(style.opacity), "", "normal", decoration], [direction, "", "", "", "", "", "", tiltSaid]);
                        }
                        lineStyles[cutText] = lineStyles[cutText] || styleOf(["rgba(0, 0, 0, 0)", ink, "", "0px", fontSize, style.fontWeight, font, direction ? "right" : "left", shownOf(style.opacity), "", lineHeight, decoration], [direction, "", "", "", "", cutText, blurHere, tiltSaid]);
                        return lineStyles[cutText];
                    };
                    var from = Math.max(clips ? rect.left : -Infinity, clip ? clip.left : -Infinity);
                    var to = Math.min(clips ? rect.right : Infinity, clip ? clip.right : Infinity);
                    var cutLine = FLAG.CLIP | (clips && style.textOverflow === "ellipsis" || clip && clip.ellipsis ? FLAG.ELLIPSIS : 0);
                    var isNear = function(at) {
                        var its = tilt ? laidBack(at, tilt) : at;
                        return its.bottom >= top && its.top <= bottom;
                    };
                    for (var p = 0; p < pieces.length; p++) {
                        var texts = lineTextsOf(pieces[p].node, pieces[p].lines, range, tab, flat, isNear);
                        for (var l = 0; l < pieces[p].lines.length && count < MAX_NODES; l++) {
                            var line = tilt ? laidBack(pieces[p].lines[l], tilt) : pieces[p].lines[l];
                            if (!texts[l] || line.bottom < top || line.top > bottom) {
                                continue;
                            }
                            // a line an ancestor cuts away: its middle is outside that box
                            var middleY = (line.top + line.bottom) / 2;
                            if (clip && (middleY < clip.top || middleY > clip.bottom || line.right <= clip.left || line.left >= clip.right)) {
                                continue;
                            }
                            // a line the element cuts away (a label kept for screen readers only)
                            if (clips && (Math.min(line.right, rect.right) - Math.max(line.left, rect.left) < 8 || Math.min(line.bottom, rect.bottom) - Math.max(line.top, rect.top) < 4)) {
                                continue;
                            }
                            var after = !l && pieces[p].lines[1];
                            // (Firefox makes the box of a large letter only as high as the letter, so its style tells the size too)
                            var larger = after && isLargeLetter(line, after)
                                ? Math.max((line.bottom - line.top) / (after.bottom - after.top), parseFloat(window.getComputedStyle(el, "::first-letter").fontSize) / parseFloat(style.fontSize))
                                : 0;
                            var lineHeightPx = larger ? line.bottom - line.top : Math.max(leading, line.bottom - line.top);
                            var lineId = lineIdOf(pieces[p].node, l);
                            var drawn = transformText(texts[l], style.textTransform, el);
                            // nothing but the rest of what was found on the line before
                            if (marked && !nowMasked && !labelFound(drawn).trim()) {
                                continue;
                            }
                            var cut = isCut(line.left, line.right, from, to, style.direction);
                            var lineLeft = cut ? Math.max(line.left, from) : line.left;
                            var lineRight = cut ? Math.min(line.right, to) : line.right;
                            // the box is the line as the page drew it: a replay narrows a wider font to it
                            out.push([
                                lineId, id, KIND.TEXT,
                                Math.round(lineLeft + offsetX),
                                Math.round(line.top - (lineHeightPx - (line.bottom - line.top)) / 2 + offsetY),
                                Math.ceil(lineRight - lineLeft) + 1,
                                Math.ceil(lineHeightPx),
                                lineStyleOf(cut || tilt ? "" : textCutOf(line, { left: from, right: to, top: clip ? clip.top : -Infinity, bottom: clip ? clip.bottom : Infinity }), larger), nowMasked ? maskText(drawn) : drawn, flags & (FLAG.FIXED | HIDDEN_TEXT) | (cut ? cutLine : 0)
                            ]);
                            count++;
                        }
                    }
                }
                if (textAt) {
                    var textId = textIdOf(el);
                    // the box is the text as the page drew it: a replay narrows a wider font to it
                    out.push([
                        textId, id, KIND.TEXT,
                        Math.round(textAt.left + offsetX),
                        Math.round(textAt.top + offsetY),
                        Math.ceil(textAt.right - textAt.left) + (cutFlags ? 0 : 1),
                        Math.ceil(textAt.bottom - textAt.top),
                        styleOf(["rgba(0, 0, 0, 0)", ink, "", "0px", fontSize, style.fontWeight, font, style.textAlign, shownOf(style.opacity), "", lineHeight, decoration], [direction, "", "", "", "", cutFlags ? "" : textCutOf(textAt, clip), blurHere]),
                        shown, flags & (FLAG.FIXED | HIDDEN_TEXT) | cutFlags
                    ]);
                    count++;
                }
                count++;
            }
            if (isContext) {
                context.id = id;
                context.start = boxAt;
            }
            var parts = [];
            if (inBand && style.display === "list-item" && style.listStyleType !== "none" && !blocked) {
                parts[2] = listMarkerOf(el, style, range);
            }
            if (inBand && kind === KIND.BUTTON && !text && !el.firstElementChild) {
                parts[3] = pictureOf(style, flatRect);
                if (parts[3]) {
                    parts[3].text = null;
                    parts[3].style = style;
                    parts[3].kind = KIND.IMAGE;
                }
            }
            // (an element without a size can still have a box placed by its stylesheet: the veil under a menu)
            var bare = !inBand && !rect.height && rect.bottom >= top && rect.top <= bottom && style.visibility === "visible";
            var className = (inBand || bare) && (kind === KIND.SURFACE || kind === KIND.BUTTON) && !closedDetails ? el.getAttribute("class") || "" : null;
            if (className !== null && (full || ungenerated.get(el) !== className)) {
                var none = true;
                for (var g = 0; g < 2; g++) {
                    var made = generatedOf(el, g, flatRect, style, range);
                    none = none && made === undefined;
                    parts[g] = bare && made && made.z === undefined ? null : made;
                }
                if (none) {
                    ungenerated.set(el, className);
                }
                else {
                    ungenerated.delete(el);
                }
            }
            var inner = clip;
            // a mask or a clip path shows nothing outside the element's box either, wherever it is placed
            // (an inset() is in clip already)
            var shaped = inBand && (isMasked(style) || (!inset && !!clipPath && clipPath !== "none"));
            var cutsX = shaped || style.overflowX !== "visible";
            var cutsY = shaped || style.overflowY !== "visible";
            // (overflow does nothing to an inline element, nor to one without a box; a box of no height cuts all of it)
            if ((cutsX || cutsY) && el !== document.body && style.display !== "inline" && !boxless) {
                inner = {
                    left: Math.max(clip ? clip.left : -Infinity, cutsX ? rect.left : -Infinity),
                    top: Math.max(clip ? clip.top : -Infinity, cutsY ? rect.top : -Infinity),
                    right: Math.min(clip ? clip.right : Infinity, cutsX ? rect.right : Infinity),
                    bottom: Math.min(clip ? clip.bottom : Infinity, cutsY ? rect.bottom : Infinity)
                };
                inner.ellipsis = style.textOverflow === "ellipsis";
            }
            var leaned = tilt;
            var generate = function(m) {
                var made = parts[m];
                if (!made) {
                    return;
                }
                if (leaned && !made.fixed) {
                    var laid = laidBack({ left: made.left, top: made.top, right: made.left + made.width, bottom: made.top + made.height }, leaned);
                    made.left = laid.left;
                    made.top = laid.top;
                }
                // one placed in an ancestor is cut as that ancestor's contents are, any other as the element's
                var within = made.fixed ? null : made.inside === false ? outer : inner;
                var stays = isFixed || made.fixed;
                var textCut = "";
                if (within) {
                    textCut = made.text && !leaned ? textCutOf({ left: made.left, top: made.top, right: made.left + made.width, bottom: made.top + made.height }, within) : "";
                    var left = Math.max(made.left, within.left);
                    var right = Math.min(made.left + made.width, within.right);
                    var upper = Math.max(made.top, within.top);
                    var lower = Math.min(made.top + made.height, within.bottom);
                    if (right <= left || lower <= upper) {
                        return;
                    }
                    if (made.kind === KIND.SURFACE && !made.text && !leaned) {
                        made.left = left;
                        made.top = upper;
                        made.width = right - left;
                        made.height = lower - upper;
                    }
                }
                var madeStyle = made.style;
                var madeId = generatedIdOf(el, m);
                var madeRtl = madeStyle.direction === "rtl" ? "rtl" : "";
                var placed = made.z !== undefined;
                var node = [
                    madeId, placed ? context.id : id, made.kind,
                    Math.round(made.left + (stays ? 0 : scrollX)),
                    Math.round(made.top + (stays ? 0 : scrollY)),
                    Math.ceil(made.width), Math.ceil(made.height),
                    styleOf([
                        m >= 2 || (made.kind === KIND.IMAGE && isMasked(madeStyle)) ? "rgba(0, 0, 0, 0)" : backgroundOf(madeStyle), inkOf(madeStyle),
                        m < 2 && madeStyle.borderTopWidth !== "0px" ? madeStyle.borderTopWidth + " " + madeStyle.borderTopStyle + " " + madeStyle.borderTopColor : "",
                        drawnSize(radiusOf(madeStyle), ratio), drawnSize(madeStyle.fontSize, ratio), madeStyle.fontWeight, fontStack(madeStyle.fontFamily), made.align || (madeRtl ? "right" : "left"),
                        shownOf(m < 2 ? String(parseFloat(madeStyle.opacity) * parseFloat(style.opacity)) : madeStyle.opacity), m >= 2 || madeStyle.boxShadow === "none" ? "" : madeStyle.boxShadow, made.line || drawnSize(madeStyle.lineHeight, ratio), decorationOf(madeStyle)
                    ], [madeRtl, m >= 2 ? "" : sidesOf(madeStyle), "", made.turn || "", "", textCut || (m < 2 ? shadowCutOf(madeStyle.boxShadow, { left: made.left, top: made.top, right: made.left + made.width, bottom: made.top + made.height }, within) : ""), blurred(madeStyle), leaned && !made.fixed ? String(leaned) : ""]),
                    made.text && nowMasked ? maskText(made.text) : made.text && shownAlone(made.text),
                    (stays ? FLAG.FIXED : 0) | (made.text ? hiddenFlag : 0)
                ];
                if (placed) {
                    context.layers.push({ z: made.z, nodes: [node] });
                    if (hiding) {
                        hidden.add(madeId);
                    }
                }
                else {
                    out.push(node);
                }
                count++;
            };
            generate(3);
            generate(2);
            generate(0);
            if (blocked || kind === KIND.FIELD || kind === KIND.IMAGE || kind === KIND.MEDIA || kind === KIND.FRAME) {
                return;
            }
            // contents that are laid out but not painted
            if (style.contentVisibility === "hidden") {
                return;
            }
            // what cuts an absolutely placed element: what cuts the element it is placed in
            var holds = inner === outer || shaped || !!inset || style.position !== "static" || (style.transform && style.transform !== "none") || (style.filter && style.filter !== "none");
            var innerOuter = holds ? inner : outer;
            var flex = /flex|grid/.test(style.display);
            var spunHere = spun;
            var shapeAroundHere = shape;
            var hazeHere = haze;
            var fadedHere = faded;
            // (what is far from the screen is not recorded: its looks say nothing to its contents)
            if (content.length && rect.bottom >= top && rect.top <= bottom) {
                spun += angleOf(style);
                haze = Math.max(haze, blurOf(style));
            }
            if (style.opacity !== "1") {
                faded *= parseFloat(style.opacity);
            }
            if (inset || shaped) {
                shape = overlapOf(shape, inset || rect);
            }
            // elements far outside the band can still have visible (e.g. fixed) children
            for (var k = 0; k < content.length; k++) {
                var child = content[k];
                if (child.nodeType !== 1 || (closedDetails && child.tagName !== "SUMMARY")) {
                    continue;
                }
                visit(child, id, ownMask, isFixed, inner, innerOuter, context, flex);
            }
            spun = spunHere;
            shape = shapeAroundHere;
            haze = hazeHere;
            faded = fadedHere;
            generate(1);
        }

        if (document.body) {
            // the page's own background: the root element's, or the body's, which then fills the page too
            var root = window.getComputedStyle(document.documentElement);
            var canvas = backgroundOf(root);
            if (TRANSPARENT.test(canvas) && !hasPicture(root.backgroundImage)) {
                canvas = backgroundOf(window.getComputedStyle(document.body));
                bodyIsCanvas = true;
            }
            if (!TRANSPARENT.test(canvas) || hasPicture(root.backgroundImage)) {
                var canvasId = idOf(document.documentElement);
                var whole = document.documentElement.getBoundingClientRect();
                var flags = hasPictureGround(root, whole) ? FLAG.PICTURE : isTexture(root, whole) ? FLAG.TEXTURE : 0;
                out.push([
                    canvasId, 0, KIND.SURFACE, 0, 0,
                    Math.max(document.documentElement.scrollWidth, window.innerWidth), Math.max(document.documentElement.scrollHeight, vh),
                    [canvas, root.color, "", "0px", root.fontSize, root.fontWeight, "", "left", "1", "", root.lineHeight, ""], null, flags
                ]);
            }
            var page = { id: 0, layers: [], start: out.length };
            // (the whole page can be masked at its root)
            var allMasked = isMaskedByPage(document.documentElement);
            hiding = allMasked;
            visit(document.body, 0, allMasked, false, null, null, page, false);
            // some scripts put their windows and bars beside the body
            Array.prototype.forEach.call(document.documentElement.children, function(beside) {
                if (beside !== document.body && beside.tagName !== "HEAD") {
                    visit(beside, 0, allMasked, false, null, null, page, false);
                }
            });
            out = settle(out, page.start, page.layers);
        }
        var scene = new Map();
        out.forEach(function(node) {
            scene.set(node[0], node);
        });
        mirrored.forEach(function(copied) {
            var field = copied.box;
            scene.forEach(function(node) {
                var fixed = node[9] & FLAG.FIXED;
                var x = node[3] + node[5] / 2 - (fixed ? 0 : scrollX);
                var y = node[4] + node[6] / 2 - (fixed ? 0 : scrollY);
                if (node[8] && node[2] <= KIND.TEXT && !(node[9] & FLAG.MASKED) && y > field.top && y < field.bottom && x > field.left && x < field.right && (copied.value === null || node[9] & FLAG.PART || isCopyOf(node[8], copied.value))) {
                    node[8] = maskText(node[8]);
                    node[9] = node[9] & ~FLAG.PART | FLAG.MASKED;
                }
            });
        });
        openedIds.forEach(function(id) {
            var node = scene.get(id);
            if (node && node[8] && node[2] !== KIND.FIELD && !(node[9] & FLAG.MASKED) && values.some(function(value) {
                return value.trim().length >= LEAST_COPY && isCopyOf(node[8], value);
            })) {
                node[8] = maskText(node[8]);
                node[9] = node[9] & ~FLAG.PART | FLAG.MASKED;
            }
        });
        // (every single character, not only the code's own: which of them is hidden would tell)
        scene.forEach(codes.length ? function(node) {
            var text = node[8] && node[2] !== KIND.FIELD && !(node[9] & FLAG.MASKED) ? node[8].trim() : "";
            if (/^[\p{L}\p{N}]$/u.test(text) || (text.length >= LEAST_CODE && codes.indexOf(text.replace(/[\s-]/g, "")) !== -1)) {
                node[8] = maskText(node[8]);
                node[9] = node[9] & ~FLAG.PART | FLAG.MASKED;
            }
        } : function() {});
        if (sensitive) {
            scene.forEach(function(node) {
                if (node[8]) {
                    if (typed.length && node[2] !== KIND.FIELD && !(node[9] & FLAG.MASKED)) {
                        node[8] = markTyped(node[8], typed);
                    }
                    node[9] |= hasLabel(node[8]) ? FLAG.SENSITIVE : 0;
                    node[8] = labelFound(node[8]) || null;
                }
            });
        }
        marked = null;
        holdLooks(scene, hidden, previous, hiddenBefore);
        hiddenBefore = hidden;
        return scene;
    }

    /**
     * Capture now and hand the frame to the sink.
     * @param {boolean} full - a keyframe (the whole scene) rather than a diff
     */
    function capture(full) {
        if (!running || !sink) {
            return;
        }
        var started = clock();
        var hidBefore = hides;
        hides = document.documentElement.classList.contains("cly-block") ? HIDES.ALL : screens ? screens.now() : HIDES.NOTHING;
        if (hides > hidBefore && previous.size) {
            // the screen can have been drawn before the address named it
            sink.hide(started - CHANGE_MS);
            previous = new Map();
            full = true;
        }
        if (screens) {
            screens.look();
        }
        if (screens && screens.isSettling()) {
            zoneFree.clearTimer(unhiding);
            unhiding = zoneFree.setTimer(schedule, CHANGE_MS);
        }
        var scene = readScene(full);
        var upserts = [];
        var removes = [];
        var moved = {};
        if (!full) {
            var place = new Map();
            previous.forEach(function(_node, id) {
                place.set(id, place.size);
            });
            var stayed = [];
            scene.forEach(function(_node, id) {
                if (place.has(id)) {
                    stayed.push(id);
                }
            });
            Object.keys(movedOf(stayed.map(function(id) {
                return place.get(id);
            }))).forEach(function(at) {
                moved[stayed[at]] = true;
            });
        }
        var after = 0;
        scene.forEach(function(node, id) {
            var before = previous.get(id);
            if (full) {
                upserts.push(node);
            }
            else if (!before || moved[id]) {
                upserts.push(node.concat(after));
            }
            else if (JSON.stringify(before) !== JSON.stringify(node)) {
                upserts.push(node);
            }
            after = id;
        });
        if (!full) {
            previous.forEach(function(_node, id) {
                if (!scene.has(id)) {
                    removes.push(id);
                }
            });
        }
        previous = scene;
        lookAgain();
        if (!full && !upserts.length && !removes.length) {
            return;
        }
        var frame = {
            t: started,
            full: full,
            docW: hides === HIDES.ALL ? window.innerWidth : Math.max(document.documentElement.scrollWidth, window.innerWidth),
            docH: hides === HIDES.ALL ? window.innerHeight : Math.max(document.documentElement.scrollHeight, window.innerHeight),
            upserts: upserts,
            removes: removes,
            captureMs: clock() - started
        };
        if (full) {
            sink.keyframe(started, frame);
        }
        else {
            sink.delta(started, frame);
        }
    }

    /** What was read in the middle of an animation is read again once it ends. */
    function lookAgain() {
        zoneFree.clearTimer(settling);
        var left = looks < MOST_LOOKS ? animationsLeft([document].concat(shadowRoots)) : 0;
        settling = left ? zoneFree.setTimer(function() {
            settling = null;
            looks++;
            schedule();
        }, left) : null;
    }

    /** Something on the page changed. */
    function changed() {
        looks = 0;
        schedule();
    }

    /** Coalesce bursts of changes into one capture. */
    function schedule() {
        // (nobody sees a tab in the background: it is read again once it is back)
        if (pending || !running || document.visibilityState === "hidden") {
            return;
        }
        pending = zoneFree.setTimer(function() {
            pending = null;
            capture(false);
        }, 200);
    }

    /**
     * @param {Object} target - event target
     * @param {string} type - event
     * @param {function} fn - listener
     */
    function listen(target, type, fn) {
        zoneFree.listen(target, type, fn, true);
        listeners.push([target, type, fn]);
    }

    return {
        name: "countly-wire",
        version: VERSION,
        format: "cly-wire/1",

        /**
         * Begin observing; frames go to sink.keyframe / sink.delta.
         * @param {Object} frameSink - {keyframe(t, frame), delta(t, frame)}
         */
        start: function(frameSink) {
            sink = frameSink;
            running = true;
            watched = new WeakSet();
            previous = new Map();
            var Observer = zoneFree.mutationObserver();
            if (Observer) {
                observer = new Observer(guard(changed));
                observer.observe(document.documentElement, WATCH);
            }
            listen(window, "scroll", changed);
            listen(window, "resize", changed);
            listen(document, "visibilitychange", changed);
            listen(document, "input", changed);
            listen(document, "change", changed);
            // a finished transition or animation changes no markup, but what it moved or faded in
            // is on screen now (a site's headline animated in at load); an infinite animation
            // never ends, so it does not keep the scene busy
            listen(document, "transitionend", changed);
            listen(document, "animationend", changed);
            // a stylesheet or a picture that arrives late changes the layout, and no markup
            listen(document, "load", function(e) {
                if (e.target && /^(LINK|IMG)$/.test(e.target.tagName)) {
                    changed();
                }
            });
            if (privacy.screens && privacy.screens.length) {
                // an address that changes after its screen was drawn changes nothing else on the page
                var address = window.location.href;
                looking = zoneFree.setRepeat(function() {
                    if (window.location.href !== address) {
                        address = window.location.href;
                        capture(false);
                    }
                }, LOOK_INTERVAL);
            }
            capture(true);
        },

        /** A full snapshot now: the start of a new chunk. */
        keyframe: function() {
            capture(true);
        },

        stop: function() {
            running = false;
            if (observer) {
                observer.disconnect();
                observer = null;
            }
            zoneFree.clearTimer(pending);
            pending = null;
            zoneFree.clearTimer(settling);
            settling = null;
            zoneFree.clearTimer(unhiding);
            zoneFree.clearRepeat(looking);
            listeners.forEach(function(l) {
                zoneFree.unlisten(l[0], l[1], l[2], true);
            });
            listeners = [];
        },

        /**
         * @param {Element} root - element
         * @returns {Set} the ids of what was recorded of it and of what is in it
         */
        recordedIds: function(root) {
            var found = new Set();
            eachIdOf(root, function(id) {
                found.add(id);
            });
            return found;
        },

        /**
         * The words on an element as the last scene has them, so with all that is hidden there.
         * @param {Element} el - element
         * @param {boolean} ownOnly - only its own, not those on the elements in it
         * @returns {Object} {text, ids}: its texts in reading order, "" when only placeholders are left of them, and the ids
         * of the nodes that had them
         */
        wordsOf: function(el, ownOnly) {
            var text = "";
            var from = [];
            eachIdOf(el, function(id) {
                var node = previous.get(id);
                if (node && node[8]) {
                    text = (text + " " + node[8]).replace(/\s+/g, " ").trim();
                    from.push(id);
                }
                return text.length >= MOST_WORDS;
            }, ownOnly);
            // (not half of a character of two parts)
            text = text.slice(0, MOST_WORDS).replace(/[\uD800-\uDBFF]$/, "").trim();
            return { text: /[^*\s]/.test(text) ? text : "", ids: from };
        },

        /**
         * One chunk's data from its keyframe and deltas, with the styles deduplicated into a table.
         * @param {Array} frames - frames the sink collected for the chunk, keyframe first
         * @returns {Object} {styles, frames}
         */
        packChunk: function(frames) {
            var styles = [];
            var index = new Map();
            var styleIndex = function(key) {
                var k = JSON.stringify(key);
                if (!index.has(k)) {
                    index.set(k, styles.length);
                    styles.push(key);
                }
                return index.get(k);
            };
            return {
                ordered: 1,
                styles: styles,
                frames: frames.map(function(f) {
                    return [f.t, f.full ? 1 : 0, f.docW, f.docH, f.upserts.map(function(n) {
                        var packed = [n[0], n[1], n[2], n[3], n[4], n[5], n[6], styleIndex(n[7]), n[8], n[9]];
                        return n.length > 10 ? packed.concat(n[10]) : packed;
                    }), f.removes];
                }),
                captureMs: frames.reduce(function(sum, f) {
                    return sum + (f.captureMs || 0);
                }, 0)
            };
        }
    };
}

/**
 * Masks the texts of nodes that are recorded already.
 * @param {Array} nodes - upserts of a frame, changed in place
 * @param {Set} hidden - the ids of those to mask
 */
function maskRecorded(nodes, hidden) {
    nodes.forEach(function(node, at) {
        if (hidden.has(node[0]) && node[8]) {
            node = node.slice();
            node[8] = maskText(node[8]);
            node[9] = node[9] & ~(FLAG.PART | FLAG.SENSITIVE) | FLAG.MASKED;
            nodes[at] = node;
        }
    });
}

export { maskRecorded, createWireRecorder, holdLooks, maskedValue, linesOf, splitLines, decorationOf, sidesOf, generatedText, isCut, markerOf, isMirrored, isCopyOf, angleOf, tiltOf, laidFlat, laidBack, backgroundOf, textCutOf, shadowOf, paddingOf, inkOf, transformText, turnOf, movedOf, cutOf, pictureOf, radiusOf, backdropOf, layerOf, settle, animationsLeft, isClippedAway, shiftOf, ratioOf, drawnSize, hasPictureGround, hasPicture, insetOf, shadowCutOf, matrixOf, productOf, facesAway, KIND, FLAG };
