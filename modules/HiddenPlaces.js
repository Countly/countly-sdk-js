// Shared by the SDK and the recording module, which can load before the SDK: imports nothing.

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
    return path.some(function(el) {
        return !!el.classList && (el.classList.contains("cly-mask") || el.classList.contains("cly-block"));
    });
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
        if (classes && (classes.contains("cly-mask") || classes.contains("cly-block"))) {
            return false;
        }
        shown = shown || !!classes && classes.contains("cly-show");
    }
    return shown;
}

export { isOverHidden, isShown };
