// What the page hides from recordings, with a class or with Countly.recording.mask().

/** An element masked with Countly.recording.mask(): a page that writes its class again keeps the attribute. */
var MASKED = "data-cly-mask";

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
 * @param {Element} el - element
 * @returns {boolean} true when the page asks the SDK to leave out what is entered in it, not one around it
 */
function isIgnored(el) {
    return !!el.classList && el.classList.contains("cly_user_ignore");
}

/**
 * Is the pointer where the page hides something from recordings, also inside a web component? Where a
 * finger goes can tell what is hidden, as on a keypad for a PIN.
 * @param {Event} event - a mouse, touch or click event, or one of a field or a form
 * @param {boolean} [isInput] - a field or a form: also where the page asks to leave out what is entered
 * @returns {boolean} true when its place may not be recorded
 */
function isOverHidden(event, isInput) {
    var path = typeof event.composedPath === "function" ? event.composedPath() : [];
    for (var node = path.length ? null : event.target; node; node = node.parentElement) {
        path.push(node);
    }
    return path.some(isHiding) || (!!isInput && path.some(isIgnored));
}

export { MASKED, isHiding, isMasked, isOverHidden };
