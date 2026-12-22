// cly-wire/1 recorder: draws the page as a scene of boxes, colours and (masked) text,
// not as a copy of its DOM. Based on the Echo experiment's scene model: every frame is
// a diff of the visible scene against the previous one; a keyframe is the full scene.
//
// Chunk data (one per chunk, see packChunk):
//   { styles: [style...], frames: [[t, full, docW, docH, upserts, removes]] }
//   upsert = [id, parent, kind, x, y, w, h, style, text, flags]
//     kind:  0 surface, 1 text, 2 button, 3 field, 4 image, 5 media, 6 blocked, 7 frame
//     x, y:  page coordinates (fixed elements: viewport coordinates, flag 1)
//     style: index into styles: [background, color, border, radius, fontSize, fontWeight, fontFamily, textAlign, opacity, shadow, lineHeight, decoration, direction, sides, padding]
//            (the fields from lineHeight on were added later, and the last three are left out when
//            they say nothing: a player reads ten to fifteen fields)
//            border: the top one; sides: all four, "top;right;bottom;left", when they are not the same
//            decoration: "italic", "underline", "line-through", space separated, or ""
//            direction: "rtl", or "" for left to right; padding: a field's, "left right" in pixels
//     text:  visible text, masked on the device when the privacy rules say so (null when none)
//     An element whose own text does not start at its box's corner (padding, a child block on the
//     first line, centred text) gets that text as a text node (kind 1) of its own, child of the
//     element, placed on the text's line boxes; the element then carries no text.
//     An element whose own text runs over several lines, or around child elements (a paragraph
//     with links in it), gets one text node per line of each piece of its text, each where the
//     page drew it: a replay cannot lay such a text out again, as it has neither the page's font
//     nor what the text flowed around.
//     Text and boxes a stylesheet adds to an element (::before, ::after) are nodes of their own.
//     flags: 1 fixed, 2 text masked, 4 field (value never recorded), 8 checked,
//            16 text cut at the end of its box, 64 cut with an ellipsis
//     A frame's nodes are in paint order: the page's flow in the order of its markup, then what it
//     draws over the flow (positioned elements, by z-index), each of those a root (parent 0).
// The format's renderer is in the Countly dashboard (session-replays plugin).

import * as zoneFree from "./zone-free.js";

var VERSION = "0.1.0";
// a page of text is a node per line: a long article in the band is over a thousand of them
var MAX_NODES = 3000;
// a whole paragraph: a replay that cut text at a few hundred characters ended answers and posts mid-word
var MAX_TEXT = 2000;
// How far beyond the viewport the scene reaches, in viewports: enough to scroll without gaps.
var BAND = 1.5;

var KIND = { SURFACE: 0, TEXT: 1, BUTTON: 2, FIELD: 3, IMAGE: 4, MEDIA: 5, BLOCKED: 6, FRAME: 7 };
var FLAG = { FIXED: 1, MASKED: 2, FIELD: 4, CHECKED: 8, CLIP: 16, ELLIPSIS: 64 };

var TRANSPARENT = /^(transparent|rgba\(0, 0, 0, 0\))$/;

/**
 * @param {string} text - text to mask
 * @returns {string} same length, letters and digits replaced
 */
function maskText(text) {
    return text.replace(/[^\s]/g, "*");
}

var SECRET_TEXT = "********";

/**
 * @param {Object} el - a form field
 * @returns {boolean} true for a password or a code, whose length must not show either
 */
function isSecretField(el) {
    return el.type === "password" || /(^|\s)(one-time-code|new-password|current-password)(\s|$)/.test(String(el.autocomplete || ""));
}

/**
 * @param {Object} el - a form field with a value
 * @returns {string} placeholders for what was typed: as many as its length, always the same number for a secret
 */
function maskedValue(el) {
    return isSecretField(el) ? SECRET_TEXT : maskText(String(el.value).slice(0, MAX_TEXT));
}

/**
 * The element's own text: its direct text nodes, collapsed.
 * @param {Element} el - element
 * @returns {string} text, or ""
 */
function ownText(el) {
    var text = "";
    for (var child = el.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) {
            text += child.nodeValue;
        }
    }
    return text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

/**
 * Where an element's own text sits: the line boxes of its direct text nodes, in viewport
 * coordinates, clipped to the element when it clips its content. A text node's client rects
 * are its glyph boxes; a line box is taller by the line height's leading, half above, half below.
 * @param {Element} el - element
 * @param {DOMRect} rect - the element's box
 * @param {CSSStyleDeclaration} style - its computed style
 * @param {Range} range - a range to measure with
 * @returns {Object|null} {left, top, right, bottom, cut}, or null when the text has no box;
 *   cut: the text runs on past the end of the box, where the element cuts it
 */
function textBox(el, rect, style, range) {
    var left = Infinity;
    var top = Infinity;
    var right = -Infinity;
    var bottom = -Infinity;
    var firstHeight = 0;
    var lastHeight = 0;
    for (var child = el.firstChild; child; child = child.nextSibling) {
        if (child.nodeType !== 3 || !/\S/.test(child.nodeValue)) {
            continue;
        }
        range.selectNodeContents(child);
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
    var lineHeight = parseFloat(style.lineHeight);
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
 * @returns {string} "top;right;bottom;left", a side without a border empty, or "" when all are the same
 */
function sidesOf(style) {
    if (!hasBorder(style)) {
        return "";
    }
    var sides = ["Top", "Right", "Bottom", "Left"].map(function(side) {
        var width = style["border" + side + "Width"];
        var line = style["border" + side + "Style"];
        return !width || width === "0px" || line === "none" || line === "hidden" ? "" : width + " " + line + " " + style["border" + side + "Color"];
    });
    return sides[1] === sides[0] && sides[2] === sides[0] && sides[3] === sides[0] ? "" : sides.join(";");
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

/**
 * A style as its fields, without the last ones that say nothing.
 * @param {Array} fields - the fields every style has
 * @param {Array} more - direction, sides, padding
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
        if (last && middle > last.top && middle < last.bottom) {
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
 * @returns {Array} one string per line, as written (not collapsed)
 */
function splitLines(node, lines, range) {
    var value = node.nodeValue;
    var pieces = [];
    var start = 0;
    for (var i = 0; i < lines.length; i++) {
        var end = value.length;
        if (i < lines.length - 1 && start < end) {
            // the longest run from the line's start that does not reach the next line
            var limit = (lines[i].bottom + lines[i + 1].bottom) / 2;
            var lo = start;
            var hi = end;
            while (lo < hi) {
                var mid = Math.ceil((lo + hi) / 2);
                range.setStart(node, start);
                range.setEnd(node, mid);
                if (range.getBoundingClientRect().bottom <= limit) {
                    lo = mid;
                }
                else {
                    hi = mid - 1;
                }
            }
            end = lo;
        }
        pieces.push(value.slice(start, end));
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
    var line = String(style.textDecorationLine || "");
    if (line.indexOf("underline") !== -1) {
        out.push("underline");
    }
    if (line.indexOf("line-through") !== -1) {
        out.push("line-through");
    }
    return out.join(" ");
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
    if (tag === "BUTTON" || (tag === "INPUT" && /^(button|submit|reset)$/i.test(el.type)) || el.getAttribute("role") === "button") {
        return KIND.BUTTON;
    }
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) {
        return KIND.FIELD;
    }
    if (tag === "IMG" || tag === "PICTURE" || tag === "SVG" || tag === "svg") {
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
 * @param {Object} options - {privacy: {maskAllText, maskAllInputs}, clock}
 * @returns {Object} recorder adapter: start, stop, keyframe, nodeId, packChunk
 */
function createWireRecorder(options) {
    var privacy = (options && options.privacy) || {};
    var clock = (options && options.clock) || Date.now;
    var ids = new WeakMap();
    // an element's text, when it is drawn as a node of its own
    var textIds = new WeakMap();
    // a text node's lines: their scene ids, and their texts while the text and its lines stay as they were
    var lineIds = new WeakMap();
    var lineTexts = new WeakMap();
    // what a stylesheet adds to an element: the scene ids of its ::before and ::after
    var generatedIds = new WeakMap();
    // elements found to have neither, by the class they had: looked at again at the next keyframe
    var ungenerated = new WeakMap();
    var pen = null;
    var nextId = 1;
    var previous = new Map();
    var sink = null;
    var observer = null;
    var pending = null;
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
     * @returns {Array} the text of each line, collapsed
     */
    function lineTextsOf(node, lines, range) {
        var key = node.nodeValue + "\n" + lines.map(function(l) {
            return Math.round(l.right - l.left);
        }).join(",");
        var known = lineTexts.get(node);
        if (known && known.key === key) {
            return known.texts;
        }
        var texts = (lines.length > 1 ? splitLines(node, lines, range) : [node.nodeValue]).map(function(piece) {
            return piece.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
        });
        lineTexts.set(node, { key: key, texts: texts });
        return texts;
    }

    /**
     * @param {Element} el - element
     * @param {number} which - 0 for ::before, 1 for ::after
     * @returns {number} the stable scene id of that part
     */
    function generatedIdOf(el, which) {
        var pair = generatedIds.get(el);
        if (!pair) {
            pair = [0, 0];
            generatedIds.set(el, pair);
        }
        if (!pair[which]) {
            pair[which] = nextId++;
        }
        return pair[which];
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
        return pen.measureText(text).width;
    }

    /**
     * What a stylesheet adds to an element (::before, ::after): its text, beside the element's
     * contents, or its box, when it is placed inside the element (a tab's underline).
     * @param {Element} el - element
     * @param {number} which - 0 for ::before, 1 for ::after
     * @param {DOMRect} rect - the element's box
     * @param {CSSStyleDeclaration} style - the element's computed style
     * @param {Object} range - a range to measure with
     * @returns {Object|null} {left, top, width, height, text, style}, null when it draws nothing the scene can hold, undefined when there is none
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
        if (own.position === "absolute") {
            var width = parseFloat(own.width);
            var height = parseFloat(own.height);
            var paints = !TRANSPARENT.test(own.backgroundColor) || own.borderTopWidth !== "0px" || own.borderBottomWidth !== "0px";
            // its place is known only from the element it is placed in
            if (text || !paints || style.position === "static" || own.transform !== "none" || parseInt(own.zIndex, 10) < 0 || !(width >= 0) || !(height >= 0)) {
                return null;
            }
            if (own.boxSizing !== "border-box") {
                width += parseFloat(own.borderLeftWidth) + parseFloat(own.borderRightWidth) + parseFloat(own.paddingLeft) + parseFloat(own.paddingRight);
                height += parseFloat(own.borderTopWidth) + parseFloat(own.borderBottomWidth) + parseFloat(own.paddingTop) + parseFloat(own.paddingBottom);
            }
            var x = rect.left + parseFloat(style.borderLeftWidth) + parseFloat(own.left) + parseFloat(own.marginLeft);
            var y = rect.top + parseFloat(style.borderTopWidth) + parseFloat(own.top) + parseFloat(own.marginTop);
            return width && height && !isNaN(x + y) ? { left: x, top: y, width: width, height: height, text: null, style: own } : null;
        }
        if (!text || own.position !== "static" && own.position !== "relative" || own.cssFloat !== "none" || !/^inline/.test(own.display)) {
            return null;
        }
        range.selectNodeContents(el);
        var beside = Array.prototype.filter.call(range.getClientRects(), function(r) {
            return r.width && r.height;
        });
        var next = beside[which ? beside.length - 1 : 0];
        if (!next) {
            return null;
        }
        var wide = widthOf(text, own);
        var rtl = style.direction === "rtl";
        var high = parseFloat(own.lineHeight) || next.height;
        // before a text is on its left, and on its right where the page runs right to left
        var onLeft = which === 0 ? !rtl : rtl;
        var gap = parseFloat(onLeft ? own.marginRight : own.marginLeft) + parseFloat(onLeft ? own.paddingRight : own.paddingLeft) || 0;
        return {
            left: onLeft ? next.left - gap - wide : next.right + gap,
            top: (next.top + next.bottom - high) / 2,
            width: Math.ceil(wide) + 1,
            height: high,
            text: text,
            style: own
        };
    }

    /**
     * Read the visible scene: significant elements in the viewport band, in DOM (paint) order.
     * @param {boolean} full - for a keyframe: look at every element for what a stylesheet adds to it
     * @returns {Map} id -> upsert tuple without the style index resolved (style is a string key)
     */
    function readScene(full) {
        var scene = new Map();
        var scrollX = window.scrollX || 0;
        var scrollY = window.scrollY || 0;
        var vh = window.innerHeight;
        var top = -vh * BAND;
        var bottom = vh * (1 + BAND);
        var maskAll = !!privacy.maskAllText;
        var count = 0;
        var range = document.createRange();
        var later = [];
        var byLayer = function(a, b) {
            return a.layer - b.layer || a.at - b.at;
        };

        /**
         * @param {Element} el - element to visit
         * @param {number} parentId - nearest recorded ancestor
         * @param {boolean} masked - inside cly-mask (or all text masked)
         * @param {boolean} fixedAncestor - inside a fixed element
         * @param {Object|null} clip - the box an ancestor cuts its contents to ({left, top, right, bottom}), if any
         * @param {boolean} lifted - the element is one read after the page, as it is drawn over it
         */
        function visit(el, parentId, masked, fixedAncestor, clip, lifted) {
            if (count >= MAX_NODES || el.nodeType !== 1) {
                return;
            }
            var tag = el.tagName;
            if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE" || tag === "HEAD" || tag === "META" || tag === "LINK") {
                return;
            }
            var style = window.getComputedStyle(el);
            if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                return;
            }
            // what a page draws over its flow (a menu, a dialog, a sticky bar) is read after the rest,
            // and as a root: the scene's order is its paint order, whatever the order of the markup
            var layer = parseInt(style.zIndex, 10) || 0;
            if (!lifted && (style.position === "absolute" || style.position === "fixed" || style.position === "sticky" || (style.position === "relative" && layer > 0))) {
                later.push({ el: el, masked: masked, fixed: fixedAncestor, clip: clip, layer: layer, at: later.length });
                return;
            }
            var rect = el.getBoundingClientRect();
            var isFixed = fixedAncestor || style.position === "fixed";
            var classList = el.classList;
            var blocked = classList && classList.contains("cly-block");
            var nowMasked = masked || (classList && classList.contains("cly-mask"));
            // an element placed out of the flow is not cut by the boxes around it (a menu that drops out of a bar)
            if (clip && (style.position === "absolute" || style.position === "fixed")) {
                clip = null;
            }
            var inBand = rect.bottom >= top && rect.top <= bottom && rect.width > 0 && rect.height > 0;
            if (clip && (rect.bottom <= clip.top || rect.top >= clip.bottom || rect.right <= clip.left || rect.left >= clip.right)) {
                inBand = false;
            }
            var kind = blocked ? KIND.BLOCKED : kindOf(el);
            // an icon: a mask in one colour, or a picture as the background of an empty element
            var icon = false;
            if (inBand && kind === KIND.SURFACE && !el.firstElementChild && (isMasked(style) || /url\(/.test(style.backgroundImage))) {
                icon = !/\S/.test(el.textContent || "");
                if (icon) {
                    kind = KIND.IMAGE;
                }
            }
            // a closed <details> shows its summary only: the rest is laid out but not painted
            var closedDetails = tag === "DETAILS" && !el.open;
            // (what is not near the screen is not recorded: its text and its look are not read either)
            var text = !inBand || kind === KIND.FIELD || blocked || closedDetails ? "" : ownText(el);
            // an input button's label is its value, which the page sets, not the user
            if (kind === KIND.BUTTON && el.tagName === "INPUT" && !text) {
                text = String(el.value || "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
            }
            var significant = inBand && (kind !== KIND.SURFACE || text || !TRANSPARENT.test(style.backgroundColor) || hasBorder(style) || style.boxShadow !== "none" || style.backgroundImage !== "none");
            var id = parentId;
            if (significant) {
                id = idOf(el);
                var flags = 0;
                if (isFixed) {
                    flags |= FLAG.FIXED;
                }
                var shown = null;
                if (text) {
                    shown = nowMasked ? maskText(text) : text;
                    if (nowMasked) {
                        flags |= FLAG.MASKED;
                    }
                }
                if (kind === KIND.FIELD) {
                    flags |= FLAG.FIELD;
                    // the value is never recorded; a placeholder is the page's text, not the user's
                    if (el.placeholder && !el.value) {
                        shown = nowMasked ? maskText(el.placeholder) : el.placeholder.slice(0, MAX_TEXT);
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
                var decoration = decorationOf(style);
                var direction = style.direction === "rtl" ? "rtl" : "";
                var sides = sidesOf(style);
                var padding = kind === KIND.FIELD && el.type !== "checkbox" && el.type !== "radio" ? Math.round(parseFloat(style.paddingLeft) || 0) + " " + Math.round(parseFloat(style.paddingRight) || 0) : "";
                var styleKey = styleOf([
                    icon && isMasked(style) ? "rgba(0, 0, 0, 0)" : style.backgroundColor, style.color,
                    style.borderTopWidth !== "0px" ? style.borderTopWidth + " " + style.borderTopStyle + " " + style.borderTopColor : "",
                    style.borderTopLeftRadius, style.fontSize, style.fontWeight, font, style.textAlign,
                    style.opacity, style.boxShadow === "none" ? "" : style.boxShadow, style.lineHeight, decoration
                ], [direction, sides, padding]);
                var offsetX = isFixed ? 0 : scrollX;
                var offsetY = isFixed ? 0 : scrollY;
                // a text that does not start at the box's corner is drawn where it is, as a node of its own
                var textAt = null;
                // a text over several lines, or in several pieces around child elements: its lines
                var pieces = null;
                // the text runs on past the end of its box, where the page cuts it
                var cutFlags = 0;
                if (shown && kind === KIND.SURFACE) {
                    pieces = [];
                    for (var part = el.firstChild; part; part = part.nextSibling) {
                        if (part.nodeType === 3 && /\S/.test(part.nodeValue)) {
                            // without the white space around it, which a line's box may or may not hold
                            range.setStart(part, part.nodeValue.search(/\S/));
                            range.setEnd(part, part.nodeValue.replace(/\s+$/, "").length);
                            var partLines = linesOf(range.getClientRects());
                            if (partLines.length) {
                                pieces.push({ node: part, lines: partLines });
                            }
                        }
                    }
                    // one piece on one line is drawn in the element's box, unless the element is inline: its
                    // box is as high as its letters, not as its line, and the text would sit lower
                    if (pieces.length < 2 && (!pieces.length || pieces[0].lines.length < 2) && (style.display !== "inline" || !pieces.length)) {
                        pieces = null;
                    }
                }
                if (shown && kind === KIND.SURFACE && !pieces) {
                    var box = textBox(el, rect, style, range);
                    if (box && box.cut) {
                        cutFlags = FLAG.CLIP | (style.textOverflow === "ellipsis" ? FLAG.ELLIPSIS : 0);
                    }
                    if (box && (Math.abs(box.left - rect.left) > 4 || Math.abs(box.top - rect.top) > 4)) {
                        textAt = box;
                    }
                }
                scene.set(id, [
                    id, parentId, kind,
                    Math.round(rect.left + offsetX),
                    Math.round(rect.top + offsetY),
                    Math.round(rect.width), Math.round(rect.height),
                    styleKey, textAt || pieces ? null : shown, textAt || pieces ? flags & ~FLAG.MASKED : flags | cutFlags
                ]);
                if (pieces) {
                    var clips = style.overflowX !== "visible" || style.overflowY !== "visible";
                    var leading = parseFloat(style.lineHeight) || 0;
                    var lineStyle = styleOf(["rgba(0, 0, 0, 0)", style.color, "", "0px", style.fontSize, style.fontWeight, font, direction ? "right" : "left", style.opacity, "", style.lineHeight, decoration], [direction, "", ""]);
                    var from = Math.max(clips ? rect.left : -Infinity, clip ? clip.left : -Infinity);
                    var to = Math.min(clips ? rect.right : Infinity, clip ? clip.right : Infinity);
                    var cutLine = FLAG.CLIP | (clips && style.textOverflow === "ellipsis" || clip && clip.ellipsis ? FLAG.ELLIPSIS : 0);
                    for (var p = 0; p < pieces.length; p++) {
                        var texts = lineTextsOf(pieces[p].node, pieces[p].lines, range);
                        for (var l = 0; l < pieces[p].lines.length && count < MAX_NODES; l++) {
                            var line = pieces[p].lines[l];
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
                            var lineHeightPx = Math.max(leading, line.bottom - line.top);
                            var lineId = lineIdOf(pieces[p].node, l);
                            var cut = isCut(line.left, line.right, from, to, style.direction);
                            var lineLeft = cut ? Math.max(line.left, from) : line.left;
                            var lineRight = cut ? Math.min(line.right, to) : line.right;
                            // the box is the line as the page drew it: a replay narrows a wider font to it
                            scene.set(lineId, [
                                lineId, id, KIND.TEXT,
                                Math.round(lineLeft + offsetX),
                                Math.round(line.top - (lineHeightPx - (line.bottom - line.top)) / 2 + offsetY),
                                Math.ceil(lineRight - lineLeft) + 1,
                                Math.ceil(lineHeightPx),
                                lineStyle, nowMasked ? maskText(texts[l]) : texts[l], flags & (FLAG.FIXED | FLAG.MASKED) | (cut ? cutLine : 0)
                            ]);
                            count++;
                        }
                    }
                }
                if (textAt) {
                    var textId = textIdOf(el);
                    // room for the viewer's font: the page's own webfont is not where the replay is
                    // watched, and a fallback running wider would wrap a line and lose its end. The
                    // node draws nothing outside its text, so the room is free; the text keeps its
                    // place by growing away from its alignment.
                    var textWidth = textAt.right - textAt.left;
                    var room = cutFlags ? 0 : Math.ceil(textWidth * 0.2) + 6;
                    var align = style.textAlign;
                    var shift = align === "center" ? room / 2 : (align === "right" || align === (direction ? "start" : "end") ? room : 0);
                    var lineRoom = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) * 1.25) || 0;
                    scene.set(textId, [
                        textId, id, KIND.TEXT,
                        Math.round(textAt.left + offsetX - shift),
                        Math.round(textAt.top + offsetY),
                        Math.ceil(textWidth) + room,
                        Math.ceil(textAt.bottom - textAt.top + lineRoom),
                        styleOf(["rgba(0, 0, 0, 0)", style.color, "", "0px", style.fontSize, style.fontWeight, font, style.textAlign, style.opacity, "", style.lineHeight, decoration], [direction, "", ""]),
                        shown, flags & (FLAG.FIXED | FLAG.MASKED) | cutFlags
                    ]);
                    count++;
                }
                count++;
            }
            var className = inBand && (kind === KIND.SURFACE || kind === KIND.BUTTON) && !closedDetails ? el.getAttribute("class") || "" : null;
            if (className !== null && (full || ungenerated.get(el) !== className)) {
                var none = true;
                for (var g = 0; g < 2; g++) {
                    var made = generatedOf(el, g, rect, style, range);
                    none = none && made === undefined;
                    if (!made || clip && (made.left + made.width <= clip.left || made.left >= clip.right || made.top + made.height <= clip.top || made.top >= clip.bottom)) {
                        continue;
                    }
                    var madeStyle = made.style;
                    var madeId = generatedIdOf(el, g);
                    var madeRtl = madeStyle.direction === "rtl" ? "rtl" : "";
                    scene.set(madeId, [
                        madeId, id, made.text === null ? KIND.SURFACE : KIND.TEXT,
                        Math.round(made.left + (isFixed ? 0 : scrollX)),
                        Math.round(made.top + (isFixed ? 0 : scrollY)),
                        Math.ceil(made.width), Math.ceil(made.height),
                        styleOf([
                            madeStyle.backgroundColor, madeStyle.color,
                            madeStyle.borderTopWidth !== "0px" ? madeStyle.borderTopWidth + " " + madeStyle.borderTopStyle + " " + madeStyle.borderTopColor : "",
                            madeStyle.borderTopLeftRadius, madeStyle.fontSize, madeStyle.fontWeight, fontStack(madeStyle.fontFamily), madeRtl ? "right" : "left",
                            madeStyle.opacity, "", madeStyle.lineHeight, decorationOf(madeStyle)
                        ], [madeRtl, sidesOf(madeStyle), ""]),
                        made.text && nowMasked ? maskText(made.text) : made.text,
                        (isFixed ? FLAG.FIXED : 0) | (made.text && nowMasked ? FLAG.MASKED : 0)
                    ]);
                    count++;
                }
                if (none) {
                    ungenerated.set(el, className);
                }
                else {
                    ungenerated.delete(el);
                }
            }
            if (blocked || kind === KIND.FIELD || kind === KIND.IMAGE || kind === KIND.MEDIA || kind === KIND.FRAME) {
                return;
            }
            // contents that are laid out but not painted
            if (style.contentVisibility === "hidden") {
                return;
            }
            var inner = clip;
            if ((style.overflowX !== "visible" || style.overflowY !== "visible") && el !== document.body && rect.width > 0 && rect.height > 0) {
                inner = clip ? { left: Math.max(clip.left, rect.left), top: Math.max(clip.top, rect.top), right: Math.min(clip.right, rect.right), bottom: Math.min(clip.bottom, rect.bottom) } : { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
                inner.ellipsis = style.textOverflow === "ellipsis";
            }
            // elements far outside the band can still have visible (e.g. fixed) children
            for (var child = el.firstElementChild; child; child = child.nextElementSibling) {
                if (closedDetails && child.tagName !== "SUMMARY") {
                    continue;
                }
                visit(child, id, nowMasked || maskAll, isFixed, inner, false);
            }
        }

        if (document.body) {
            visit(document.body, 0, maskAll, false, null, true);
            while (later.length) {
                later.sort(byLayer);
                var next = later.shift();
                visit(next.el, 0, next.masked, next.fixed, next.clip, true);
            }
        }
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
        var scene = readScene(full);
        var upserts = [];
        var removes = [];
        scene.forEach(function(node, id) {
            var before = previous.get(id);
            if (full || !before || JSON.stringify(before) !== JSON.stringify(node)) {
                upserts.push(node);
            }
        });
        if (!full) {
            previous.forEach(function(_node, id) {
                if (!scene.has(id)) {
                    removes.push(id);
                }
            });
        }
        previous = scene;
        if (!full && !upserts.length && !removes.length) {
            return;
        }
        var frame = {
            t: started,
            full: full,
            docW: Math.max(document.documentElement.scrollWidth, window.innerWidth),
            docH: Math.max(document.documentElement.scrollHeight, window.innerHeight),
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

    /** Coalesce bursts of changes into one capture. */
    function schedule() {
        if (pending || !running) {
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
            previous = new Map();
            var Observer = zoneFree.mutationObserver();
            if (Observer) {
                observer = new Observer(schedule);
                observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
            }
            listen(window, "scroll", schedule);
            listen(window, "resize", schedule);
            listen(document, "input", schedule);
            listen(document, "change", schedule);
            // a finished transition or animation changes no markup, but what it moved or faded in
            // is on screen now (a site's headline animated in at load); an infinite animation
            // never ends, so it does not keep the scene busy
            listen(document, "transitionend", schedule);
            listen(document, "animationend", schedule);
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
            listeners.forEach(function(l) {
                zoneFree.unlisten(l[0], l[1], l[2], true);
            });
            listeners = [];
        },

        /**
         * The scene id of an element (or of its nearest recorded ancestor), for sg.nid on events.
         * @param {Element} el - element
         * @returns {number|undefined} id
         */
        nodeId: function(el) {
            for (var node = el; node && node.nodeType === 1; node = node.parentElement) {
                var id = ids.get(node);
                if (id && previous.has(id)) {
                    return id;
                }
            }
            return undefined;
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
                styles: styles,
                frames: frames.map(function(f) {
                    return [f.t, f.full ? 1 : 0, f.docW, f.docH, f.upserts.map(function(n) {
                        return [n[0], n[1], n[2], n[3], n[4], n[5], n[6], styleIndex(n[7]), n[8], n[9]];
                    }), f.removes];
                }),
                captureMs: frames.reduce(function(sum, f) {
                    return sum + (f.captureMs || 0);
                }, 0)
            };
        }
    };
}

export { createWireRecorder, maskedValue, linesOf, splitLines, decorationOf, sidesOf, generatedText, isCut, KIND, FLAG };
