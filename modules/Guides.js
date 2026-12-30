import { internalEventKeyEnums, logLevelEnums } from "./Constants.js";
import { isBrowser } from "./Platform.js";
import { sdkClearInterval, sdkSetInterval } from "./Utils.js";

const NEW = "new";
const RUNNING = "in-progress";
const OVER = "over";
// how long the site can take to show the page of the next Step, or the visitor to answer a question of the site, in ms
const LEAVING_TIME = 10000;

/**
 * A text as pages are compared: decoded, as the browser encodes the address of a page like "/größe" and the dashboard does
 * not, and in lower case
 * @param {String} text - an address or a part of one
 * @returns {String} the text to compare
 */
function comparable(text) {
    text = String(text || "").trim();
    try {
        text = decodeURI(text);
    }
    catch {
        // a text that is not encoded can have a "%" of its own
    }
    return text.toLowerCase();
}

/**
 * Drops one slash from the end, except from "/" and "#/"
 * @param {String} page - a page
 * @returns {String} the page without it
 */
function dropLastSlash(page) {
    return page.replace(/([^#])\/$/, "$1");
}

/**
 * The page of an address or of a saved page, to compare it: its path, or its hash route when the hash starts with "#/",
 * without the query. The server has the same rule: change it only together with the server
 * @param {String} address - a URL, a path or a hash route
 * @returns {String} the page, or "" when the address names none
 */
function pageOf(address) {
    var text = comparable(address);
    var rest = text.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/, "");
    var hash = rest.indexOf("#");
    var isRoute = hash !== -1 && rest.charAt(hash + 1) === "/";
    var page = (isRoute ? rest.slice(hash) : rest.split("#")[0]).split("?")[0];
    if (!page) {
        return hash !== -1 || rest !== text ? "/" : "";
    }
    return dropLastSlash(isRoute || page.charAt(0) === "/" ? page : "/" + page);
}

/**
 * @param {String} one - an address
 * @param {String} other - another address
 * @returns {Boolean} true when both are the same page, with the same query and hash if there are any
 */
function isSameAddress(one, other) {
    return dropLastSlash(comparable(one)) === dropLastSlash(comparable(other));
}

/**
 * Whether the visitor is on the page of a page trigger
 * @param {String} here - the page the visitor is on, as pageOf gives it
 * @param {Object} trigger - { screen, match }: match is "is" (also when it is missing), "starts-with" or "contains"
 * @returns {Boolean} true when it is that page
 */
function isTriggerPage(here, trigger) {
    var page = pageOf(trigger.screen);
    if (!page) {
        return false;
    }
    if (trigger.match === "contains") {
        return here.indexOf(dropLastSlash(comparable(trigger.screen))) !== -1;
    }
    return trigger.match === "starts-with" ? here.indexOf(page) === 0 : (!trigger.match || trigger.match === "is") && here === page;
}

/**
 * The call that a guide with an event or a manual trigger waits for
 * @param {Object} guide - the guide
 * @returns {String} the type of its trigger, with the event key or its own ID
 */
function callOf(guide) {
    return guide.trigger.type + ":" + (guide.trigger.type === "event" ? guide.trigger.eventKey : guide.id);
}

/**
 * Leaves out what can not be shown
 * @param {Array<Object>} list - guides of an answer or of the storage
 * @returns {Array<Object>} the guides that have a card and the Step to show
 */
function usable(list) {
    return list.filter((guide) => guide && guide.trigger && Array.isArray(guide.steps) && guide.steps[guide.at] && guide.steps[0].embed);
}

/**
 * What the Step to show has, or else the nearest Step before it: one card plays the Steps of a page, so only the first of
 * them has its address, and a Step without a page belongs to the page before it
 * @param {Object} guide - the guide
 * @param {String} key - "page" or "embed"
 * @returns {Varies} the value, or null
 */
function ofStep(guide, key) {
    for (var i = guide.at; i >= 0; i--) {
        if (guide.steps[i][key]) {
            return guide.steps[i][key];
        }
    }
    return null;
}

/**
 * What an event of its card changes in a guide. The server reads the same events with the same rules
 * @param {Object} guide - the guide
 * @param {String} key - the event key
 * @param {Number} step - the number of the Step, from 1
 * @returns {Object} the values that change
 */
function changesOf(guide, key, step) {
    if (guide.status !== RUNNING) {
        return key === internalEventKeyEnums.GUIDE_STARTED ? { status: RUNNING, n: guide.n + 1, at: 0, started: Date.now(), called: false } : {};
    }
    if (key === internalEventKeyEnums.CONTENT_SHOWN && step > guide.at) {
        return { at: Math.min(step, guide.steps.length) - 1 };
    }
    return key === internalEventKeyEnums.GUIDE_COMPLETED || key === internalEventKeyEnums.GUIDE_CLOSED ? { status: OVER } : {};
}

/**
 * In-App Guides. The settings answer brings the guides of the visitor with all their Steps: { id, trigger, again, status, n,
 * at, started, steps: [{ page, embed }] }, where n counts the runs that started, at is the Step to show, and again tells
 * that the guide shows each time it is called. A guide starts when the site opens, when a view or an event is recorded, or
 * when the site asks for it. Its card reports with its own events, and the same events tell this class where the visitor
 * is. That is kept in the browser for all its tabs, so that the next Step shows at once
 */
class Guides {
    #host;
    // whether an answer brought the guides in this page load: before it only a tour in progress goes on
    #answered = false;
    // the events and the manual calls for guides that only the next answer brings
    #calls = {};
    // the guides that are over in this page load, or whose card went away without a word: only a call starts them again
    #done = {};
    #open = null;
    // the page that a tour leaves for the page of its next Step, and until when nothing else starts on it: { page, until }
    #leaving = null;
    // the page on which a guide ended: only a call starts another one there, so that no two follow each other
    #ended = null;

    /**
     * @param {Object} host - what the guides need from the SDK:
     *   log(level, message);
     *   page(): the address of the page the visitor is on;
     *   mayShow(): whether a card may show now: with the consent, and while nothing else is on the screen;
     *   mayCall(): whether an event or a call of the site counts now, so with the consent;
     *   isOpen(): whether the card is still on the screen;
     *   show(card): shows a card, { html, geo };
     *   hide(): takes it off the screen, after which closed() is called;
     *   open(page): opens a page of the site;
     *   load() and save(list): the guides kept for this visitor
     */
    constructor(host) {
        this.#host = host;
    }

    /**
     * Takes the guides of a settings answer. What the visitor did here goes before an answer that does not know it yet: a
     * later run, or more of the same run
     * @param {Array<Object>} [list] - the guides; without it the kept ones stay
     */
    use(list) {
        if (Array.isArray(list)) {
            var own = this.#kept();
            this.#host.save(usable(list).map((guide) => {
                var mine = own.filter((g) => g.id === guide.id && g.at < guide.steps.length)[0] || {};
                var isAhead = mine.n > guide.n || (mine.n === guide.n && guide.status === RUNNING && (mine.status !== RUNNING || mine.at > guide.at));
                var next = Object.assign({}, guide, isAhead ? { status: mine.status, n: mine.n, at: mine.at, started: mine.started } : {});
                if (next.status === OVER && guide.again) {
                    Object.assign(next, { status: NEW, at: 0 });
                }
                next.called = next.status === NEW && !!(mine.called || this.#calls[callOf(guide)]);
                return next;
            }));
            this.#answered = true;
            this.#calls = {};
        }
        this.check();
    }

    /**
     * Another visitor is here: what the one before did starts no guide for them
     */
    forget() {
        this.#calls = {};
        this.#done = {};
        this.#leaving = null;
        this.#ended = null;
    }

    /**
     * Looks what is due: the site opened, another page shows, an event was recorded, or the site asks for a guide. A tour in
     * progress goes first, then a guide that was called, then one of the others for each page. A guide that is called while
     * something else is on the screen, on another page than the one of its first Step, or right before a page load, starts
     * later
     * @param {String} [type] - "event" or "manual"
     * @param {String} [value] - the event key, or the ID of the guide
     */
    check(type, value) {
        if (!isBrowser) {
            return;
        }
        if (type && !this.#host.mayCall()) {
            return;
        }
        var list = this.#kept();
        if (type) {
            var call = type + ":" + value;
            var called = list.filter((guide) => callOf(guide) === call && (guide.status === NEW || (guide.status === OVER && guide.again)));
            called.forEach((guide) => {
                Object.assign(guide, { status: NEW, at: 0, called: true });
                delete this.#done[guide.id];
            });
            if (called.length) {
                this.#host.save(list);
            }
            if (!this.#answered || !list.some((guide) => callOf(guide) === call)) {
                this.#calls[call] = true;
            }
        }
        var here = pageOf(this.#host.page());
        if (this.#leaving && this.#leaving.page === here && Date.now() < this.#leaving.until && type !== "manual") {
            return;
        }
        this.#leaving = null;
        if (this.#ended !== here) {
            this.#ended = null;
        }
        var isHere = (guide) => {
            var page = ofStep(guide, "page");
            return !page || pageOf(page) === here;
        };
        var isOpen = this.#host.isOpen();
        // the events of its own card come here too, and it closes by itself after the last one
        if (isOpen && (type || list.some((guide) => guide.id === this.#open && guide.status !== OVER && isHere(guide)))) {
            return;
        }
        this.#open = null;
        if (isOpen) {
            this.#host.log(logLevelEnums.DEBUG, "guides, The visitor left the page of the Step, or the guide ended elsewhere");
            this.#host.hide();
            return;
        }
        if (!list.length || !this.#host.mayShow()) {
            return;
        }
        // the visitor is on the page of the next Step: without "Next", or in a browser that kept nothing over the page load
        var goesOn = list.filter((guide) => guide.status === RUNNING && !isHere(guide) && guide.steps[guide.at + 1] && pageOf(guide.steps[guide.at + 1].page) === here);
        goesOn.forEach((guide) => {
            guide.at++;
        });
        if (goesOn.length) {
            this.#host.save(list);
        }
        var startsByItself = (trigger) => this.#ended === null && (trigger.type === "app-start" || (trigger.type === "screen" && isTriggerPage(here, trigger)));
        var starts = (guide) => this.#answered && guide.status === NEW && (guide.called || startsByItself(guide.trigger));
        var due = list.filter((guide) => !this.#done[guide.id] && isHere(guide) && (guide.status === RUNNING || starts(guide)));
        var guide = due.filter((g) => g.status === RUNNING)[0] || due.filter((g) => g.called)[0] || due[0];
        if (guide) {
            this.#open = guide.id;
            this.#host.log(logLevelEnums.INFO, "guides, Showing the guide [" + guide.id + "], Step [" + (guide.at + 1) + "]");
            var embed = ofStep(guide, "embed");
            // without the start time the card counts a new run
            this.#host.show({ html: embed.html + "&at=" + guide.at + (guide.status === RUNNING ? "&t0=" + guide.started : ""), geo: embed.geo });
        }
    }

    /**
     * The card sent an event
     * @param {Object} event - the event
     */
    said(event) {
        this.#change((guide) => changesOf(guide, event && event.key, event && event.segmentation && event.segmentation.step));
    }

    /**
     * The visitor is done with the last Step on this page: the tour goes to the page of the next one once the card closed
     */
    next() {
        this.#change((guide) => {
            if (guide.at + 1 === guide.steps.length) {
                return {};
            }
            this.#leaving = { page: pageOf(this.#host.page()), until: Date.now() + LEAVING_TIME };
            return { at: guide.at + 1 };
        });
    }

    /**
     * Something left the screen, the card of a guide or an in-app message
     */
    closed() {
        var guide = this.#kept().filter((g) => g.id === this.#open)[0];
        var page = guide && this.#leaving && ofStep(guide, "page");
        this.#open = null;
        if (page && pageOf(page) === this.#leaving.page) {
            // a Step without a page comes before one on the page where the visitor is
            this.#leaving = null;
        }
        else if (page) {
            this.#host.open(page);
            this.#lookAfterMove();
        }
        else if (guide && (guide.status === OVER || this.#host.mayShow())) {
            this.#done[guide.id] = true;
            this.#ended = guide.status === OVER ? pageOf(this.#host.page()) : null;
        }
        this.check();
    }

    /**
     * Looks what is due once the visitor left the page, as a site does not have to record its views, or stayed on it
     */
    #lookAfterMove() {
        var timer = sdkSetInterval(() => {
            if (!this.#leaving || this.#leaving.page !== pageOf(this.#host.page()) || Date.now() > this.#leaving.until) {
                sdkClearInterval(timer);
                this.check();
            }
        }, 200);
    }

    /**
     * @returns {Array<Object>} the guides kept for this visitor, without damaged ones
     */
    #kept() {
        return usable(this.#host.load());
    }

    /**
     * Changes the guide on the screen where it is kept
     * @param {Function} changes - takes the guide, gives the values that change
     */
    #change(changes) {
        this.#host.save(this.#kept().map((guide) => guide.id === this.#open ? Object.assign(guide, changes(guide)) : guide));
    }
}

export { Guides, isSameAddress, pageOf };
