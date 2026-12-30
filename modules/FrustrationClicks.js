import { frustrationClickRules } from "./Constants.js";
import { add_event_listener, get_event_target, get_page_coord, getDocHeight, getDocWidth, remove_event_listener, sdkClearInterval, sdkClearTimeout, sdkSetInterval, sdkSetTimeout } from "./Utils.js";

/**
 * Events that show the page responded even when its DOM did not change: "focusin" for a script that moves the focus,
 * "invalid" for the browser's own message about a form field, "toggle" for a popover, "play", "pause" and
 * "volumechange" for media, "fullscreenchange", "beforeunload" for a page that is being left while the next one is still
 * loading, "beforeprint" for the print dialog, and "blur" for a new tab, a dialog or a file picker
 */
var documentResponses = ["scroll", "focusin", "invalid", "toggle", "play", "pause", "volumechange", "fullscreenchange"];
var windowResponses = ["beforeunload", "pagehide", "blur", "beforeprint"];

/**
 * Events that show it between the press and the click, such as a menu that CSS opens when its button gets the focus. After
 * the click they also come from whatever the pointer moves over
 */
var pressResponses = ["transitionrun", "animationstart"];

/** Elements that show nothing on the page. Scripts, such as those of trackers, add them at any time */
var silentTags = ["script", "noscript", "template", "meta", "title", "base"];

/** Names of rejections that say a request or a page change was given up on purpose, in the browser, axios and Vue Router */
var harmlessRejections = ["AbortError", "CanceledError", "NavigationDuplicated"];

/**
 * Lists the target of an event and everything above it, out of the open shadow roots too
 * @param {Event} event - the event, while it is dispatched
 * @returns {Array} the nodes, the innermost first, and the window
 */
function pathOf(event) {
    if (typeof event.composedPath === "function") {
        return event.composedPath();
    }
    var path = [];
    // a form gives its field named "parentNode" instead of its parent, which would never end
    for (var node = get_event_target(event); node && path.indexOf(node) === -1; node = node.parentNode) {
        path.push(node);
    }
    return path.concat(window);
}

/**
 * Lists the classes of an element, which can also be on lines of their own
 * @param {Element} element - the element
 * @returns {Array} the classes
 */
function classesOf(element) {
    return (element.getAttribute("class") || "").split(/\s+/);
}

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
 * Tells whether a tab, page or option is the chosen one already. Some libraries say so on its parent, and some mark an open
 * tab only with the class "active"
 * @param {Element} control - the clicked link or button
 * @returns {Boolean} true when it is
 */
function isChosen(control) {
    var role = control.getAttribute("role");
    return (role === "radio" && control.getAttribute("aria-checked") === "true") || [control, control.parentNode].some((element) => {
        var current = element.nodeType === 1 && element.getAttribute("aria-current");
        return element.nodeType === 1 && (element.getAttribute("aria-selected") === "true" || (!!current && current !== "false") || (role === "tab" && classesOf(element).indexOf("active") !== -1));
    });
}

/**
 * Tells whether a click on a control has nothing to change on this page
 * @param {Element} control - the clicked link or button
 * @returns {Boolean} true for a control that says it is disabled, a menu that is open already, such as one that opens under
 * the pointer, a tab or an option that is chosen already, a download, a link to another tab or window, one that another app
 * opens, such as "mailto:", and one to the address the page has already, such as its own link in a menu
 */
function needsNoResponse(control) {
    if (control.getAttribute("aria-disabled") === "true" || control.getAttribute("aria-expanded") === "true" || isChosen(control)) {
        return true;
    }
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
 * Tells whether a control is a link to another page, which the browser loads itself unless a script cancels the click
 * @param {Element} control - the clicked link or button
 * @returns {Boolean} true for such a link
 */
function leadsToAnotherPage(control) {
    return control.tagName.toLowerCase() === "a" && control.hasAttribute("href")
        && ["http:", "https:", window.location.protocol].indexOf(control.protocol) !== -1
        && control.href.split("#")[0] !== window.location.href.split("#")[0];
}

/**
 * Lists a root and the open shadow roots under it. Most of what happens in a shadow root can only be seen there
 * @param {Document|ShadowRoot} root - the root
 * @param {Array} found - the roots that are listed already
 * @returns {Array} all of them
 */
function rootsUnder(root, found) {
    if (found.indexOf(root) === -1) {
        found.push(root);
        root.querySelectorAll("*").forEach((element) => {
            if (element.shadowRoot) {
                rootsUnder(element.shadowRoot, found);
            }
        });
    }
    return found;
}

/**
 * Tells whether a visitor has an element in view
 * @param {Element} element - the element
 * @returns {Boolean} true when a part of it is in the window
 */
function isInView(element) {
    var box = element.getBoundingClientRect();
    var view = element.ownerDocument.defaultView;
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < view.innerHeight && box.left < view.innerWidth;
}

/**
 * Tells whether a node never shows anything itself
 * @param {Node} node - the node
 * @returns {Boolean} true for a comment, a script and the like, and a link element that is no style sheet
 */
function isSilent(node) {
    // a form gives its field named "nodeName" instead of its own name
    var name = String(node.nodeName).toLowerCase();
    return name === "#comment" || silentTags.indexOf(name) !== -1 || (name === "link" && !/\bstylesheet\b/i.test(node.getAttribute("rel")));
}

/**
 * Tells whether a visitor can see a change of the DOM
 * @param {MutationRecord} change - the change
 * @returns {Boolean} false when only nodes that show nothing come or go, and when the same value is written again
 */
function canBeSeen(change) {
    var target = change.target;
    if (change.type === "childList") {
        return !isSilent(target) && Array.from(change.addedNodes).concat(Array.from(change.removedNodes)).some((node) => !isSilent(node));
    }
    if (change.type === "attributes") {
        return !isSilent(target) && change.oldValue !== target.getAttributeNS(change.attributeNamespace, change.attributeName);
    }
    return !(target.parentNode && isSilent(target.parentNode)) && change.oldValue !== target.data;
}

/**
 * Gives what a control looks like, to compare it later
 * @param {Element} control - the link or button
 * @returns {String} its HTML without an empty class or style, which a script leaves behind when it takes a pressed look away
 */
function looksOf(control) {
    return control.outerHTML.replace(/ (?:class|style)=""/g, "");
}

/**
 * Sums up what the form fields hold, which a script can change without a change of the DOM. Fields of the type password are
 * not read, and of a long text only the length and the beginning
 * @param {Array} roots - the documents and shadow roots to look in
 * @returns {Number} a number that differs when a field does, so that no text of a field is kept
 */
function sumOfFields(roots) {
    var sum = 0;
    roots.forEach((root) => root.querySelectorAll("input:not([type='password']):not([autocomplete*='password']), select, textarea").forEach((field) => {
        // a list with more than one choice gives only the first one as its value
        var choices = field.multiple && field.options ? Array.from(field.options).map((option) => +option.selected).join("") : "";
        var state = field.checked + ":" + choices + ":" + field.value.length + ":" + field.value.slice(0, 200);
        for (var i = 0; i < state.length; i++) {
            sum = (sum * 31 + state.charCodeAt(i)) | 0;
        }
    }));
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
 * "form > button.btn.primary". Ids and classes that look generated, such as the "_r_1_" of React, differ between visitors
 * or releases, and one with an "@" can be an email address, so they are left out
 * @param {Element} element - the element
 * @returns {String} the name
 */
function selectorOf(element) {
    var isPlain = (name) => name && !/\d{3,}|[@:\u00ab\u00bb]|^css-|^sc-|_r_\w+_/i.test(name);
    var parts = [];
    for (var node = element; node && node.nodeType === 1 && parts.length < 3; node = node.parentNode) {
        var tag = node.tagName.toLowerCase();
        var id = node.getAttribute("id");
        if (isPlain(id)) {
            parts.unshift(tag + "#" + id);
            break;
        }
        var classes = classesOf(node).filter(isPlain).slice(0, 2);
        parts.unshift([tag].concat(classes).join("."));
    }
    return parts.join(" > ").slice(0, frustrationClickRules.SELECTOR_LENGTH);
}

/**
 * Watches the page for a response to one link or button. It starts when the button goes down, as some pages respond to that
 * and not to the click after it. Where the SDK can not see everything the page shows, it counts as answered at once
 */
class ResponseWatch {
    #path;
    #roots;
    #before;
    #fields;
    #address = pageAddress();
    #observer;
    #timer;
    #submit = null;

    /**
     * @param {Element} control - the link or button
     * @param {Array} path - the pressed element and everything above it
     */
    constructor(control, path) {
        this.control = control;
        this.#path = path;
        this.click = null;
        this.#roots = [document, control.ownerDocument, control.getRootNode()].reduce((found, root) => rootsUnder(root, found), []);
        // what is drawn on a canvas can not be seen
        this.responded = this.hasEnded = typeof MutationObserver !== "function" || this.#roots.some((root) => Array.from(root.querySelectorAll("canvas")).some(isInView));
        if (this.hasEnded) {
            return;
        }
        this.#before = looksOf(control);
        this.#fields = sumOfFields(this.#roots);
        this.#observer = new MutationObserver(this.#onChange);
        this.#roots.forEach((root) => this.#observer.observe(root, { childList: true, subtree: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true }));
        this.#listen(add_event_listener);
        this.#timer = sdkSetTimeout(this.end, frustrationClickRules.RESPONSE_MS);
    }

    /**
     * Waits 2 seconds for a response to the click that came after the press
     * @param {Object} click - the click
     * @param {MouseEvent} event - its event
     * @param {Function} onDead - called when the page did not respond
     */
    wait = (click, event, onDead) => {
        var checked = click.time;
        if (!this.hasEnded) {
            // changes that the observer did not report yet came before the click
            this.#onChange(this.#observer.takeRecords());
        }
        if (this.hasEnded) {
            return;
        }
        this.click = click;
        sdkClearTimeout(this.#timer);
        this.#timer = sdkSetInterval(() => {
            var now = Date.now();
            var wasStopped = now - checked > frustrationClickRules.STOPPED_MS;
            checked = now;
            if (wasStopped) {
                this.end();
            }
            else if (now - click.time >= frustrationClickRules.RESPONSE_MS) {
                this.end();
                if (!this.#isLeaving(event) && !this.#looksDifferent()) {
                    onDead();
                }
            }
        }, frustrationClickRules.CHECK_MS);
    };

    /**
     * Stops watching
     */
    end = () => {
        if (!this.hasEnded) {
            this.hasEnded = true;
            this.#observer.disconnect();
            this.#listen(remove_event_listener);
            sdkClearTimeout(this.#timer);
            sdkClearInterval(this.#timer);
        }
    };

    /**
     * Adds or removes the listeners of the watch
     * @param {Function} change - add_event_listener or remove_event_listener
     */
    #listen = (change) => {
        this.#roots.forEach((root) => documentResponses.concat(pressResponses, "submit").forEach((name) => change(root, name, this.#onEvent, true)));
        windowResponses.forEach((name) => change(window, name, this.#onEvent));
        // the page can have a variable or a function with this name
        if (typeof Navigation === "function" && window.navigation instanceof Navigation) {
            change(window.navigation, "navigate", this.#onEvent);
        }
    };

    /**
     * Ends the watch when the DOM changes in a way that a visitor can see. Before the click a change of the control itself
     * can be only its pressed look, so it is compared at the end of the wait
     * @param {Array} changes - the changes
     */
    #onChange = (changes) => {
        if (changes.some((change) => canBeSeen(change) && (this.click || !this.control.contains(change.target)))) {
            this.#respond();
        }
    };

    /**
     * Ends the watch when an event shows a response. The browser moves the focus to a pressed control, or to an element
     * around it, by itself
     * @param {Event} event - the event
     */
    #onEvent = (event) => {
        var isResponse = true;
        if (event.type === "submit") {
            this.#submit = event;
            isResponse = false;
        }
        else if (event.type === "navigate") {
            // the only sign in Safari on iOS, which has no "beforeunload" event
            isResponse = !event.destination.sameDocument;
        }
        else if (event.type === "focusin") {
            isResponse = !this.#isOwn(event);
        }
        else if (pressResponses.indexOf(event.type) !== -1) {
            isResponse = !this.click && !this.#isOwn(event);
        }
        if (isResponse) {
            this.#respond();
        }
    };

    /**
     * Tells whether an event comes from the control, or until the click from an element around it
     * @param {Event} event - the event
     * @returns {Boolean} true when it does
     */
    #isOwn = (event) => {
        var target = pathOf(event)[0];
        return target.nodeType === 1 && (this.control.contains(target) || (!this.click && this.#path.indexOf(target) !== -1));
    };

    /**
     * Notes a response, which ends the watch
     */
    #respond = () => {
        this.responded = true;
        this.end();
    };

    /**
     * Tells whether the browser itself loads another page for the click, which can take longer than the wait. Older
     * versions of Safari on iOS give no sign of it
     * @param {MouseEvent} event - the click, after the page handled it
     * @returns {Boolean} true when no script cancelled the link or the form
     */
    #isLeaving = (event) => {
        return (leadsToAnotherPage(this.control) && !event.defaultPrevented) || (!!this.#submit && !this.#submit.defaultPrevented);
    };

    /**
     * Tells whether something differs from before the press that gave no sign when it changed
     * @returns {Boolean} true when the address, a form field or the control itself differs. The address is compared because
     * a single-page app can change it with no change of the DOM
     */
    #looksDifferent = () => {
        return pageAddress() !== this.#address || sumOfFields(this.#roots) !== this.#fields || looksOf(this.control) !== this.#before;
    };
}

/**
 * Finds the clicks that show a visitor is stuck on the page, by fixed rules (see frustrationClickRules):
 * - "rage_click": 4 clicks in a row within 1 second, each at most 30 pixels from the first of them. The clicks that
 *   follow without a longer pause or a move belong to the same rage click. The time of the clicks themselves counts, as a
 *   page that hangs gets them late and all at once
 * - "dead_click": a click on a link or a button after which the page does not respond for 2 seconds. A click is not
 *   checked where the SDK can not see the whole page
 * - "error_click": a click that an uncaught error or an unhandled promise rejection follows within 2 seconds. It is not
 *   a dead click too
 * Clicks made with the keyboard or by a script, and clicks inside an element with the cly_frustration_ignore class, are
 * left out. The clicks are only kept in memory
 */
class FrustrationClicks {
    #host;
    #types = new WeakMap();
    #isWanted = () => false;
    #clicks = new WeakMap();
    #burst = null;
    #press = null;
    #waits = [];
    #lastClick = null;
    #lastLabel = null;
    #watchesErrors = false;
    #recorded = { view: null };

    /**
     * @param {Object} host - what the detector needs of the SDK
     * @param {Function} host.isAllowed - tells whether clicks may be looked at and recorded now
     * @param {Function} host.view - gives the page path a click belongs to
     * @param {Function} host.domain - gives { domain } when the site tracks domains, else {}
     * @param {Function} host.read - gets each click of the pointer, the element it was meant for, and whether that is a link or a button
     * @param {Function} host.record - gets the type of a frustration click, the click it is about: { event, time, segments }, and whether
     * the site looks for this type there itself; tells whether it was recorded
     * @param {Function} host.log - gets a line for the debug log
     */
    constructor(host) {
        this.#host = host;
    }

    /**
     * Starts looking at the clicks under an element. Another call for it adds types
     * @param {EventTarget} root - the element, or the window for the whole page
     * @param {Object} types - { rage, dead, error }, true for each type to look for
     * @param {Function} [isWanted] - from the recorder of Session Replay, which wants every type that the site does not look for
     * itself: tells whether it wants them now
     */
    watch = (root, types, isWanted) => {
        if (isWanted) {
            this.#isWanted = isWanted;
        }
        else {
            this.#types.set(root, Object.assign(this.#types.get(root) || {}, types));
        }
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
     * Gives what was read of a click before the page got it
     * @param {MouseEvent} event - the click
     * @returns {Object|undefined} the click as host.read gets it, undefined for one that was not read
     */
    clickOf = (event) => {
        return this.#clicks.get(event);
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
     * Listens to clicks in the capture phase, before the page's own elements can stop the click or change the page, and
     * once per click when it is under more than one watched element
     * @param {MouseEvent} event - the click
     */
    #onClick = (event) => {
        // "detail" counts the clicks of the pointer. It is 0 for the keyboard and a script, and a component's own event can hold anything
        var isByPointer = event.detail > 0;
        if (!this.#clicks.has(event) && (isByPointer || event.isTrusted) && this.#host.isAllowed()) {
            this.#clicks.set(event, undefined);
            this.#safely(() => this.#readClick(event, isByPointer));
        }
    };

    /**
     * Starts to watch the page when the button goes down on a link or a button
     * @param {PointerEvent} event - the start of the press
     */
    #onPress = (event) => {
        this.#endPress();
        if (this.#host.isAllowed()) {
            this.#safely(() => {
                var path = pathOf(event);
                var found = this.#lookUp(path);
                if (this.#isCheckable(found) && !this.#isWaiting(found.control)) {
                    this.#press = new ResponseWatch(found.control, path);
                }
            });
        }
    };

    /**
     * Reads a page that can do anything to its own elements, such as name a form field "tagName", without a mark on it
     * @param {Function} read - reads the page
     */
    #safely = (read) => {
        try {
            read();
        }
        catch (error) {
            this.#host.log("A click could not be read: [" + error + "]");
        }
    };

    /**
     * Looks at a click
     * @param {MouseEvent} event - the click
     * @param {Boolean} isByPointer - false for a click made with the keyboard
     */
    #readClick = (event, isByPointer) => {
        var path = pathOf(event);
        var found = this.#lookUp(path);
        var labelClick = this.#labelClickOf(event, path);
        if (labelClick) {
            this.#clicks.set(event, this.#clicks.get(labelClick));
            return;
        }
        if (found.ignored || !isByPointer) {
            // an error that follows is not the one of the click before
            this.#lastClick = null;
        }
        if (!isByPointer) {
            return;
        }
        var element = found.control || path[0];
        var click = { event: event, segments: this.#describe(event, element), time: Date.now(), madeAt: event.timeStamp, types: found.types, own: found.own, failed: false };
        this.#clicks.set(event, click);
        this.#host.read(click, element, !!found.control);
        if (found.ignored) {
            return;
        }
        this.#lastClick = click;
        if (this.#recorded.view !== click.segments.view) {
            this.#recorded = { view: click.segments.view };
        }
        if (found.types.rage) {
            this.#addToBurst(click);
        }
        if (this.#isCheckable(found) && !event.button && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            this.#waitForResponse(click, event, found.control, path);
        }
    };

    /**
     * Says where a click was and what it was meant for
     * @param {MouseEvent} event - the click
     * @param {Element} element - the link or button it landed on, or the clicked element
     * @returns {Object} { x, y, width, height, view, sel, domain }: the place in the page, the size the page has now, the page
     * path, the name of the element and, when the site tracks it, the domain
     */
    #describe = (event, element) => {
        get_page_coord(event);
        return Object.assign({ x: Math.round(event.pageX), y: Math.round(event.pageY), width: getDocWidth(), height: getDocHeight(), view: this.#host.view(), sel: selectorOf(element) }, this.#host.domain());
    };

    /**
     * Finds the click on a label that the browser passed on as this one: it clicks the field of the label too, at the same
     * place. In Safari that click has the "detail" of the keyboard
     * @param {MouseEvent} event - the click
     * @param {Array} path - the clicked element and everything above it
     * @returns {MouseEvent|null} the click on the label, null when this one is the visitor's own
     */
    #labelClickOf = (event, path) => {
        var last = this.#lastLabel;
        this.#lastLabel = null;
        if (last && last.field === path[0] && Date.now() - last.time <= frustrationClickRules.RAGE_MS) {
            return last.event;
        }
        var label = path.filter((node) => node.nodeType === 1 && node.tagName.toLowerCase() === "label")[0];
        if (label && label.control && label.control !== path[0]) {
            this.#lastLabel = { field: label.control, time: Date.now(), event: event };
        }
        return null;
    };

    /**
     * Reads what a click means from the clicked element and everything above it
     * @param {Array} path - these nodes, the innermost first
     * @returns {Object} { types, own, control, ignored }: the types to look for there, those of them that the site looks for
     * itself, the link or button the click landed on, and whether the page asked to leave its clicks out
     */
    #lookUp = (path) => {
        var found = { own: {}, control: null, ignored: false };
        path.forEach((node) => {
            Object.assign(found.own, this.#types.get(node));
            if (node.nodeType === 1) {
                found.control = found.control || (isControl(node) ? node : null);
                found.ignored = found.ignored || classesOf(node).indexOf(frustrationClickRules.IGNORE_CLASS) !== -1;
            }
        });
        found.types = this.#isWanted() ? { rage: true, dead: true, error: true } : found.own;
        return found;
    };

    /**
     * Adds a click to the burst it continues, or starts a new one with it
     * @param {Object} click - the click
     */
    #addToBurst = (click) => {
        var rules = frustrationClickRules;
        var burst = this.#burst;
        if (!burst || click.madeAt - burst.times[burst.times.length - 1] > rules.RAGE_MS || Math.hypot(click.segments.x - burst.first.segments.x, click.segments.y - burst.first.segments.y) > rules.RAGE_PX) {
            burst = this.#burst = { first: click, times: [], recorded: false };
        }
        burst.times = burst.times.concat(click.madeAt).slice(-rules.RAGE_CLICKS);
        if (!burst.recorded && burst.times.length === rules.RAGE_CLICKS && click.madeAt - burst.times[0] <= rules.RAGE_MS) {
            burst.recorded = true;
            this.#record("rage_click", burst.first);
        }
    };

    /**
     * Tells whether a click on what was found can be a dead click
     * @param {Object} found - the result of #lookUp
     * @returns {Boolean} true for a watched link or button that has to do something the SDK can see
     */
    #isCheckable = (found) => {
        return !!found.types.dead && !!found.control && !found.ignored && !needsNoResponse(found.control);
    };

    /**
     * Tells whether a click on a control waits for a response already
     * @param {Element} control - the link or button
     * @returns {Boolean} true when one does
     */
    #isWaiting = (control) => {
        this.#waits = this.#waits.filter((watch) => !watch.hasEnded);
        return this.#waits.some((watch) => watch.control === control);
    };

    /**
     * Gives the page 2 seconds to respond to a click on a link or a button. One click at a time waits for each of them
     * @param {Object} click - the click
     * @param {MouseEvent} event - its event
     * @param {Element} control - the link or button
     * @param {Array} path - the clicked element and everything above it
     */
    #waitForResponse = (click, event, control, path) => {
        var watch = this.#press;
        if (watch && watch.control === control && watch.responded) {
            return;
        }
        if (!watch || watch.control !== control || watch.hasEnded) {
            this.#endPress();
            watch = this.#isWaiting(control) ? null : new ResponseWatch(control, path);
        }
        this.#press = null;
        if (watch) {
            this.#waits.push(watch);
            watch.wait(click, event, () => this.#record("dead_click", click));
        }
    };

    /**
     * Stops watching the page for a press
     */
    #endPress = () => {
        if (this.#press) {
            this.#press.end();
            this.#press = null;
        }
    };

    /**
     * Ends the waits without a dead click
     * @param {Boolean} [exceptOwn] - true to go on with those for a dead click that the site looks for itself
     */
    #endWaits = (exceptOwn) => {
        this.#waits = this.#waits.filter((watch) => {
            var goesOn = !!exceptOwn && !!watch.click && !!watch.click.own.dead;
            if (!goesOn) {
                watch.end();
            }
            return goesOn;
        });
    };

    /**
     * Makes the last click an error click when the error came within 2 seconds, once for each click. An error event
     * without its error object comes from a script of another domain or from the browser itself, such as its ResizeObserver
     * notice, and a request or a page change that was given up on purpose does not say that the click failed. Vue Router 3
     * marks its rejections with "_isRouter", such as the one for a page that a guard sends elsewhere
     * @param {ErrorEvent|PromiseRejectionEvent} event - the uncaught error or the unhandled rejection
     */
    #onError = (event) => {
        var reason = event.reason;
        var isNoise = event.type === "error" ? !event.error : reason && (reason._isRouter || harmlessRejections.indexOf(reason.name) !== -1);
        var click = this.#lastClick;
        if (isNoise || !click || !click.types.error || click.failed || Date.now() - click.time > frustrationClickRules.RESPONSE_MS) {
            return;
        }
        click.failed = true;
        // an error that only the recorder looks for takes no dead click away from the site
        this.#endWaits(!click.own.error);
        this.#record("error_click", click);
    };

    /**
     * Hands a frustration click to the SDK, at most 10 of each type until the visitor clicks on another page, and as many of
     * those that only the recorder looks for
     * @param {String} type - "rage_click", "dead_click" or "error_click"
     * @param {Object} click - the click
     */
    #record = (type, click) => {
        if (!this.#host.isAllowed()) {
            return;
        }
        var isOwn = !!click.own[type.split("_")[0]];
        var counter = type + (isOwn ? "" : " of the recorder");
        var count = this.#recorded[counter] || 0;
        if (count < frustrationClickRules.MAX_PER_VIEW && this.#host.record(type, click, isOwn)) {
            this.#recorded[counter] = count + 1;
        }
    };
}

export { FrustrationClicks, selectorOf };
