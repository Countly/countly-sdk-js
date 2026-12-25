// Shared by the SDK and the recording module, which can load before the SDK: imports nothing.

/** An element masked with Countly.recording.mask(): a page that writes its class again keeps the attribute. */
var MASKED = "data-cly-mask";
/** What the page hides from recordings, as a selector. */
var HIDING = ".cly-mask,.cly-block,[" + MASKED + "]";

/**
 * @param {Element} el - element
 * @returns {boolean} true when the page masks it, not one around it
 */
function isMasked(el) {
    return !!el.classList && (el.classList.contains("cly-mask") || el.hasAttribute(MASKED));
}

/**
 * @param {Element} el - element
 * @returns {boolean} true when the page masks or blocks it, not one around it
 */
function isHiding(el) {
    return !!el.classList && (el.classList.contains("cly-block") || isMasked(el));
}

/**
 * Is the pointer where the page hides something from recordings, also inside a web component? Where a
 * finger goes can tell what is hidden, as on a keypad for a PIN.
 * @param {Event} event - a mouse, touch or click event
 * @returns {boolean} true when its place may not be recorded
 */
function isOverHidden(event) {
    var path = typeof event.composedPath === "function" ? event.composedPath() : [];
    for (var node = path.length ? null : event.target; node; node = node.parentElement) {
        path.push(node);
    }
    return path.some(isHiding);
}

/**
 * Does the page ask to show an element where all text is masked? Not one that is, or is in, something it hides.
 * @param {Element} el - element
 * @returns {boolean} true when it does
 */
function isShown(el) {
    var shown = false;
    for (var node = el; node; node = node.assignedSlot || node.parentNode || node.host) {
        var classes = node.classList;
        if (isHiding(node)) {
            return false;
        }
        shown = shown || !!classes && classes.contains("cly-show");
    }
    return shown;
}

export { HIDING, MASKED, isHiding, isMasked, isOverHidden, isShown };
