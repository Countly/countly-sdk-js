// cly-wire/1 recorder: draws the page as a scene of boxes, colours and (masked) text,
// not as a copy of its DOM. Based on the Echo experiment's scene model: every frame is
// a diff of the visible scene against the previous one; a keyframe is the full scene.
//
// Chunk data (one per chunk, see packChunk):
//   { styles: [style...], frames: [[t, full, docW, docH, upserts, removes]] }
//   upsert = [id, parent, kind, x, y, w, h, style, text, flags]
//     kind:  0 surface, 1 text, 2 button, 3 field, 4 image, 5 media, 6 blocked, 7 frame
//     x, y:  page coordinates (fixed elements: viewport coordinates, flag 1)
//     style: index into styles: [background, color, border, radius, fontSize, fontWeight, fontFamily, textAlign, opacity, shadow, lineHeight]
//            (lineHeight was added later: a player reads ten or eleven fields)
//     text:  visible text, masked on the device when the privacy rules say so (null when none)
//     An element whose own text does not start at its box's corner (padding, a child block on the
//     first line, centred text) gets that text as a text node (kind 1) of its own, child of the
//     element, placed on the text's line boxes; the element then carries no text.
//     flags: 1 fixed, 2 text masked, 4 field (value never recorded), 8 checked
// The format's renderer is in the Countly dashboard (session-replays plugin).

import * as zoneFree from "./zone-free.js";

var VERSION = "0.1.0";
var MAX_NODES = 1500;
// a whole paragraph: a replay that cut text at a few hundred characters ended answers and posts mid-word
var MAX_TEXT = 2000;
// How far beyond the viewport the scene reaches, in viewports: enough to scroll without gaps.
var BAND = 1.5;

var KIND = { SURFACE: 0, TEXT: 1, BUTTON: 2, FIELD: 3, IMAGE: 4, MEDIA: 5, BLOCKED: 6, FRAME: 7 };
var FLAG = { FIXED: 1, MASKED: 2, FIELD: 4, CHECKED: 8 };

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
 * @returns {Object|null} {left, top, right, bottom}, or null when the text has no box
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
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
        left = Math.max(left, rect.left);
        top = Math.max(top, rect.top);
        right = Math.min(right, rect.right);
        bottom = Math.min(bottom, rect.bottom);
        if (right <= left || bottom <= top) {
            return null;
        }
    }
    return { left: left, top: top, right: right, bottom: bottom };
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
     * Read the visible scene: significant elements in the viewport band, in DOM (paint) order.
     * @returns {Map} id -> upsert tuple without the style index resolved (style is a string key)
     */
    function readScene() {
        var scene = new Map();
        var scrollX = window.scrollX || 0;
        var scrollY = window.scrollY || 0;
        var vh = window.innerHeight;
        var top = -vh * BAND;
        var bottom = vh * (1 + BAND);
        var maskAll = !!privacy.maskAllText;
        var count = 0;
        var range = document.createRange();

        /**
         * @param {Element} el - element to visit
         * @param {number} parentId - nearest recorded ancestor
         * @param {boolean} masked - inside cly-mask (or all text masked)
         * @param {boolean} fixedAncestor - inside a fixed element
         */
        function visit(el, parentId, masked, fixedAncestor) {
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
            var rect = el.getBoundingClientRect();
            var isFixed = fixedAncestor || style.position === "fixed";
            var classList = el.classList;
            var blocked = classList && classList.contains("cly-block");
            var nowMasked = masked || (classList && classList.contains("cly-mask"));
            var inBand = rect.bottom >= top && rect.top <= bottom && rect.width > 0 && rect.height > 0;
            var kind = blocked ? KIND.BLOCKED : kindOf(el);
            // a closed <details> shows its summary only: the rest is laid out but not painted
            var closedDetails = tag === "DETAILS" && !el.open;
            var text = kind === KIND.FIELD || blocked || closedDetails ? "" : ownText(el);
            // an input button's label is its value, which the page sets, not the user
            if (kind === KIND.BUTTON && el.tagName === "INPUT" && !text) {
                text = String(el.value || "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
            }
            var hasPaint = !TRANSPARENT.test(style.backgroundColor) || style.borderTopWidth !== "0px" || style.boxShadow !== "none" || style.backgroundImage !== "none";
            var significant = inBand && (kind !== KIND.SURFACE || hasPaint || text);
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
                var styleKey = [
                    style.backgroundColor, style.color,
                    style.borderTopWidth !== "0px" ? style.borderTopWidth + " " + style.borderTopStyle + " " + style.borderTopColor : "",
                    style.borderTopLeftRadius, style.fontSize, style.fontWeight, font, style.textAlign,
                    style.opacity, style.boxShadow === "none" ? "" : "1", style.lineHeight
                ];
                var offsetX = isFixed ? 0 : scrollX;
                var offsetY = isFixed ? 0 : scrollY;
                // a text that does not start at the box's corner is drawn where it is, as a node of its own
                var textAt = null;
                if (shown && kind === KIND.SURFACE) {
                    var box = textBox(el, rect, style, range);
                    if (box && (Math.abs(box.left - rect.left) > 4 || Math.abs(box.top - rect.top) > 4)) {
                        textAt = box;
                    }
                }
                scene.set(id, [
                    id, parentId, kind,
                    Math.round(rect.left + offsetX),
                    Math.round(rect.top + offsetY),
                    Math.round(rect.width), Math.round(rect.height),
                    styleKey, textAt ? null : shown, textAt ? flags & ~FLAG.MASKED : flags
                ]);
                if (textAt) {
                    var textId = textIdOf(el);
                    // room for the viewer's font: the page's own webfont is not where the replay is
                    // watched, and a fallback running wider would wrap a line and lose its end. The
                    // node draws nothing outside its text, so the room is free; the text keeps its
                    // place by growing away from its alignment.
                    var textWidth = textAt.right - textAt.left;
                    var room = Math.ceil(textWidth * 0.2) + 6;
                    var align = style.textAlign;
                    var shift = align === "center" ? room / 2 : (align === "right" || align === "end" ? room : 0);
                    var lineRoom = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) * 1.25) || 0;
                    scene.set(textId, [
                        textId, id, KIND.TEXT,
                        Math.round(textAt.left + offsetX - shift),
                        Math.round(textAt.top + offsetY),
                        Math.ceil(textWidth) + room,
                        Math.ceil(textAt.bottom - textAt.top + lineRoom),
                        ["rgba(0, 0, 0, 0)", style.color, "", "0px", style.fontSize, style.fontWeight, font, style.textAlign, style.opacity, "", style.lineHeight],
                        shown, flags & (FLAG.FIXED | FLAG.MASKED)
                    ]);
                    count++;
                }
                count++;
            }
            if (blocked || kind === KIND.FIELD || kind === KIND.IMAGE || kind === KIND.MEDIA || kind === KIND.FRAME) {
                return;
            }
            // contents that are laid out but not painted
            if (style.contentVisibility === "hidden") {
                return;
            }
            // elements far outside the band can still have visible (e.g. fixed) children
            for (var child = el.firstElementChild; child; child = child.nextElementSibling) {
                if (closedDetails && child.tagName !== "SUMMARY") {
                    continue;
                }
                visit(child, id, nowMasked || maskAll, isFixed);
            }
        }

        if (document.body) {
            visit(document.body, 0, maskAll, false);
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
        var scene = readScene();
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

export { createWireRecorder, maskedValue, KIND, FLAG };
