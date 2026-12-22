// Code editors that take what is typed in a hidden field and draw it as ordinary page text: Ace,
// Monaco and CodeMirror 5. Their text is typed, as a field's value is, and is as private.

var EDITORS = ".ace_editor,.monaco-editor,.CodeMirror";
var INPUTS = "textarea,.native-edit-context,[contenteditable=true]";
var GUTTERS = ["ace_gutter", "margin", "CodeMirror-gutters", "CodeMirror-gutter-wrapper"];

/**
 * @param {Element} el - an element
 * @returns {boolean} true for the root of a code editor that can be typed in; one that only shows code is not
 */
function isTypedEditor(el) {
    if (!el || !el.matches || !el.matches(EDITORS)) {
        return false;
    }
    var inputs = el.querySelectorAll(INPUTS);
    for (var i = 0; i < inputs.length; i++) {
        var input = inputs[i];
        if (!input.readOnly && !input.disabled && input.getAttribute("aria-readonly") !== "true") {
            return true;
        }
    }
    // without an input it cannot be told: taken as one that is typed in
    return !inputs.length;
}

/**
 * @param {Element} el - an element
 * @returns {boolean} true when it is in a code editor that can be typed in, or is one
 */
function inTypedEditor(el) {
    for (var root = el && el.closest ? el.closest(EDITORS) : null; root; root = root.parentElement && root.parentElement.closest(EDITORS)) {
        if (isTypedEditor(root)) {
            return true;
        }
    }
    return false;
}

/**
 * @param {Element} el - an element in a code editor
 * @returns {boolean} true for the column with the line numbers, which nobody typed
 */
function isEditorGutter(el) {
    return !!el.classList && GUTTERS.some(function(name) {
        return el.classList.contains(name);
    });
}

export { isTypedEditor, inTypedEditor, isEditorGutter };
