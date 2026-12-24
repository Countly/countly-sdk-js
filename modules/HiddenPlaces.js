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

export { isOverHidden };
