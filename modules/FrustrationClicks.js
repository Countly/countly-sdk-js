import { frustrationClickRules } from "./Constants.js";
import { add_event_listener, get_event_target, get_page_coord, remove_event_listener, sdkClearInterval, sdkClearTimeout, sdkSetInterval, sdkSetTimeout } from "./Utils.js";

/**
 * Events that show the page responded to a click even when its DOM did not change: "focusin" for a script that moves the
 * focus, "invalid" for the browser's own message about a form field, "toggle" for a popover, "play" and "pause" for
 * media, "fullscreenchange", "beforeunload" for a page that is being left while the next one is still loading,
 * "beforeprint" for the print dialog, and "blur" for a new tab, a dialog or a file picker
 */
var documentResponses = ["scroll", "focusin", "invalid", "toggle", "play", "pause", "fullscreenchange"];
var windowResponses = ["beforeunload", "pagehide", "blur", "beforeprint"];

/** Every change of the DOM */
var domChanges = { childList: true, subtree: true, attributes: true, characterData: true };

/**
 * Tells whether a click on an element is meant to do something
 * @param {Element} element - the element
 * @returns {Boolean} true for a link with an address, a button, a button-type input, or an element with the button or link role
 */
function isControl(element) {
    var tag = element.tagName.toLowerCase();
    var role = (element.getAttribute("role") || "").toLowerCase();
    if (tag === "button" || role === "button" || role === "link") {
        return true;
    }
    if (tag === "a") {
        return element.hasAttribute("href");
    }
    return tag === "input" && ["submit", "button", "image", "reset"].indexOf((element.getAttribute("type") || "").toLowerCase()) !== -1;
}

/**
 * Tells whether a link does its work without a response of this page
 * @param {Element} control - the clicked link or button
 * @returns {Boolean} true for a download, a link to another tab or window, one that another app opens, such as "mailto:",
 * and one to the address the page has already, such as its own link in a menu
 */
function needsNoResponse(control) {
    if (control.tagName.toLowerCase() !== "a" || !control.hasAttribute("href")) {
        return false;
    }
    var target = (control.getAttribute("target") || "").toLowerCase();
    return control.hasAttribute("download")
        || ["", "_self", "_parent", "_top"].indexOf(target) === -1
        || ["http:", "https:", "javascript:", "data:", "vbscript:", window.location.protocol].indexOf(control.protocol) === -1
        || (control.getAttribute("href") !== "#" && control.href === window.location.href);
}

/**
 * Sums up what the form fields hold, which a script can change without a change of the DOM. Password fields are not read
 * @returns {Number} a number that differs when a field does, so that no text of a field is kept
 */
function sumOfFields() {
    var sum = 0;
    document.querySelectorAll("input:not([type='password']), select, textarea").forEach((field) => {
        var state = field.checked + field.value;
        for (var i = 0; i < state.length; i++) {
            sum = (sum * 31 + state.charCodeAt(i)) | 0;
        }
    });
    return sum;
}

/**
 * The address of the page. A bare "#" at its end, which a placeholder link leaves, is no other address
 * @returns {String} the address
 */
function pageAddress() {
    return window.location.href.replace(/#$/, "");
}

/**
 * Names an element: its tag with its id, or with up to two classes and up to two parents, such as
 * "form > button.btn.primary". Ids and classes that look generated differ between visitors or releases, and one with an
 * "@" can be an email address, so they are left out
 * @param {Element} element - the element
 * @returns {String} the name
 */
function selectorOf(element) {
    var isPlain = (name) => name && !/\d{3,}|[@:]|^css-|^sc-/.test(name);
    var parts = [];
    for (var node = element; node && node.nodeType === 1 && parts.length < 3; node = node.parentNode) {
        var tag = node.tagName.toLowerCase();
        var id = node.getAttribute("id");
        if (isPlain(id)) {
            parts.unshift(tag + "#" + id);
            break;
        }
        var classes = (node.getAttribute("class") || "").split(/\s+/).filter(isPlain).slice(0, 2);
        parts.unshift([tag].concat(classes).join("."));
    }
    return parts.join(" > ").slice(0, frustrationClickRules.SELECTOR_LENGTH);
}

/**
 * Finds the clicks that show a visitor is stuck on the page, by fixed rules (see frustrationClickRules):
 * - "rage_click": 4 clicks in a row within 1 second, each at most 30 pixels from the first of them. The clicks that
 *   follow without a longer pause or a move belong to the same rage click
 * - "dead_click": a click on a link or a button after which the page does not respond for 2 seconds
 * - "error_click": a click that an uncaught error or an unhandled promise rejection follows within 2 seconds. It is not
 *   a dead click too
 * Clicks made with the keyboard or by a script, and clicks inside an element with the cly_frustration_ignore class, are
 * left out. The clicks are only kept in memory, and the page is watched for a response only while a click waits for one
 */
class FrustrationClicks {
    #host;
    #types = new WeakMap();
    #seen = new WeakSet();
    #burst = null;
    #press = null;
    #waits = [];
    #observer = null;
    #lastClick = null;
    #watchesErrors = false;
    #recorded = { view: null };

    /**
     * @param {Object} host - what the detector needs of the SDK
     * @param {Function} host.isAllowed - tells whether clicks may be looked at and recorded now
     * @param {Function} host.view - gives the page path a click belongs to
     * @param {Function} host.record - gets the type of a frustration click and the click it is about: { time, x, y, view, sel }
     */
    constructor(host) {
        this.#host = host;
    }

    /**
     * Starts looking at the clicks under an element. Another call for it adds types
     * @param {EventTarget} root - the element
     * @param {Object} types - { rage, dead, error }, true for each type to look for
     */
    watch = (root, types) => {
        this.#types.set(root, Object.assign(this.#types.get(root) || {}, types));
        add_event_listener(root, "click", this.#onClick, true);
        if (types.dead) {
            add_event_listener(root, "pointerdown", this.#onPress, true);
        }
        if (types.error && !this.#watchesErrors) {
            this.#watchesErrors = true;
            add_event_listener(window, "error", this.#onError);
            add_event_listener(window, "unhandledrejection", this.#onError);
        }
    };

    /**
     * Forgets the clicks it holds, so nothing more is recorded for them
     */
    stop = () => {
        this.#burst = null;
        this.#lastClick = null;
        this.#endPress();
        this.#endWaits();
    };

    /**
     * Looks at a click. It listens in the capture phase, before the page's own handlers can stop the click or change the
     * page, and once per click when it is under more than one watched element
     * @param {MouseEvent} event - the click
     */
    #onClick = (event) => {
        if (this.#seen.has(event) || !event.detail || !this.#host.isAllowed()) {
            return;
        }
        this.#seen.add(event);
        var target = get_event_target(event);
        var found = this.#lookUp(target);
        if (found.ignored) {
            return;
        }
        get_page_coord(event);
        var click = {
            time: Date.now(),
            x: Math.round(event.pageX),
            y: Math.round(event.pageY),
            view: this.#host.view(),
            sel: selectorOf(found.control || target),
            types: found.types,
            failed: false
        };
        this.#lastClick = click;
        if (found.types.rage) {
            this.#addToBurst(click);
        }
        if (found.types.dead && found.control && !event.button && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            this.#waitForResponse(click, found.control);
        }
    };

    /**
     * Reads what a click means from the clicked element and everything above it
     * @param {Node} target - the clicked element
     * @returns {Object} { types, control, ignored }: the types watched there, the link or button the click landed on, and
     * whether the page asked to leave its clicks out
     */
    #lookUp = (target) => {
        var found = { types: {}, control: null, ignored: false };
        for (var node = target; node; node = node.parentNode) {
            Object.assign(found.types, this.#types.get(node));
            if (node.nodeType === 1) {
                found.control = found.control || (isControl(node) ? node : null);
                found.ignored = found.ignored || (" " + node.getAttribute("class") + " ").indexOf(" " + frustrationClickRules.IGNORE_CLASS + " ") !== -1;
            }
        }
        Object.assign(found.types, this.#types.get(window));
        return found;
    };

    /**
     * Adds a click to the burst it continues, or starts a new one with it
     * @param {Object} click - the click
     */
    #addToBurst = (click) => {
        var rules = frustrationClickRules;
        var burst = this.#burst;
        if (!burst || click.time - burst.times[burst.times.length - 1] > rules.RAGE_MS || Math.hypot(click.x - burst.first.x, click.y - burst.first.y) > rules.RAGE_PX) {
            burst = this.#burst = { first: click, times: [], recorded: false };
        }
        burst.times = burst.times.concat(click.time).slice(-rules.RAGE_CLICKS);
        if (!burst.recorded && burst.times.length === rules.RAGE_CLICKS && click.time - burst.times[0] <= rules.RAGE_MS) {
            burst.recorded = true;
            this.#record("rage_click", burst.first);
        }
    };

    /**
     * Looks at the page from the moment the button goes down on a link or a button, as some pages respond to that and not
     * to the click after it. A change of the link or button itself is only its pressed look
     * @param {PointerEvent} event - the start of the press
     */
    #onPress = (event) => {
        this.#endPress();
        var found = this.#lookUp(get_event_target(event));
        if (typeof MutationObserver !== "function" || !found.types.dead || !found.control || found.ignored || !this.#host.isAllowed()) {
            return;
        }
        var press = this.#press = { control: found.control, fields: sumOfFields(), responded: false };
        press.observer = new MutationObserver((changes) => {
            press.responded = press.responded || changes.some((change) => !press.control.contains(change.target));
        });
        press.observer.observe(document, domChanges);
        press.timer = sdkSetTimeout(this.#endPress, frustrationClickRules.RESPONSE_MS);
    };

    /**
     * Stops looking at the page for a press: its click came, or none did
     */
    #endPress = () => {
        if (this.#press) {
            sdkClearTimeout(this.#press.timer);
            this.#press.observer.disconnect();
            this.#press = null;
        }
    };

    /**
     * Gives the page 2 seconds to respond to a click on a link or a button. One click at a time waits for each of them
     * @param {Object} click - the click
     * @param {Element} control - the link or button
     */
    #waitForResponse = (click, control) => {
        var press = this.#press && this.#press.control === control ? this.#press : null;
        this.#endPress();
        if (typeof MutationObserver !== "function" || needsNoResponse(control) || (press && press.responded) || this.#waits.some((wait) => wait.control === control)) {
            return;
        }
        if (!this.#waits.length) {
            this.#observer = new MutationObserver(this.#endWaits);
            this.#observer.observe(document, domChanges);
            documentResponses.forEach((name) => add_event_listener(document, name, this.#endWaits, true));
            windowResponses.forEach((name) => add_event_listener(window, name, this.#endWaits));
            if (window.navigation) {
                add_event_listener(window.navigation, "navigate", this.#onNavigate);
            }
        }
        var address = pageAddress();
        var fields = press ? press.fields : sumOfFields();
        var checked = click.time;
        var wait = { control: control };
        wait.timer = sdkSetInterval(() => {
            var now = Date.now();
            var wasStopped = now - checked > frustrationClickRules.STOPPED_MS;
            checked = now;
            if (wasStopped) {
                this.#endWaits();
            }
            else if (now - click.time >= frustrationClickRules.RESPONSE_MS) {
                this.#endWait(wait);
                if (pageAddress() === address && sumOfFields() === fields && !click.failed) {
                    this.#record("dead_click", click);
                }
            }
        }, frustrationClickRules.CHECK_MS);
        this.#waits.push(wait);
    };

    /**
     * Ends one wait
     * @param {Object} wait - the wait
     */
    #endWait = (wait) => {
        sdkClearInterval(wait.timer);
        this.#waits = this.#waits.filter((item) => item !== wait);
        if (!this.#waits.length) {
            this.#stopWatchingPage();
        }
    };

    /**
     * Ends the waits when the browser starts to load another page, which can take longer than 2 seconds. Safari on iOS
     * has no "beforeunload" event, so this is the only sign of it there
     * @param {NavigateEvent} event - the navigation
     */
    #onNavigate = (event) => {
        if (!event.destination.sameDocument) {
            this.#endWaits();
        }
    };

    /**
     * Ends every wait without a dead click: the page responded, or it is being left
     */
    #endWaits = () => {
        this.#waits.forEach(this.#endWait);
    };

    /**
     * Stops watching the page for a response
     */
    #stopWatchingPage = () => {
        this.#observer.disconnect();
        this.#observer = null;
        documentResponses.forEach((name) => remove_event_listener(document, name, this.#endWaits, true));
        windowResponses.forEach((name) => remove_event_listener(window, name, this.#endWaits));
        if (window.navigation) {
            remove_event_listener(window.navigation, "navigate", this.#onNavigate);
        }
    };

    /**
     * Makes the last click an error click when the error came within 2 seconds, once for each click. An error event
     * without its error object comes from a script of another site or from the browser itself, such as its ResizeObserver
     * notice, and an "AbortError" is a request the page cancelled: neither says that the click failed
     * @param {ErrorEvent|PromiseRejectionEvent} event - the uncaught error or the unhandled rejection
     */
    #onError = (event) => {
        var isNoise = event.type === "error" ? !event.error : event.reason && event.reason.name === "AbortError";
        var click = this.#lastClick;
        if (isNoise || !click || !click.types.error || click.failed || Date.now() - click.time > frustrationClickRules.RESPONSE_MS) {
            return;
        }
        click.failed = true;
        this.#record("error_click", click);
    };

    /**
     * Hands a frustration click to the SDK, at most 10 of each type while the page path stays the same
     * @param {String} type - "rage_click", "dead_click" or "error_click"
     * @param {Object} click - the click
     */
    #record = (type, click) => {
        if (!this.#host.isAllowed()) {
            return;
        }
        if (this.#recorded.view !== click.view) {
            this.#recorded = { view: click.view };
        }
        var count = this.#recorded[type] || 0;
        if (count < frustrationClickRules.MAX_PER_VIEW) {
            this.#recorded[type] = count + 1;
            this.#host.record(type, click);
        }
    };
}

export { FrustrationClicks };
