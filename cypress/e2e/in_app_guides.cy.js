/* eslint-disable require-jsdoc */
/* eslint-disable cypress/no-unnecessary-waiting */
import { Guides, pageOf } from "../../modules/Guides.js";

// what page an address is, and how the events of a guide change its state: the server and the SDK test against the same values
const pageRules = require("../fixtures/guides_page_rules.json");
const stateRules = require("../fixtures/guides_state_rules.json");
const SERVER = "https://your.domain.count.ly";
const geo = { x: 10, y: 10, w: 300, h: 200 };

/**
 * A guide as the settings answer brings it: the first Step of each page has the address of the card, without its place
 * @param {String} id - the guide
 * @param {Object|String} trigger - the trigger, or the page of a screen trigger
 * @param {Array<String>} pages - the page of each Step, null for a Step without one
 * @param {Object} [more] - what differs from a new guide
 * @returns {Object} the guide
 */
function guide(id, trigger, pages, more) {
    var steps = pages.map((page, i) => ({ id: "s" + (i + 1), ...(page ? { page: page } : {}) }));
    pages.forEach((page, i) => {
        if (i > 0 && (!page || page === pages.slice(0, i).filter(Boolean).pop())) {
            return;
        }
        var end = i + 1;
        while (end < pages.length && (!pages[end] || pages[end] === page)) {
            end++;
        }
        var param = { total: pages.length, steps: steps.slice(i, end).map((step, k) => ({ i: i + k, id: step.id, c: "c" + (i + k) })), ...(end < pages.length ? { nextPage: pages[end] } : {}) };
        steps[i].embed = { html: SERVER + "/_external/content/render?id=c" + i + "&guideId=" + id + "&guide=" + encodeURIComponent(JSON.stringify(param)) };
    });
    return { id: id, kind: "tour", trigger: typeof trigger === "string" ? { type: "screen", screen: trigger } : trigger, status: "new", n: 0, at: 0, steps: steps, ...more };
}

const appStart = { type: "app-start" };
const running = (at, more) => ({ status: "in-progress", n: 1, at: at, started: 1000, ...more });

describe("In-App Guides: the rules", () => {
    // the time that passed since the test began, in ms, on top of the real one
    var passed;
    beforeEach(() => {
        var now = Date.now;
        passed = 0;
        cy.stub(Date, "now").callsFake(() => now() + passed);
    });

    /**
     * The guides with a page that is not there: what is on the screen, and what the visitor does
     * @param {String} page - the page the visitor is on
     * @param {Array<Object>} [kept] - the guides the browser kept from the page load before
     * @param {Array<String>} [over] - the guides that ended before in this visit, which goes on with this page load
     * @returns {Object} the page
     */
    function site(page, kept, over) {
        var s = { page: page, kept: JSON.parse(JSON.stringify(kept || [])), over: over || [], card: null, may: true, went: [], logs: [] };
        s.guides = new Guides({
            log: (level, message) => s.logs.push(message),
            page: () => "https://shop.example.com" + s.page,
            mayShow: () => s.may && s.card === null,
            mayCall: () => s.consent !== false,
            isPressed: () => !!s.isPressed,
            isOpen: () => s.card !== null,
            show: (address) => {
                s.card = address;
            },
            hide: () => s.close(),
            open: (to) => {
                s.went.push(to);
                if (!s.opensPagesLater) {
                    s.page = to;
                }
            },
            load: () => JSON.parse(JSON.stringify(s.kept)),
            save: (list) => {
                s.kept = JSON.parse(JSON.stringify(list));
            },
            loadOver: () => s.over,
            saveOver: (ids) => {
                s.over = ids;
            }
        });
        s.close = () => {
            s.card = null;
            s.guides.closed();
        };
        // the guide and the Step on the screen, such as "tour 2", and whether the card counts a new run
        s.shows = () => {
            if (s.card === null) {
                return "";
            }
            var query = new URL(s.card).searchParams;
            return query.get("guideId") + " " + (Number(query.get("at")) + 1) + (query.get("t0") ? "" : " new");
        };
        // an event of the card, which the SDK also records
        s.event = (id, key, step) => {
            s.guides.said({ key: "[CLY]_" + key, segmentation: { guide_id: id, ...(step ? { step: step } : {}) } });
            s.guides.check("event", "[CLY]_" + key);
        };
        // the visitor presses a button of the site that starts a guide
        s.press = (id) => {
            s.isPressed = true;
            s.guides.check("manual", id);
            s.isPressed = false;
        };
        s.start = (id) => {
            s.event(id, "guide_started");
            s.event(id, "content_shown", 1);
        };
        s.visit = (to) => {
            s.page = to;
            s.guides.check();
        };
        s.state = (id) => s.kept.filter((g) => g.id === id).map((g) => [g.status, g.n, g.at].join(" "))[0];
        return s;
    }

    it("reads the page of an address as the server does", () => {
        expect(pageRules.pageOf.length).to.be.greaterThan(30);
        // the SDK compares pages decoded and in lower case
        pageRules.pageOf.forEach((c) => expect(pageOf(c.url), JSON.stringify(c.url) + ": " + c.why).to.equal(decodeURI(c.page).toLowerCase()));
        pageRules.samePage.forEach((c) => expect(pageOf(c.a) === pageOf(c.b), c.a + " / " + c.b + ": " + c.why).to.equal(c.same));
    });

    it("starts a guide with a page trigger on that page only", () => {
        [
            [{ screen: "/pricing" }, "/Pricing/?a=1", true],
            [{ screen: "pricing", match: "is" }, "/pricing", true],
            [{ screen: "/pricing", match: "is" }, "/pricing/plans", false],
            [{ screen: "/docs/", match: "starts-with" }, "/docs/intro", true],
            [{ screen: "/docs", match: "starts-with" }, "/blog/docs", false],
            [{ screen: "https://shop.example.com/docs/", match: "starts-with" }, "/docs/intro", true],
            [{ screen: "docs", match: "starts-with" }, "/docs/intro", true],
            [{ screen: "checkout", match: "contains" }, "/shop/checkout?step=2", true],
            [{ screen: "checkout", match: "contains" }, "/shop?next=checkout", false],
            [{ screen: "#/settings" }, "/app/#/settings?tab=1", true],
            [{ screen: "/größe" }, "/gr%C3%B6%C3%9Fe", true],
            [{ screen: "/gr%c3%b6%c3%9fe", match: "starts-with" }, "/Gr%C3%B6%C3%9Fe/xl", true],
            [{ screen: "größe", match: "contains" }, "/shop/gr%C3%B6%C3%9Fe", true],
            [{ screen: "/100%", match: "is" }, "/100%", true],
            [{ screen: "" }, "/", false],
            [{ screen: "", match: "starts-with" }, "/", false],
            [{ screen: " ", match: "contains" }, "/", false],
            [{ screen: "/pricing", match: "a later kind" }, "/pricing", false]
        ].forEach(([trigger, page, starts]) => {
            var s = site(page);
            s.guides.use([guide("tour", { type: "screen", ...trigger }, [null])]);
            expect(s.shows(), JSON.stringify(trigger) + " on " + page).to.equal(starts ? "tour 1 new" : "");
        });
    });

    it("starts a guide with an event or a call of the site, also one that came before the answer or on another page", () => {
        var s = site("/home");
        s.guides.check("event", "Early");
        s.guides.use([guide("early", { type: "event", eventKey: "Early" }, [null]), guide("buy", { type: "event", eventKey: "Buy" }, ["/cart"]), guide("help", { type: "manual" }, [null])]);
        expect(s.shows()).to.equal("early 1 new");
        s.start("early");
        s.event("early", "guide_closed", 1);
        s.close();
        s.guides.check("event", "Other");
        s.guides.check("manual", "buy");
        s.guides.check("event", "help");
        expect(s.shows(), "another event, or the ID in the wrong place").to.equal("");
        s.guides.check("event", "Buy");
        expect(s.shows(), "not on the page of its first Step").to.equal("");
        s.visit("/cart");
        expect(s.shows()).to.equal("buy 1 new");
        s.start("buy");
        s.event("buy", "guide_completed");
        s.close();
        s.guides.check("manual", "help");
        expect(s.shows()).to.equal("help 1 new");
    });

    it("keeps an event for the next page load, and uses it once", () => {
        var guides = [guide("buy", { type: "event", eventKey: "Buy" }, ["/thanks"], { again: true }), guide("help", { type: "manual" }, ["/thanks"], { again: true })];
        var s = site("/cart", guides);
        s.guides.check("event", "Buy");
        s = site("/thanks", s.kept);
        s.guides.check();
        expect(s.shows(), "before the answer").to.equal("");
        s.guides.use(guides);
        expect(s.shows()).to.equal("buy 1 new");
        s.start("buy");
        s.guides.check("event", "Buy");
        s.event("buy", "guide_completed");
        s.close();
        expect(s.shows(), "an event while the guide is on the screen").to.equal("");
        s = site("/thanks", s.kept);
        s.guides.use([{ ...guides[0], n: 1 }]);
        expect(s.shows(), "the next page load").to.equal("");
        s.guides.check("event", "Early");
        s.guides.use([{ ...guides[0], n: 1 }, guide("early", { type: "event", eventKey: "Early" }, [null])]);
        expect(s.shows(), "an event before another answer").to.equal("early 1 new");

        s = site("/thanks");
        s.guides.check("event", "Buy");
        s.guides.use(guides);
        s.start("buy");
        s.event("buy", "guide_completed");
        s.close();
        s.guides.use([{ ...guides[0], n: 1 }]);
        s = site("/thanks", s.kept);
        s.guides.use([{ ...guides[0], n: 1 }]);
        expect(s.shows(), "an event that came before the first answer").to.equal("");

        s = site("/thanks");
        s.guides.use(guides);
        s.guides.check("event", "Buy");
        s.start("buy");
        s.guides.check("event", "Buy");
        s.event("buy", "guide_completed");
        s.close();
        s.guides.use([{ ...guides[0], n: 1 }]);
        s = site("/thanks", s.kept);
        s.guides.use([{ ...guides[0], n: 1 }]);
        expect(s.shows(), "an event that came after the first answer").to.equal("");
    });

    it("keeps an event for a guide that only the next answer brings, such as the one after a login", () => {
        var s = site("/home");
        s.guides.use([]);
        s.guides.check("event", "Login");
        s.guides.use([guide("welcome", { type: "event", eventKey: "Login" }, [null])]);
        expect(s.shows()).to.equal("welcome 1 new");
    });

    it("shows a guide that shows every time at each call of the site", () => {
        var s = site("/home");
        var trigger = { type: "manual" };
        var play = () => {
            expect(s.shows()).to.equal("often 1 new");
            s.start("often");
            s.event("often", "content_shown", 2);
            s.event("often", "guide_completed");
            s.close();
            expect(s.shows()).to.equal("");
        };
        s.guides.use([guide("often", trigger, [null, null], { again: true })]);
        s.guides.check("manual", "often");
        play();
        s.guides.check("manual", "often");
        play();
        expect(s.state("often")).to.equal("over 2 1");
        // an answer that knows the first of the two runs, or that has the second one still in progress
        s.guides.use([guide("often", trigger, [null, null], { again: true, n: 1 })]);
        expect(s.state("often")).to.equal("new 2 0");
        expect(s.shows()).to.equal("");
        s.guides.check("manual", "often");
        s.guides.use([guide("often", trigger, [null, null], { again: true, status: "in-progress", n: 2, at: 1 })]);
        play();
        s = site("/home", s.kept, s.over);
        s.guides.check("manual", "often");
        s.guides.use([guide("often", trigger, [null, null], { again: true, n: 3 })]);
        play();
        s.guides.use([guide("often", trigger, [null, null], { again: true, n: 4 })]);
        expect(s.shows(), "a call before an answer counts once").to.equal("");
        expect(s.over, "only for guides that start by themselves").to.deep.equal([]);
    });

    it("shows a guide that shows every time only once in a visit when it starts by itself or with an event", () => {
        [appStart, { type: "screen", screen: "/home" }, { type: "event", eventKey: "often" }].forEach((trigger) => {
            var answer = [guide("often", trigger, [null], { again: true })];
            var s = site("/home");
            var goes = (what, shown) => {
                s.guides.check("event", "often");
                expect(s.shows(), trigger.type + ", " + what).to.equal(shown ? "often 1 new" : "");
            };
            s.guides.use(answer);
            goes("the first time", true);
            s.start("often");
            s.event("often", "guide_closed", 1);
            s.close();
            goes("the same page load");
            s.visit("/help");
            s.visit("/home");
            goes("back on the page");
            s.guides.use(answer);
            goes("after another answer");
            s = site("/home", s.kept, s.over);
            goes("the next page load");
            s.guides.use(answer);
            goes("the next page load with its answer");
            expect(s.kept[0].called, "the event is not kept for the next visit").to.equal(false);
            s = site("/home", s.kept);
            s.guides.use(answer);
            goes("the next visit", true);
        });
    });

    it("starts no guide for an event of long ago, when a later answer brings one for it", () => {
        var thanks = [guide("thanks", { type: "event", eventKey: "Buy" }, [null])];
        [[9000, "thanks 1 new"], [11000, ""]].forEach(([after, shown]) => {
            var s = site("/home");
            s.guides.use([]);
            s.guides.check("event", "Buy");
            passed += after;
            s.guides.use(thanks);
            expect(s.shows(), after + " ms after the event").to.equal(shown);
        });
        var s = site("/home");
        s.guides.check("event", "Buy");
        passed += 11000;
        s.guides.use(thanks);
        expect(s.shows(), "the first answer can take its time").to.equal("thanks 1 new");
    });

    it("starts a guide that shows once no second time when it is called again", () => {
        ["manual", "event"].forEach((type) => {
            var s = site("/home");
            s.guides.use([guide("once", { type: type, eventKey: "once" }, [null])]);
            s.guides.check(type, "once");
            s.start("once");
            s.event("once", "guide_closed", 1);
            s.close();
            s.guides.check(type, "once");
            expect(s.shows()).to.equal("");
            expect(s.state("once")).to.equal("over 1 0");
        });
    });

    it("leaves the card on the screen until it closes itself", () => {
        ["guide_completed", "guide_closed"].forEach((end) => {
            var s = site("/home");
            s.guides.use([guide("tour", appStart, [null])]);
            s.start("tour");
            s.event("tour", end, 1);
            expect(s.shows(), "after " + end).to.equal("tour 1 new");
        });
    });

    it("starts a guide that shows every time in each visit, also when the server does not know its end yet", () => {
        [{ n: 0 }, { n: 1 }, running(1)].forEach((answer) => {
            [true, false].forEach((again) => {
                var s = site("/home");
                s.guides.use([guide("often", appStart, [null, null], { again: again })]);
                s.start("often");
                s.event("often", "guide_closed", 1);
                s.close();
                s.guides.use([guide("often", appStart, [null, null], { again: again, ...answer })]);
                expect(s.shows(), "the same visit").to.equal("");
                s = site("/home", s.kept);
                s.guides.use([guide("often", appStart, [null, null], { again: again, ...answer })]);
                expect(s.shows(), "the next one after the answer " + JSON.stringify(answer)).to.equal(again || (answer.n === 1 && !answer.status) ? "often 1 new" : "");
            });
        });
    });

    it("shows one guide at a time, a tour in progress first", () => {
        var s = site("/home");
        s.guides.use([guide("one", appStart, [null]), guide("two", appStart, [null]), guide("old", appStart, [null, null], running(1))]);
        expect(s.shows()).to.equal("old 2");
        s.guides.check();
        expect(s.shows()).to.equal("old 2");
    });

    it("starts one guide by itself on a page, and the next one on the next page", () => {
        var guides = [guide("old", appStart, [null, null], running(1)), guide("one", appStart, [null]), guide("two", "/prices", [null]), guide("three", appStart, [null]), guide("buy", { type: "event", eventKey: "Buy" }, [null])];
        var s = site("/home");
        var end = (id) => {
            s.event(id, "guide_closed", 1);
            s.close();
        };
        s.guides.use(guides);
        end("old");
        expect(s.shows(), "after a tour").to.equal("");
        s.guides.check();
        s.guides.use(guides);
        s.visit("/home?tab=2");
        expect(s.shows(), "still the same page").to.equal("");
        s.guides.check("event", "Buy");
        expect(s.shows(), "a guide that is called").to.equal("buy 1 new");
        s.start("buy");
        end("buy");
        expect(s.shows()).to.equal("");
        s.visit("/prices");
        expect(s.shows()).to.equal("one 1 new");
        s.start("one");
        end("one");
        s.visit("/help");
        expect(s.shows()).to.equal("three 1 new");
        s.start("three");
        end("three");
        s.visit("/prices");
        expect(s.shows()).to.equal("two 1 new");
        s.start("two");
        end("two");

        s = site("/home", s.kept);
        s.guides.use([guide("one", appStart, [null], { n: 1 }), guide("two", appStart, [null], { n: 1 })]);
        s.start("one");
        end("one");
        s.guides.forget();
        s.guides.check();
        expect(s.shows(), "another visitor on the same page").to.equal("two 1 new");
    });

    it("starts a guide after an in-app message, and after a card that the visitor never saw", () => {
        var s = site("/home");
        s.may = false;
        s.guides.use([guide("broken", appStart, [null]), guide("fine", appStart, [null])]);
        s.may = true;
        s.guides.closed();
        expect(s.shows(), "the message closed").to.equal("broken 1 new");
        s.close();
        expect(s.shows(), "the card said nothing").to.equal("fine 1 new");
    });

    it("lets a guide that was called go before the other new ones", () => {
        var s = site("/home");
        s.guides.use([guide("one", appStart, [null]), guide("two", appStart, [null]), guide("help", { type: "manual" }, [null])]);
        s.guides.check("manual", "help");
        expect(s.shows()).to.equal("one 1 new");
        s.start("one");
        s.event("one", "guide_closed", 1);
        s.close();
        expect(s.shows()).to.equal("help 1 new");
    });

    it("waits while something else is on the screen", () => {
        var s = site("/home");
        s.may = false;
        s.guides.use([guide("tour", appStart, [null])]);
        expect(s.shows()).to.equal("");
        s.may = true;
        s.guides.check();
        expect(s.shows()).to.equal("tour 1 new");
    });

    it("changes the state of a guide with its events as the server does", () => {
        var names = Object.keys(stateRules.cases).filter((name) => (stateRules.cases[name].before || {}).t);
        expect(names.length).to.equal(10);
        names.forEach((name) => {
            var { before, events, after } = stateRules.cases[name];
            var isRunning = (value) => value.s === "in-progress";
            var s = site("/home");
            // a guide that ended before has a card again when it shows every time
            s.guides.use([guide("6763a1f0c0ffee0000000001", appStart, [null, null, null], { again: true, n: before.n || 0, ...(isRunning(before) ? running(before.st) : {}) })]);
            events.forEach((event) => s.guides.said(event));
            var { status, n, at } = s.kept[0];
            expect(status === "in-progress" ? [n, at] : [n], name + ": " + stateRules.cases[name].about).to.deep.equal(isRunning(after) ? [after.n, after.st] : [after.n || 0]);
        });
    });

    it("changes the state of a tour with the events of its card only", () => {
        [
            ["new 0 0", ["guide_started"], "in-progress 1 0"],
            ["new 2 0", ["guide_started"], "in-progress 3 0"],
            ["in-progress 1 1", ["guide_started"], "in-progress 1 1"],
            ["new 0 0", ["content_shown", 2], "new 0 0"],
            ["in-progress 1 0", ["content_shown", 2], "in-progress 1 1"],
            ["in-progress 1 2", ["content_shown", 1], "in-progress 1 2"],
            ["in-progress 1 2", ["content_shown", 2], "in-progress 1 2"],
            ["in-progress 1 0", ["content_shown", 9], "in-progress 1 2"],
            ["in-progress 1 0", ["guide_engaged", 1], "in-progress 1 0"],
            ["in-progress 1 1", ["guide_completed"], "over 1 1"],
            ["in-progress 1 1", ["guide_closed", 2], "over 1 1"],
            ["new 1 0", ["guide_closed", 1], "new 1 0"]
        ].forEach(([before, event, after]) => {
            var [status, n, at] = before.split(" ");
            var s = site("/home");
            s.guides.use([guide("tour", appStart, [null, null, null], { status: status, n: Number(n), at: Number(at), ...(status === "new" ? {} : { started: 5 }) })]);
            s.event("tour", ...event);
            expect(s.state("tour"), before + " and " + event[0]).to.equal(after);
        });
    });

    it("lets what the visitor did here go before an answer that does not know it yet, and only then", () => {
        [
            // what the browser kept, what the answer says, what counts
            ["in-progress 1 0", "new 0 0", "in-progress 1 0"],
            ["over 1 0", "new 0 0", "over 1 0"],
            ["in-progress 1 2", "in-progress 1 1", "in-progress 1 2"],
            ["over 1 1", "in-progress 1 2", "over 1 1"],
            ["in-progress 2 0", "new 1 0", "in-progress 2 0"],
            ["over 1 0", "new 1 0", "new 1 0"],
            ["in-progress 1 0", "in-progress 1 2", "in-progress 1 2"],
            ["in-progress 1 2", "in-progress 2 0", "in-progress 2 0"],
            ["in-progress 1 1", "new 1 0", "new 1 0"],
            ["new 0 0", "new 0 0", "new 0 0"]
        ].forEach(([own, answer, counts]) => {
            var made = (text) => {
                var [status, n, at] = text.split(" ");
                return guide("tour", "/elsewhere", ["/elsewhere", "/elsewhere", "/elsewhere"], { status: status, n: Number(n), at: Number(at) });
            };
            var s = site("/home", [made(own)]);
            s.guides.use([made(answer)]);
            expect(s.state("tour"), "kept " + own + ", answer " + answer).to.equal(counts);
        });
        var shorter = site("/elsewhere", [guide("tour", "/home", ["/home", "/home", "/home"], running(2))]);
        shorter.guides.use([guide("tour", "/home", ["/home", "/home"], running(0))]);
        expect(shorter.state("tour"), "a guide that has fewer Steps now").to.equal("in-progress 1 0");
        var gone = site("/home", [guide("tour", appStart, [null], running(0))]);
        gone.guides.check();
        expect(gone.shows()).to.equal("tour 1");
        gone.guides.use([]);
        expect(gone.shows(), "a guide that the answer no longer has").to.equal("");
        expect(gone.kept).to.deep.equal([]);
    });

    it("goes on with a kept tour before the answer, and starts a kept new guide only after it", () => {
        var s = site("/home", [guide("fresh", appStart, [null]), guide("tour", appStart, [null, null], running(1))]);
        s.guides.check();
        expect(s.shows()).to.equal("tour 2");
        s = site("/home", [guide("fresh", appStart, [null])]);
        s.guides.check();
        expect(s.shows()).to.equal("");
        s.guides.use([guide("fresh", appStart, [null])]);
        expect(s.shows()).to.equal("fresh 1 new");
    });

    it("goes to the page of the next Step, and shows a Step again when the visitor is back on its page", () => {
        var s = site("/prices");
        s.guides.use([guide("tour", "/prices", ["/prices", "/checkout"])]);
        s.start("tour");
        s.visit("/help");
        expect(s.shows()).to.equal("");
        s.visit("/prices");
        expect(s.shows()).to.equal("tour 1");
        s.guides.next();
        s.close();
        expect(s.went).to.deep.equal(["/checkout"]);
        expect(s.shows()).to.equal("tour 2");
        s.event("tour", "guide_completed");
        s.close();
        expect(s.went, "after the end").to.deep.equal(["/checkout"]);
    });

    it("shows the next Step at once when the visitor is on its page already", () => {
        [false, true].forEach((opensPagesLater) => {
            var s = site("/home?order=7");
            s.opensPagesLater = opensPagesLater;
            s.guides.use([guide("tour", appStart, [null, "/home", "/checkout"])]);
            s.start("tour");
            s.guides.next();
            s.close();
            expect(s.went, "no page to open").to.deep.equal([]);
            expect(s.shows()).to.equal("tour 2");
        });
    });

    it("goes on with the next Step when the visitor opens its page on their own", () => {
        var s = site("/prices");
        s.guides.use([guide("tour", "/prices", ["/prices", "/prices", "/checkout"])]);
        s.start("tour");
        s.visit("/checkout");
        expect(s.shows(), "a Step of the page before was not shown yet").to.equal("");
        s.visit("/prices");
        s.event("tour", "content_shown", 2);
        s.visit("/checkout");
        expect(s.shows()).to.equal("tour 3");
        expect(s.state("tour")).to.equal("in-progress 1 2");
        s.visit("/prices");
        expect(s.shows(), "back on the page before").to.equal("");
        s.visit("/checkout");
        expect(s.shows()).to.equal("tour 3");
        s = site("/checkout");
        s.guides.use([guide("tour", "/prices", ["/prices", "/checkout"], running(0))]);
        expect(s.shows(), "a browser that kept nothing over the page load").to.equal("tour 2");
        s = site("/checkout");
        s.guides.use([guide("tour", "/checkout", ["/prices", "/checkout"])]);
        expect(s.shows(), "a new guide begins with its first Step").to.equal("");
    });

    it("opens the page of the first Step when the visitor presses a button for a guide, and never for an event or a view", () => {
        var guides = [guide("help", { type: "manual" }, ["/help", "/help"], { again: true }), guide("buy", { type: "event", eventKey: "Buy" }, ["/cart"]), guide("tour", "/prices", ["/prices"])];
        [false, true].forEach((opensPagesLater) => {
            var s = site("/home");
            s.opensPagesLater = opensPagesLater;
            s.press("help");
            s.guides.check();
            expect(s.went, "before the answer").to.deep.equal([]);
            s.guides.use(guides);
            expect(s.went).to.deep.equal(["/help"]);
            expect(s.shows()).to.equal(opensPagesLater ? "" : "help 1 new");
            s.visit("/help");
            expect(s.shows()).to.equal("help 1 new");
            s.start("help");
            s.event("help", "guide_closed", 1);
            s.close();
            s.visit("/home");
            s.isPressed = true;
            s.guides.check("event", "Buy");
            s.guides.check();
            expect(s.shows()).to.equal("");
            expect(s.went, "an event or a view with a press").to.deep.equal(["/help"]);
            s.press("help");
            expect(s.went, "the next press").to.deep.equal(["/help", "/help"]);
        });
    });

    it("opens no page for a call from the code of a page, which can come again on each page", () => {
        var s = site("/home");
        s.guides.use([guide("help", { type: "manual" }, ["/help"], { again: true }), guide("tour", { type: "manual" }, ["/home", "/prices"], running(1))]);
        ["/home", "/other"].forEach((page) => {
            s.visit(page);
            ["help", "tour"].forEach((id) => s.guides.check("manual", id));
            s.guides.check();
            expect(s.went, "on " + page).to.deep.equal([]);
        });
        s.visit("/help");
        expect(s.shows(), "on the page of the guide").to.equal("help 1 new");
    });

    it("opens no page for a press once the visitor went to another page", () => {
        var s = site("/home");
        s.guides.use([guide("help", { type: "manual" }, ["/help"])]);
        ["/other", "/home"].forEach((page) => {
            s.may = false;
            s.visit("/home");
            s.press("help");
            s.visit("/other");
            s.may = true;
            s.visit(page);
            expect(s.went, "a card that had to close first, then on " + page).to.deep.equal([]);
        });
        s.visit("/help");
        expect(s.shows()).to.equal("help 1 new");
    });

    it("opens no page for a press before the answer once the visitor went to another page", () => {
        var s = site("/home");
        s.press("help");
        s.visit("/other");
        s.guides.use([guide("help", { type: "manual" }, ["/help"])]);
        expect(s.went).to.deep.equal([]);
        s.visit("/help");
        expect(s.shows()).to.equal("help 1 new");
    });

    it("keeps a press that waits when the code of the page asks for another guide", () => {
        var s = site("/home");
        s.press("help");
        s.guides.check("manual", "tour");
        s.guides.use([guide("tour", { type: "manual" }, ["/prices"]), guide("help", { type: "manual" }, ["/help"])]);
        expect(s.went).to.deep.equal(["/help"]);
    });

    it("opens the page of a guide once for a press, also when the code of the page asks for the guide right after it", () => {
        var guides = [guide("help", { type: "manual" }, ["/help"]), guide("tour", { type: "manual" }, ["/prices"])];
        ["after the answer", "before the answer"].forEach((when) => {
            var s = site("/home");
            s.opensPagesLater = true;
            if (when === "after the answer") {
                s.guides.use(guides);
            }
            s.press("help");
            ["help", "tour"].forEach((id) => s.guides.check("manual", id));
            s.guides.use(guides);
            expect(s.went, when).to.deep.equal(["/help"]);
        });
    });

    it("opens no page later than ten seconds after the press, but shows the guide there", () => {
        var guides = [guide("tour", "/home", ["/home"], running(0)), guide("help", { type: "manual" }, ["/help"])];
        [[9000, ["/help"]], [11000, []]].forEach(([after, went]) => {
            var s = site("/home");
            s.press("help");
            passed += after;
            s.guides.use(guides.slice(1));
            expect(s.went, "an answer after " + after + " ms").to.deep.equal(went);
            s = site("/home");
            s.guides.use(guides);
            s.press("help");
            passed += after;
            s.event("tour", "guide_completed");
            s.close();
            expect(s.went, "a card that closes after " + after + " ms").to.deep.equal(went);
            s.visit("/help");
            expect(s.shows()).to.equal("help 1 new");
        });
    });

    it("shows a guide whose page led elsewhere once the visitor is there", () => {
        var guides = [guide("help", { type: "manual" }, ["/help"]), guide("other", appStart, [null])];
        var s = site("/home");
        s.opensPagesLater = true;
        s.press("help");
        s.guides.use(guides);
        s.guides.check();
        expect(s.shows(), "while the page is on its way").to.equal("");
        s.visit("/login");
        expect(s.shows(), "the visitor came to another page").to.equal("other 1 new");
        s.start("other");
        s.event("other", "guide_closed", 1);
        s.close();
        s = site("/login", s.kept, s.over);
        s.guides.use(guides);
        s.guides.check();
        expect(s.went, "after a page load").to.deep.equal([]);
        s = site("/help", s.kept, s.over);
        s.guides.check();
        expect(s.shows(), "before the answer").to.equal("");
        s.guides.use(guides);
        expect(s.shows()).to.equal("help 1 new");
    });

    it("opens the page of a guide that the visitor asks for once the screen is free, before other guides", () => {
        var guides = [guide("tour", "/home", ["/home"], running(0)), guide("other", appStart, [null]), guide("help", { type: "manual" }, ["/help"])];
        var s = site("/home");
        s.guides.use(guides);
        s.press("help");
        expect(s.shows()).to.equal("tour 1");
        s.may = false;
        s.event("tour", "guide_completed");
        s.close();
        expect(s.went, "while no card may show").to.deep.equal([]);
        s.may = true;
        s.guides.check();
        expect(s.went).to.deep.equal(["/help"]);
        expect(s.shows()).to.equal("help 1 new");
        s = site("/home");
        s.press("help");
        s.guides.use(guides);
        expect(s.shows(), "a tour in progress on this page").to.equal("tour 1");
        expect(s.went).to.deep.equal([]);
        s = site("/home");
        s.press("help");
        s.guides.use(guides.slice(1));
        expect(s.went, "a guide that starts by itself").to.deep.equal(["/help"]);
        s = site("/home", guides.slice(2));
        s.press("help");
        s.guides.forget();
        s.guides.use([guide("help", { type: "manual" }, ["/help"], running(0))]);
        expect(s.went, "another visitor").to.deep.equal([]);
    });

    it("goes on with a guide in progress when the visitor asks for it, on the page of its Step", () => {
        var s = site("/home");
        s.guides.use([guide("help", { type: "manual" }, ["/help", "/prices"], running(1)), guide("tour", "/prices", ["/prices", "/checkout"], running(1))]);
        expect(s.shows()).to.equal("");
        s.press("tour");
        expect(s.went, "a guide with another trigger").to.deep.equal([]);
        s.press("help");
        expect(s.went).to.deep.equal(["/prices"]);
        expect(s.shows()).to.equal("help 2");
        s.visit("/home");
        expect(s.shows(), "the visitor leaves the page").to.equal("");
        expect(s.went, "and is not taken back").to.deep.equal(["/prices"]);
        s.visit("/prices");
        s.press("help");
        s.visit("/home");
        expect(s.went, "also not after a press while it is on the screen").to.deep.equal(["/prices"]);
        s = site("/help");
        s.guides.use([guide("help", { type: "manual" }, ["/help"])]);
        s.press("help");
        s.start("help");
        s.visit("/home");
        expect(s.went, "nor after a press on its page").to.deep.equal([]);
    });

    it("tells in the log why a guide that the site asks for does not show", () => {
        var s = site("/home");
        var guides = [guide("help", { type: "manual" }, [null]), guide("tour", appStart, [null], running(0)), guide("once", { type: "manual" }, [null], { status: "over", n: 1 }), guide("far", { type: "manual" }, ["/far"])];
        var says = (id, text) => {
            s.logs.length = 0;
            s.guides.check("manual", id);
            expect(s.logs.filter((line) => line.indexOf("[" + id + "]") !== -1 && line.indexOf(text) !== -1), id + ": " + s.logs.join(" / ")).to.have.length(1);
        };
        says("nope", "has not answered yet");
        s.logs.length = 0;
        s.guides.use(guides);
        expect(s.logs.filter((line) => line.indexOf("[nope]") !== -1 && line.indexOf("no guide with this ID") !== -1), "once the server answered: " + s.logs.join(" / ")).to.have.length(1);
        says("nope", "no guide with this ID");
        says("tour", "its trigger is not a call");
        says("once", "has seen it");
        says("far", "is on another page, which opens only for a call in the handler of a press");
        says("help", "is on the screen");
        s.guides.check("event", "nope");
        s.event("tour", "guide_completed");
        s.logs.length = 0;
        s.close();
        expect(s.shows()).to.equal("help 1 new");
        s = site("/home", [guide("help", { type: "manual" }, [null, null], running(1))]);
        s.guides.check("manual", "help");
        expect(s.shows(), "a guide in progress needs no answer").to.equal("help 2");
        expect(s.logs.join(" / ")).to.not.contain("does not show");
    });

    it("starts nothing for an event or a call without the consent, also not once it is there", () => {
        var s = site("/home");
        var guides = [guide("buy", { type: "event", eventKey: "Buy" }, [null]), guide("help", { type: "manual" }, [null])];
        s.consent = false;
        s.guides.check("event", "Buy");
        s.guides.use(guides);
        s.guides.check("manual", "help");
        s.consent = true;
        s.guides.check();
        s.guides.use(guides);
        expect(s.shows()).to.equal("");
        s.guides.check("event", "Buy");
        expect(s.shows()).to.equal("buy 1 new");
    });

    it("starts nothing else while the page of the next Step is on its way, except what the site asks for", () => {
        var s = site("/prices");
        var guides = [guide("tour", "/prices", ["/prices", "/checkout"]), guide("other", appStart, [null]), guide("buy", { type: "event", eventKey: "Buy" }, [null]), guide("help", { type: "manual" }, [null])];
        s.opensPagesLater = true;
        s.guides.use(guides);
        s.start("tour");
        s.guides.next();
        s.close();
        expect(s.shows()).to.equal("");
        s.visit("/prices#more");
        expect(s.shows()).to.equal("");
        s.guides.use(guides);
        expect(s.shows()).to.equal("");
        s.guides.check("event", "Buy");
        expect(s.shows()).to.equal("");
        s.guides.closed();
        expect(s.went, "an in-app message closed").to.deep.equal(["/checkout"]);
        s.visit("/checkout");
        expect(s.shows()).to.equal("tour 2");
        s.event("tour", "guide_completed");
        s.close();
        expect(s.shows(), "what was called meanwhile").to.equal("buy 1 new");

        s = site("/prices");
        s.opensPagesLater = true;
        s.guides.use(guides);
        s.start("tour");
        s.guides.next();
        s.close();
        s.guides.check("manual", "help");
        expect(s.shows()).to.equal("help 1 new");
        s.close();
        expect(s.shows(), "the visitor stays on the page").to.equal("other 1 new");
    });

    it("starts other guides again on the page when the visitor is still there after 10 seconds", () => {
        var s = site("/prices");
        s.opensPagesLater = true;
        s.guides.use([guide("tour", "/prices", ["/prices", "/checkout"]), guide("other", appStart, [null])]);
        s.start("tour");
        s.guides.next();
        s.close();
        passed += 9000;
        s.guides.check();
        expect(s.shows()).to.equal("");
        passed += 2000;
        s.guides.check();
        expect(s.shows()).to.equal("other 1 new");
    });

    it("starts another guide when the visitor goes elsewhere instead", () => {
        var s = site("/prices");
        s.opensPagesLater = true;
        s.guides.use([guide("tour", "/prices", ["/prices", "/checkout"]), guide("other", appStart, [null])]);
        s.start("tour");
        s.guides.next();
        s.close();
        s.visit("/help");
        expect(s.shows()).to.equal("other 1 new");
        s = site("/prices");
        s.opensPagesLater = true;
        s.guides.use([guide("tour", "/prices", ["/prices", "/checkout"])]);
        s.start("tour");
        s.guides.next();
        s.close();
        s.guides.forget();
        s.guides.use([guide("other", appStart, [null])]);
        expect(s.shows(), "another visitor on the same page").to.equal("other 1 new");
    });

    it("plays a Step without a page or a card of its own on the page and in the card of the Step before it", () => {
        var s = site("/prices");
        s.guides.use([guide("tour", "/prices", ["/prices", null, "/prices", "/checkout", null])]);
        s.start("tour");
        s.event("tour", "content_shown", 2);
        s.visit("/help");
        expect(s.shows()).to.equal("");
        s.visit("/prices");
        expect(s.shows()).to.equal("tour 2");
        expect(new URL(s.card).searchParams.get("id")).to.equal("c0");
        s.event("tour", "content_shown", 3);
        s.guides.next();
        s.close();
        s.event("tour", "content_shown", 5);
        s.visit("/help");
        s.visit("/checkout");
        expect(s.shows()).to.equal("tour 5");
        expect(new URL(s.card).searchParams.get("id")).to.equal("c3");
    });

    it("tells the card the Step and when the run started, and leaves the rest of its address alone", () => {
        var tour = guide("tour", appStart, [null, null], running(1, { started: 12345 }));
        var s = site("/home");
        s.guides.use([tour]);
        expect(s.card).to.equal(tour.steps[0].embed.html + "&at=1&t0=12345");
        s.guides.next();
        expect(s.state("tour")).to.equal("in-progress 1 1");
        s.close();
        expect(s.went, "no next Step to go to").to.deep.equal([]);
        s = site("/home");
        s.guides.use([guide("tour", appStart, [null, null], running(0))]);
        s.guides.next();
        s.close();
        expect(s.went, "a next Step without a page").to.deep.equal([]);
    });

    it("does not try a card again that went away without a word, until the next page load or a call", () => {
        var s = site("/home");
        var guides = [guide("broken", appStart, [null]), guide("fine", appStart, [null]), guide("help", { type: "manual" }, [null]), guide("late", appStart, [null])];
        s.guides.use(guides);
        s.close();
        expect(s.shows()).to.equal("fine 1 new");
        s.start("fine");
        s.event("fine", "guide_completed");
        s.close();
        expect(s.shows()).to.equal("");
        s.guides.use(guides);
        expect(s.shows(), "another answer").to.equal("");
        s.guides.check("manual", "help");
        s.close();
        s.guides.check();
        expect(s.shows(), "a guide ended on this page before").to.equal("");
        s.guides.check("manual", "help");
        expect(s.shows()).to.equal("help 1 new");
        s.start("help");
        s.event("help", "guide_completed");
        s.close();
        s.guides.forget();
        s.guides.check();
        expect(s.shows(), "another visitor").to.equal("broken 1 new");
        s = site("/home", s.kept);
        s.guides.use(guides);
        expect(s.shows()).to.equal("broken 1 new");
    });

    it("starts a guide that is over no second time in the same visit, also when an answer has it anew", () => {
        var s = site("/home");
        s.guides.use([guide("tour", appStart, [null])]);
        s.start("tour");
        s.event("tour", "guide_completed");
        s.close();
        s.guides.use([guide("tour", appStart, [null], { n: 1 })]);
        expect(s.shows()).to.equal("");
        s.guides.forget();
        s.guides.check();
        expect(s.shows(), "another visitor").to.equal("tour 1 new");
        s.start("tour");
        s.event("tour", "guide_closed", 1);
        s.may = false;
        s.close();
        s.may = true;
        s.guides.use([guide("tour", appStart, [null], { n: 2 })]);
        expect(s.shows(), "closed while no card may show").to.equal("");
        s = site("/home", s.kept, s.over);
        s.guides.use([guide("tour", appStart, [null], { n: 2 })]);
        expect(s.shows(), "the next page load").to.equal("");
    });

    it("shows a card again that the SDK took off the screen while no card may show", () => {
        var s = site("/home");
        s.guides.use([guide("tour", appStart, [null, null])]);
        s.start("tour");
        s.may = false;
        s.close();
        s.may = true;
        s.guides.check();
        expect(s.shows()).to.equal("tour 1");
    });

    it("shows the guide again when the page threw its frame away", () => {
        var s = site("/home");
        s.guides.use([guide("tour", appStart, [null])]);
        s.start("tour");
        s.card = null;
        s.guides.check();
        expect(s.shows()).to.equal("tour 1");
    });

    it("ends the guide here when it ended in another tab, and forgets the events of a visitor who left", () => {
        var s = site("/home");
        s.guides.use([guide("tour", appStart, [null]), guide("help", { type: "manual" }, [null])]);
        s.start("tour");
        s.kept[0].status = "over";
        s.guides.check();
        expect(s.shows()).to.equal("");
        s.guides.check("event", "Buy");
        s.guides.forget();
        s.guides.use([guide("buy", { type: "event", eventKey: "Buy" }, [null])]);
        expect(s.shows()).to.equal("");
    });

    it("leaves out what it can not show", () => {
        var s = site("/home");
        var fine = guide("fine", appStart, [null]);
        s.guides.use([null, 5, {}, { id: "a", steps: 2 }, { id: "b", steps: [] }, { id: "c", steps: [{ id: "s1" }] }, { ...fine, id: "d", at: 7 }, { ...fine, id: "e", trigger: null }, fine]);
        expect(s.shows()).to.equal("fine 1 new");
        s.guides.use("no list");
        expect(s.shows()).to.equal("fine 1 new");
        s = site("/home", [null, "text", { id: "a" }, { ...fine, id: "d", ...running(7) }, { ...fine, ...running(0) }]);
        s.guides.check();
        expect(s.shows(), "what the browser kept").to.equal("fine 1");
        s.event("fine", "content_shown", 1.5);
        s.guides.check();
    });
});

describe("In-App Guides: on a site", () => {
    const SITE = "/cypress/fixtures/in_app_guides.html";
    const KEY = "GUIDES_APP_KEY/";
    var server;

    /**
     * Opens a page of the site. Each of its pages is the same file, and each page load starts the SDK anew
     * @param {String} page - the page to open
     * @param {Object} options - guides: the guides of the settings answer, or a function (request) that gives them;
     *   settings: the behavior settings; content: the next content answer; answersSettings: false for a server that is
     *   slow; card: what the server gives for the card, by default a card that works; beforeLoad: takes the window of each
     *   page before it loads; config and afterInit: see the page. A site that takes no settings from the server has its own
     *   request for the guides
     */
    function open(page, options) {
        server = { settings: { eg: true }, answersSettings: true, content: null, requests: [], logs: [], config: {}, noSdk: true, ...options };
        server.answer = (request) => {
            var params = request.params || {};
            var path = new URL(request.url).pathname;
            server.requests.push({ path: path, params: params });
            var answer = { result: "Success" };
            if (params.method === "sc" || path.endsWith("/o/sdk/guides")) {
                if (!server.answersSettings) {
                    return false;
                }
                answer = params.method === "sc" ? { v: 2, t: 1, c: server.settings } : {};
                var guides = typeof server.guides === "function" ? server.guides(params) : server.guides;
                if (params.gd && guides) {
                    answer.guides = guides;
                }
            }
            else if (params.method === "queue") {
                answer = server.content || {};
                server.content = null;
            }
            return { status: 200, responseText: JSON.stringify(answer) };
        };
        cy.on("window:before:load", (win) => {
            win.guidesTest = server;
            if (server.beforeLoad) {
                server.beforeLoad(win);
            }
        });
        cy.intercept(SERVER + "/_external/content/render*", server.card || { fixture: "in_app_guide_card.html" });
        cy.intercept(/^http:\/\/localhost:\d+\/(home|prices|checkout|help)(\?.*)?$/, { fixture: "in_app_guides.html" });
        cy.clearAllLocalStorage();
        cy.visit(SITE);
        cy.window().its("ready").should("equal", true);
        cy.window().then((win) => {
            win.localStorage.clear();
            server.noSdk = false;
            win.location.assign(page);
        });
        cy.location("pathname").should("equal", page);
        cy.window().its("ready").should("equal", true);
    }

    const frame = (win) => win.document.getElementById("cly-content-iframe");
    // the guide and the Step the visitor sees, or "message" for an in-app message, or "" for nothing
    const seen = (win) => frame(win) === null ? "" : frame(win).src.indexOf("guideId=") === -1 ? "message" : win.onScreen;
    const shows = (what) => cy.window().should((win) => {
        expect(seen(win), "on the screen").to.equal(what);
        if (what) {
            expect(frame(win).style.visibility, "visibility").to.equal("");
        }
    });
    const stays = (what) => cy.wait(700).then(() => shows(what));
    const press = (button) => cy.window().then((win) => frame(win).contentWindow.postMessage(button, "*"));
    const run = (what) => cy.window().then((win) => {
        what(win.Countly, win);
    });
    const go = (page) => run((Countly, win) => win.history.pushState({}, "", page));
    // the visitor presses a button of the site, which does this when that kind of event comes
    const pressButton = (what, type = "click") => {
        run((Countly, win) => {
            var button = win.document.getElementById("help") || win.document.createElement("button");
            button.id = "help";
            button["on" + type] = () => what(Countly, win);
            win.document.body.prepend(button);
        });
        cy.get("#help").trigger(type, { force: true });
    };
    const kept = (win) => JSON.parse(win.localStorage.getItem(KEY + "cly_guides"));
    // the guide events that reached the server, such as "started" and "shown 1"
    const events = () => server.requests.filter((r) => r.params.events).flatMap((r) => JSON.parse(r.params.events)).filter((e) => e.segmentation && e.segmentation.guide_id).map((e) => [e.key.replace(/^\[CLY]_(guide|content)_/, ""), e.segmentation.step].filter(Boolean).join(" "));
    const settingsRequests = () => server.requests.filter((r) => r.params.method === "sc");
    const guideRequests = () => server.requests.filter((r) => r.path.endsWith("/o/sdk/guides"));
    // a site that opens its pages without a page load
    const singlePage = () => ({ config: { guide_navigation_callback: (page) => cy.state("window").history.pushState({}, "", page) } });
    const TAKES_NO_SETTINGS = { disable_sdk_behavior_settings_updates: true, enable_guides: true };

    it("plays a tour over two page loads without a request of its own, and does not wait for the server on the second page", () => {
        open("/home", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])] });
        stays("");
        run((Countly, win) => win.location.assign("/prices"));
        shows("tour 1").then(() => {
            server.answersSettings = false;
        });
        press("next");
        cy.location("pathname").should("equal", "/checkout");
        shows("tour 2");
        press("next");
        shows("");
        cy.wrap(null).should(() => {
            expect(events()).to.deep.equal(["started", "shown 1", "engaged 1", "shown 2", "engaged 2", "completed"]);
        }).then(() => {
            expect(server.requests.map((r) => r.path).filter((path) => path !== "/i" && path !== "/o/sdk"), "other requests").to.deep.equal([]);
            server.answersSettings = true;
        });
        // the answer does not know the end yet
        run((Countly, win) => win.location.assign("/prices"));
        cy.location("pathname").should("equal", "/prices");
        stays("");
    });

    it("goes on after a page load also on a site that records no views", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])], config: { enable_automatic_view_tracking: false } });
        shows("tour 1").then(() => {
            server.answersSettings = false;
        });
        press("next");
        cy.location("pathname").should("equal", "/checkout");
        shows("tour 2");
    });

    it("tells the server about the device only in the address of a card, not when it asks for the guides", () => {
        open("/home", { guides: [guide("tour", appStart, [null])] });
        shows("tour 1");
        cy.window().then((win) => {
            expect(settingsRequests()).to.have.length(1);
            expect(settingsRequests()[0].params.gd).to.equal("tour");
            expect(settingsRequests()[0].params).to.not.have.any.keys("resolution", "la", "cly_ws", "cly_origin", "dt", "eg");
            var card = new URL(frame(win).src).searchParams;
            expect(JSON.parse(card.get("resolution"))).to.have.keys("l", "p");
            expect(card.get("cly_ws")).to.equal("1");
            expect(card.get("cly_origin")).to.match(/^http:\/\/localhost/);
            expect(card.get("la")).to.match(/^[a-z]+$/);
        });
    });

    it("asks once for each start, also while the guides are off, and shows them with the first start after they were turned on", () => {
        var asksOnce = () => cy.wait(700).then(() => {
            expect(settingsRequests().map((r) => r.params.gd)).to.deep.equal(["tour"]);
            server.requests.length = 0;
        });
        open("/home", { settings: {}, guides: [] });
        asksOnce();
        cy.window().then((win) => expect(kept(win), "nothing is kept without guides").to.equal(null));
        cy.reload();
        asksOnce().then(() => {
            server.settings = { eg: true };
            server.guides = [guide("tour", appStart, [null])];
        });
        cy.reload();
        shows("tour 1");
        asksOnce();
        cy.window().then((win) => expect(win.localStorage.getItem(KEY + "cly_config"), "the settings that are kept").to.contain("eg").and.not.contain("steps"));
    });

    it("keeps the card hidden until it says something, as an error page loads too, and gives up after a minute", () => {
        open("/home", {
            guides: [guide("away", appStart, [null])],
            card: { statusCode: 502, headers: { "content-type": "text/html" }, body: "<h1>Bad gateway</h1>" },
            // the minute takes 1.5 seconds in this test
            beforeLoad: (win) => {
                var setTimeoutBefore = win.setTimeout;
                win.setTimeout = (callback, delay, ...rest) => setTimeoutBefore.call(win, callback, delay === 60000 ? 1500 : delay, ...rest);
            }
        });
        cy.window().should((win) => expect(frame(win), "the frame").to.not.equal(null));
        cy.wait(800);
        cy.window().then((win) => expect(frame(win).style.visibility, "the error page").to.equal("hidden"));
        cy.window().should((win) => expect(frame(win), "after a minute").to.equal(null));
        cy.wait(500);
        cy.window().then((win) => expect(frame(win), "no other try").to.equal(null));
    });

    it("keeps the card hidden until it gives its place, and shows it there", () => {
        var says = (message) => "parent.postMessage(" + JSON.stringify(message) + ", '*');";
        var place = { x: 11, y: 22, w: 333, h: 144 };
        open("/home", {
            guides: [guide("tour", appStart, [null])],
            card: { headers: { "content-type": "text/html" }, body: "<script>" + says({ event: [{ key: "[CLY]_guide_started", segmentation: { guide_id: "tour" } }] }) + "setTimeout(() => {" + says({ resize_me: { p: place, l: place } }) + says({ onScreen: "tour 1" }) + "}, 1500);</script>" }
        });
        cy.wrap(null).should(() => expect(events()).to.deep.equal(["started"]));
        cy.window().then((win) => {
            expect(frame(win).style.visibility, "before it has a place").to.equal("hidden");
            expect([frame(win).style.width, frame(win).style.height], "room for the card to measure itself").to.deep.equal([win.innerWidth + "px", win.innerHeight + "px"]);
        });
        shows("tour 1");
        cy.window().then((win) => {
            var { left, top, width, height } = frame(win).style;
            expect([left, top, width, height]).to.deep.equal(["11px", "22px", "333px", "144px"]);
        });
    });

    it("waits until the page is parsed", () => {
        var state = "loading";
        open("/home", { guides: [guide("tour", appStart, [null])], beforeLoad: (win) => Object.defineProperty(win.document, "readyState", { get: () => state }) });
        stays("");
        run((Countly, win) => {
            state = "interactive";
            win.document.dispatchEvent(new win.Event("DOMContentLoaded"));
        });
        shows("tour 1");
    });

    it("shows no card in a tab that the visitor does not see, until they come to it", () => {
        var hidden = true;
        open("/home", { guides: [guide("tour", appStart, [null])], beforeLoad: (win) => Object.defineProperty(win.document, "hidden", { get: () => hidden }) });
        cy.wait(700);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            hidden = false;
            win.document.dispatchEvent(new win.Event("visibilitychange"));
        });
        shows("tour 1");
    });

    it("shows the same Step after a reload, and counts one start", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/prices", "/checkout"])] });
        shows("tour 1");
        press("next");
        shows("tour 2");
        cy.wait(300).then(() => {
            server.answersSettings = false;
        });
        cy.reload();
        shows("tour 2");
        cy.wrap(null).should(() => expect(events()).to.deep.equal(["started", "shown 1", "engaged 1", "shown 2", "shown 2"]));
    });

    it("starts one guide for each page load when there are several", () => {
        open("/home", { guides: () => ["one", "two"].filter((id) => !events().length || id === "two").map((id) => guide(id, appStart, [null])) });
        shows("one 1");
        press("close");
        shows("");
        stays("");
        cy.reload();
        shows("two 1");
    });

    it("loads the page of the next Step also when the visitor came to this one without a page load", () => {
        open("/home", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])] });
        go("/prices");
        shows("tour 1");
        press("next");
        shows("tour 2").then(() => expect(settingsRequests(), "starts of the SDK").to.have.length(2));
        cy.location("pathname").should("equal", "/checkout");
    });

    it("lets a single-page app open the page of the next Step, so that it does not start again", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])], ...singlePage() });
        shows("tour 1");
        press("next");
        shows("tour 2").then(() => expect(settingsRequests(), "starts of the SDK").to.have.length(1));
        cy.location("pathname").should("equal", "/checkout");
    });

    it("shows the next Step when a single-page app takes a moment to open its page", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])], config: { guide_navigation_callback: (page) => {
            var win = cy.state("window");
            win.setTimeout(() => win.history.pushState({}, "", page), 1500);
        } } });
        shows("tour 1");
        press("next");
        shows("");
        shows("tour 2").then(() => expect(settingsRequests(), "starts of the SDK").to.have.length(1));
    });

    it("leaves the visitor where they are when a single-page app keeps them there, such as with a question about a form", () => {
        var asked = [];
        open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])], config: { guide_navigation_callback: (page) => {
            asked.push(page);
        } } });
        shows("tour 1");
        press("next");
        shows("");
        stays("").then(() => expect(asked).to.deep.equal(["/checkout"]));
        cy.location("pathname").should("equal", "/prices");
        go("/checkout");
        shows("tour 2").then(() => expect(settingsRequests(), "starts of the SDK").to.have.length(1));
    });

    [["returns false", () => false, ""], ["fails", () => {
        throw new Error("no such route");
    }, "no such route"], ["is no function", "router", "guide_navigation_callback must be a function"]].forEach(([what, callback, line]) => {
        it("loads the page of the next Step when guide_navigation_callback " + what, () => {
            open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])], config: { guide_navigation_callback: callback } });
            shows("tour 1");
            press("next");
            shows("tour 2").then(() => {
                expect(settingsRequests(), "starts of the SDK").to.have.length(2);
                expect(server.logs.some((text) => text.indexOf(line) !== -1), "in the log: " + line).to.equal(true);
            });
        });
    });

    [["a page load", (win) => win.location.assign("/checkout"), 2], ["none", (win) => win.history.pushState({}, "", "/checkout"), 1]].forEach(([how, opens, starts]) => {
        it("goes on with the next Step when the visitor opens its page on their own, with " + how, () => {
            open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])] });
            shows("tour 1");
            cy.wait(300);
            run((Countly, win) => opens(win));
            shows("tour 2").then(() => expect(settingsRequests(), "starts of the SDK").to.have.length(starts));
        });
    });

    it("goes to the next hash route without a page load", () => {
        open("/home", { guides: [guide("tour", "#/a", ["#/a", "#/b"])] });
        run((Countly, win) => {
            win.location.hash = "#/a";
        });
        shows("tour 1");
        press("next");
        shows("tour 2");
        cy.location("hash").should("equal", "#/b");
        cy.wrap(null).then(() => expect(settingsRequests(), "page loads").to.have.length(1));
    });

    it("starts a guide on the next page when its event comes right before a page load", () => {
        open("/home", { guides: [guide("buy", { type: "event", eventKey: "Buy" }, ["/checkout"])] });
        cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null));
        run((Countly, win) => {
            Countly.add_event({ key: "Buy" });
            win.location.assign("/checkout");
        });
        cy.location("pathname").should("equal", "/checkout");
        shows("buy 1");
    });

    it("follows the views that the site records, and a guide that starts with the click the SDK records", () => {
        open("/home", {
            guides: [guide("tour", "/prices", ["/prices"]), guide("link", { type: "event", eventKey: "linkClick" }, [null])],
            config: { enable_automatic_view_tracking: false },
            afterInit: (Countly) => Countly.track_links()
        });
        stays("");
        go("/prices");
        stays("");
        run((Countly) => Countly.track_pageview("Prices"));
        shows("tour 1");
        press("close");
        shows("");
        run((Countly, win) => {
            var link = win.document.createElement("a");
            link.href = "#more";
            win.document.body.appendChild(link);
            link.click();
        });
        shows("link 1");
    });

    it("starts a guide on a page whose view the site records right before the address changes", () => {
        open("/home", { guides: [guide("tour", "/prices", ["/prices"])], config: { enable_automatic_view_tracking: false } });
        cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null));
        run((Countly, win) => {
            Countly.track_pageview("Prices");
            win.history.pushState({}, "", "/prices");
        });
        shows("tour 1");
    });

    [["loads", () => ({}), 2], ["lets a single-page app open", singlePage, 1]].forEach(([how, kind, starts]) => {
        it(how + " the page of a guide when the visitor presses a button for it", () => {
            open("/home", { guides: [guide("help", { type: "manual" }, ["/help", "/help"])], ...kind() });
            cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null));
            pressButton((Countly) => Countly.content.startGuide("help"));
            shows("help 1").then(() => expect(settingsRequests(), "starts of the SDK").to.have.length(starts));
            cy.location("pathname").should("equal", "/help");
            press("next");
            shows("help 2");
        });
    });

    ["keydown", "keyup", "pointerdown", "pointerup"].forEach((type) => {
        it("opens the page of a guide for a button that acts on " + type, () => {
            open("/home", { guides: [guide("help", { type: "manual" }, ["/help"])], ...singlePage() });
            cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null));
            pressButton((Countly) => Countly.content.startGuide("help"), type);
            shows("help 1");
            cy.location("pathname").should("equal", "/help");
        });
    });

    it("opens the page of a guide for a key that the site has for it", () => {
        open("/home", { guides: [guide("help", { type: "manual" }, ["/help"])], ...singlePage() });
        cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null));
        run((Countly, win) => win.document.addEventListener("keydown", (e) => e.key === "?" && Countly.content.startGuide("help")));
        cy.get("body").type("?");
        shows("help 1");
        cy.location("pathname").should("equal", "/help");
    });

    const FAR = [guide("help", { type: "manual" }, ["/help"]), guide("tour", { type: "manual" }, ["/prices", "/checkout"], running(1))];
    const asks = (Countly) => ["help", "tour"].forEach((id) => Countly.content.startGuide(id));

    [0, 1500].forEach((delay) => {
        it("leaves the visitor on a page whose code asks for a guide of another page " + delay + " ms after it opened", () => {
            open("/prices", { guides: FAR, afterInit: (Countly) => setTimeout(() => asks(Countly), delay) });
            // what the visitor does on the page meanwhile is no press for a guide
            cy.get("h1").click();
            cy.wait(delay);
            stays("").then(() => expect(settingsRequests(), "page loads").to.have.length(1));
            cy.location("pathname").should("equal", "/prices");
            go("/help");
            shows("help 1");
        });
    });

    it("leaves the visitor of a single-page app on a page whose code asks for a guide while the press on its link is handled", () => {
        open("/home", { guides: FAR, ...singlePage() });
        cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null));
        pressButton((Countly, win) => {
            win.history.pushState({}, "", "/prices");
            asks(Countly);
        });
        stays("");
        cy.location("pathname").should("equal", "/prices");
    });

    it("counts a press before the answer, also on a site that turns the guides on only in its code", () => {
        open("/home", { guides: FAR, config: { ...TAKES_NO_SETTINGS, ...singlePage().config, ...answersAfter((params) => params.gd ? 1500 : 0) } });
        pressButton((Countly) => Countly.content.startGuide("help"));
        shows("help 1");
        cy.location("pathname").should("equal", "/help");
    });

    it("goes on with a tour when the storage of the browser is full", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/prices"])] });
        shows("tour 1");
        run((Countly, win) => {
            var setItem = win.Storage.prototype.setItem;
            win.Storage.prototype.setItem = function (key, value) {
                if (key.indexOf("cly_guides") !== -1) {
                    throw new Error("QuotaExceededError");
                }
                setItem.call(this, key, value);
            };
        });
        press("next");
        shows("tour 2");
        go("/help");
        shows("");
        go("/prices");
        shows("tour 2");
    });

    it("shows a guide that shows every time once in a visit, over its page loads, and again in the next visit", () => {
        open("/home", { guides: () => [guide("often", appStart, [null], { again: true, n: events().filter((name) => name === "started").length })] });
        shows("often 1");
        press("close");
        shows("");
        cy.wait(300);
        cy.reload();
        stays("");
        // the storage of a tab goes away with it
        cy.window().then((win) => win.sessionStorage.clear());
        cy.reload();
        shows("often 1");
    });

    ["localstorage", "none"].forEach((storage) => {
        it("knows which guides ended in this visit after a merge and another answer, with the storage " + storage, () => {
            open("/home", { guides: [guide("often", appStart, [null], { again: true })], config: { storage: storage } });
            shows("often 1");
            press("close");
            shows("");
            run((Countly) => Countly.change_id("customer", true));
            cy.wrap(null).should(() => expect(settingsRequests()).to.have.length(2));
            go("/prices");
            stays("");
            run((Countly) => Countly.change_id("bob", false));
            shows("often 1");
        });
    });

    it("shows nothing while the server turned the networking off", () => {
        open("/home", { settings: { eg: true, networking: false }, guides: [guide("tour", appStart, [null])] });
        stays("");
    });

    it("starts a guide from the site's code at each call, also before the guides are there", () => {
        open("/home", { guides: [guide("help", { type: "manual" }, [null], { again: true }), guide("buy", { type: "event", eventKey: "Buy" }, [null])], afterInit: (Countly) => Countly.content.startGuide("help") });
        shows("help 1");
        press("close");
        shows("");
        run((Countly) => Countly.content.startGuide("help"));
        shows("help 1");
        press("close");
        shows("");
        run((Countly) => {
            Countly.content.startGuide("unknown");
            Countly.content.startGuide();
            Countly.content.startGuide({ id: "help" });
        });
        stays("");
        cy.wrap(null).then(() => expect(server.logs.filter((line) => line.indexOf("content.startGuide, The guide ID must be") !== -1)).to.have.length(2));
        run((Countly) => Countly.add_event({ key: "Buy" }));
        shows("buy 1");
    });

    it("takes turns with in-app messages, and stays when the site leaves the content zone", () => {
        open("/home", { guides: [guide("tour", "/prices", [null])] });
        run((Countly, win) => {
            cy.stub(win, "open");
            server.content = { html: SERVER + "/_external/content/render?id=1&guide=" + encodeURIComponent(JSON.stringify({ total: 1, steps: [{ i: 0 }] })), geo: { p: geo, l: geo } };
            Countly.content.enterContentZone();
        });
        cy.window({ timeout: 10000 }).should((win) => expect(seen(win)).to.equal("message"));
        go("/prices");
        stays("message");
        press("done");
        stays("tour 1").then(() => {
            server.content = { html: SERVER + "/_external/content/render?id=2", geo: { p: geo, l: geo } };
        });
        run((Countly) => {
            Countly.content.refreshContentZone();
            Countly.content.exitContentZone();
        });
        stays("tour 1");
    });

    /**
     * Lets the SDK send real requests, so that an answer can take its time
     * @param {Function} delay - takes the request parameters, gives the milliseconds until the answer
     * @returns {Object} the options for open()
     */
    function answersAfter(delay) {
        cy.intercept({ method: "POST", url: SERVER + "/**" }, (request) => {
            var params = Object.fromEntries(new URLSearchParams(request.body));
            request.reply({ delay: delay(params), headers: { "access-control-allow-origin": "*" }, body: server.answer({ url: request.url, params: params }).responseText });
        });
        return { fake_request_handler: undefined };
    }

    it("waits for a content answer that is on its way, and shows when it brings nothing", () => {
        open("/home", { guides: [guide("tour", "/prices", [null])], config: answersAfter((params) => params.method === "queue" ? 1500 : 0) });
        run((Countly) => Countly.content.enterContentZone());
        cy.wrap(null, { timeout: 10000 }).should(() => expect(server.requests.some((r) => r.params.method === "queue"), "content was asked for").to.equal(true));
        go("/prices");
        stays("");
        shows("tour 1");
    });

    it("ignores the answer for a visitor who left meanwhile", () => {
        open("/home", { guides: (params) => params.device_id === "bob" ? [] : [guide("tour", appStart, [null])], config: answersAfter((params) => params.method === "sc" && params.device_id === "visitor" ? 1000 : 0) });
        run((Countly) => Countly.change_id("bob", false));
        cy.wait(1500);
        shows("");
        cy.window().then((win) => expect(kept(win)).to.equal(null));
    });

    it("closes the card of a visitor who leaves, and shows none of their guides while the server is slow", () => {
        open("/home", { guides: [guide("one", appStart, [null]), guide("two", appStart, [null])] });
        shows("one 1").then(() => {
            server.answersSettings = false;
        });
        run((Countly, win) => {
            Countly.change_id("bob", false);
            expect(frame(win), "right after it").to.equal(null);
            expect(kept(win), "what is kept").to.equal(null);
        });
        stays("");
    });

    it("forgets the guides of a visitor who leaves, and gives the next one their own", () => {
        open("/home", { guides: (params) => [guide("for_" + params.device_id, params.device_id === "bob" ? { type: "event", eventKey: "Buy" } : appStart, [null])] });
        shows("for_visitor 1");
        run((Countly) => {
            Countly.add_event({ key: "Buy" });
            Countly.change_id("bob", false);
        });
        shows("");
        stays("");
        run((Countly) => Countly.add_event({ key: "Buy" }));
        shows("for_bob 1");
    });

    it("keeps the tour when the visitor gets another ID with a merge", () => {
        open("/prices", { guides: (params) => params.device_id === "visitor" ? [guide("tour", "/prices", ["/prices", "/checkout"])] : [guide("tour", "/prices", ["/prices", "/checkout"], running(0))], ...singlePage() });
        shows("tour 1");
        run((Countly, win) => {
            Countly.change_id("customer", true);
            expect(kept(win).did, "before the server answers").to.equal("customer");
            Countly.add_event({ key: "Login" });
            expect(seen(win), "on the screen").to.equal("tour 1");
        });
        stays("tour 1");
        press("next");
        shows("tour 2");
    });

    it("drops the new guides with a merge, until the answer for the visitor after it", () => {
        open("/home", { guides: [guide("buy", { type: "event", eventKey: "Buy" }, [null])] });
        cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null)).then(() => {
            server.answersSettings = false;
        });
        run((Countly) => {
            Countly.change_id("customer", true);
            Countly.add_event({ key: "Buy" });
        });
        stays("");
    });

    it("shows no guide of the app before after another app key", () => {
        open("/home", { guides: (params) => [guide(params.app_key === "NEXT_APP" ? "next" : "before", appStart, [null])] });
        shows("before 1").then(() => {
            server.answersSettings = false;
        });
        run((Countly) => Countly.change_app_key("NEXT_APP"));
        shows("");
        stays("").then(() => {
            server.answersSettings = true;
        });
        run((Countly) => Countly.change_id("bob", true));
        shows("next 1");
    });

    it("shows no tour of the visitor before when a page starts with another ID", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices"])] });
        shows("tour 1");
        cy.wait(200).then(() => {
            server.answersSettings = false;
            server.config = { device_id: "bob", clear_stored_id: true };
        });
        cy.reload();
        stays("");
        run((Countly, win) => {
            expect(Countly.get_device_id()).to.equal("bob");
            expect(kept(win)).to.equal(null);
        });
    });

    it("goes on after a page load on a site that clears the stored ID and gives the same one on each page", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])], config: { clear_stored_id: true } });
        shows("tour 1").then(() => {
            server.answersSettings = false;
        });
        press("next");
        cy.location("pathname").should("equal", "/checkout");
        shows("tour 2");
    });

    it("shows no tour of the visitor before when the stored ID changed without this site", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices"])] });
        shows("tour 1");
        cy.wait(200).then(() => {
            server.answersSettings = false;
            server.beforeLoad = (win) => win.localStorage.setItem(KEY + "cly_id", "bob");
        });
        cy.reload();
        stays("");
        run((Countly, win) => {
            expect(Countly.get_device_id()).to.equal("bob");
            expect(kept(win).did, "what is kept").to.equal("visitor");
        });
    });

    it("follows another tab: a tour that ended there, another visitor, and guides that were turned off", () => {
        open("/home", { guides: [guide("tour", appStart, [null]), guide("buy", { type: "event", eventKey: "Buy" }, [null]), guide("help", { type: "manual" }, [null])] });
        shows("tour 1");
        var other = (win, key, value) => {
            var old = win.localStorage.getItem(KEY + key);
            win.localStorage.setItem(KEY + key, value);
            win.dispatchEvent(new win.StorageEvent("storage", { key: KEY + key, oldValue: old, newValue: value, storageArea: win.localStorage }));
        };
        cy.wait(200);
        run((Countly, win) => {
            var state = kept(win);
            state.list[0].status = "over";
            other(win, "cly_guides", JSON.stringify(state));
        });
        shows("");
        run((Countly) => Countly.add_event({ key: "Buy" }));
        shows("buy 1");
        press("close");
        shows("");
        run((Countly) => Countly.content.startGuide("help"));
        shows("help 1");
        run((Countly, win) => {
            other(win, "cly_id", "bob");
            expect(frame(win), "the card of the visitor before").to.equal(null);
            other(win, "cly_guides", JSON.stringify({ app: "GUIDES_APP_KEY", did: "bob", list: [guide("buy", appStart, [null])] }));
        });
        shows("buy 1");
        run((Countly, win) => {
            win.localStorage.removeItem(KEY + "cly_guides");
            win.dispatchEvent(new win.StorageEvent("storage", { key: KEY + "cly_guides", newValue: null, storageArea: win.localStorage }));
        });
        shows("");
        cy.wrap(null).then(() => expect(settingsRequests(), "this tab asks for nothing").to.have.length(1));
    });

    it("asks for the guides at the start, but shows and stores none before the content consent", () => {
        open("/home", { settings: { eg: true, vt: false }, guides: [guide("tour", "/prices", [null]), guide("buy", { type: "event", eventKey: "Buy" }, [null]), guide("help", { type: "manual" }, [null])], config: { require_consent: true }, afterInit: (Countly) => Countly.add_consent("events") });
        go("/prices");
        run((Countly) => {
            Countly.add_event({ key: "Buy" });
            Countly.content.startGuide("help");
        });
        stays("").then(() => {
            expect(settingsRequests().map((r) => r.params.gd)).to.deep.equal(["tour"]);
            expect(guideRequests(), "requests only for guides").to.have.length(0);
            expect(events(), "events of guides").to.deep.equal([]);
            expect(server.logs.filter((line) => line.indexOf("content.startGuide, This visitor is not tracked or did not give the content consent") !== -1)).to.have.length(1);
        });
        cy.window().then((win) => expect(kept(win), "in the browser").to.equal(null));
        run((Countly) => Countly.add_consent("content"));
        shows("tour 1");
        cy.window().then((win) => expect(kept(win).list, "in the browser").to.have.length(3));
        press("close");
        shows("");
        stays("");
        run((Countly) => Countly.add_event({ key: "Buy" }));
        shows("buy 1").then(() => expect(settingsRequests().concat(guideRequests()), "for the whole app run").to.have.length(1));
    });

    it("closes the card when the content consent is removed, and goes on when it is given again", () => {
        open("/home", { guides: [guide("tour", appStart, [null, null])], config: { require_consent: true }, afterInit: (Countly) => Countly.add_consent("content") });
        shows("tour 1");
        press("next");
        shows("tour 2");
        run((Countly, win) => {
            Countly.remove_consent("content");
            expect(kept(win), "in the browser").to.equal(null);
        });
        shows("");
        stays("");
        run((Countly) => Countly.add_consent("content"));
        shows("tour 2").then(() => expect(settingsRequests()).to.have.length(1));
        var stored = (win) => win.sessionStorage.getItem(KEY + "cly_guides_over");
        press("close");
        shows("");
        cy.window().then((win) => expect(stored(win), "what ended in this visit").to.contain("tour"));
        run((Countly, win) => {
            Countly.remove_consent("content");
            expect(stored(win), "after the consent").to.equal(null);
        });
    });

    it("keeps the guides for a later consent when the consent is given and removed in one go", () => {
        open("/home", { guides: [guide("tour", appStart, [null])], config: { require_consent: true } });
        cy.wrap(null).should(() => expect(settingsRequests()).to.have.length(1));
        run((Countly) => {
            Countly.add_consent(["events", "content"]);
            Countly.remove_consent("content");
        });
        stays("");
        run((Countly) => Countly.add_consent("content"));
        shows("tour 1").then(() => expect(settingsRequests()).to.have.length(1));
    });

    it("goes on at once after a page load on a site that gives the consent on each page, and asks once for each", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices", "/checkout"])], config: { require_consent: true }, afterInit: (Countly) => Countly.add_consent("content") });
        shows("tour 1").then(() => {
            server.answersSettings = false;
        });
        press("next");
        cy.location("pathname").should("equal", "/checkout");
        shows("tour 2").then(() => expect(settingsRequests()).to.have.length(2));
    });

    it("keeps the guides over page loads when the consent comes after the settings answer on each page", () => {
        var opened = (page) => {
            cy.location("pathname").should("equal", page);
            cy.window().its("ready").should("equal", true);
        };
        open("/home", { guides: [guide("tour", { type: "event", eventKey: "Buy" }, ["/prices", "/checkout"])], config: { require_consent: true } });
        run((Countly) => Countly.add_consent(["content", "events"]));
        cy.window().should((win) => expect(kept(win), "kept with the consent, before a card shows").to.not.equal(null));
        run((Countly, win) => {
            Countly.add_event({ key: "Buy" });
            win.location.assign("/prices");
        });
        opened("/prices");
        cy.window().then((win) => expect(kept(win).list, "other tabs still have it").to.have.length(1));
        stays("");
        run((Countly) => Countly.add_consent("content"));
        shows("tour 1");
        press("next");
        opened("/checkout");
        stays("");
        run((Countly) => Countly.add_consent("content"));
        shows("tour 2").then(() => {
            expect(settingsRequests(), "page loads").to.have.length(3);
            server.guides = [];
        });
        cy.reload();
        opened("/checkout");
        run((Countly) => Countly.add_consent("content"));
        stays("");
        cy.window().then((win) => expect(kept(win), "after an answer without guides").to.equal(null));
    });

    it("shows the guides when the consent is there before the settings answer", () => {
        open("/home", { guides: [guide("tour", appStart, [null])], config: { require_consent: true, ...answersAfter((params) => params.method === "sc" ? 700 : 0) }, afterInit: (Countly) => Countly.add_consent("content") });
        shows("tour 1");
    });

    it("does not show the guides of a visitor who left before the consent", () => {
        open("/home", { guides: [guide("tour", appStart, [null])], config: { require_consent: true } });
        cy.wrap(null).should(() => expect(settingsRequests()).to.have.length(1)).then(() => {
            server.answersSettings = false;
        });
        run((Countly) => {
            Countly.change_id("bob", false);
            Countly.add_consent("content");
        });
        stays("");
    });

    it("waits for the consent also when it is the server that requires it, and for the one of the next visitor", () => {
        open("/home", { settings: { eg: true, cr: true }, guides: (params) => [guide("for_" + params.device_id, appStart, [null])] });
        stays("");
        run((Countly) => Countly.add_consent("content"));
        shows("for_visitor 1");
        run((Countly) => Countly.change_id("bob", false));
        shows("");
        stays("");
        run((Countly) => Countly.add_consent("content"));
        shows("for_bob 1").then(() => expect(settingsRequests().map((r) => r.params.device_id)).to.deep.equal(["visitor", "bob"]));
    });

    it("sends the guide events under the content consent, also past an event filter", () => {
        open("/home", { settings: { eg: true, ew: ["Buy"], cet: false }, guides: [guide("tour", appStart, [null])], config: { require_consent: true }, afterInit: (Countly) => Countly.add_consent("content") });
        shows("tour 1");
        press("next");
        shows("");
        cy.wrap(null).should(() => expect(events()).to.deep.equal(["started", "shown 1", "engaged 1", "completed"]));
    });

    it("keeps no guides from an answer that comes after an opt-out", () => {
        open("/home", { guides: [guide("tour", appStart, [null])], config: answersAfter((params) => params.method === "sc" ? 1000 : 0) });
        cy.wrap(null).should(() => expect(settingsRequests()).to.have.length(1));
        run((Countly) => Countly.opt_out());
        cy.wait(1300);
        cy.window().then((win) => expect(kept(win)).to.equal(null));
        shows("");
    });

    it("shows nothing for a visitor who opted out, until they opt in", () => {
        open("/home", { guides: [guide("tour", appStart, [null, null])] });
        shows("tour 1");
        press("next");
        shows("tour 2");
        run((Countly) => Countly.opt_out());
        shows("");
        stays("");
        run((Countly) => Countly.opt_in());
        shows("tour 2");
    });

    it("ignores the calls of the site for a visitor who opted out, also once they opt in", () => {
        open("/home", { guides: [guide("help", { type: "manual" }, [null])] });
        cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null));
        run((Countly) => {
            Countly.opt_out();
            Countly.content.startGuide("help");
            Countly.opt_in();
        });
        stays("").then(() => expect(server.logs.filter((line) => line.indexOf("content.startGuide, This visitor is not tracked") !== -1)).to.have.length(1));
        run((Countly) => Countly.content.startGuide("help"));
        shows("help 1");
    });

    it("shows nothing in the visit of an agent when the site ignores agents", () => {
        open("/home", { guides: [guide("tour", appStart, [null])], config: { ignore_agents: true }, afterInit: (Countly) => Countly.set_agent("a crawler") });
        stays("");
        run((Countly) => Countly.change_id("bob", false));
        cy.wrap(null).should(() => expect(settingsRequests()).to.have.length(2)).then(() => expect(settingsRequests()[1].params).to.not.have.any.keys("gd", "resolution"));
    });

    it("shows nothing after halt", () => {
        open("/home", { guides: [guide("one", appStart, [null]), guide("two", appStart, [null])] });
        shows("one 1");
        run((Countly, win) => {
            Countly.halt();
            expect(frame(win), "right after it").to.equal(null);
        });
        stays("");
    });

    it("forgets what it kept when the guides are turned off, and keeps it when the answer does not say", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices"])] });
        shows("tour 1").then(() => {
            server.guides = undefined;
        });
        cy.wait(200);
        cy.reload();
        stays("tour 1").then(() => {
            server.settings = { eg: false };
        });
        cy.reload();
        stays("").then(() => {
            server.settings = { eg: true };
            server.guides = [];
        });
        cy.reload();
        stays("");
        cy.window().then((win) => expect(kept(win)).to.equal(null));
    });

    // whether a card shows, for the switch in the answer and the option of the site
    [
        ["the switch", { eg: true }, false, true],
        ["the option, when the answer has no switch", {}, true, true],
        ["neither of them", {}, false, false],
        ["the option, when the switch is off", { eg: false }, true, false]
    ].forEach(([what, settings, option, shown]) => {
        it((shown ? "shows" : "shows no") + " guides with " + what, () => {
            open("/home", { settings: settings, guides: [guide("tour", appStart, [null])], config: { enable_guides: option } });
            stays(shown ? "tour 1" : "").then(() => {
                expect(settingsRequests().map((r) => [r.params.gd, r.params.eg])).to.deep.equal([["tour", option ? 1 : undefined]]);
            });
        });
    });

    it("asks only for the guides on a site that takes no settings from the server, and tells nothing about the device before a card opens", () => {
        open("/home", { guides: [guide("tour", appStart, [null])], config: TAKES_NO_SETTINGS });
        shows("tour 1").then(() => {
            expect(settingsRequests()).to.have.length(0);
            expect(guideRequests()).to.have.length(1);
            expect(guideRequests()[0].params).to.include({ gd: "tour", app_key: "GUIDES_APP_KEY", device_id: "visitor" });
            expect(guideRequests()[0].params).to.include.keys("sdk_name", "timestamp");
            expect(guideRequests()[0].params).to.not.have.any.keys("resolution", "la", "cly_ws", "cly_origin", "dt", "eg");
        });
        cy.window().then((win) => expect(new URL(frame(win).src).searchParams.has("resolution"), "in the address of the card").to.equal(true));
        press("next");
        shows("");
        cy.wrap(null).should(() => expect(events()).to.deep.equal(["started", "shown 1", "engaged 1", "completed"]));
    });

    it("asks for the guides on such a site only with the content consent, and once for each visitor", () => {
        open("/home", { guides: (params) => [guide("for_" + params.device_id, appStart, [null])], config: { ...TAKES_NO_SETTINGS, require_consent: true } });
        var asked = (visitors) => () => expect(guideRequests().map((r) => r.params.device_id)).to.deep.equal(visitors);
        stays("").then(asked([]));
        run((Countly) => {
            Countly.opt_out();
            Countly.add_consent("content");
        });
        stays("").then(asked([]));
        var renewConsent = (Countly) => {
            Countly.remove_consent("content");
            Countly.add_consent("content");
        };
        run((Countly) => {
            Countly.opt_in();
            renewConsent(Countly);
        });
        shows("for_visitor 1").then(asked(["visitor"]));
        run(renewConsent);
        cy.wait(100);
        shows("for_visitor 1").then(asked(["visitor"]));
        run((Countly) => Countly.change_id("bob", false));
        stays("").then(asked(["visitor"]));
        run((Countly) => Countly.add_consent("content"));
        shows("for_bob 1").then(asked(["visitor", "bob"]));
    });

    it("asks for the guides on such a site again after offline mode", () => {
        open("/home", { guides: [guide("buy", { type: "event", eventKey: "Buy" }, [null])], config: TAKES_NO_SETTINGS });
        cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null));
        run((Countly) => {
            Countly.enable_offline_mode();
            Countly.disable_offline_mode("visitor");
        });
        cy.wrap(null).should(() => expect(guideRequests().map((r) => r.params.device_id)).to.deep.equal(["visitor", "visitor"]));
        run((Countly) => Countly.add_event({ key: "Buy" }));
        shows("buy 1");
    });

    it("asks for the guides on such a site when the consent is there at the start", () => {
        open("/home", { guides: [guide("tour", appStart, [null])], config: { ...TAKES_NO_SETTINGS, require_consent: true }, afterInit: (Countly) => Countly.add_consent("content") });
        shows("tour 1").then(() => expect(guideRequests()).to.have.length(1));
    });

    [["app key", (Countly) => Countly.change_app_key("NEXT_APP")], ["server", (Countly) => Countly.change_server_url(SERVER + "/next")]].forEach(([what, change]) => {
        it("asks again on such a site after another " + what + ", and ignores the answer from before", () => {
            var count = 0;
            var has = (id) => cy.window().should((win) => expect((kept(win) || { list: [] }).list.map((g) => g.id), "the guides").to.deep.equal([id]));
            open("/home", { guides: () => [guide("answer_" + ++count, appStart, [null])], config: { ...TAKES_NO_SETTINGS, ...answersAfter((params) => params.gd && !guideRequests().length ? 1500 : 0) } });
            cy.wrap(null).should(() => expect(guideRequests()).to.have.length(1));
            run(change);
            has("answer_2");
            cy.wait(1700);
            has("answer_2");
        });
    });

    it("counts only the option of the site when it takes no settings from the server", () => {
        var on = { v: 2, t: 1, c: { eg: true } };
        open("/home", { guides: [guide("tour", appStart, [null])], config: { disable_sdk_behavior_settings_updates: true, behavior_settings: on }, beforeLoad: (win) => win.localStorage.setItem(KEY + "cly_config", JSON.stringify(on)) });
        stays("").then(() => {
            expect(guideRequests()).to.have.length(0);
            server.config = TAKES_NO_SETTINGS;
            server.beforeLoad = (win) => win.localStorage.setItem(KEY + "cly_config", JSON.stringify({ v: 2, t: 1, c: { eg: false } }));
        });
        cy.reload();
        shows("tour 1").then(() => expect(settingsRequests()).to.have.length(0));
    });

    it("goes on when the server does not know the request for the guides", () => {
        open("/home", { config: { ...TAKES_NO_SETTINGS, fake_request_handler: (request) => new URL(request.url).pathname === "/o/sdk/guides" ? { status: 200, responseText: "{\"result\":\"Path does not exist\"}" } : server.answer(request) } });
        stays("");
        run((Countly) => {
            Countly.add_event({ key: "Buy" });
            expect(server.logs.filter((line) => line.indexOf("[ERROR]") !== -1)).to.deep.equal([]);
        });
    });

    it("keeps the guides in the localStorage also on a site that stores in cookies", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices"])], config: { storage: "cookie" } });
        shows("tour 1");
        cy.wait(200).then(() => {
            server.answersSettings = false;
        });
        cy.reload();
        shows("tour 1");
        cy.window().then((win) => {
            expect(kept(win).list).to.have.length(1);
            expect(win.document.cookie).to.contain("cly_id").and.not.contain("cly_guides");
        });
    });

    it("gives up on a page whose content security policy blocks the card", () => {
        open("/home", { guides: [guide("buy", { type: "event", eventKey: "Buy" }, [null]), guide("other", { type: "event", eventKey: "Other" }, [null])] });
        cy.window().should((win) => expect(kept(win), "the guides").to.not.equal(null));
        var blocked = () => server.logs.filter((line) => line.indexOf("to its frame-src") !== -1).length;
        run((Countly, win) => {
            var policy = win.document.createElement("meta");
            policy.httpEquiv = "Content-Security-Policy";
            policy.content = "frame-src 'self'";
            win.document.head.appendChild(policy);
            Countly.add_event({ key: "Buy" });
        });
        cy.window().should((win) => {
            expect(blocked()).to.equal(1);
            expect(frame(win)).to.equal(null);
        });
        run((Countly) => Countly.add_event({ key: "Other" }));
        cy.wait(500);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            expect(blocked(), "no other try").to.equal(1);
        });
    });

    [{}, { list: "text" }, { list: [null, { id: "tour" }] }].forEach((damage) => {
        it("goes on with damaged guides in the storage: " + JSON.stringify(damage), () => {
            open("/home", { beforeLoad: (win) => win.localStorage.setItem(KEY + "cly_guides", JSON.stringify({ app: "GUIDES_APP_KEY", did: "visitor", ...damage })) });
            cy.wrap(null).should(() => expect(settingsRequests()).to.have.length(1));
            run((Countly) => {
                Countly.add_event({ key: "Buy" });
                Countly.change_id("customer", true);
                expect(Countly.get_device_id()).to.equal("customer");
                expect(server.logs.filter((line) => line.indexOf("Had an issue while parsing the response") !== -1)).to.deep.equal([]);
            });
        });
    });

    it("goes on after a page load also without storage, as the server knows the Step that was shown", () => {
        var pages = ["/prices", "/checkout"];
        open("/prices", { guides: () => [guide("tour", "/prices", pages, events().length ? running(0) : {})], config: { storage: "none" } });
        shows("tour 1");
        cy.wait(600);
        press("next");
        cy.location("pathname").should("equal", "/checkout");
        shows("tour 2");
        press("next");
        shows("");
    });

    it("shows nothing in offline mode or with a temporary ID", () => {
        open("/home", { guides: [guide("buy", { type: "event", eventKey: "Buy" }, [null])] });
        cy.wrap(null).should(() => expect(settingsRequests()).to.have.length(1));
        run((Countly) => {
            Countly.enable_offline_mode();
            Countly.add_event({ key: "Buy" });
        });
        stays("");
        run((Countly) => Countly.disable_offline_mode("visitor"));
        cy.wrap(null).should(() => expect(settingsRequests()).to.have.length(2));
        run((Countly) => Countly.add_event({ key: "Buy" }));
        shows("buy 1");
    });

    it("never opens another site", () => {
        open("/prices", { guides: [guide("tour", "/prices", ["/prices", "//evil.example.com/checkout"])] });
        shows("tour 1");
        cy.intercept(/^http:\/\/localhost:\d+\/evil\.example\.com\/checkout$/, { fixture: "in_app_guides.html" });
        run((Countly, win) => {
            var base = win.document.createElement("base");
            base.href = "https://other.example.com/";
            win.document.head.appendChild(base);
        });
        press("next");
        cy.location("pathname").should("equal", "/evil.example.com/checkout");
    });

    it("asks for content also in a browser that gives no language and no screen size", () => {
        cy.on("window:before:load", (win) => {
            Object.defineProperty(win.navigator, "language", { value: undefined });
            Object.defineProperty(win, "screen", { value: { width: 0, height: 0 } });
            Object.defineProperty(win, "innerWidth", { value: 0 });
        });
        open("/home", {});
        run((Countly) => Countly.content.enterContentZone());
        var asked = () => server.requests.filter((r) => r.params.method === "queue");
        cy.wrap(null, { timeout: 10000 }).should(() => expect(asked()).to.have.length(1)).then(() => {
            expect(asked()[0].params).to.include({ cly_ws: 1 }).and.not.have.any.keys("la", "resolution");
        });
    });
});
