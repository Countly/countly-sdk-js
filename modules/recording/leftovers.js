// Tells when a screen the page left is gone from it: its address changes at once, but what it showed can stay until the
// next one is there.

var NOT_SHOWN = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD)$/;
// what can show something without a text
var DRAWN = /^(IMG|SVG|CANVAS|VIDEO|IFRAME|OBJECT|EMBED|INPUT|TEXTAREA|SELECT)$/i;
// enough of a screen to follow
var MOST_FOLLOWED = 400;

/**
 * @param {Object} root - the page's root element
 * @param {Function} use - called with each text node and drawn element that is on the page
 */
function eachShown(root, use) {
    if (root.nodeType === 3) {
        if (/\S/.test(root.nodeValue)) {
            use(root);
        }
        return;
    }
    if (NOT_SHOWN.test(root.tagName || "")) {
        return;
    }
    if (DRAWN.test(root.tagName || "")) {
        use(root);
        return;
    }
    if (root.shadowRoot) {
        eachShown(root.shadowRoot, use);
    }
    for (var node = root.firstChild; node; node = node.nextSibling) {
        if (node.nodeType === 1 || node.nodeType === 3) {
            eachShown(node, use);
        }
    }
}

/**
 * @param {Object} node - a text node or an element
 * @returns {boolean} true when the page shows it
 */
function isVisible(node) {
    var el = node.nodeType === 3 ? node.parentElement || (node.parentNode && node.parentNode.host) : node;
    if (!el || !node.isConnected) {
        return false;
    }
    return typeof el.checkVisibility === "function" ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : el.getClientRects().length > 0;
}

/**
 * @param {Object} root - the page's root element
 * @returns {Object} {note(level, since): remembers what the page shows now, left(): how much of it is still there}
 */
function createLeftovers(root) {
    // node -> {value, level, since}: what it held, and on which screen it came up
    var seen = new WeakMap();
    var followed = [];

    return {
        /**
         * @param {number} level - what is hidden on the screen the page is on
         * @param {number} now - ms
         * @param {number} before - ms: what came up later can belong to the screen, however little was hidden then
         */
        note: function(level, now, before) {
            followed = [];
            eachShown(root, function(node) {
                var was = seen.get(node);
                if (!was || was.value !== node.nodeValue) {
                    was = { value: node.nodeValue, level: level, since: now };
                    seen.set(node, was);
                }
                // (the parts all screens share say nothing)
                if (level && (was.level >= level || was.since > before)) {
                    followed.push({ node: node, value: was.value });
                }
            });
            var step = Math.ceil(followed.length / MOST_FOLLOWED);
            followed = followed.filter(function(_one, i) {
                return i % step === 0;
            });
        },
        /** @returns {number} the share of the screen noted last that the page still shows, from 0 to 1 */
        left: function() {
            return followed.length ? followed.filter(function(one) {
                return one.node.nodeValue === one.value && isVisible(one.node);
            }).length / followed.length : 0;
        }
    };
}

export { createLeftovers };
