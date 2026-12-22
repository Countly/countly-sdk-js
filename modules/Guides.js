import { logLevelEnums } from "./Constants.js";
import { add_event_listener, locationChangeEvent, remove_event_listener, sdkClearTimeout, sdkSetTimeout, watchHistory } from "./Utils.js";
import { isBrowser } from "./Platform.js";

/**
 * In-App Guides: which guides the user may see, and when one is due.
 *
 * The server's Guides switch (the "eg" behavior setting) turns this on. While it is off the SDK asks for no guides and
 * listens to nothing. While it is on, the guides this user may see come with the behavior settings answer, which the
 * SDK asks for on every page load (or from /o/sdk/guides when that answer has none, and after a guide ends), and the
 * SDK matches their triggers in the page: app start, the page the
 * visitor is on (screen), a custom event the site records, and the site's own call (manual). A guide the user is in
 * the middle of resumes at its Step when the visitor is on that Step's page, and a new guide whose first Step names a
 * page starts on that page. Showing the Step is up to the host's showGuide.
 */

/**
 * How many events recorded before the guide list arrives are kept for it
 */
const EARLY_EVENTS_MAX = 50;

/**
 * The page of a URL or of a saved page value, as the server and the guide builder see it: the URL path, or the hash
 * route when the hash starts with "#/". The query string is ignored, and so is any other "#" part. A full URL is cut
 * to its page, a path without its leading slash gets one, and one trailing slash is dropped (not on "/" or "#/").
 * Letter case is kept; sameGuidePage ignores it. Encoded characters are kept as they are, not decoded.
 * Same rule as the server's.
 * @param {String} value - a URL, a path or a saved page
 * @returns {String} the page, or "" when the value names none
 */
function guidePageOf(value) {
    var rest = typeof value === "string" ? value.trim() : "";
    if (!rest) {
        return "";
    }
    var url = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(.*)$/i.exec(rest);
    if (url) {
        rest = url[1];
    }
    var hashAt = rest.indexOf("#");
    var hash = hashAt === -1 ? "" : rest.slice(hashAt);
    var path = (hashAt === -1 ? rest : rest.slice(0, hashAt)).split("?")[0];
    if (hash.indexOf("#/") === 0) {
        return dropTrailingSlash("#" + hash.slice(1).split("?")[0], "#/");
    }
    if (!path) {
        return url || hash ? "/" : "";
    }
    return dropTrailingSlash(path.charAt(0) === "/" ? path : "/" + path, "/");
}

/**
 * Drops one trailing slash, except from the root
 * @param {String} page - the page
 * @param {String} root - the root that keeps its slash
 * @returns {String} the page without one trailing slash
 */
function dropTrailingSlash(page, root) {
    return page !== root && page.charAt(page.length - 1) === "/" ? page.slice(0, -1) : page;
}

/**
 * Whether two values are the same page: compared by guidePageOf, without letter case
 * @param {String} a - a URL, a path or a saved page
 * @param {String} b - a URL, a path or a saved page
 * @returns {Boolean} true when they are the same page
 */
function sameGuidePage(a, b) {
    return guidePageOf(a).toLowerCase() === guidePageOf(b).toLowerCase();
}

/**
 * Whether the page the visitor is on matches a screen trigger. "is" (the default) compares pages by sameGuidePage.
 * "starts-with" and "contains" compare plain text without letter case, with one trailing slash of the trigger value
 * ignored (not on "/" or "#/"), against the page of the address (so its query string is ignored too)
 * @param {String} url - the address of the page the visitor is on
 * @param {String} screen - the trigger's page
 * @param {String} [match] - "is", "starts-with" or "contains"
 * @returns {Boolean} true when the page matches
 */
function pageMatchesScreen(url, screen, match) {
    if (typeof screen !== "string" || !screen.trim()) {
        return false;
    }
    if (!match || match === "is") {
        return sameGuidePage(url, screen);
    }
    var page = guidePageOf(url).toLowerCase();
    var value = screen.trim().toLowerCase();
    value = dropTrailingSlash(value, value.indexOf("#") === 0 ? "#/" : "/");
    if (match === "starts-with") {
        return page.indexOf(value) === 0;
    }
    if (match === "contains") {
        return page.indexOf(value) !== -1;
    }
    return false;
}

/**
 * The guides of one SDK instance. It holds no static state, so several instances each have their own.
 */
class Guides {
    #host;
    #running = false;
    #guides = [];
    #listLoaded = false;
    #fetching = false;
    #fetchAgain = false;
    #generation = 0;
    #pageTimer = null;
    #page = null;
    #pageListener = null;
    #appStartDone = false;
    #active = null;
    #handed = {};
    #manualWanted = [];
    #waiting = null;
    #held = null;
    #earlyEvents = [];
    #due = {};

    /**
     * @param {Object} host - what the guides need from the SDK:
     *   log(level, message);
     *   fetchList(callback): gets the guide list (from the behavior settings answer, or by asking the server), then
     *     callback(error, guides);
     *   currentUrl(): the address of the page the visitor is on;
     *   mayStartLater(): whether the guides, while they do not run, can still start: with the first behavior settings
     *     answer of the page load, or as the content consent was given just now;
     *   showGuide(guide, how): the guide is due: how is { trigger, resume }, the trigger type that made it due and
     *     whether it resumes a run in progress (never claimed again). Returns false when it did not take the guide,
     *     "wait" when it can not show a guide now (retry asks again), and otherwise the guide is on the screen until
     *     guideEnded is called;
     *   pageChanged(fromPage, toPage, activeGuideId): the visitor moved to another page
     */
    constructor(host) {
        this.#host = host;
    }

    /** @returns {Boolean} true while the guides run: the switch is on and everything else allows them */
    isRunning() {
        return this.#running;
    }

    /** @returns {Boolean} true while a due guide waits until it can show (see retry) */
    isWaiting() {
        return this.#waiting !== null;
    }

    /** @returns {Array<Object>} the last guide list, for tests and diagnostics */
    list() {
        return this.#guides.slice();
    }

    /**
     * Starts the guides: listens to page changes and asks for the guide list. Does nothing while they run
     */
    start() {
        if (this.#running || !isBrowser) {
            return;
        }
        this.#running = true;
        this.#host.log(logLevelEnums.INFO, "guides, Guides are on, asking for the guide list and following page changes");
        this.#page = guidePageOf(this.#host.currentUrl());
        watchHistory();
        this.#pageListener = () => {
            if (this.#pageTimer !== null) {
                return;
            }
            // routers change what the page shows just after the address: look once the code that changed it has run
            this.#pageTimer = sdkSetTimeout(() => {
                this.#pageTimer = null;
                this.#onPageChange();
            }, 0);
        };
        add_event_listener(window, locationChangeEvent, this.#pageListener);
        add_event_listener(window, "popstate", this.#pageListener);
        add_event_listener(window, "hashchange", this.#pageListener);
        this.refresh();
    }

    /**
     * Stops the guides: removes the listeners and the timers and forgets the guide list. An answer on its way is
     * ignored. The app start trigger of this page load stays used
     * @param {String} why - why they stop, for the log
     */
    stop(why) {
        if (!this.#running) {
            return;
        }
        this.#running = false;
        this.#host.log(logLevelEnums.INFO, "guides, Guides are off: " + why);
        remove_event_listener(window, locationChangeEvent, this.#pageListener);
        remove_event_listener(window, "popstate", this.#pageListener);
        remove_event_listener(window, "hashchange", this.#pageListener);
        this.#pageListener = null;
        sdkClearTimeout(this.#pageTimer);
        this.#pageTimer = null;
        this.#generation++;
        this.#fetching = false;
        this.#fetchAgain = false;
        this.#guides = [];
        this.#listLoaded = false;
        this.#active = null;
        this.#manualWanted = [];
        this.#waiting = null;
        this.#held = null;
        this.#earlyEvents = [];
        this.#due = {};
    }

    /**
     * The first behavior settings answer of the page load was applied, or none comes: while the guides do not run, what
     * was asked for before it is forgotten
     */
    settled() {
        if (this.#running || this.#host.mayStartLater()) {
            return;
        }
        var wanted = this.#manualWanted;
        this.#manualWanted = [];
        this.#earlyEvents = [];
        wanted.forEach((guideId) => this.startManual(guideId));
    }

    /**
     * Asks for the guide list again, for example after a device ID change. The list on hand stays until the answer
     * comes. One request runs at a time: a call while one runs asks again once it ends
     */
    refresh() {
        if (!this.#running) {
            return;
        }
        if (this.#fetching) {
            this.#fetchAgain = true;
            return;
        }
        this.#fetching = true;
        var generation = this.#generation;
        this.#host.fetchList((error, guides) => {
            if (generation !== this.#generation) {
                return;
            }
            this.#fetching = false;
            if (!error) {
                this.#useList(guides);
            }
            if (this.#fetchAgain) {
                this.#fetchAgain = false;
                this.refresh();
            }
        });
    }

    /**
     * A guide list that came another way: the behavior settings answer. It replaces the list on hand, and a list
     * request on its way is ignored
     * @param {Array<Object>} guides - the guides, as the guide list gives them
     * @returns {Boolean} false when the guides do not run, so the list was not used
     */
    listArrived(guides) {
        if (!this.#running) {
            return false;
        }
        this.#generation++;
        this.#fetching = false;
        this.#fetchAgain = false;
        this.#useList(guides);
        return true;
    }

    /**
     * @param {Array<Object>} guides - the new guide list
     */
    #useList(guides) {
        this.#guides = guides;
        this.#listLoaded = true;
        this.#held = null;
        this.#host.log(logLevelEnums.DEBUG, "guides, The guide list has [" + guides.length + "] guides");
        this.#evaluate();
    }

    /**
     * Forgets the guides of a user who leaves, with a device ID change without merge or with offline mode, and what was
     * asked for while they were the user. The next user's list comes with the behavior settings answer the SDK asks for
     * next, or from refresh when that is not asked for
     */
    userChanged() {
        this.#manualWanted = [];
        this.#earlyEvents = [];
        this.#generation++;
        this.#fetching = false;
        this.#fetchAgain = false;
        this.#guides = [];
        this.#listLoaded = false;
        this.#active = null;
        this.#handed = {};
        this.#waiting = null;
        this.#held = null;
        this.#due = {};
    }

    /**
     * The guide on the screen ended (completed, closed, refused or not shown): another guide may start, and the list
     * is asked for again
     * @param {String} guideId - the guide that ended
     */
    guideEnded(guideId) {
        if (this.#active === guideId) {
            this.#active = null;
        }
        this.refresh();
    }

    /**
     * What kept a guide from showing has gone, for example a content item closed: the guide that waited is offered
     * again, before anything else. When the visitor left its Step's page meanwhile, it waits for that page
     */
    retry() {
        if (!this.#running || this.#active !== null || this.#waiting === null) {
            return;
        }
        var waiting = this.#waiting;
        this.#waiting = null;
        if (this.isOnPage(waiting.guide)) {
            this.#offer(waiting.guide, waiting.how);
        }
        else if (waiting.how.resume) {
            this.hold(waiting.guide);
        }
        else {
            this.#waitForPage(waiting.guide);
            this.#evaluate();
        }
    }

    /**
     * A guide whose run has started can not show as the visitor left its Step's page: it shows once they are back, unless
     * a new guide list comes first and says where the run stands. Other guides may start meanwhile
     * @param {Object} guide - the guide
     */
    hold(guide) {
        if (this.#active === guide.id) {
            this.#active = null;
        }
        this.#held = guide;
        this.#evaluate();
    }

    /**
     * Whether the guide list is still to come: it is not loaded, and the guides run or may still start
     * @returns {Boolean} true when what is asked for now waits for the list
     */
    #listToCome() {
        return !this.#listLoaded && (this.#running || this.#host.mayStartLater());
    }

    /**
     * A custom event was recorded: starts a new guide whose event trigger has that key. While the list is still to come,
     * the event waits for it
     * @param {String} key - the event key as the site gave it
     */
    eventRecorded(key) {
        if (this.#listToCome()) {
            if (this.#earlyEvents.length < EARLY_EVENTS_MAX && this.#earlyEvents.indexOf(key) === -1) {
                this.#earlyEvents.push(key);
            }
            return;
        }
        if (this.#running) {
            this.#startFirst((guide) => guide.trigger.type === "event" && guide.trigger.eventKey === key);
        }
    }

    /**
     * The site asks to start a guide whose trigger is manual. While the list is still to come, the call waits for it
     * @param {String} guideId - the guide's ID
     * @returns {Boolean} false when the guides are off
     */
    startManual(guideId) {
        if (this.#listToCome()) {
            this.#host.log(logLevelEnums.DEBUG, "guides, The guide list is not loaded yet, the guide starts once it is:[" + guideId + "]");
            this.#manualWanted.push(guideId);
            return true;
        }
        if (!this.#running) {
            this.#host.log(logLevelEnums.WARNING, "guides, Guides are off, not starting the guide:[" + guideId + "]");
            return false;
        }
        var started = this.#startFirst((guide) => guide.id === guideId && guide.trigger.type === "manual");
        var waits = this.#due[guideId] || (this.#waiting !== null && this.#waiting.guide.id === guideId);
        if (!started && !waits) {
            this.#host.log(logLevelEnums.WARNING, "guides, No guide with a manual trigger this user may start now has the ID:[" + guideId + "]");
        }
        return true;
    }

    /**
     * The visitor may be on another page: checks the screen triggers and the runs in progress again
     */
    #onPageChange() {
        var page = guidePageOf(this.#host.currentUrl());
        if (sameGuidePage(page, this.#page)) {
            return;
        }
        var from = this.#page;
        this.#page = page;
        this.#host.log(logLevelEnums.DEBUG, "guides, The page changed from [" + from + "] to [" + page + "]");
        this.#host.pageChanged(from, page, this.#active);
        if (this.#listLoaded) {
            this.#evaluate();
        }
    }

    /**
     * Starts what is due with the list on hand: a run in progress on its Step's page first, then a guide that waited for
     * the page of its first Step, then the app start trigger once per page load, then the manual starts and the events
     * that waited for the list, then a screen trigger
     */
    #evaluate() {
        var url = this.#host.currentUrl();
        if (this.#held !== null && this.#active === null && this.#waiting === null && this.isOnPage(this.#held)) {
            var held = this.#held;
            this.#held = null;
            this.#offer(held, { trigger: held.trigger.type, resume: true });
        }
        this.#startFirst((guide) => guide.status === "in-progress", true);
        this.#startFirst((guide) => this.#due[guide.id] === true);
        if (!this.#appStartDone) {
            this.#appStartDone = true;
            this.#startFirst((guide) => guide.trigger.type === "app-start");
        }
        if (this.#waiting !== null) {
            // a guide that waits keeps its turn
            return;
        }
        var wanted = this.#manualWanted;
        this.#manualWanted = [];
        for (var i = 0; i < wanted.length; i++) {
            this.startManual(wanted[i]);
        }
        var early = this.#earlyEvents;
        this.#earlyEvents = [];
        early.forEach((key) => this.eventRecorded(key));
        this.#startFirst((guide) => guide.trigger.type === "screen" && pageMatchesScreen(url, guide.trigger.screen, guide.trigger.match));
    }

    /**
     * Hands the first due guide of the list that passes the test to showGuide, unless a guide is on the screen
     * @param {Function} test - takes a guide, true when it is due
     * @param {Boolean} [resume] - true to look at the runs in progress, false for new guides
     * @returns {Boolean} true when a guide was handed
     */
    #startFirst(test, resume) {
        if (this.#active !== null || this.#waiting !== null) {
            return false;
        }
        for (var i = 0; i < this.#guides.length; i++) {
            var guide = this.#guides[i];
            if (!guide || typeof guide.id !== "string" || !guide.trigger || typeof guide.trigger !== "object") {
                continue;
            }
            if (resume) {
                if (guide.status !== "in-progress" || !guide.step || !this.isOnPage(guide)) {
                    continue;
                }
            }
            else if (guide.status !== "new") {
                continue;
            }
            // a guide is handed once per page load and Step, so a refused claim or a list asked again does not start it again
            if (this.#handed[this.#handedKey(guide, resume)] || !test(guide)) {
                continue;
            }
            if (!this.isOnPage(guide)) {
                this.#waitForPage(guide);
                continue;
            }
            delete this.#due[guide.id];
            this.#host.log(logLevelEnums.INFO, "guides, The guide [" + guide.id + "] is due" + (resume ? ", resuming at Step [" + guide.step.index + "]" : ", trigger [" + guide.trigger.type + "]"));
            // one guide at a time: a guide showGuide did not take is not replaced by the next one in the same pass
            return this.#offer(guide, { trigger: guide.trigger.type, resume: !!resume });
        }
        return false;
    }

    /**
     * The key a guide is handed under: once per page load for a new guide, once per Step for a run in progress
     * @param {Object} guide - the guide
     * @param {Boolean} resume - whether it resumes a run in progress
     * @returns {String} the key
     */
    #handedKey(guide, resume) {
        return guide.id + "/" + (resume && guide.step ? guide.step.id : "");
    }

    /**
     * Hands a due guide to showGuide
     * @param {Object} guide - the guide
     * @param {Object} how - { trigger, resume }
     * @returns {Boolean} true when showGuide took it
     */
    #offer(guide, how) {
        var key = this.#handedKey(guide, how.resume);
        this.#handed[key] = true;
        this.#active = guide.id;
        var taken = this.#host.showGuide(guide, how);
        if (taken === "wait") {
            // the guide is not handed yet: it is offered again when retry is called
            delete this.#handed[key];
            this.#active = null;
            this.#waiting = { guide: guide, how: how };
            this.#host.log(logLevelEnums.DEBUG, "guides, The guide [" + guide.id + "] waits until it can show");
            return false;
        }
        if (taken === false) {
            this.#active = null;
            return false;
        }
        return true;
    }

    /**
     * Whether the visitor is on the page of the guide's Step; a Step without a page shows on any page
     * @param {Object} guide - the guide
     * @returns {Boolean} true when the Step may show here
     */
    isOnPage(guide) {
        return !guide.step || !guide.step.page || sameGuidePage(this.#host.currentUrl(), guide.step.page);
    }

    /**
     * Keeps a guide whose trigger fired while the visitor is not on the page of its first Step: it starts there, in this
     * page load
     * @param {Object} guide - the guide
     */
    #waitForPage(guide) {
        if (!this.#due[guide.id]) {
            this.#due[guide.id] = true;
            this.#host.log(logLevelEnums.DEBUG, "guides, The guide [" + guide.id + "] waits for the page of its first Step:[" + guide.step.page + "]");
        }
    }
}

export { Guides, guidePageOf, sameGuidePage, pageMatchesScreen };
