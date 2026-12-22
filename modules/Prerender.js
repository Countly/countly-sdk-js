import { isBrowser } from "./Platform.js";
import { add_event_listener, remove_event_listener } from "./Utils.js";

/**
 * Whether the browser only prepares this page in advance, so that it opens at once if the visitor goes there. The visitor
 * does not see it yet and may never open it
 * @returns {boolean} true until the visitor opens the page
 */
function isPrerendered() {
    return isBrowser && (document.prerendering === true || document.visibilityState === "prerender");
}

/**
 * Runs a function once the visitor opens this page. Only then does the page have the storage of its tab: before, it has a
 * copy of what the page that is still open stored
 * @param {Function} run - the function
 * @returns {Function} stops waiting, so that the function does not run
 */
function onceOpened(run) {
    var stop = function () {
        remove_event_listener(document, "prerenderingchange", check);
        remove_event_listener(document, "visibilitychange", check);
    };
    var check = function () {
        if (!isPrerendered()) {
            stop();
            run();
        }
    };
    add_event_listener(document, "prerenderingchange", check);
    add_event_listener(document, "visibilitychange", check);
    return stop;
}

export { isPrerendered, onceOpened };
