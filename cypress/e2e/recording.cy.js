/* eslint-disable require-jsdoc */
var hp = require("../support/helper.js");
var Utils = require("../../modules/Utils.js");

// The Session Replay recording module (modules/recording) on a page with the SDK
// (fixtures/recording.html). Uploads go to the server's chunk endpoint, which the tests
// answer with cy.intercept and read as the server would: the text fields of the form, and
// the `meta` in one of them. What the SDK queues (the tab's `rsid`, the [CLY]_recording_start
// event) is read from its request queue, as test_mode keeps it there.

var CHUNKS = "**/i/session-replays/chunk";

/**
 * Server settings with recording turned on and the texts of the page shown
 * @param {Object} [c] - the other settings; its own "rec" and "rec_mask" decide when it has them, undefined for a server that does not send one
 * @returns {Object} the settings
 */
function turnedOn(c) {
    return Object.assign({ rec: true, rec_mask: "inputs" }, c);
}

/** The settings of a server that sends none of its own: the options of the page decide */
var NO_SETTINGS = { c: { rec: undefined, rec_mask: undefined } };

/**
 * Keeps the warnings of the recorder on every page of the test, which need the "debug" option
 * @returns {Array} the warnings, filled as they come
 */
function watchWarnings() {
    var warnings = [];
    cy.on("window:before:load", (win) => {
        win.console.warn = (line) => {
            if (String(line).includes("[recording]")) {
                warnings.push(line);
            }
        };
    });
    return warnings;
}

/**
 * Opens the fixture page, on a server that has recording turned on
 * @param {Array} uploads - from acceptUploads: emptied once this page's module is there, so it holds this page's uploads
 * @param {Object} conf - merged into the init config
 * @param {boolean} consent - give the session-replay consent right after init
 */
function openPage(uploads, conf, consent) {
    conf = Object.assign({}, conf, { behavior_settings: { c: turnedOn(conf.behavior_settings && conf.behavior_settings.c) } });
    hp.haltAndClearStorage(() => {
        visitPage("recording.html?c=" + encodeURIComponent(JSON.stringify(conf)) + (consent ? "&consent=1" : ""));
    });
    // the module attaches once the SDK is initialized
    cy.window().its("Countly.recording.version").should("equal", "0.1.0").then(() => {
        // what the previous test's page sent as it closed (keepalive uploads on pagehide) is not this test's
        uploads.length = 0;
        uploads.openedAt = Date.now();
    });
}

/**
 * An upload as the server sees it: the text fields in their order, the recording's meta, and what follows the fields
 * @param {Object} req - the request, with its body
 * @returns {Object} {fields, meta, file: the head of the file's part}
 */
function readUpload(req) {
    var body = typeof req.body === "string" ? req.body : new TextDecoder().decode(req.body);
    var fields = {};
    var end = 0;
    // (a text field has no line but its name before the value)
    body.replace(/Content-Disposition: form-data; name="([^"]+)"\r\n\r\n([\s\S]*?)\r\n--/g, (part, name, value, at) => {
        fields[name] = value;
        end = at + part.length;
    });
    return {
        fields: fields,
        meta: fields.meta ? JSON.parse(fields.meta) : null,
        file: body.slice(body.indexOf("\r\n", end) + 2, body.indexOf("\r\n\r\n", end))
    };
}

/**
 * Answers every chunk upload with success and keeps what was sent
 * @returns {Array} the uploads, filled as they arrive
 */
function acceptUploads() {
    var uploads = [];
    cy.intercept("POST", CHUNKS, (req) => {
        var upload = readUpload(req);
        // (an upload of the previous test's page can arrive while this one runs)
        if (!uploads.openedAt || Number(upload.fields.timestamp) >= uploads.openedAt) {
            uploads.push(upload);
        }
        req.reply({ statusCode: 200, body: { result: "Success" } });
    });
    return uploads;
}

/**
 * Waits for a recording's last chunk, and gives all of its chunks in order
 * @param {Array} uploads - from acceptUploads
 * @param {Function} rid - gives the recording id once known
 * @returns {Cypress.Chainable<Array>} the recording's uploads
 */
function recordingUploads(uploads, rid) {
    return cy.wrap(null, { timeout: 15000 }).should(() => {
        expect(uploads.some((u) => u.fields.rid === rid() && u.fields.final === "1"), "the recording's final chunk").to.equal(true);
    }).then(() => uploads.filter((u) => u.fields.rid === rid()).sort((a, b) => Number(a.fields.seq) - Number(b.fields.seq)));
}

/**
 * The checks every recording's chunks pass: one stream, seq from 0 without gaps, the last one final, each with its bytes
 * @param {Array} chunks - a recording's uploads, in seq order
 * @param {string} stream - the tab's recording stream
 */
function checkChunks(chunks, stream) {
    expect(chunks.length).to.be.above(0);
    chunks.forEach((chunk, i) => {
        expect(chunk.fields.seq).to.equal(String(i));
        expect(chunk.fields.final).to.equal(i === chunks.length - 1 ? "1" : "0");
        expect(chunk.fields.stream).to.equal(stream);
        expect(chunk.fields.app_key).to.equal(hp.appKey);
        expect(chunk.fields.device_id).to.equal("recording-tester");
        expect(Number(chunk.fields.ct1)).to.be.at.least(Number(chunk.fields.ct0));
        expect(chunk.file).to.equal("Content-Disposition: form-data; name=\"chunk\"; filename=\"chunk.gz\"\r\nContent-Type: application/gzip");
        expect(chunk.meta.format).to.equal("cly-wire/1");
        expect(chunk.meta.recorder.name).to.equal("countly-wire");
        expect(chunk.meta.platform).to.equal("web");
        expect(chunk.meta.screen.w).to.be.above(0);
    });
    // the chunks follow each other
    for (var i = 1; i < chunks.length; i++) {
        expect(Number(chunks[i].fields.ct0)).to.be.at.least(Number(chunks[i - 1].fields.ct0));
    }
}

/**
 * The events the SDK queued for sending, from every request in its queue
 * @returns {Cypress.Chainable<Array>} [{event, rsid, device_id}]
 */
function queuedEvents() {
    return cy.fetch_local_request_queue().then((rq) => {
        var out = [];
        rq.filter((r) => r.events).forEach((r) => {
            JSON.parse(r.events).forEach((event) => {
                out.push({ event: event, rsid: r.rsid, device_id: r.device_id });
            });
        });
        return out;
    });
}

/**
 * Opens the page that loads the module before init and tracks its view right after init
 * (fixtures/recording_before_init.html), from a clean storage
 * @param {Object} conf - merged into the init config
 * @param {Object} opts - {consent: give the session-replay consent, late: keep the server's settings back, which turn recording on otherwise}
 */
function openBeforeInit(conf, opts) {
    conf = opts.late ? conf : Object.assign({ behavior_settings: { c: turnedOn() } }, conf);
    var query = "?c=" + encodeURIComponent(JSON.stringify(conf || {})) + (opts.consent ? "&consent=1" : "");
    if (opts.late) {
        // the server's settings have not arrived when the page's first requests are made; the test delivers them later
        cy.intercept("**/o/sdk*", { delay: 60000, body: { v: 2, t: 1, c: {} } });
    }
    hp.haltAndClearStorage(() => {
        cy.visit("./cypress/fixtures/recording_before_init.html" + query);
    });
    cy.window().its("Countly.recording.version").should("equal", "0.1.0");
}

/**
 * Delivers server settings to the page as a later answer would arrive (through the stored config), with recording turned on
 * @param {Object} c - the other settings; its own "rec" decides when it has one
 * @param {number} [t] - when the server gave them, now when it is left out
 */
function deliverServerSettings(c, t) {
    cy.window().then((win) => {
        var key = hp.appKey + "/cly_config";
        var value = JSON.stringify({ v: 2, t: t || Date.now(), c: turnedOn(c) });
        win.localStorage.setItem(key, value);
        win.dispatchEvent(new win.StorageEvent("storage", { key: key, newValue: value }));
    });
}

/**
 * Tells the page of a change of the device ID, as the tab of the site that makes it tells the others
 * @param {Window} win - the page
 * @param {Object} change - {id, t, m}: the device ID, its type, and whether it is a merge, which an older SDK does not say
 */
function changeInOtherTab(win, change) {
    win.dispatchEvent(new win.StorageEvent("storage", { key: hp.appKey + "/cly_handover", newValue: JSON.stringify(Object.assign({ at: Date.now() }, change)) }));
}

/** @returns {Cypress.Chainable<Array>} the IDs of the recordings that wait in the browser to be sent, one for each part of them */
function waitingRecordings() {
    return cy.window().then((win) => new Cypress.Promise((resolve, reject) => {
        var req = win.indexedDB.open("countly_recordings");
        req.onerror = reject;
        req.onsuccess = () => {
            var all = req.result.transaction("outbox").objectStore("outbox").getAll();
            all.onerror = reject;
            all.onsuccess = () => {
                req.result.close();
                resolve(all.result.map((job) => job.rid));
            };
        };
    }));
}

/**
 * Clicks an element of the page as a visitor does with the pointer
 * @param {Window} win - the page
 * @param {Element} el - the element
 * @param {number} [times] - clicks in a row, one when absent
 */
function clickOn(win, el, times) {
    var box = el.getBoundingClientRect();
    for (var i = 1; i <= (times || 1); i++) {
        el.dispatchEvent(new win.MouseEvent("click", { bubbles: true, composed: true, cancelable: true, view: win, detail: i, clientX: box.left + 5, clientY: box.top + 5 }));
    }
}

/**
 * Clicks as a visitor does: the browser itself makes the events, so they are trusted, unlike those of clickOn
 * @param {string|Function} from - where the button goes down: a selector, or (document) that gives the element
 * @param {string|Function} [to] - where it comes up, the same element when absent
 * @returns {Cypress.Chainable} a chain that goes on once the page got the click
 */
function visitorClick(from, to) {
    var find = (win, what) => typeof what === "string" ? win.document.querySelector(what) : what(win.document);
    if (Cypress.isBrowser("firefox")) {
        return cy.window({ log: false }).then((win) => clickAsVisitor(win, find(win, from), find(win, to || from)));
    }
    var send = (win, type, el) => {
        var box = el.getBoundingClientRect();
        // the page is shown in a frame of the window, scaled
        var frame = window.top.document.querySelector("iframe.aut-iframe").getBoundingClientRect();
        var scale = frame.width / win.innerWidth;
        var point = { x: frame.left + (box.left + box.width / 2) * scale, y: frame.top + (box.top + box.height / 2) * scale };
        return Cypress.automation("remote:debugger:protocol", { command: "Input.dispatchMouseEvent", params: Object.assign({ type: type, button: "left", clickCount: 1 }, point) });
    };
    return cy.window({ log: false }).then((win) => send(win, "mousePressed", find(win, from)).then(() => send(win, "mouseReleased", find(win, to || from))));
}

/**
 * The same in Firefox, which Cypress can not make click: the test sends what the browser would, and trustVisitorClicks makes
 * the page take it for the browser's own
 * @param {Window} win - the page
 * @param {Element} from - where the button goes down
 * @param {Element} to - where it comes up
 */
function clickAsVisitor(win, from, to) {
    // what is under the pointer in the middle of an element, also inside a web component
    var under = (el) => {
        var box = el.getBoundingClientRect();
        var at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
        var found = win.document.elementFromPoint(at.clientX, at.clientY);
        while (found.shadowRoot && found.shadowRoot.elementFromPoint(at.clientX, at.clientY) !== found) {
            found = found.shadowRoot.elementFromPoint(at.clientX, at.clientY);
        }
        return { el: found, at: at };
    };
    var send = (Type, type, el, at) => el.dispatchEvent(new Type(type, Object.assign({ bubbles: true, composed: true, cancelable: true, view: win, detail: 1 }, at)));
    var down = under(from);
    var up = under(to);
    // (a page that cancels the press gets no mouse events, only the click)
    if (send(win.PointerEvent, "pointerdown", down.el, down.at)) {
        send(win.MouseEvent, "mousedown", down.el, down.at);
        send(win.MouseEvent, "mouseup", up.el, up.at);
    }
    var both = down.el;
    while (!both.contains(up.el)) {
        both = both.parentElement;
    }
    win.isVisitorClick = true;
    send(win.MouseEvent, "click", both, up.at);
    win.isVisitorClick = false;
}

/**
 * Gives the page's listeners the clicks of clickAsVisitor as trusted ones, which no script can make
 * @param {Window} win - the page, before it loads
 */
function trustVisitorClicks(win) {
    var targets = win.EventTarget.prototype;
    var add = targets.addEventListener;
    var wrapped = new WeakMap();
    var trusted = new WeakMap();
    var trust = (event) => {
        var get = (target, name) => name === "isTrusted" || (typeof target[name] === "function" ? target[name].bind(target) : target[name]);
        trusted.set(event, trusted.get(event) || new Proxy(event, { get: get }));
        return trusted.get(event);
    };
    targets.addEventListener = function(type, listener, options) {
        if (type !== "click" || typeof listener !== "function") {
            return add.call(this, type, listener, options);
        }
        if (!wrapped.has(listener)) {
            wrapped.set(listener, function(event) {
                return listener.call(this, win.isVisitorClick ? trust(event) : event);
            });
        }
        return add.call(this, type, wrapped.get(listener), options);
    };
}

/**
 * Opens a page of the tests
 * @param {string} address - the fixture and its query
 * @returns {Cypress.Chainable} as cy.visit
 */
function visitPage(address) {
    return cy.visit("./cypress/fixtures/" + address, Cypress.isBrowser("firefox") ? { onBeforeLoad: trustVisitorClicks } : {});
}

/**
 * The [CLY]_action events of these types that only the recorder found, once the SDK turned them into requests
 * @param {Array} types - the types
 * @returns {Cypress.Chainable<Array>} [{event, rsid, device_id}], in the order recorded
 */
function foundActions(types) {
    cy.wait(1000);
    return queuedEvents().then((events) => events.filter((e) => e.event.key === "[CLY]_action" && e.event.segmentation.source === "session-replay" && types.includes(e.event.segmentation.type)));
}

/** @returns {Cypress.Chainable<Array>} the plain clicks among them */
function recordedClicks() {
    return foundActions(["click"]);
}

/** @returns {Cypress.Chainable<Array>} the changed fields and sent forms among them */
function recordedInputs() {
    return foundActions(["input", "submit"]);
}

/**
 * Changes a field as a visitor does and leaves it: the browser itself makes the keys, and with them the "change" of the field
 * @param {string} selector - the field
 * @param {Array} keys - what is pressed in it
 */
function pressAndLeave(selector, keys) {
    cy.get(selector).focus();
    keys.concat(Cypress.Keyboard.Keys.TAB).forEach((key) => cy.press(key));
}

/**
 * The [CLY]_action events the SDK queued, once it turned them into requests
 * @returns {Cypress.Chainable<Array>} events, in the order recorded
 */
function queuedActions() {
    cy.wait(1000);
    return queuedEvents().then((events) => events.map((e) => e.event).filter((event) => event.key === "[CLY]_action"));
}

/**
 * Reads what the page's uploads hold: their settings, and their chunks unpacked
 * @returns {Object} watch() from the current page on, addText(text) to the page, read(), expectAllStrict()
 */
function readChunkContents() {
    var parts = [];
    cy.intercept("POST", CHUNKS, { statusCode: 200, body: { result: "Success" } });
    /** @returns {Cypress.Chainable<Object>} {masks: the masking level each upload names, chunks: each chunk as text}, once there is an upload */
    var read = () => cy.wrap(null, { timeout: 15000 }).should(() => {
        expect(parts.some((p) => p.name === "meta" && JSON.parse(p.value).settings)).to.equal(true);
        expect(parts.some((p) => p.name === "chunk")).to.equal(true);
    }).then(async() => {
        var unpack = async(blob) => new Response(new Blob([await blob.arrayBuffer()]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
        return {
            masks: parts.filter((p) => p.name === "meta").map((p) => JSON.parse(p.value).settings.values.rec_mask),
            chunks: await Promise.all(parts.filter((p) => p.name === "chunk").map((p) => unpack(p.value)))
        };
    });
    return {
        read: read,
        watch: () => cy.window().then((win) => {
            var append = win.FormData.prototype.append;
            win.FormData.prototype.append = function(name, value) {
                parts.push({ name: name, value: value });
                return append.apply(this, arguments);
            };
        }),
        addText: (text) => cy.window().then((win) => {
            var p = win.document.createElement("p");
            p.textContent = text;
            win.document.body.appendChild(p);
        }),
        expectAllStrict: () => {
            read();
            cy.wait(2000);
            read().then(({ masks, chunks }) => {
                masks.forEach((mask) => expect(mask).to.equal("strict"));
                chunks.forEach((text) => {
                    expect(text).to.include("cly-wire/1");
                    ["SHOWNBEFORE", "SHOWNAFTER", "Recording fixture", "Pay now"].forEach((shown) => {
                        expect(text.includes(shown), shown).to.equal(false);
                    });
                });
            });
        }
    };
}

/**
 * The page's view from the request queue, once the SDK turned it into a request
 * @param {string} name - the view's name
 * @returns {Cypress.Chainable<Object>} {event, rsid}
 */
function queuedView(name) {
    cy.wait(1500);
    return queuedEvents().then((events) => {
        var view = events.find((e) => e.event.key === "[CLY]_view" && e.event.segmentation && e.event.segmentation.name === name);
        expect(view, "the view " + name).to.exist;
        return view;
    });
}

describe("Session Replay recording", () => {
    beforeEach(() => {
        // the crash test's error is for the SDK to report, not a failure of the test
        cy.on("uncaught:exception", () => false);
    });

    it("while no consent is required, records without a consent call and sends no consent request", () => {
        openPage([], { recording: { keyframe_interval: 2 } }, false);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            win.Countly.add_consent("session-replay");
            win.Countly.remove_consent("session-replay");
        });
        // consent changes are sent a second after the last one
        cy.wait(1500);
        cy.fetch_local_request_queue().then((rq) => {
            expect(rq.filter((r) => r.consent)).to.have.length(0);
        });
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
    });

    it("while consent is required, records nothing and stamps no stream without the session-replay consent", () => {
        var uploads = acceptUploads();
        openPage(uploads, { require_consent: true, recording: { keyframe_interval: 2, after: 1 } }, false);
        cy.window().then((win) => {
            win.Countly.add_consent("events");
            expect(win.Countly.recording.status().buffering).to.equal(false);
            expect(win.Countly.recording.send({ reason: "tests", after: 1 })).to.equal(null);
            win.Countly.add_event({ key: "without_consent" });
        });
        cy.wait(3000).then(() => {
            expect(uploads).to.have.length(0);
        });
        queuedEvents().then((events) => {
            var sent = events.find((e) => e.event.key === "without_consent");
            expect(sent, "the event").to.exist;
            expect(sent.rsid).to.equal(undefined);
            expect(events.some((e) => e.event.key === "[CLY]_recording_start")).to.equal(false);
        });
        cy.window().then((win) => {
            win.Countly.add_consent("session-replay");
            expect(win.Countly.recording.status().buffering).to.equal(true);
        });
    });

    it("in the temporary consent mode, records nothing before the visitor decides", () => {
        openPage([], { require_consent: true, enable_temp_consent_mode: true, recording: { keyframe_interval: 2 } }, false);
        cy.window().then((win) => {
            expect(win.Countly.recording.status().buffering).to.equal(false);
            expect(win.sessionStorage.getItem("cly_rsid")).to.equal(null);
            win.Countly.add_all_consents();
            expect(win.Countly.recording.status().buffering).to.equal(true);
        });
    });

    it("ends what records when the server starts to require consent", () => {
        openPage([], { recording: { keyframe_interval: 2 } }, false);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        deliverServerSettings({ cr: true });
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", false);
    });

    it("records nothing until the server or the page turns it on, and the server decides when both say something", () => {
        [
            { own: undefined, server: undefined, records: false }, { own: false, server: undefined, records: false }, { own: true, server: undefined, records: true },
            { own: undefined, server: true, records: true }, { own: false, server: true, records: true }, { own: true, server: false, records: false }
        ].forEach(({ own, server, records }) => {
            openPage([], { recording: { enabled: own }, behavior_settings: { c: { rec: server } } }, true);
            cy.wait(500);
            cy.window().then((win) => {
                var isOn = win.Countly.recording.status().buffering && win.Countly.recording.send({ reason: "tests", after: 1 }) !== null;
                expect(isOn, "option " + own + ", server " + server).to.equal(records);
            });
        });
    });

    it("begins by the page's own options, and ends when the settings of the server come and turn it off", () => {
        openBeforeInit({ recording: { enabled: true, keyframe_interval: 2 } }, { consent: true, late: true });
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        queuedView("landing").then((view) => {
            expect(view.rsid).to.match(/^s[0-9a-f]{24}$/);
        });
        deliverServerSettings({ rec: undefined });
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        deliverServerSettings({ rec: false });
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", false);
    });

    it("ends on an open page when the server turns it off: what records is sent, and later requests carry no stream", () => {
        var uploads = acceptUploads();
        var rid = null;
        openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            rid = win.Countly.recording.send({ reason: "tests", after: 60 });
        });
        deliverServerSettings({ rec: false });
        cy.window().then((win) => {
            var status = win.Countly.recording.status();
            expect(status.buffering).to.equal(false);
            expect(status.bufferedMs).to.equal(0);
            win.Countly.add_event({ key: "after_the_end" });
        });
        recordingUploads(uploads, () => rid).then((chunks) => {
            expect(chunks.length).to.be.above(0);
        });
        cy.wait(1500);
        queuedEvents().then((events) => {
            expect(events.find((e) => e.event.key === "after_the_end").rsid).to.equal(undefined);
        });
    });

    it("with the consent, stamps the tab's stream on its requests, and send() uploads the seconds before it and after", () => {
        var uploads = acceptUploads();
        var rid = null;
        var stream = null;
        openPage(uploads, { recording: { keyframe_interval: 2, after: 1 } }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            stream = win.sessionStorage.getItem("cly_rsid");
            expect(stream).to.match(/^s[0-9a-f]{24}$/);
            win.Countly.add_event({ key: "with_consent" });
        });
        // a sealed chunk in the buffer: the recording starts before send()
        cy.wait(2500);
        cy.window().then((win) => {
            rid = win.Countly.recording.send({ reason: "tests", after: 1 });
            expect(rid).to.match(/^r[0-9a-f]{24}$/);
        });
        recordingUploads(uploads, () => rid).then((chunks) => {
            checkChunks(chunks, stream);
            var meta = chunks[0].meta;
            expect(meta.kind).to.equal("triggered");
            expect(meta.trigger.type).to.equal("api");
            expect(meta.trigger.key).to.equal("tests");
            expect(meta.t0).to.equal(Number(chunks[0].fields.ct0));
            // the buffer: it starts before the trigger
            expect(meta.trigger.ts - meta.t0).to.be.above(1000);
            expect(meta.study).to.equal(undefined);
        });
        queuedEvents().then((events) => {
            expect(events.find((e) => e.event.key === "with_consent").rsid).to.equal(stream);
            var start = events.find((e) => e.event.key === "[CLY]_recording_start");
            expect(start, "the recording's start event").to.exist;
            expect(start.event.segmentation).to.include({ rid: rid, kind: "triggered", trigger: "api", trigger_key: "tests", fmt: "cly-wire/1" });
            expect(start.rsid).to.equal(stream);
        });
    });

    [
        { merge: true, name: "goes under the new ID once the server merges the visitor into it" },
        { merge: false, name: "stays the visitor's when another user signs in without a merge" }
    ].forEach(({ merge, name }) => {
        it("a recording that waits to be sent " + name, () => {
            var up = false;
            var visitor = null;
            var users = [];
            cy.intercept("POST", CHUNKS, (req) => {
                if (up) {
                    var fields = readUpload(req).fields;
                    users.push(fields.device_id + ", type " + fields.t);
                }
                req.reply(up ? { statusCode: 200, body: { result: "Success" } } : { statusCode: 409, body: { result: "User not known yet", retry_after: 4 } });
            });
            // (an ID that the SDK made, which is of another type than that of the sign-in)
            openPage([], { recording: { keyframe_interval: 2, after: 1 }, device_id: null }, true);
            cy.wait(2500);
            cy.window().then((win) => {
                visitor = win.Countly.get_device_id();
                win.Countly.recording.send({ after: 1 });
            });
            cy.wait(2000);
            cy.window().then((win) => {
                expect(win.Countly.recording.status().pendingUploads, "chunks waiting").to.be.above(0);
                win.Countly.change_id("signed-in", merge);
                expect(JSON.parse(win.localStorage.getItem(hp.appKey + "/cly_handover")), "what the other tabs are told").to.include({ id: "signed-in", m: merge });
                up = true;
            });
            cy.wrap(null, { timeout: 15000 }).should(() => {
                expect(users.length, "chunks sent").to.be.above(0);
            }).then(() => {
                expect([...new Set(users)]).to.deep.equal([merge ? "signed-in, type 0" : visitor + ", type 1"]);
            });
        });
    });

    it("a guest who signs in with a merge and out without one is recorded as the guest again", () => {
        var uploads = acceptUploads();
        var guest = null;
        var rid = null;
        openPage(uploads, { recording: { keyframe_interval: 2 }, device_id: null }, false);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            guest = win.Countly.get_device_id();
            win.Countly.change_id("signed-in", true);
            win.Countly.change_id(guest, false);
            rid = win.Countly.recording.send({ after: 1 });
        });
        recordingUploads(uploads, () => rid).then((chunks) => {
            chunks.forEach((chunk) => expect(chunk.fields.device_id).to.equal(guest));
        });
    });

    it("a merge in another tab goes on with what records: all of it is sent under the new ID, on the same stream", () => {
        var uploads = acceptUploads();
        var stream = null;
        var rid = null;
        openPage(uploads, { recording: { keyframe_interval: 2 }, device_id: null }, false);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            stream = win.sessionStorage.getItem("cly_rsid");
            rid = win.Countly.recording.send({ after: 3 });
            changeInOtherTab(win, { id: "signed-in", t: 0, m: true });
            expect(win.sessionStorage.getItem("cly_rsid")).to.equal(stream);
        });
        recordingUploads(uploads, () => rid).then((chunks) => {
            expect(Number(chunks[chunks.length - 1].fields.ct1) - chunks[0].meta.trigger.ts, "how long it went on").to.be.above(2500);
            chunks.forEach((chunk) => expect(chunk.fields).to.include({ device_id: "signed-in", t: "0", stream: stream }));
        });
    });

    [
        { name: "a change of user", change: (win) => win.Countly.change_id("next", false), beginsSession: true },
        { name: "a change of user without a merge in another tab", change: (win) => changeInOtherTab(win, { id: "next", t: 0, m: false }) },
        { name: "a change of user in another tab with an older SDK, which does not say whether it is a merge,", change: (win) => changeInOtherTab(win, { id: "next", t: 0 }) },
        {
            name: "a change of user with offline mode in between",
            change: (win) => {
                win.Countly.enable_offline_mode();
                win.Countly.disable_offline_mode("next");
            }
        }
    ].forEach(({ name, change, beginsSession }) => {
        it(name + " ends what records: it is sent as the user before, and the next one records on a stream of its own", () => {
            var uploads = acceptUploads();
            // (an ID that the SDK made, which is of another type than that of the sign-in)
            var before = { t: "1" };
            var next = { device_id: "next", t: "0" };
            openPage(uploads, { recording: { keyframe_interval: 2 }, device_id: null, manual_session_control: false }, false);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                before.device_id = win.Countly.get_device_id();
                before.stream = win.sessionStorage.getItem("cly_rsid");
                before.rid = win.Countly.recording.send({ after: 60 });
                change(win);
                next.stream = win.sessionStorage.getItem("cly_rsid");
                next.rid = win.Countly.recording.send({ after: 1 });
                expect(next.stream).to.match(/^s[0-9a-f]{24}$/).and.not.equal(before.stream);
            });
            [before, next].forEach((user) => {
                recordingUploads(uploads, () => user.rid).then((chunks) => {
                    chunks.forEach((chunk) => expect(chunk.fields).to.include(user));
                });
            });
            cy.fetch_local_request_queue().then((rq) => {
                var requests = rq.filter((r) => r.device_id === "next");
                expect(requests.some((r) => r.begin_session), "a session of the next user").to.equal(!!beginsSession);
                expect([...new Set(requests.map((r) => r.rsid))], "the streams the next user's requests name").to.deep.equal([next.stream]);
            });
        });
    });

    it("a change of the app key ends what records: it waits for a page of that app, and the next one records on a stream of its own", () => {
        var uploads = acceptUploads();
        var before = { app_key: hp.appKey };
        var next = { app_key: "ANOTHER_APP_KEY" };
        openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            before.stream = win.sessionStorage.getItem("cly_rsid");
            before.rid = win.Countly.recording.send({ after: 60 });
            win.Countly.change_app_key(next.app_key);
            next.stream = win.sessionStorage.getItem("cly_rsid");
            next.rid = win.Countly.recording.send({ after: 1 });
            expect(next.stream).to.match(/^s[0-9a-f]{24}$/).and.not.equal(before.stream);
        });
        recordingUploads(uploads, () => next.rid).then((chunks) => {
            expect(uploads.length, "nothing else is sent").to.equal(chunks.length);
            chunks.forEach((chunk) => expect(chunk.fields).to.include(next));
        });
        cy.window().then((win) => win.Countly.change_app_key(before.app_key));
        recordingUploads(uploads, () => before.rid).then((chunks) => {
            chunks.forEach((chunk) => expect(chunk.fields).to.include(before));
        });
    });

    it("what is recorded in offline mode waits for the ID that ends it, and goes under it also when another user comes right after", () => {
        var uploads = acceptUploads();
        var rid = null;
        openPage(uploads, { recording: { keyframe_interval: 2 }, device_id: null, offline_mode: true }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            rid = win.Countly.recording.send({ after: 1 });
        });
        cy.window().its("Countly.recording").invoke("status").its("pendingUploads").should("be.above", 0);
        cy.window().then((win) => {
            expect(uploads).to.have.length(0);
            win.Countly.disable_offline_mode("signed-in");
            win.Countly.change_id("next", false);
        });
        recordingUploads(uploads, () => rid).then((chunks) => {
            chunks.forEach((chunk) => expect(chunk.fields).to.include({ device_id: "signed-in", t: "0" }));
        });
    });

    it("signs its uploads with the salt, also those a closing page sends, and adds no checksum without one", () => {
        var sent = [];
        // not answered yet: the chunk goes again as the page closes
        cy.intercept("POST", CHUNKS, (req) => {
            // (what the page before sent as it closed can arrive while this one is tested)
            var fields = readUpload(req).fields;
            if (Number(fields.timestamp) >= sent.openedAt) {
                sent.push(fields);
            }
            req.reply({ delay: 2000, statusCode: 200, body: { result: "Success" } });
        });
        var sendWithConf = (conf) => {
            openPage(sent, Object.assign({ recording: { keyframe_interval: 2, after: 1 } }, conf), true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.wait(2500);
            cy.window().then((win) => {
                win.Countly.recording.send({ after: 1 });
            });
            cy.wrap(sent, { timeout: 15000 }).should("have.length", 1);
            cy.window().then((win) => {
                win.dispatchEvent(new win.Event("pagehide"));
            });
            cy.wrap(sent).should("have.length.above", 1);
        };

        sendWithConf({ salt: "secret", device_id: "o'neil & s\u00f6n" });
        cy.then(() => {
            expect(new Set(sent.map((fields) => fields.timestamp)).size, "each time it is sent has its own time").to.equal(sent.length);
            sent.slice().forEach((fields) => {
                expect(fields.device_id).to.equal("o'neil & s\u00f6n");
                var signed = Object.keys(fields).filter((name) => name !== "checksum256").map((name) => name + "=" + fields[name]).join("&");
                cy.wrap(null).then(() => Utils.calculateChecksum(signed, "secret")).should("equal", fields.checksum256);
            });
        });

        sendWithConf({});
        cy.then(() => sent.forEach((fields) => expect(fields).to.not.have.property("checksum256")));
    });

    describe("on a real server", () => {
        const SERVER = "http://localhost:9000";
        beforeEach(() => cy.task("startServer"));
        afterEach(() => cy.task("stopServer"));

        /**
         * Waits until the server has the last part of a recording
         * @param {string} rid - the recording
         * @param {number} tries - how often to look, twice a second
         * @returns {Cypress.Chainable<Array>} the requests with its parts, as they arrived
         */
        function requestsOf(rid, tries) {
            return cy.task("getRequests").then((requests) => {
                var mine = requests.filter((request) => request.url.indexOf("session-replays") !== -1 && readUpload(request).fields.rid === rid);
                if (!tries || mine.some((request) => readUpload(request).fields.final === "1")) {
                    return cy.wrap(mine);
                }
                cy.wait(500);
                return requestsOf(rid, tries - 1);
            });
        }

        [undefined, "secret"].forEach((salt) => {
            it("an upload is a request of the SDK, a form with nothing in its address" + (salt ? ", signed over the fields as they arrive" : ""), () => {
                var stream = null;
                var openedAt = Date.now();
                // (a browser sends the line break as CRLF)
                openPage([], { url: SERVER, salt: salt, device_id: "two\nlines", app_version: "3.1", recording: { keyframe_interval: 2 } }, true);
                cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
                cy.window().then((win) => {
                    stream = win.sessionStorage.getItem("cly_rsid");
                    return requestsOf(win.Countly.recording.send({ after: 1 }), 30);
                }).then((parts) => {
                    expect(parts.length).to.be.above(0);
                    parts.forEach((request, i) => {
                        expect(request.method + " " + request.url).to.equal("POST /i/session-replays/chunk");
                        expect(request.headers["content-type"]).to.match(/^multipart\/form-data; ?boundary=/);
                        var { fields, meta, file } = readUpload(request);
                        expect(Object.keys(fields)).to.deep.equal([
                            "app_key", "device_id", "sdk_name", "sdk_version", "t", "av", "timestamp", "hour", "dow", "tz", "rr",
                            "rid", "stream", "seq", "final", "ct0", "ct1", "meta"
                        ].concat(salt ? ["checksum256"] : []));
                        expect(file).to.equal("Content-Disposition: form-data; name=\"chunk\"; filename=\"chunk.gz\"\r\nContent-Type: application/gzip");
                        expect(fields).to.include({
                            app_key: hp.appKey, device_id: "two\r\nlines", tz: String(-new Date().getTimezoneOffset()), sdk_name: meta.sdk.name, sdk_version: meta.sdk.version,
                            av: "3.1", t: "0", stream: stream, seq: String(i), final: i === parts.length - 1 ? "1" : "0"
                        });
                        expect(Number(fields.timestamp)).to.be.within(openedAt, Date.now());
                        expect(Number(fields.ct1)).to.be.within(Number(fields.ct0), Number(fields.timestamp));
                        expect(meta.kind).to.equal("triggered");
                        if (salt) {
                            var signed = Object.keys(fields).slice(0, -1).map((name) => name + "=" + fields[name]).join("&");
                            cy.wrap(null).then(() => Utils.calculateChecksum(signed, salt)).should("equal", fields.checksum256);
                        }
                    });
                });
            });
        });
    });

    it("sends its uploads with the site's headers", () => {
        var tokens = [];
        cy.intercept("POST", CHUNKS, (req) => {
            tokens.push(req.headers["x-token"]);
            req.reply({ statusCode: 200, body: { result: "Success" } });
        });
        openPage([], { headers: { "x-token": "abc" }, recording: { keyframe_interval: 2 } }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            win.Countly.recording.send({ after: 1 });
        });
        cy.wrap(tokens, { timeout: 15000 }).should((got) => {
            expect(got).to.include("abc");
        });
    });

    it("an uncaught error starts a crash recording with the seconds before it", () => {
        var uploads = acceptUploads();
        var stream = null;
        openPage(uploads, { recording: { keyframe_interval: 2, after: 1 } }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.wait(2500);
        cy.window().then((win) => {
            stream = win.sessionStorage.getItem("cly_rsid");
            win.eval("setTimeout(function () { throw new Error('recording test crash'); }, 0);");
        });
        cy.window().its("Countly.recording").invoke("status").its("lastRid").should("match", /^r[0-9a-f]{24}$/);
        cy.window().then((win) => {
            var rid = win.Countly.recording.status().lastRid;
            recordingUploads(uploads, () => rid).then((chunks) => {
                checkChunks(chunks, stream);
                expect(chunks[0].meta.trigger).to.include({ type: "crash", key: "fatal" });
                expect(chunks[0].meta.trigger.ts - chunks[0].meta.t0).to.be.above(1000);
            });
        });
        // the crash itself carries the stream, so the dashboard finds its recording
        cy.fetch_local_request_queue().then((rq) => {
            var crash = rq.find((r) => r.crash && JSON.parse(r.crash)._error.indexOf("recording test crash") !== -1);
            expect(crash, "the crash request").to.exist;
            expect(crash.rsid).to.equal(stream);
        });
    });

    it("errors thrown in a loop make one recording while it is open, and leave the rest of the day's recordings", () => {
        var uploads = acceptUploads();
        openPage(uploads, { recording: { keyframe_interval: 2, after: 2 } }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        var throwErrors = "for (var i = 0; i < 12; i++) { setTimeout(function () { throw new Error('looping error'); }, i * 20); }";
        var crashStarts = (count) => queuedEvents().then((events) => {
            var starts = events.filter((e) => e.event.key === "[CLY]_recording_start" && e.event.segmentation.trigger === "crash");
            expect(starts).to.have.length(count);
        });
        cy.window().then((win) => win.eval(throwErrors));
        cy.wait(1200);
        crashStarts(1);
        cy.window().then((win) => {
            expect(win.Countly.recording.send({ reason: "tests", after: 1 }), "a recording asked for").to.match(/^r[0-9a-f]{24}$/);
        });
        // the first one has ended: a new error is recorded again
        cy.wait(2500);
        cy.window().then((win) => win.eval(throwErrors));
        cy.wait(1200);
        crashStarts(2);
    });

    it("an event trigger the server set starts a recording for that event when its segments match, and not for others", () => {
        var uploads = acceptUploads();
        var trigger = { key: "checkout_failed", sg: { amount: { $gt: 100 } } };
        openPage(uploads, { recording: { keyframe_interval: 2, after: 1 }, behavior_settings: { c: { rec_te: [trigger] } } }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            win.Countly.add_event({ key: "another_event" });
            win.Countly.add_event({ key: "checkout_failed", segmentation: { amount: 50 } });
        });
        cy.wait(2500).then(() => {
            expect(uploads, "no recording for the events that do not match").to.have.length(0);
        });
        cy.window().then((win) => {
            expect(win.Countly.recording.status().lastRid).to.equal(null);
            win.Countly.add_event({ key: "checkout_failed", segmentation: { amount: 150 } });
            var rid = win.Countly.recording.status().lastRid;
            expect(rid).to.match(/^r[0-9a-f]{24}$/);
            recordingUploads(uploads, () => rid).then((chunks) => {
                expect(chunks[0].meta.trigger).to.include({ type: "event", key: "checkout_failed" });
                expect(uploads.every((u) => u.fields.rid === rid), "the only recording").to.equal(true);
            });
        });
    });

    describe("says with which settings a recording was made", () => {
        // every setting that the dashboard has: as options of the page, and as the server sends them
        const DEFAULTS = {
            rec: true, rec_mask: "sensitive", rec_part: "start", rec_scr: [], rec_sr: 100, rec_w: 40, rec_a: 10, rec_md: 300, rec_mb: 2000000, rec_pd: 10,
            rec_tcf: true, rec_tcn: true, rec_te: [], rec_tv: []
        };
        const OPTIONS = {
            enabled: true, masking_level: "inputs", shown_part: "end", sample_rate: 0.995, window: 20, after: 1, max_duration: 60, max_bytes: 300000, max_per_day: 5,
            masked_screens: [{ screen: "/account/*", level: "strict" }, { screen: "/help", level: "partial" }, { screen: "/shop", level: "sensitive" }], blocked_screens: ["/pin"],
            triggers: { crash: { fatal: false, nonfatal: false }, events: ["own"], views: ["own view"] }, keyframe_interval: 2
        };
        const OPTIONS_TOLD = {
            rec: true, rec_mask: "inputs", rec_part: "end", rec_sr: 99.5, rec_w: 20, rec_a: 1, rec_md: 60, rec_mb: 300000, rec_pd: 5,
            rec_scr: [{ v: "/account/*", m: "text" }, { v: "/help", m: "partial" }, { v: "/shop", m: "sensitive" }, { v: "/pin", m: "all" }],
            rec_tcf: false, rec_tcn: false, rec_te: ["own"], rec_tv: ["own view"]
        };
        const SERVER = {
            rec: true, rec_mask: "partial", rec_part: "start", rec_scr: [{ v: "/server", m: "all" }], rec_sr: 0.99, rec_w: 30, rec_a: 2, rec_md: 90, rec_mb: 400000, rec_pd: 7,
            rec_tcf: true, rec_tcn: true, rec_te: ["server"], rec_tv: ["server view"]
        };

        /**
         * Opens a page and makes a recording there
         * @param {Object} recording - the options of the page
         * @param {Object} c - the settings of the server
         * @param {boolean} [debug] - the page logs
         * @returns {Cypress.Chainable<Object>} what the parts of the recording say of the settings, the same in each
         */
        function toldWith(recording, c, debug) {
            var uploads = acceptUploads();
            openPage(uploads, { recording: recording, behavior_settings: { c: Object.assign({}, NO_SETTINGS.c, c) }, debug: debug }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            return cy.window().then((win) => {
                var rid = win.Countly.recording.send({ after: 1 });
                return recordingUploads(uploads, () => rid);
            }).then((chunks) => {
                chunks.forEach((chunk) => expect(chunk.meta.settings).to.deep.equal(chunks[0].meta.settings));
                return chunks[0].meta.settings;
            });
        }

        it("the defaults, and no time while the server gave none", () => {
            toldWith({ enabled: true }, {}).should("deep.equal", { values: DEFAULTS });
        });

        it("the page's own, where the server has none", () => {
            toldWith(OPTIONS, {}).should("deep.equal", { values: OPTIONS_TOLD });
        });

        it("the server's, whatever the page's own say", () => {
            toldWith(Object.assign({}, OPTIONS, { enabled: false }), SERVER).should("deep.equal", { values: Object.assign({}, SERVER, { rec_sr: 99 }) });
        });

        it("the page's own, where a value of the server is not valid", () => {
            toldWith(OPTIONS, {
                rec: 1, rec_part: "middle", rec_scr: { v: "/server", m: "all" }, rec_sr: 1.01, rec_w: 4, rec_a: 601, rec_md: 9, rec_mb: 50000001, rec_pd: 0,
                rec_tcf: null, rec_tcn: "true", rec_te: "server", rec_tv: {}
            }).should("deep.equal", { values: OPTIONS_TOLD });
        });

        it("the defaults, where an option is not valid, which gets one warning; a screen with a wrong level is not recorded", () => {
            var warnings = watchWarnings();
            var wrong = {
                enabled: "yes", shown_part: "middle", sample_rate: 50, window: 601, after: -1, max_duration: "60", max_bytes: 99999, max_per_day: 1001,
                masked_screens: [{ screen: "/shop", level: "inputs" }, { screen: "/account/*", level: "all" }, "/help", {}], blocked_screens: "/pin", keyframe_interval: null, recorder: ["rrweb"],
                triggers: { crash: false, events: "own", views: { name: "own view" } }
            };
            toldWith(wrong, { rec: true }, true).should("deep.equal", { values: Object.assign({}, DEFAULTS, { rec_scr: [{ v: "/account/*", m: "all" }, { v: "/help", m: "all" }] }) });
            // the settings are read again when the server answers, the options are not
            deliverServerSettings({ rec_w: 30 });
            cy.wait(500).then(() => {
                var named = warnings.map((line) => (/the option recording\.([\w.]+) is not valid/.exec(line) || [])[1]);
                expect(named.sort()).to.deep.equal([
                    "after", "blocked_screens", "enabled", "keyframe_interval", "masked_screens", "max_bytes", "max_duration", "max_per_day", "recorder", "sample_rate",
                    "shown_part", "triggers.crash", "triggers.events", "triggers.views", "window"
                ]);
            });
        });

        it("the defaults, where the page writes no options but something else, which gets one warning", () => {
            var warnings = watchWarnings();
            // (a page can leave a list of calls for the recorder there)
            [["on", ["recording"]], [true, ["recording"]], [null, []], [[["unmask", null]], []]].forEach(([recording, warned]) => {
                toldWith(recording, { rec: true }, true).should("deep.equal", { values: DEFAULTS }).then(() => {
                    expect(warnings.splice(0).map((line) => (/the option (\w+) is not valid/.exec(line) || [])[1])).to.deep.equal(warned);
                });
            });
        });
    });

    it("follows the page's own options for who is recorded, how often, and what starts a recording", () => {
        openPage([], { recording: { enabled: true, sample_rate: 0 }, behavior_settings: NO_SETTINGS }, true);
        cy.wait(500);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", false);

        openPage([], { recording: { enabled: true, max_per_day: 1 }, behavior_settings: NO_SETTINGS }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            expect(win.Countly.recording.send({ after: 1 }), "the first of the day").to.match(/^r[0-9a-f]{24}$/);
            expect(win.Countly.recording.send({ after: 1 }), "the second").to.equal(null);
        });

        openPage([], { recording: { enabled: true, after: 1, triggers: { crash: { fatal: false }, events: ["own"], views: ["own view"] } }, behavior_settings: NO_SETTINGS }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => win.eval("setTimeout(function () { throw new Error('not recorded'); }, 0);"));
        cy.wait(500);
        cy.window().then((win) => {
            win.Countly.log_error(new win.Error("recorded"));
            win.Countly.add_event({ key: "another" });
            win.Countly.add_event({ key: "own" });
            win.Countly.track_pageview("own view");
        });
        cy.wait(1500);
        queuedEvents().then((events) => {
            var starts = events.map((e) => e.event).filter((event) => event.key === "[CLY]_recording_start").map((event) => event.segmentation.trigger + " " + event.segmentation.trigger_key);
            expect(starts).to.deep.equal(["crash nonfatal", "event own", "view own view"]);
        });
    });

    it("uses the recorder rrweb only where it can hide what is to be hidden, and says once when it cannot", () => {
        var warnings = watchWarnings();
        cy.on("window:before:load", (win) => {
            win.__countlyRecorders = [["rrweb", () => ({ name: "rrweb", version: "2", format: "rrweb/2", start: () => {}, stop: () => {}, keyframe: () => {}, packChunk: (frames) => frames })]];
        });
        [
            [{ masking_level: "strict" }, "rrweb/2"], [{ masking_level: "inputs" }, "rrweb/2"], [{ masking_level: "sensitive" }, "cly-wire/1"], [{ masking_level: "partial" }, "cly-wire/1"],
            [{ masking_level: "strict", blocked_screens: ["/pin"] }, "cly-wire/1"]
        ].forEach(([options, format]) => {
            openPage([], { recording: Object.assign({ enabled: true, recorder: "rrweb" }, options), behavior_settings: NO_SETTINGS, debug: true }, true);
            cy.window().its("Countly.recording").invoke("status").its("recorder").should("equal", format);
            // another capture begins
            cy.window().then((win) => {
                win.Countly.recording.stop();
                win.Countly.recording.start();
                expect(win.Countly.recording.status().recorder).to.equal(format);
                expect(warnings.splice(0).filter((line) => line.includes("\"rrweb\"")), JSON.stringify(options)).to.have.length(format === "rrweb/2" ? 0 : 1);
            });
        });
    });

    it("says when the server gave the settings, and a later change is in the next recording only", () => {
        var uploads = acceptUploads();
        var first = null;
        var second = null;
        openPage(uploads, { recording: { keyframe_interval: 2, after: 2 } }, true);
        deliverServerSettings({ rec_w: 30, rec_te: [{ key: "checkout_failed", sg: { amount: 1 } }] }, 1000);
        cy.window().then((win) => {
            first = win.Countly.recording.send({ after: 2 });
        });
        deliverServerSettings({ rec_w: 50, rec_te: [] }, 2000);
        cy.window().then((win) => {
            second = win.Countly.recording.send({ after: 1 });
        });
        recordingUploads(uploads, () => first).then((chunks) => {
            chunks.forEach((chunk) => {
                expect(chunk.meta.settings.at).to.equal(1000);
                expect(chunk.meta.settings.values).to.include({ rec_w: 30 });
                expect(chunk.meta.settings.values.rec_te).to.deep.equal(["checkout_failed"]);
            });
        });
        recordingUploads(uploads, () => second).then((chunks) => {
            expect(chunks[0].meta.settings.at).to.equal(2000);
            expect(chunks[0].meta.settings.values).to.include({ rec_w: 50 });
        });
    });

    [
        { name: "" },
        { name: ", in a recording under way too", open: true },
        { name: ", when the page's own options showed the texts until the server answered", conf: { recording: { enabled: true, masking_level: "inputs", keyframe_interval: 2, after: 3 }, behavior_settings: NO_SETTINGS } }
    ].forEach(({ name, open, conf }) => {
        it("applies a stricter masking at once, and drops what was recorded without it" + name, () => {
            var sent = readChunkContents();
            openPage([], conf || { recording: { keyframe_interval: 2, after: 3 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            sent.watch();
            cy.wait(2500).then(() => {
                sent.addText("SHOWNBEFORE");
            });
            if (open) {
                cy.window().then((win) => {
                    win.Countly.recording.send({ after: 4 });
                });
            }
            deliverServerSettings({ rec_mask: "strict" });
            cy.window().then((win) => {
                sent.addText("SHOWNAFTER");
                if (!open) {
                    win.Countly.recording.send({ after: 3 });
                }
            });
            sent.expectAllStrict();
        });
    });

    it("hides of the texts what the server says, else what the page's own options say, and every text at a level it does not know", () => {
        [
            [undefined, undefined, "sensitive", "Recording fixture"], ["a level to come", "inputs", "strict", "********* *******"], [5, "inputs", "strict", "********* *******"],
            ["partial", "strict", "partial", "Recor**** *******"], ["sensitive", "strict", "sensitive", "Recording fixture"],
            ["inputs", "strict", "inputs", "Recording fixture"], ["none", "inputs", "strict", "********* *******"], ["strict", "inputs", "strict", "********* *******"],
            [undefined, "inputs", "inputs", "Recording fixture"], [undefined, "partial", "partial", "********* **xture"], [undefined, "none", "strict", "********* *******"]
        ].forEach(([level, own, used, heading]) => {
            var sent = readChunkContents();
            openPage([], { recording: { masking_level: own, shown_part: level ? "start" : "end" }, behavior_settings: { c: { rec_mask: level } } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            sent.watch();
            cy.window().then((win) => {
                win.Countly.recording.send({ after: 1 });
            });
            sent.read().then(({ masks, chunks }) => {
                expect(masks[0], "the level the recording names for " + level + " and the option " + own).to.equal(used);
                expect(chunks[0], "the page's heading for " + level + " and the option " + own).to.include("\"" + heading + "\"");
            });
        });
    });

    it("leaves out what the tab's earlier page recorded with less masking", () => {
        var sent = readChunkContents();
        var conf = { recording: { keyframe_interval: 2, after: 1 } };
        openPage([], conf, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.wait(2500).then(() => {
            sent.addText("SHOWNBEFORE");
        });
        cy.window().then((win) => {
            // the settings reach the next page only
            win.localStorage.setItem(hp.appKey + "/cly_config", JSON.stringify({ v: 2, t: Date.now(), c: turnedOn({ rec_mask: "strict" }) }));
        });
        cy.visit("./cypress/fixtures/recording.html?consent=1&keep=1&c=" + encodeURIComponent(JSON.stringify(conf)));
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        sent.watch();
        cy.wait(1000);
        cy.window().then((win) => {
            win.Countly.recording.send({ after: 1 });
        });
        sent.expectAllStrict();
    });

    it("a study the server answered streams the visit as study recordings, and stop() sends its last chunk", () => {
        var uploads = acceptUploads();
        var study = { id: "study_e2e", until: Date.now() + 3600000, md: 600, idle: 300, ia: false, av: false };
        var stream = null;
        var rid = null;
        // the settings carry no rec, which turns on the recordings of triggers: only the study records
        openPage(uploads, { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec: undefined, rec_st: study } } }, true);
        cy.window().its("Countly.recording").invoke("status").its("study.id").should("equal", "study_e2e");
        cy.window().then((win) => {
            var status = win.Countly.recording.status();
            expect(status.buffering).to.equal(false);
            rid = status.study.rid;
            stream = win.sessionStorage.getItem("cly_rsid");
        });
        // streamed as it records: a chunk arrives before the visit ends
        cy.wrap(null, { timeout: 10000 }).should(() => {
            expect(uploads.some((u) => u.fields.rid === rid && u.fields.final === "0")).to.equal(true);
        });
        cy.window().then((win) => {
            win.Countly.recording.stop();
            expect(win.Countly.recording.status().study).to.equal(null);
        });
        recordingUploads(uploads, () => rid).then((chunks) => {
            expect(chunks.length).to.be.at.least(2);
            checkChunks(chunks, stream);
            chunks.forEach((chunk) => {
                expect(chunk.meta.kind).to.equal("study");
                expect(chunk.meta.study).to.equal("study_e2e");
                expect(chunk.meta.trigger).to.equal(undefined);
            });
        });
        queuedEvents().then((events) => {
            var start = events.find((e) => e.event.key === "[CLY]_recording_start");
            expect(start.event.segmentation).to.include({ rid: rid, kind: "study", study: "study_e2e" });
        });
    });

    [
        { site: "does not track scrolls", expected: [["scroll", 1200, "session-replay"], ["scroll", 900, "session-replay"]] },
        { site: "tracks them itself, as without a study", isTracked: true, expected: [["scroll", 1200, undefined], ["scroll", 900, undefined], ["scroll", 3000, undefined]] }
    ].forEach(({ site, isTracked, expected }) => {
        it("a study that collects interactions records the scroll depth of the views it sees, on a site that " + site, () => {
            acceptUploads();
            var study = { id: "study_scrolls", until: Date.now() + 3600000, md: 600, idle: 300, ia: true, av: false };
            openPage([], { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec: false, rec_st: study } } }, true);
            cy.window().its("Countly.recording").invoke("status").its("study.id").should("equal", "study_scrolls");
            var scrollTo = (y) => {
                cy.window().then((win) => win.scrollTo(0, y));
                cy.wait(300);
            };
            var nextView = (name) => cy.window().then((win) => win.Countly.track_pageview(name));
            cy.window().then((win) => {
                win.document.body.style.height = "5000px";
                if (isTracked) {
                    win.Countly.track_scrolls();
                }
            });
            nextView("first");
            scrollTo(1200);
            scrollTo(400);
            nextView("second");
            scrollTo(900);
            cy.window().then((win) => win.Countly.recording.stop());
            nextView("after the recording");
            scrollTo(3000);
            nextView("last");
            cy.window().then((win) => {
                queuedActions().then((actions) => {
                    expect(actions.map((a) => [a.segmentation.type, a.segmentation.y - win.innerHeight, a.segmentation.source])).to.deep.equal(expected);
                });
            });
        });
    });

    it("a study that collects interactions records no scroll depth of a page that the project blocks, and that of the views after it", () => {
        var study = { id: "study_scrolls", until: Date.now() + 3600000, md: 600, idle: 300, ia: true, av: false };
        openPage([], { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec: false, rec_st: study, rec_scr: [{ v: "*/recording.html", m: "all" }] } } }, true);
        cy.window().its("Countly.recording").invoke("status").its("study.id").should("equal", "study_scrolls");
        cy.window().then((win) => {
            win.Countly.track_pageview("blocked");
            win.document.body.style.height = "5000px";
            win.scrollTo(0, 1200);
        });
        cy.wait(300);
        cy.window().then((win) => {
            win.history.pushState({}, "", "/home");
            win.document.body.innerHTML = "<h1>Welcome home</h1>";
        });
        // (the screen it left counts until it is gone for a second)
        cy.wait(2000);
        cy.window().then((win) => {
            win.Countly.track_pageview("home");
            win.scrollTo(0, 900);
        });
        cy.wait(300);
        cy.window().then((win) => win.Countly.track_pageview("last"));
        queuedActions().then((actions) => {
            expect(actions.map((a) => [a.segmentation.type, a.segmentation.view])).to.deep.equal([["scroll", "/home"]]);
        });
    });

    describe("a study that the server chose for a user", () => {
        var studyOf = (user) => ({ id: "study_" + user, until: Date.now() + 3600000, md: 600, idle: 300, ia: false, av: false });
        var stored = (win) => JSON.parse(win.localStorage.getItem(hp.appKey + "/cly_config")).c.rec_st;

        /** @returns {Cypress.Chainable<Array>} whom a study recorded, and for which one: "user study", for each of its recordings */
        function recorded() {
            cy.wait(1000);
            return queuedEvents().then((events) => events.filter((e) => e.event.key === "[CLY]_recording_start").map((e) => e.device_id + " " + e.event.segmentation.study));
        }

        /** Opens a page whose settings have a study for the user "visitor" */
        function openWithStudy() {
            openPage([], { device_id: "visitor", recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec: undefined, rec_st: studyOf("visitor") } } }, false);
            cy.window().its("Countly.recording").invoke("status").its("study.id").should("equal", "study_visitor");
        }

        [
            { name: "ends with them when another one goes on", change: (win) => win.Countly.change_id("next", false) },
            { name: "ends with them when offline mode begins", change: (win) => win.Countly.enable_offline_mode() },
            // (that tab takes it out of the stored settings, which can have the next one's by now)
            { name: "ends with them when another one goes on in another tab", change: (win) => changeInOtherTab(win, { id: "next", t: 0, m: false }), isStored: true },
            { name: "goes on after a merge", change: (win) => win.Countly.change_id("next", true), goesOn: true, isStored: true },
            { name: "goes on after a merge in another tab", change: (win) => changeInOtherTab(win, { id: "next", t: 0, m: true }), goesOn: true, isStored: true }
        ].forEach(({ name, change, goesOn, isStored }) => {
            it(name, () => {
                openWithStudy();
                cy.window().then((win) => {
                    var before = win.Countly.recording.status().study;
                    change(win);
                    expect(win.Countly.recording.status().study).to.deep.equal(goesOn ? before : null);
                    expect(!!stored(win), "the next page starts with it").to.equal(!!isStored);
                });
                recorded().should("have.length", 1);
            });
        });

        it("is not there on a next page that starts as another one", () => {
            openWithStudy();
            visitPage("recording.html?keep=1&c=" + encodeURIComponent(JSON.stringify({ device_id: "next", clear_stored_id: true })));
            cy.window().its("Countly.recording.version").should("equal", "0.1.0");
            cy.window().then((win) => {
                expect(win.Countly.get_device_id()).to.equal("next");
                expect(win.Countly.recording.status().study).to.equal(null);
                expect(stored(win)).to.equal(undefined);
            });
            recorded().should("deep.equal", ["visitor study_visitor"]);
        });

        [
            { name: "is left out of an answer that comes after another one went on, who gets their own", answers: ["visitor", "next"], study: "study_next" },
            { name: "does not take the place of the next one's in an answer that comes last", answers: ["next", "visitor"], study: "study_next" },
            { name: "is taken from an answer that comes after a merge", merge: true, answers: ["visitor"], study: "study_visitor" }
        ].forEach(({ name, merge, answers, study }) => {
            it(name, () => {
                var answer = {};
                var asked = [];
                cy.intercept("POST", "**/o/sdk*", (req) => new Cypress.Promise((resolve) => {
                    var user = /device_id=(\w+)/.exec(req.body)[1];
                    asked.push(user);
                    answer[user] = () => {
                        req.reply({ body: { v: 2, t: Date.now(), c: { rec_st: studyOf(user) } } });
                        resolve();
                    };
                }));
                openPage([], { device_id: "visitor", recording: { keyframe_interval: 2 }, behavior_settings: NO_SETTINGS }, false);
                cy.window().then((win) => win.Countly.change_id("next", !!merge));
                answers.forEach((user) => {
                    cy.wrap(answer).should("have.property", user).then(() => answer[user]());
                    cy.wait(500);
                });
                cy.window().then((win) => {
                    expect(win.Countly.recording.status().study.id).to.equal(study);
                    expect(stored(win).id).to.equal(study);
                    expect(asked, "who asked for the settings").to.deep.equal(merge ? ["visitor"] : ["visitor", "next"]);
                });
                recorded().should("deep.equal", ["next " + study]);
            });
        });
    });

    it("a study that collects interactions gets rage, dead and error clicks while it records, on a site that does not track clicks, and none of what the page hides", () => {
        var study = { id: "study_clicks", until: Date.now() + 3600000, md: 600, idle: 300, ia: true, av: false };
        openPage([], { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec: false, rec_st: study } } }, true);
        cy.window().its("Countly.recording").invoke("status").its("study.id").should("equal", "study_clicks");
        cy.window().then((win) => {
            win.document.getElementById("pay").insertAdjacentHTML("afterend", "<button id='breaks' onclick='throw new Error(1)'>Breaks</button><div class='cly-mask'><button id='key5' onclick='throw new Error(1)'>5</button></div>");
        });
        ["#key5", "#key5", "#key5", "#key5", "#pay", "#pay", "#pay", "#pay"].forEach((selector) => visitorClick(selector));
        cy.wait(2500);
        visitorClick("#breaks");
        cy.window().then((win) => win.Countly.recording.stop());
        ["#pay", "#pay", "#pay", "#pay"].forEach((selector) => visitorClick(selector));
        cy.wait(2500);
        queuedActions().then((actions) => {
            expect(actions.filter((a) => a.segmentation.type !== "click").map((a) => a.segmentation.type + " " + a.segmentation.sel)).to.deep.equal(["rage_click button#pay", "dead_click button#pay", "error_click button#breaks"]);
            expect(actions.filter((a) => a.segmentation.type === "click").map((a) => a.segmentation.sel)).to.deep.equal(["button#pay", "button#pay", "button#pay", "button#pay", "button#breaks"]);
        });
    });

    it("a heatmap gets the same clicks with a recording as without one", () => {
        [true, false].forEach((isOn) => {
            openPage([], { behavior_settings: { c: { rec: isOn } } }, false);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", isOn);
            cy.window().then((win) => {
                win.Countly.track_clicks();
                win.document.body.insertAdjacentHTML("beforeend", "<button id='masked' class='cly-mask'>5</button>");
            });
            [1, 2, 3].forEach(() => visitorClick("#pay"));
            cy.wait(1100);
            visitorClick("#masked");
            queuedActions().then((actions) => {
                expect(actions.length, "one click a second, also on what a recording hides").to.equal(2);
                var plain = ["domain", "height", "type", "view", "width", "x", "y"];
                expect(Object.keys(actions[0].segmentation).sort()).to.deep.equal(isOn ? plain.concat("sel", "txt").sort() : plain);
                expect(Object.keys(actions[1].segmentation).sort()).to.deep.equal(plain);
            });
        });
    });

    it("withdrawing the consent ends what records and sends it, and the tab's later requests carry no stream", () => {
        var uploads = acceptUploads();
        var rid = null;
        openPage(uploads, { require_consent: true, recording: { keyframe_interval: 2 } }, true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            win.Countly.add_consent("events");
            rid = win.Countly.recording.send({ after: 60 });
            win.Countly.remove_consent(["session-replay"]);
            var status = win.Countly.recording.status();
            expect(status.buffering).to.equal(false);
            expect(status.bufferedMs).to.equal(0);
            expect(win.Countly.recording.send({ reason: "tests", after: 1 })).to.equal(null);
            win.Countly.add_event({ key: "after_withdrawal" });
        });
        recordingUploads(uploads, () => rid).then((chunks) => {
            expect(uploads.length, "nothing else is sent").to.equal(chunks.length);
        });
        cy.wait(1500);
        queuedEvents().then((events) => {
            expect(events.find((e) => e.event.key === "after_withdrawal").rsid).to.equal(undefined);
        });
    });

    [
        { name: "is still sent after the server turned tracking off", stop: () => deliverServerSettings({ tracking: false }), isSent: true, waits: false },
        { name: "is dropped when the visitor opts out", stop: () => cy.window().then((win) => win.Countly.opt_out()), isSent: false, waits: false },
        { name: "is dropped by the next page when the visitor opted out at the end of the one before", stop: () => cy.window().then((win) => win.localStorage.setItem(hp.appKey + "/cly_ignore", "true")), isSent: false, waits: false },
        {
            name: "stays, unsent, on a page that takes the visitor for a bot",
            nextPage: (win) => Object.defineProperty(win.navigator, "userAgent", { value: "Googlebot" }),
            isSent: false,
            waits: true
        },
        {
            name: "stays, unsent, on the next page while the wait lasts that the server asked for",
            answer: { statusCode: 429, body: { result: "Quota reached", retry_after: 3600 } },
            stop: () => cy.wait(1000),
            isSent: false,
            waits: true
        },
        { name: "stays, unsent, on the next page just after the server refused it", answer: { statusCode: 403, body: { result: "No" } }, stop: () => cy.wait(1000), isSent: false, waits: true },
        { name: "stays, unsent, on the next page just after it was too large for a proxy", answer: { statusCode: 413, body: "<html>Too large</html>" }, stop: () => cy.wait(1000), isSent: false, waits: true },
        {
            name: "goes again on a page that opens half a minute after the server refused it",
            answer: { statusCode: 403, body: { result: "No" } },
            stop: () => cy.wait(1000),
            nextPage: (win) => {
                var now = win.Date.now;
                win.Date.now = () => now.call(win.Date) + 40000;
            },
            isSent: true,
            waits: false
        }
    ].forEach(({ name, answer, stop, nextPage, isSent, waits }) => {
        it("a recording that waits to be sent " + name, () => {
            var rid = null;
            var nextPageAt = null;
            var sentByNextPage = 0;
            cy.intercept("POST", CHUNKS, (req) => {
                // (what the first page sends can arrive late)
                if (nextPageAt && Number(readUpload(req).fields.timestamp) >= nextPageAt) {
                    sentByNextPage++;
                }
                // the first page gets no answer, or the one of this case
                req.reply(nextPageAt ? { statusCode: 200, body: { result: "Success" } } : answer || { forceNetworkError: true });
            });
            openPage([], { recording: { keyframe_interval: 2 } }, false);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                rid = win.Countly.recording.send({ after: 1 });
            });
            cy.window().its("Countly.recording").invoke("status").its("pendingUploads").should("be.above", 0);
            if (stop) {
                stop();
            }
            cy.visit("./cypress/fixtures/recording.html?keep=1", {
                onBeforeLoad: (win) => {
                    nextPageAt = Date.now();
                    if (nextPage) {
                        nextPage(win);
                    }
                }
            });
            cy.window().its("Countly.recording.version").should("equal", "0.1.0");
            cy.wait(2000);
            waitingRecordings().then((rids) => {
                expect(sentByNextPage > 0, "sent").to.equal(isSent);
                // (what an earlier test left for another user still waits)
                expect(rids.includes(rid), "waiting").to.equal(waits);
            });
        });
    });

    it("follows the visitor who opts out in another tab, and in again", () => {
        var rid = null;
        var followOtherTab = (isIgnored) => cy.window().then((win) => {
            win.dispatchEvent(new win.StorageEvent("storage", { key: hp.appKey + "/cly_ignore", newValue: String(isIgnored) }));
        });
        cy.intercept("POST", CHUNKS, { statusCode: 409, body: { result: "User not known yet", retry_after: 60 } });
        openPage([], { recording: { keyframe_interval: 2 } }, false);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            rid = win.Countly.recording.send({ after: 1 });
        });
        cy.window().its("Countly.recording").invoke("status").its("pendingUploads").should("be.above", 0);
        followOtherTab(true);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", false);
        cy.wait(500);
        waitingRecordings().then((rids) => expect(rids).to.not.include(rid));
        followOtherTab(false);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
    });

    it("ends what records and drops what waits of a visit that the site ignores as an agent's", () => {
        var uploads = acceptUploads();
        openPage(uploads, { recording: { keyframe_interval: 2 } }, false);
        cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
        cy.window().then((win) => {
            win.Countly.recording.send({ after: 1 });
        });
        // (the browser of the tests shows that software drives it)
        deliverServerSettings({ iga: true });
        cy.window().then((win) => {
            expect(win.Countly.recording.status().buffering).to.equal(false);
            expect(win.Countly.recording.send({ after: 1 })).to.equal(null);
        });
        cy.wait(2000).then(() => {
            expect(uploads).to.have.length(0);
        });
    });

    describe("tells of the clicks of a recording", () => {
        var study = (ia) => ({ id: "study_clicks", until: Date.now() + 3600000, md: 600, idle: 300, ia: ia, av: false });

        /**
         * Opens a page with these contents, which the recorder has read
         * @param {string} html - the contents
         * @param {Object} c - the server's settings
         * @param {Object} [recording] - the recording options
         * @param {boolean} [consent] - the site requires consent and gets only the one of the recording
         */
        function openWith(html, c, recording, consent) {
            openPage([], { recording: Object.assign({ keyframe_interval: 2 }, recording), device_id: "visitor", behavior_settings: { c: c }, require_consent: !!consent }, !!consent);
            cy.window().its("Countly.recording").invoke("status").should((status) => {
                expect(status.buffering || !!status.study).to.equal(true);
            });
            cy.window().then((win) => {
                win.document.body.innerHTML = html;
            });
            cy.wait(500);
        }
        var names = (clicks) => clicks.map((click) => click.event.segmentation.sel);
        var words = (clicks) => clicks.map((click) => click.event.segmentation.txt);
        // (a study that collects interactions records the scroll depth too)
        var clickActions = () => queuedActions().then((actions) => actions.filter((action) => action.segmentation.type !== "scroll"));
        var ALL = { rage: true, dead: true, error: true };
        // an error starts a recording by itself where this is not said
        var NO_CRASHES = { triggers: { crash: { fatal: false, nonfatal: false } } };
        // a text for a rage click, a button that does nothing for a dead one, and one that breaks for an error one
        var EVERY_WAY = "<p id='text'>Some text</p><p><button id='still'>Pay now</button> <button id='breaks' onclick='throw new Error(1)'>Send</button></p>";

        /** Clicks on EVERY_WAY so that each type of click is made: six clicks, of which track_clicks takes one each second */
        function clickInEveryWay() {
            [1, 2, 3, 4].forEach(() => visitorClick("#text"));
            cy.wait(1100);
            visitorClick("#still");
            cy.wait(2500);
            visitorClick("#breaks");
            cy.wait(1100);
        }

        /**
         * @param {Array} actions - events
         * @returns {Array} each as "type name words", with "found" after one that only the recorder found, sorted
         */
        function listed(actions) {
            return actions.map((action) => {
                var segments = action.segmentation;
                return [segments.type, segments.sel, segments.txt, segments.source && "found"].filter(Boolean).join(" ");
            }).sort();
        }
        // what track_clicks takes of clickInEveryWay, and what it leaves out
        var TAKEN = ["click p#text Some text", "rage_click p#text Some text", "click button#still Pay now", "dead_click button#still Pay now", "click button#breaks Send", "error_click button#breaks Send"];
        var LEFT_OUT = [1, 2, 3].map(() => "click p#text Some text found");
        var FOUND = TAKEN.map((action) => action + " found").concat(LEFT_OUT);

        /**
         * Checks the segments of clicks: each has those of its kind, and all clicks on an element are at the same place
         * @param {Array} actions - events
         * @param {boolean} [isPlain] - they are as they are without a recorder
         */
        function checkSegments(actions, isPlain) {
            actions.forEach((action) => {
                var segments = action.segmentation;
                var keys = ["type", "x", "y", "width", "height", "view", "domain"].concat(isPlain && segments.type === "click" ? [] : "sel", isPlain ? [] : "txt", segments.source ? "source" : []);
                expect(Object.keys(segments).sort(), segments.type).to.deep.equal(keys.sort());
                expect(action.count).to.equal(1);
                var same = segments.sel ? actions.find((other) => other.segmentation.sel === segments.sel).segmentation : segments;
                ["x", "y"].forEach((side) => expect(Math.round(segments[side])).to.equal(Math.round(same[side])));
                ["width", "height", "view", "domain"].forEach((key) => expect(segments[key]).to.equal(actions[0].segmentation[key]));
            });
        }

        [true, false].forEach((isTracked) => {
            var who = isTracked ? "that the site tracks itself, and those it leaves out" : "that the site does not track";

            it("of each type while a screen is only kept, and while a recording is open: those " + who, () => {
                openWith(EVERY_WAY, {}, NO_CRASHES);
                if (isTracked) {
                    cy.window().then((win) => win.Countly.track_clicks(null, ALL));
                }
                clickInEveryWay();
                clickActions().then((actions) => {
                    expect(listed(actions), "only kept").to.deep.equal((isTracked ? TAKEN : []).slice().sort());
                    checkSegments(actions);
                });
                var openedAt = 0;
                cy.window().then((win) => {
                    openedAt = Date.now();
                    win.Countly.recording.send({ after: 9 });
                });
                clickActions().then((actions) => {
                    expect(listed(actions), "a trigger opened a recording").to.deep.equal((isTracked ? TAKEN.concat(LEFT_OUT) : FOUND).slice().sort());
                    checkSegments(actions);
                    var timeOf = (type, sel) => actions.filter((action) => action.segmentation.type === type && action.segmentation.sel === sel).map((action) => action.timestamp).sort()[0];
                    expect(timeOf("rage_click", "p#text"), "the time of its first click").to.equal(timeOf("click", "p#text"));
                    expect(timeOf("dead_click", "button#still")).to.equal(timeOf("click", "button#still"));
                    expect(timeOf("error_click", "button#breaks")).to.equal(timeOf("click", "button#breaks"));
                    actions.forEach((action) => expect(action.timestamp).to.be.below(openedAt));
                });
                clickInEveryWay();
                clickActions().then((actions) => {
                    var every = isTracked ? TAKEN.concat(LEFT_OUT) : FOUND;
                    expect(listed(actions), "open").to.deep.equal(every.concat(every).sort());
                    checkSegments(actions);
                });
                cy.wait(4000);
                clickInEveryWay();
                clickActions().then((actions) => {
                    var every = isTracked ? TAKEN.concat(LEFT_OUT) : FOUND;
                    expect(listed(actions), "only kept again").to.deep.equal(every.concat(every, isTracked ? TAKEN : []).sort());
                });
            });

            it("of each type while a study records that collects interactions, and only what the site takes in another one: those " + who, () => {
                [{ ia: true, expected: isTracked ? TAKEN.concat(LEFT_OUT) : FOUND }, { ia: false, expected: isTracked ? TAKEN : [] }].forEach(({ ia, expected }) => {
                    openWith(EVERY_WAY, { rec: undefined, rec_st: study(ia) });
                    if (isTracked) {
                        cy.window().then((win) => win.Countly.track_clicks(null, ALL));
                    }
                    clickInEveryWay();
                    clickActions().then((actions) => {
                        expect(listed(actions)).to.deep.equal(expected.slice().sort());
                        checkSegments(actions);
                    });
                });
            });

            it("as without a recorder while it does not run: those " + who, () => {
                openPage([], { recording: NO_CRASHES, behavior_settings: { c: { rec: false } } }, false);
                cy.window().then((win) => {
                    win.document.body.innerHTML = EVERY_WAY;
                    if (isTracked) {
                        win.Countly.track_clicks(null, ALL);
                    }
                });
                clickInEveryWay();
                clickActions().then((actions) => {
                    expect(listed(actions)).to.deep.equal(isTracked ? ["click", "click", "click", "dead_click button#still", "error_click button#breaks", "rage_click p#text"] : []);
                    checkSegments(actions, true);
                });
            });

            [
                { name: "changes the user", change: (win) => win.Countly.change_id("next", false) },
                { name: "changes the app", change: (win) => win.Countly.change_app_key("ANOTHER_APP") },
                { name: "leaves the page", change: (win) => win.dispatchEvent(new win.Event("pagehide")) },
                { name: "ends the recording", change: (win) => win.Countly.recording.stop(), hasNoStream: true }
            ].forEach(({ name, change, hasNoStream }) => {
                it("as it was before the page handles it, for the one who made it: a click that " + name + ", " + who.split(",")[0], () => {
                    openWith("<div style='height:1500px'></div><p id='bar'><button class='primary' style='margin-left:40px'>Sign <b>out</b></button></p>", { rec: undefined, rec_st: study(true) });
                    var stream = null;
                    var place = null;
                    var from = 0;
                    cy.window().then((win) => {
                        stream = win.sessionStorage.getItem("cly_rsid");
                        if (isTracked) {
                            win.Countly.track_clicks();
                        }
                        var button = win.document.querySelector("#bar button");
                        button.addEventListener("click", () => {
                            button.textContent = "Signed out";
                            change(win);
                        });
                        win.scrollTo(0, 1200);
                    });
                    cy.wait(500);
                    cy.window().then((win) => {
                        var box = win.document.querySelector("#bar button").getBoundingClientRect();
                        place = { x: box.left + box.width / 2, y: box.top + box.height / 2 + win.scrollY };
                        from = Date.now();
                    });
                    visitorClick("#bar button").then(() => {
                        var to = Date.now();
                        cy.wait(1000);
                        cy.window().then((win) => cy.fetch_local_request_queue().then((rq) => {
                            var of = rq.filter((request) => request.events && request.events.includes("[CLY]_action"));
                            expect(of.length).to.equal(1);
                            expect(of[0]).to.include({ app_key: hp.appKey, device_id: "visitor" });
                            expect(of[0].rsid).to.equal(hasNoStream ? undefined : stream);
                            var clicks = JSON.parse(of[0].events).filter((event) => event.segmentation.type === "click");
                            expect(clicks.length).to.equal(1);
                            expect(clicks[0].timestamp).to.be.within(from, to);
                            var segments = clicks[0].segmentation;
                            expect(segments.x).to.be.closeTo(place.x, 1);
                            expect(segments.y, "in the page").to.be.closeTo(place.y, 1);
                            expect(segments).to.deep.equal(Object.assign({
                                type: "click", x: segments.x, y: segments.y, width: win.Countly._internals.getDocWidth(), height: win.Countly._internals.getDocHeight(),
                                view: win.location.pathname, domain: win.location.hostname, sel: "p#bar > button.primary", txt: "Sign out"
                            }, isTracked ? {} : { source: "session-replay" }));
                        }));
                    });
                });
            });
        });

        it("for the user who made it, when it changes the user while the screen is only kept: only one that the site tracks itself", () => {
            openWith("<button id='a'>A</button><button id='out' onclick='Countly.change_id(\"next\", false)'>Sign out</button>", {});
            visitorClick("#a");
            cy.window().then((win) => win.Countly.track_clicks());
            visitorClick("#out");
            cy.wait(1000);
            queuedEvents().then((events) => {
                var clicks = events.filter((e) => e.event.key === "[CLY]_action");
                expect(listed(clicks.map((click) => click.event))).to.deep.equal(["click button#out Sign out"]);
                expect(clicks[0].device_id).to.equal("visitor");
            });
        });

        it("not while a study records that does not collect interactions, nor while nothing opened a recording", () => {
            openWith("<button id='a'>A</button>", { rec_st: study(false) });
            [1, 2, 3, 4].forEach(() => visitorClick("#a"));
            cy.wait(2000);
            clickActions().should("have.length", 0);
            // nor when the page goes away
            cy.window().then((win) => {
                win.dispatchEvent(new win.Event("pagehide"));
                [win.localStorage, win.sessionStorage].forEach((storage) => ["cly_queue", "cly_event"].forEach((queue) => {
                    expect(String(storage.getItem(hp.appKey + "/" + queue)), queue).to.not.include("[CLY]_action");
                }));
            });
        });

        it("when a trigger opens a recording: those kept in its window, each with its own time, then each until it closes, and each once", () => {
            openWith("<button id='a'>A</button><button id='b'>B</button><button id='c'>C</button><button id='d'>D</button><button id='e'>E</button>", {});
            var times = [];
            var clickAndNote = (selector) => visitorClick(selector).then(() => times.push(Date.now()));
            clickAndNote("#a");
            cy.wait(2500);
            clickAndNote("#b");
            recordedClicks().should("have.length", 0);
            cy.window().then((win) => win.Countly.recording.send({ after: 4 }));
            clickAndNote("#c");
            // another recording of the same seconds
            cy.window().then((win) => win.Countly.recording.send({ after: 1 }));
            clickAndNote("#d");
            cy.wait(4500);
            clickAndNote("#e");
            recordedClicks().then((clicks) => {
                expect(names(clicks)).to.deep.equal(["button#a", "button#b", "button#c", "button#d"]);
                clicks.forEach((click, i) => expect(click.event.timestamp, "the time of " + names(clicks)[i]).to.be.within(times[i] - 500, times[i]));
            });
        });

        it("once when a study and a triggered recording run together", () => {
            openWith("<button id='a'>A</button><button id='b'>B</button>", { rec_st: study(true) });
            visitorClick("#a");
            cy.window().then((win) => win.Countly.recording.send({ after: 2 }));
            visitorClick("#b");
            cy.window().then((win) => win.Countly.recording.stop());
            visitorClick("#b");
            recordedClicks().then((clicks) => expect(names(clicks)).to.deep.equal(["button#a", "button#b"]));
        });

        it("as an event of the SDK itself: with the consents of the recording and of clicks, and whatever is set for the site's events", () => {
            openWith("<button id='a'>Continue to payment</button><button id='b'>Back</button>", { rec_st: study(true), cet: false, ew: ["another"], lvs: 5, lkl: 5, lsv: 2 }, {}, true);
            visitorClick("#b");
            cy.window().then((win) => win.Countly.add_consent(["clicks"]));
            visitorClick("#a");
            recordedClicks().then((clicks) => {
                expect(names(clicks)).to.deep.equal(["button#a"]);
                expect(words(clicks)).to.deep.equal(["Continue to payment"]);
                checkSegments(clicks.map((click) => click.event));
            });
        });

        [
            { name: "removed between the click and the trigger: nothing", isGiven: true, after: [] },
            { name: "given between the click and the trigger: only what comes after it", isGiven: false, after: ["click input#late found", "click p#text Some text found", "input input#late found"] }
        ].forEach(({ name, isGiven, after }) => {
            it("with the consents for clicks and for forms " + name, () => {
                var setConsent = (isOn) => cy.window().then((win) => win.Countly[isOn ? "add_consent" : "remove_consent"](["clicks", "forms"]));
                openWith(EVERY_WAY + "<input type='checkbox' id='early'><input type='checkbox' id='late'>", {}, NO_CRASHES, true);
                setConsent(isGiven);
                clickInEveryWay();
                visitorClick("#early");
                cy.wait(200);
                setConsent(!isGiven);
                ["#text", "#late"].forEach((selector) => visitorClick(selector));
                cy.window().then((win) => {
                    ["early", "late"].forEach((id) => expect(win.document.getElementById(id).checked).to.equal(true));
                    win.Countly.recording.send({ after: 3 });
                });
                clickActions().then((actions) => expect(listed(actions)).to.deep.equal(after));
            });
        });

        [{ feature: "clicks", expected: [] }, { feature: "session-replay", expected: ["click"] }].forEach(({ feature, expected }) => {
            it("while the project hides screens, with the consents after the second that a click waits: without the one for " + feature, () => {
                openWith("<button id='a'>A</button>", { rec_st: study(true), rec_scr: [{ v: "/pin", m: "all" }] }, {}, true);
                cy.window().then((win) => {
                    win.Countly.add_consent(["clicks"]);
                    win.Countly.track_clicks();
                });
                visitorClick("#a");
                visitorClick("#a");
                cy.window().then((win) => win.Countly.remove_consent([feature]));
                cy.wait(1300);
                clickActions().then((actions) => expect(listed(actions)).to.deep.equal(expected));
            });
        });

        it("a second one within a second, one outside of the element the site watches, and one the page stops on its way", () => {
            openWith("<div id='part'><button id='a'>A</button><button id='b'>B</button><button id='stops' onclick='event.stopPropagation()'>Stops</button><input type='checkbox' id='box'></div>"
                + "<button id='c'>C</button><label for='box' id='label'>Box</label>", { rec_st: study(true) });
            cy.window().then((win) => win.Countly.track_clicks(win.document.getElementById("part")));
            ["#a", "#b", "#c"].forEach((selector) => visitorClick(selector));
            cy.wait(1100);
            visitorClick("#stops");
            // the browser passes it on to the field, which the site watches
            visitorClick("#label");
            cy.window().then((win) => expect(win.document.getElementById("box").checked).to.equal(true));
            cy.wait(1000);
            queuedEvents().then((events) => {
                var clicks = events.filter((e) => e.event.key === "[CLY]_action" && e.event.segmentation.type === "click").map((e) => e.event);
                checkSegments(clicks);
                expect(listed(clicks)).to.deep.equal(["click button#a A", "click button#b B found", "click button#c C found", "click button#stops Stops found", "click label#label Box"]);
            });
        });

        it("a rage, dead or error click for the site where it looks for that type, else for the recorder", () => {
            openWith("<div id='part'><p id='text'>Some text</p><button id='breaks' onclick='throw new Error(1)'>Send</button></div><p id='other'>Other text</p><button id='still'>Pay now</button>"
                + "<p><button id='plus' class='cly_frustration_ignore'>+</button></p>", { rec_st: study(true) });
            cy.window().then((win) => {
                win.Countly.track_clicks(win.document.getElementById("part"), { rage: true, dead: true });
            });
            ["#text", "#text", "#text", "#text"].forEach((selector) => visitorClick(selector));
            cy.wait(1100);
            ["#other", "#other", "#other", "#other", "#plus", "#plus", "#plus", "#plus", "#breaks"].forEach((selector) => visitorClick(selector));
            cy.wait(2500);
            visitorClick("#still");
            cy.wait(2500);
            clickActions().then((actions) => {
                expect(actions.filter((action) => action.segmentation.sel === "button#plus").map((action) => action.segmentation.type), "on what the page leaves out").to.deep.equal(["click", "click", "click", "click"]);
                var others = actions.filter((action) => action.segmentation.type !== "click");
                checkSegments(others);
                // a click that breaks and shows nothing is a dead one for a site that looks for no errors
                expect(listed(others)).to.deep.equal(["dead_click button#breaks Send", "dead_click button#still Pay now found", "error_click button#breaks Send found", "rage_click p#other Other text found", "rage_click p#text Some text"]);
            });
        });

        it("a dead one by the time of its click: when the recording has ended meanwhile, when the next one holds that time, and not when that time is gone", () => {
            openWith("<button id='a'>A</button><button id='b'>B</button><button id='c'>C</button>", {}, { window: 5, keyframe_interval: 60 });
            var send = (after) => cy.window().then((win) => win.Countly.recording.send({ after: after }));
            var expectDead = (expected) => foundActions(["dead_click"]).then((clicks) => expect(names(clicks)).to.deep.equal(expected));
            send(1);
            visitorClick("#a");
            cy.wait(2500);
            expectDead(["button#a"]);
            // (a recording ends the part in progress, so what is found later is kept with another part than its click)
            visitorClick("#b");
            send(0);
            cy.wait(2500);
            expectDead(["button#a"]);
            send(0);
            expectDead(["button#a", "button#b"]);
            visitorClick("#c");
            send(0);
            cy.wait(7500);
            send(0);
            expectDead(["button#a", "button#b"]);
            recordedClicks().then((clicks) => expect(names(clicks)).to.deep.equal(["button#a", "button#b", "button#c"]));
        });

        it("not when they left the window before the trigger", () => {
            openWith("<button id='a'>A</button><button id='b'>B</button>", {}, { window: 5 });
            visitorClick("#a");
            cy.wait(9500);
            visitorClick("#b");
            cy.window().then((win) => win.Countly.recording.send({ after: 1 }));
            recordedClicks().then((clicks) => expect(names(clicks)).to.deep.equal(["button#b"]));
        });

        // the last click is in the chunk in progress, or in the one sealed just before the address changes
        [60, 3].forEach((keyframe_interval) => {
            it("not when the screen they were on turns out to be hidden, with a chunk of " + keyframe_interval + " seconds", () => {
                openWith("<button id='a'>A</button><button id='b'>B</button>", { rec_scr: [{ v: "/pin", m: "all" }] }, { keyframe_interval: keyframe_interval });
                visitorClick("#a");
                // (shortly before the first chunk is sealed: what is older than a second when the address changes stays)
                cy.wait(2100);
                visitorClick("#b");
                if (keyframe_interval === 3) {
                    cy.window().its("Countly.recording").invoke("status").its("bufferedMs").should("be.above", 0);
                }
                // the page draws the next screen a moment before its address changes
                cy.window().then((win) => {
                    win.history.pushState({}, "", "/pin");
                    win.document.body.innerHTML = "<button id='one'>1</button>";
                });
                cy.wait(500);
                cy.window().then((win) => win.Countly.recording.send({ after: 1 }));
                recordedClicks().then((clicks) => expect(names(clicks)).to.deep.equal(["button#a"]));
            });
        });

        // while the project hides screens, a click of an open recording waits a second: what can happen until then. Of two clicks
        // the site takes the first one, which is never lost, and the recorder the second one
        [
            { name: "is told of then", expected: ["click p#a Pay now", "click p#a Pay now found"] },
            {
                name: "not when its screen turns out to be hidden",
                then: (win) => {
                    win.history.pushState({}, "", "/pin");
                    win.document.body.innerHTML = "<button id='one'>1</button>";
                },
                expected: ["click"]
            },
            { name: "not when another user goes on", then: (win) => win.Countly.change_id("next", false), expected: ["click"] },
            { name: "not when the masking becomes stricter", then: () => deliverServerSettings({ rec_st: study(true), rec_scr: [{ v: "/pin", m: "all" }], rec_mask: "strict" }), expected: ["click"] },
            {
                name: "not when the visitor opts out, though they opt in again",
                then: (win) => {
                    win.Countly.opt_out();
                    win.Countly.opt_in();
                },
                expected: ["click"]
            },
            { name: "is told of when the recording is stopped", then: (win) => win.Countly.recording.stop(), expected: ["click p#a Pay now", "click p#a Pay now found"] },
            { name: "without its words when the page masks them", then: (win) => win.Countly.recording.mask(win.document.getElementById("a")), expected: ["click p#a", "click p#a found"] },
            {
                name: "at once when the page goes away, before the SDK leaves its events to the next page",
                then: (win) => {
                    win.dispatchEvent(new win.Event("pagehide"));
                    var left = JSON.parse(win.localStorage.getItem(hp.appKey + "/cly_queue")).map((request) => request.events).join();
                    expect(left.match(/"type":"click"/g)).to.have.length(2);
                },
                expected: ["click p#a Pay now", "click p#a Pay now found"]
            }
        ].forEach(({ name, then, expected }) => {
            it("a second later while the project hides screens: " + name, () => {
                openWith("<p id='a'>Pay now</p>", { rec_st: study(true), rec_scr: [{ v: "/pin", m: "all" }] });
                var clickedAt = 0;
                cy.window().then((win) => win.Countly.track_clicks());
                visitorClick("#a");
                visitorClick("#a");
                cy.window().then((win) => {
                    clickedAt = Date.now();
                    expect(JSON.stringify(win.Countly._internals.getLocalQueues()), "at once").to.not.include("[CLY]_action");
                    if (then) {
                        then(win);
                    }
                });
                cy.wait(2300);
                queuedEvents().then((events) => {
                    var clicks = events.filter((e) => e.event.key === "[CLY]_action" && e.event.segmentation.type !== "scroll");
                    expect(listed(clicks.map((click) => click.event))).to.deep.equal(expected);
                    clicks.forEach((click) => {
                        expect(click.device_id).to.equal("visitor");
                        expect(click.event.timestamp).to.be.within(clickedAt - 2000, clickedAt);
                    });
                });
            });
        });

        it("an error click only when the screen of its click did not turn out to be hidden, though the error comes later", () => {
            openWith("<button id='a'>A</button><button id='b'>B</button>", { rec_st: study(true), rec_scr: [{ v: "/pin", m: "all" }] }, NO_CRASHES);
            var fail = () => cy.window().then((win) => win.dispatchEvent(new win.ErrorEvent("error", { message: "failed", error: new win.Error("failed") })));
            visitorClick("#a");
            cy.wait(1300);
            fail();
            visitorClick("#b");
            cy.window().then((win) => {
                win.history.pushState({}, "", "/pin");
                win.document.body.innerHTML = "<button id='one'>1</button>";
            });
            cy.wait(1300);
            fail();
            clickActions().then((actions) => expect(listed(actions)).to.deep.equal(["click button#a A found", "error_click button#a A found"]));
        });

        it("at once when the page goes away, also where the SDK keeps its events in a storage of the site", () => {
            openPage([], { storage: "own", behavior_settings: { c: { rec_st: study(true), rec_scr: [{ v: "/pin", m: "all" }] } } }, false);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            visitorClick("#pay");
            cy.window().then((win) => {
                win.dispatchEvent(new win.Event("pagehide"));
                expect(win.localStorage.getItem("own " + hp.appKey + "/cly_event")).to.include("[CLY]_action");
            });
        });

        it("at once when the visitor goes to another tab or app, as a phone can end the page without a word: one that the site tracks itself", () => {
            openWith("<button id='a'>A</button>", { rec_scr: [{ v: "/pin", m: "all" }] });
            cy.window().then((win) => win.Countly.track_clicks());
            visitorClick("#a");
            cy.window().then((win) => {
                Object.defineProperty(win.document, "hidden", { configurable: true, get: () => true });
                win.document.dispatchEvent(new win.Event("visibilitychange"));
                var requests = win.Countly._internals.getLocalQueues().requestQ;
                expect(listed(requests.flatMap((request) => JSON.parse(request.events || "[]")).filter((event) => event.key === "[CLY]_action"))).to.deep.equal(["click button#a A"]);
            });
        });

        [
            { name: "that the site tracks itself", isTracked: true, hidden: [] },
            { name: "that the site tracks itself while the project hides screens", isTracked: true, hidden: [{ v: "/pin", m: "all" }] },
            { name: "that the site does not track", isTracked: false, hidden: [] },
            { name: "that the site does not track while the project hides screens", isTracked: false, hidden: [{ v: "/pin", m: "all" }] }
        ].forEach(({ name, isTracked, hidden }) => {
            it("on a link, though the page goes away for it: one " + name, () => {
                openWith("<a id='next' href='recording.html?keep=1'>Next page</a>", { rec_st: study(true), rec_scr: hidden });
                if (isTracked) {
                    cy.window().then((win) => win.Countly.track_clicks());
                }
                visitorClick("#next");
                cy.location("search").should("equal", "?keep=1");
                cy.window().its("Countly.recording.version").should("equal", "0.1.0");
                clickActions().then((actions) => {
                    expect(listed(actions)).to.deep.equal(["click a#next Next page" + (isTracked ? "" : " found")]);
                    checkSegments(actions);
                });
            });
        });

        it("of a trigger's window too only when their screen does not turn out to be hidden", () => {
            openWith("<button id='a'>A</button><button id='b'>B</button>", { rec_scr: [{ v: "/pin", m: "all" }] });
            visitorClick("#a");
            cy.wait(1500);
            visitorClick("#b");
            cy.window().then((win) => {
                win.Countly.recording.send({ after: 3 });
                win.history.pushState({}, "", "/pin");
                win.document.body.innerHTML = "<button id='one'>1</button>";
            });
            cy.wait(1300);
            recordedClicks().then((clicks) => expect(names(clicks)).to.deep.equal(["button#a"]));
        });

        it("not when another user goes on before the trigger", () => {
            openWith("<button id='a'>A</button><button id='b'>B</button>", {});
            visitorClick("#a");
            cy.window().then((win) => win.Countly.change_id("next", false));
            visitorClick("#b");
            cy.window().then((win) => win.Countly.recording.send({ after: 1 }));
            recordedClicks().then((clicks) => {
                expect(names(clicks)).to.deep.equal(["button#b"]);
                expect(clicks[0].device_id).to.equal("next");
            });
        });

        it("of the page before too, when the trigger comes on the next one, and once", () => {
            openWith("<button id='a'>A</button>", {}, { window: 30 });
            [1, 2, 3, 4].forEach(() => visitorClick("#a"));
            var clickedAt = 0;
            cy.then(() => {
                clickedAt = Date.now();
            });
            [1, 2].forEach(() => {
                cy.wait(500);
                cy.visit("./cypress/fixtures/recording.html?keep=1");
                cy.window().its("Countly.recording").invoke("status").its("bufferedMs").should("be.above", 500);
                cy.window().then((win) => win.Countly.recording.send({ after: 1 }));
                cy.wait(1500);
            });
            clickActions().then((actions) => {
                expect(listed(actions)).to.deep.equal(["click button#a A found", "click button#a A found", "click button#a A found", "click button#a A found", "rage_click button#a A found"]);
                actions.forEach((action) => expect(action.timestamp).to.be.within(clickedAt - 1500, clickedAt));
            });
        });

        [
            { name: "that the page in between told of", isTold: true },
            { name: "that no other page told of", isTold: false }
        ].forEach(({ name, isTold }) => {
            it("once when the browser brings the page back and a trigger comes: one " + name, () => {
                openWith("<p id='a'>Before</p><p id='b'>After</p>", {}, { window: 30 });
                visitorClick("#a");
                cy.wait(500);
                cy.window().then((win) => {
                    win.dispatchEvent(new win.PageTransitionEvent("pagehide", { persisted: true }));
                    // the next page of the tab: in a frame, which has the storage of the tab too
                    win.document.body.insertAdjacentHTML("beforeend", "<iframe id='next' src='recording.html?keep=1'></iframe>");
                });
                cy.get("#next").should(($frame) => {
                    expect($frame[0].contentWindow.Countly.recording.status().bufferedMs).to.be.above(500);
                }).then(($frame) => {
                    if (isTold) {
                        $frame[0].contentWindow.Countly.recording.send({ after: 0 });
                    }
                    $frame[0].remove();
                });
                cy.window().then((win) => {
                    win.dispatchEvent(new win.PageTransitionEvent("pageshow", { persisted: true }));
                    // (at once, as a view that is a trigger does)
                    win.Countly.recording.send({ after: 3 });
                });
                cy.wait(500);
                visitorClick("#b");
                clickActions().then((actions) => expect(listed(actions)).to.deep.equal(["click p#a Before found", "click p#b After found"]));
            });
        });

        it("not for the next user, when one goes on right as the browser brings the page back", () => {
            openWith("<p id='a'>A</p>", {}, { window: 30 });
            visitorClick("#a");
            cy.wait(500);
            cy.window().then((win) => {
                win.dispatchEvent(new win.PageTransitionEvent("pagehide", { persisted: true }));
                win.dispatchEvent(new win.PageTransitionEvent("pageshow", { persisted: true }));
                win.Countly.recording.send({ after: 1 });
                win.Countly.change_id("next", false);
            });
            recordedClicks().should("have.length", 0);
        });

        ["beforeunload", "pagehide"].forEach((moment) => {
            it("once when a trigger comes as the page closes, in a listener of the site for " + moment + ", and another one on the next page", () => {
                openWith("<p id='a'>A</p>", {}, { window: 30 });
                visitorClick("#a");
                // (the part with it is stored by then)
                cy.wait(2500);
                cy.window().then((win) => win.addEventListener(moment, () => win.Countly.recording.send({ after: 0 })));
                visitPage("recording.html?keep=1");
                cy.window().its("Countly.recording").invoke("status").its("bufferedMs").should("be.above", 500);
                cy.window().then((win) => win.Countly.recording.send({ after: 0 }));
                clickActions().then((actions) => expect(listed(actions)).to.deep.equal(["click p#a A found"]));
            });
        });

        it("not on what is hidden or on a hidden screen, nor when the keyboard or a script made them, and one that the site tracks as without a recorder", () => {
            openWith("<div id='pad'><button id='five' class='cly-mask'>5</button> <button id='six' class='cly-mask'>6</button> <button id='eight' class='cly-mask'>8</button></div><div class='cly-block' id='card'><button id='number'>4111</button></div><div class='cly-mask' id='host'></div><button id='open'>Open</button>",
                { rec_st: study(true), rec_scr: [{ v: "/pin", m: "all" }] });
            cy.window().then((win) => {
                win.document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<button>7</button>";
                win.document.getElementById("open").addEventListener("click", (event) => {
                    win.clickedWithKey = event.isTrusted && event.detail === 0;
                });
                // no mouse events then, only the click
                win.document.getElementById("eight").addEventListener("pointerdown", (event) => event.preventDefault());
                win.Countly.track_clicks();
            });
            // (the site takes one a second)
            var oneSecond = () => cy.wait(1100);
            visitorClick("#five");
            oneSecond();
            // it ends on another key: a click on the pad, which is not hidden itself
            visitorClick("#five", "#six");
            oneSecond();
            visitorClick("#number");
            visitorClick("#eight");
            visitorClick((doc) => doc.getElementById("host").shadowRoot.querySelector("button"));
            oneSecond();
            cy.get("#open").focus();
            cy.press(Cypress.Keyboard.Keys.SPACE);
            cy.window().its("clickedWithKey").should("equal", true);
            oneSecond();
            cy.window().then((win) => {
                win.document.getElementById("open").click();
                clickOn(win, win.document.getElementById("open"), 4);
            });
            oneSecond();
            cy.window().then((win) => win.history.pushState({}, "", "/pin"));
            visitorClick("#open");
            cy.wait(2500);
            clickActions().then((actions) => {
                expect(listed(actions)).to.deep.equal(["click", "click", "click", "click", "click", "click"]);
                actions.forEach((action) => expect(Object.keys(action.segmentation).sort()).to.deep.equal(["domain", "height", "type", "view", "width", "x", "y"]));
            });
        });

        it("at most 50 in a chunk", () => {
            openWith("<button id='a'>A</button>", { rec_st: study(true) }, { keyframe_interval: 60 });
            for (var i = 0; i < 55; i++) {
                visitorClick("#a");
            }
            // (of any type)
            clickActions().should("have.length", 50);
        });

        it("once for a label and its field, and with the name of what holds both places when the button comes up elsewhere", () => {
            openWith("<p><label id='terms'><input type='checkbox' id='ok'> I agree to all of the terms</label></p><div id='bar'><button id='left'>Left</button> <button id='right'>Right</button></div>", { rec_st: study(true) });
            visitorClick("#terms");
            cy.get("#ok").should("be.checked");
            visitorClick("#left", "#right");
            recordedClicks().then((clicks) => {
                expect(names(clicks)).to.deep.equal(["label#terms", "div#bar"]);
                expect(words(clicks)).to.deep.equal(["I agree to all of the terms", undefined]);
            });
        });

        it("on something in a button with the name and the words of the button, whatever type they are and whoever finds them", () => {
            openWith("<div class='tools'><button class='icon add'><span>Add</span></button></div>", { rec_st: study(true) });
            cy.window().then((win) => win.Countly.track_clicks(null, { rage: true }));
            [1, 2, 3, 4].forEach(() => visitorClick(".tools span"));
            cy.wait(2500);
            clickActions().then((actions) => {
                var name = " body > div.tools > button.icon.add Add";
                expect(listed(actions)).to.deep.equal(["click" + name, "click" + name + " found", "click" + name + " found", "click" + name + " found", "dead_click" + name + " found", "rage_click" + name]);
            });
        });

        it("with its words in the order they are read, also in a web component, at most 64 characters of them and no half one", () => {
            openWith("<style>#mails::before{content:'New'}</style><button id='mails'>mails <b>from</b> Kim</button><p><shop-button>Order</shop-button></p>"
                + "<button id='long'>" + "x".repeat(63) + "\u{1F600} more</button><input id='search' placeholder='Search here'><input id='typed' value='secret'><button id='bare' style='width:20px;height:20px'></button>", { rec_st: study(true) });
            cy.window().then((win) => {
                win.document.querySelector("shop-button").attachShadow({ mode: "open" }).innerHTML = "<button><slot></slot> now</button>";
            });
            // nothing on the page says so: the next full picture of it has the component's own markup
            cy.wait(2500);
            ["#mails", "shop-button", "#long", "#search", "#typed", "#bare"].forEach((selector) => visitorClick(selector));
            recordedClicks().then((clicks) => {
                expect(words(clicks)).to.deep.equal(["New mails from Kim", "Order now", "x".repeat(63), "Search here", undefined, undefined]);
                expect(clicks[4].event.segmentation).to.not.have.property("txt");
            });
        });

        it("with only the words of its own when it is no link and no button: a paragraph has its text, what just holds others has none", () => {
            openWith("<div id='part' style='height:400px'><p id='text'>Read <b>more</b> about it</p><button id='pay'><span>Pay</span> now</button></div>", { rec_st: study(true) });
            ["#text", "#part", "#pay"].forEach((selector) => visitorClick(selector));
            recordedClicks().then((clicks) => {
                expect(names(clicks)).to.deep.equal(["p#text", "div#part", "button#pay"]);
                expect(words(clicks)).to.deep.equal(["Read about it", undefined, "Pay now"]);
            });
        });

        [
            { mask: "inputs", expected: ["Write to jane@example.com", "Continue to payment", "Shown in whole"] },
            { mask: "sensitive", expected: ["Write to [email]", "Continue to payment", "Shown in whole"] },
            { mask: "partial", expected: ["Write to [email]", "Conti*** ** *******", "Shown in whole"] },
            { mask: "strict", expected: [undefined, undefined, "Shown in whole"] },
            { mask: undefined, expected: ["Write to [email]", "Continue to payment", "Shown in whole"] }
        ].forEach(({ mask, expected }) => {
            it("with the words as the recording shows them, " + (mask ? "with the masking level " + mask : "without a masking level"), () => {
                openWith("<p><button id='mail'>Write to jane@example.com</button></p><p><button id='pay'>Continue to payment</button></p><p><button id='shown' class='cly-show'>Shown in whole</button></p>", { rec_mask: mask, rec_st: study(true) });
                ["#mail", "#pay", "#shown"].forEach((selector) => visitorClick(selector));
                recordedClicks().then((clicks) => expect(words(clicks)).to.deep.equal(expected));
            });
        });

        it("without words that the page masks between the click and the trigger", () => {
            openWith("<button id='a'>Account 12</button><button id='b'>Close</button>", {});
            visitorClick("#a");
            visitorClick("#b");
            cy.wait(2500);
            visitorClick("#a");
            cy.window().then((win) => {
                win.Countly.recording.mask(win.document.getElementById("a"));
                win.Countly.recording.send({ after: 1 });
            });
            recordedClicks().then((clicks) => {
                expect(names(clicks)).to.deep.equal(["button#a", "button#b", "button#a"]);
                expect(words(clicks)).to.deep.equal([undefined, "Close", undefined]);
            });
        });

        [
            { name: "without the words when the masking becomes stricter before the error", then: () => deliverServerSettings({ rec_st: study(true), rec_mask: "strict" }), expected: ["click button#a A", "error_click button#a"] },
            { name: "not when the masking becomes stricter before the error, and the site looks for none", then: () => deliverServerSettings({ rec_st: study(true), rec_mask: "strict" }), isFound: true, expected: ["click button#a A found"] },
            { name: "not when another user goes on before the error, and the site looks for none", then: (win) => win.Countly.change_id("next", false), isFound: true, expected: ["click button#a A found"] }
        ].forEach(({ name, then, isFound, expected }) => {
            it("an error click " + name, () => {
                openWith("<button id='a'>A</button>", { rec_st: study(true) });
                cy.window().then((win) => {
                    if (!isFound) {
                        win.Countly.track_clicks(null, { error: true });
                    }
                });
                visitorClick("#a");
                cy.window().then((win) => then(win));
                cy.wait(500);
                cy.window().then((win) => win.dispatchEvent(new win.ErrorEvent("error", { message: "failed", error: new win.Error("failed") })));
                clickActions().then((actions) => expect(listed(actions)).to.deep.equal(expected));
            });
        });

        // (Cypress can not make Firefox click in a frame)
        it("not in a frame whose document the site watches, as a recording does not show it", { browser: "!firefox" }, () => {
            openWith("<iframe style='position:fixed;left:0;top:0;width:300px;height:100px;border:0'></iframe>", { rec_st: study(true) });
            cy.window().then((win) => {
                var inFrame = win.document.querySelector("iframe").contentDocument;
                inFrame.body.innerHTML = "<p id='text'>Some text</p>";
                win.Countly.track_clicks(inFrame, { rage: true });
            });
            [1, 2, 3, 4].forEach(() => visitorClick((doc) => doc.querySelector("iframe").contentDocument.getElementById("text")));
            clickActions().then((actions) => {
                expect(listed(actions)).to.deep.equal(["click", "rage_click p#text"]);
            });
        });

        it("an error click without words that the page masks between the click and the error", () => {
            openWith("<button id='a'>Account 12</button>", { rec_st: study(true) });
            cy.window().then((win) => win.Countly.track_clicks(null, { error: true }));
            visitorClick("#a");
            cy.window().then((win) => {
                win.Countly.recording.mask(win.document.getElementById("a"));
                win.dispatchEvent(new win.ErrorEvent("error", { message: "failed", error: new win.Error("failed") }));
            });
            clickActions().then((actions) => expect(listed(actions)).to.deep.equal(["click button#a Account 12", "error_click button#a"]));
        });

        it("and starts no recording by them, only by those that the site tracks itself", () => {
            var startsOf = (events) => events.filter((e) => e.event.key === "[CLY]_recording_start").map((e) => e.event.segmentation.trigger);
            openWith(EVERY_WAY, { rec_te: ["[CLY]_action", "[CLY]_recording_start"] }, NO_CRASHES);
            clickInEveryWay();
            cy.window().then((win) => win.Countly.recording.send({ after: 1 }));
            visitorClick("#still");
            cy.wait(3500);
            queuedEvents().then((events) => {
                expect(listed(events.map((e) => e.event).filter((event) => event.key === "[CLY]_action"))).to.deep.equal(FOUND.concat("click button#still Pay now found", "dead_click button#still Pay now found").sort());
                expect(startsOf(events)).to.deep.equal(["api"]);
            });
            cy.window().then((win) => win.Countly.track_clicks());
            visitorClick("#text");
            cy.wait(1000);
            queuedEvents().then((events) => expect(startsOf(events)).to.deep.equal(["api", "event"]));
        });

        describe("and of its changed fields and sent forms", () => {
            // boxes to check, by their ids
            var boxes = (ids) => ids.map((id) => "<input type='checkbox' id='" + id + "'>").join(" ");
            var told = (inputs) => inputs.map((input) => input.event.segmentation);

            it("each with its name, and nothing of what was entered in any request, with the consents of the recording and of forms", () => {
                var sent = readChunkContents();
                openWith("<form id='signup'><input id='nick'><input id='code' autocomplete='one-time-code'><textarea id='note'></textarea><select id='plan'><option>Free</option><option>Paid</option></select>"
                    + boxes(["terms"]) + "<button id='send'>Send</button></form><input id='coupon' form='signup'><p class='tools'><input class='search'></p>", { rec: undefined, rec_st: study(true), cet: false, ew: ["another"], lvs: 5 }, {}, true);
                sent.watch();
                var from = 0;
                var stream = null;
                var view = null;
                cy.window().then((win) => {
                    from = Date.now();
                    stream = win.sessionStorage.getItem("cly_rsid");
                    view = win.Countly.getViewUrl();
                    win.document.getElementById("signup").addEventListener("submit", (event) => event.preventDefault());
                });
                pressAndLeave("#coupon", ["o", "t", "t", "e", "r"]);
                cy.window().then((win) => win.Countly.add_consent(["forms"]));
                pressAndLeave("#nick", ["z", "e", "b", "r", "a"]);
                pressAndLeave("#code", ["t", "i", "g", "e", "r"]);
                pressAndLeave("#note", ["l", "l", "a", "m", "a"]);
                // (an arrow key opens the list on macOS)
                pressAndLeave("#plan", ["P"]);
                visitorClick("#terms");
                pressAndLeave("#coupon", ["k", "o", "a", "l", "a"]);
                pressAndLeave(".search", ["p", "a", "n", "d", "a"]);
                // left as it was
                pressAndLeave("#nick", []);
                visitorClick("#send");
                cy.wait(2500);
                recordedInputs().then((inputs) => {
                    var input = (sel, form) => Object.assign({ type: "input", sel: sel, view: view, source: "session-replay" }, form ? { form: form } : {});
                    expect(told(inputs)).to.deep.equal([
                        input("input#nick", "form#signup"), input("input#code", "form#signup"), input("textarea#note", "form#signup"), input("select#plan", "form#signup"),
                        input("input#terms", "form#signup"), input("input#coupon", "form#signup"), input("body > p.tools > input.search"), { type: "submit", sel: "form#signup", view: view, source: "session-replay" }
                    ]);
                    inputs.forEach((one, i) => {
                        expect(one).to.include({ device_id: "visitor", rsid: stream });
                        expect(one.event.count).to.equal(1);
                        expect(one.event.timestamp).to.be.within(i ? inputs[i - 1].event.timestamp : from, Date.now());
                    });
                });
                cy.fetch_local_request_queue().then((rq) => sent.read().then(({ chunks }) => {
                    var all = JSON.stringify(rq) + chunks.join();
                    expect(all).to.include("input#nick").and.include("Send");
                    ["zebra", "tiger", "llama", "koala", "panda", "otter", "Paid"].forEach((entered) => expect(all, entered).to.not.include(entered));
                    // (the clicks need a consent of their own)
                    expect(JSON.stringify(rq)).to.not.include("button#send");
                }));
            });

            [{ name: "nothing opened a recording", c: {} }, { name: "a study records that does not collect interactions", c: { rec: false, rec_st: study(false) } }].forEach(({ name, c }) => {
                it("not while " + name, () => {
                    openWith("<form id='f'>" + boxes(["a"]) + "</form>", c);
                    visitorClick("#a");
                    cy.window().then((win) => {
                        expect(win.document.getElementById("a").checked).to.equal(true);
                        win.document.getElementById("f").addEventListener("submit", (event) => event.preventDefault());
                        win.document.getElementById("f").requestSubmit();
                    });
                    recordedInputs().should("have.length", 0);
                });
            });

            it("when a trigger opens a recording: those kept in its window, each with its own time, then each until it closes, and each once", () => {
                openWith(boxes(["a", "b", "c", "d", "e"]), {});
                var times = [];
                var checkAndNote = (selector) => visitorClick(selector).then(() => times.push(Date.now()));
                checkAndNote("#a");
                cy.wait(2500);
                checkAndNote("#b");
                recordedInputs().should("have.length", 0);
                cy.window().then((win) => win.Countly.recording.send({ after: 4 }));
                checkAndNote("#c");
                // another recording of the same seconds
                cy.window().then((win) => win.Countly.recording.send({ after: 1 }));
                checkAndNote("#d");
                cy.wait(4500);
                checkAndNote("#e");
                recordedInputs().then((inputs) => {
                    expect(names(inputs)).to.deep.equal(["input#a", "input#b", "input#c", "input#d"]);
                    inputs.forEach((input, i) => expect(input.event.timestamp, "the time of " + names(inputs)[i]).to.be.within(times[i] - 500, times[i]));
                });
            });

            it("not where the page masks, blocks or asks to leave out what is entered, nor on a hidden screen, nor when a script says so", () => {
                openWith("<div class='cly-mask'>" + boxes(["masked"]) + "</div><input type='checkbox' id='mask' class='cly-mask'><div class='cly-block'>" + boxes(["blocked"]) + "</div>"
                    + "<div class='cly_user_ignore'>" + boxes(["ignored"]) + "</div><input type='checkbox' id='ignore' class='cly_user_ignore'>"
                    + "<form id='hidden' class='cly-mask'></form><form id='left' class='cly_user_ignore'></form><form id='odd'><input name='tagName'>" + boxes(["unread"]) + "</form><form id='plain'>" + boxes(["shown"]) + "</form>",
                { rec_st: study(true), rec_scr: [{ v: "/pin", m: "all" }] });
                cy.window().then((win) => {
                    [...win.document.forms].forEach((form) => form.addEventListener("submit", (event) => event.preventDefault()));
                });
                ["#masked", "#mask", "#blocked", "#ignored", "#ignore", "#unread", "#shown"].forEach((selector) => visitorClick(selector));
                cy.window().then((win) => {
                    var doc = win.document;
                    ["masked", "mask", "blocked", "ignored", "ignore", "unread", "shown"].forEach((id) => expect(doc.getElementById(id).checked, id).to.equal(true));
                    ["hidden", "left", "odd", "plain"].forEach((id) => doc.getElementById(id).requestSubmit());
                    doc.getElementById("shown").dispatchEvent(new win.Event("change", { bubbles: true }));
                    doc.getElementById("plain").dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
                });
                // (what is told of waits a second while the project hides screens)
                cy.wait(1300);
                cy.window().then((win) => win.history.pushState({}, "", "/pin"));
                visitorClick("#shown");
                cy.wait(1300);
                visitorClick("#shown");
                cy.wait(1300);
                recordedInputs().then((inputs) => {
                    expect(told(inputs).map((input) => [input.type, input.sel, input.form])).to.deep.equal([["input", "input#shown", "form#plain"], ["submit", "form#plain", undefined]]);
                });
            });

            it("not when the screen turns out to be hidden", () => {
                openWith(boxes(["a", "b"]), { rec_st: study(true), rec_scr: [{ v: "/pin", m: "all" }] });
                visitorClick("#a");
                cy.wait(1300);
                visitorClick("#b");
                cy.window().then((win) => {
                    win.history.pushState({}, "", "/pin");
                    win.document.body.innerHTML = "<button id='one'>1</button>";
                });
                cy.wait(1300);
                recordedInputs().then((inputs) => expect(names(inputs)).to.deep.equal(["input#a"]));
            });
        });
    });

    describe("loaded before init", () => {
        it("attaches during init, so the page's first view carries the tab's stream", () => {
            var uploads = acceptUploads();
            uploads.openedAt = Date.now();
            openBeforeInit({ recording: { keyframe_interval: 2 } }, { consent: true });
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            queuedView("landing").then((view) => {
                cy.window().then((win) => {
                    var stream = win.sessionStorage.getItem("cly_rsid");
                    expect(stream).to.match(/^s[0-9a-f]{24}$/);
                    expect(view.rsid).to.equal(stream);
                });
            });
            cy.wrap(uploads).should("have.length", 0);
        });

        it("before the server's settings arrive, the first view carries the stream, and a study they start records on it", () => {
            var uploads = acceptUploads();
            var study = { id: "study_late", until: Date.now() + 3600000, md: 600, idle: 300, ia: false, av: false };
            var stream = null;
            openBeforeInit({ recording: { keyframe_interval: 2 } }, { consent: true, late: true });
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", false);
            queuedView("landing").then((view) => {
                cy.window().then((win) => {
                    stream = win.sessionStorage.getItem("cly_rsid");
                    expect(view.rsid, "the first view, before any setting").to.equal(stream);
                    expect(win.Countly.recording.status().study).to.equal(null);
                });
            });
            deliverServerSettings({ rec: false, rec_st: study });
            cy.window().its("Countly.recording").invoke("status").its("study.id").should("equal", "study_late");
            cy.wrap(null, { timeout: 10000 }).should(() => {
                var chunk = uploads.find((u) => u.meta && u.meta.study === "study_late");
                expect(chunk, "a chunk of the study recording").to.exist;
                expect(chunk.fields.stream).to.equal(stream);
            });
            cy.window().then((win) => {
                win.Countly.add_event({ key: "while_recording" });
            });
            // the heartbeat turns the event into a request
            cy.wait(1500);
            queuedEvents().then((events) => {
                expect(events.find((e) => e.event.key === "while_recording").rsid).to.equal(stream);
            });
            cy.window().then((win) => {
                win.Countly.recording.stop();
            });
        });

        it("when the server's settings record nothing, the requests after them carry no stream", () => {
            var uploads = acceptUploads();
            uploads.openedAt = Date.now();
            openBeforeInit({}, { consent: true, late: true });
            queuedView("landing").then((view) => {
                expect(view.rsid, "the first view, before the settings").to.match(/^s[0-9a-f]{24}$/);
            });
            deliverServerSettings({ rec: false });
            cy.window().then((win) => {
                expect(win.Countly.recording.status().buffering).to.equal(false);
                win.Countly.add_event({ key: "after_settings" });
            });
            cy.wait(1500);
            queuedEvents().then((events) => {
                expect(events.find((e) => e.event.key === "after_settings").rsid).to.equal(undefined);
            });
            cy.wrap(uploads).should("have.length", 0);
        });
    });

    describe("on a multi-page site", () => {
        it("a recording sent on the next page holds the page before it up to the moment it closed", () => {
            var uploads = acceptUploads();
            var conf = { recording: { keyframe_interval: 2, after: 1 } };
            var rid = null;
            var stream = null;
            var hiddenAt = null;
            openPage(uploads, conf, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            // the timer seals a chunk at 2 s; the second is still open when the page closes at 3 s
            cy.wait(3000);
            cy.window().then((win) => {
                stream = win.sessionStorage.getItem("cly_rsid");
                win.addEventListener("pagehide", () => {
                    hiddenAt = Date.now();
                });
            });
            // the next page of the visit, in the same tab
            cy.visit("./cypress/fixtures/recording.html?keep=1&consent=1&c=" + encodeURIComponent(JSON.stringify(conf)));
            cy.window().its("Countly.recording.version").should("equal", "0.1.0");
            cy.window().its("Countly.recording").invoke("status").its("bufferedMs").should("be.above", 3000);
            cy.window().then((win) => {
                expect(win.sessionStorage.getItem("cly_rsid"), "the tab's stream goes on").to.equal(stream);
                // what the closing page kept for this one is in the buffer now, not left in the tab's storage
                expect(Object.keys(win.sessionStorage).filter((key) => key.indexOf("cly_rec_buf:") === 0)).to.deep.equal([]);
                rid = win.Countly.recording.send({ reason: "next page", after: 1 });
            });
            recordingUploads(uploads, () => rid).then((chunks) => {
                checkChunks(chunks, stream);
                expect(hiddenAt, "the first page closed").to.be.a("number");
                var before = chunks.filter((chunk) => Number(chunk.fields.ct0) < hiddenAt);
                // the timer's chunk, and the one sealed as the page closed, which reaches its last moment
                expect(before.length, "chunks of the first page").to.be.at.least(2);
                expect(Number(before[before.length - 1].fields.ct1), "the first page's last chunk ends as it closed").to.be.at.least(hiddenAt - 100);
            });
        });

        [
            { name: "another user", conf: { device_id: "next", clear_stored_id: true }, next: { app_key: hp.appKey, device_id: "next" } },
            { name: "another app of the site", conf: { app_key: "ANOTHER_APP_KEY" }, next: { app_key: "ANOTHER_APP_KEY", device_id: "recording-tester" } }
        ].forEach(({ name, conf, next }) => {
            it("a next page of " + name + " has a stream of its own from the start of its session on, and nothing of the page before", () => {
                var uploads = acceptUploads();
                var streamBefore = null;
                var openedAt = null;
                openPage(uploads, { recording: { keyframe_interval: 2 } }, false);
                cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
                cy.wait(2500);
                cy.window().then((win) => {
                    streamBefore = win.sessionStorage.getItem("cly_rsid");
                });
                conf = Object.assign({ recording: { keyframe_interval: 2 }, behavior_settings: { c: turnedOn() }, manual_session_control: false }, conf);
                cy.visit("./cypress/fixtures/recording_before_init.html?keep=1&c=" + encodeURIComponent(JSON.stringify(conf)), {
                    onBeforeLoad: () => {
                        openedAt = Date.now();
                    }
                });
                cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
                cy.window().then((win) => {
                    next.stream = win.sessionStorage.getItem("cly_rsid");
                    expect(next.stream).to.match(/^s[0-9a-f]{24}$/).and.not.equal(streamBefore);
                    next.rid = win.Countly.recording.send({ after: 1 });
                });
                recordingUploads(uploads, () => next.rid).then((chunks) => {
                    chunks.forEach((chunk) => {
                        expect(chunk.fields).to.include(next);
                        expect(Number(chunk.fields.ct0), "when it starts").to.be.at.least(openedAt);
                    });
                });
                cy.fetch_local_request_queue(next.app_key).then((rq) => {
                    var requests = rq.filter((r) => r.device_id === next.device_id);
                    expect(requests.some((r) => r.begin_session), "the start of the session").to.equal(true);
                    expect([...new Set(requests.map((r) => r.rsid))], "the streams its requests name").to.deep.equal([next.stream]);
                });
            });
        });

        it("the stream goes on after a merge, on the next page too", () => {
            var stream = null;
            openPage([], { recording: { keyframe_interval: 2 } }, false);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                stream = win.sessionStorage.getItem("cly_rsid");
                win.Countly.change_id("signed-in", true);
                expect(win.sessionStorage.getItem("cly_rsid")).to.equal(stream);
            });
            cy.visit("./cypress/fixtures/recording.html?keep=1");
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                expect(win.Countly.get_device_id()).to.equal("signed-in");
                expect(win.sessionStorage.getItem("cly_rsid")).to.equal(stream);
            });
        });

        it("withdrawing the consent on the next page drops what the closing page kept for it", () => {
            var uploads = acceptUploads();
            var kept = () => cy.window().then((win) => Object.keys(win.sessionStorage).filter((key) => key.indexOf("cly_rec_buf:") === 0));
            openPage(uploads, { require_consent: true, recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.wait(1000);
            // the next page records nothing itself, so what the first one kept stays where it was put
            cy.window().then((win) => {
                win.localStorage.setItem(hp.appKey + "/cly_config", JSON.stringify({ v: 2, t: Date.now(), c: { rec: false } }));
            });
            cy.visit("./cypress/fixtures/recording.html?keep=1&consent=1&c=" + encodeURIComponent(JSON.stringify({ require_consent: true })));
            cy.window().its("Countly.recording.version").should("equal", "0.1.0");
            kept().should("have.length", 1);
            cy.window().then((win) => {
                win.Countly.remove_consent("session-replay");
            });
            kept().should("have.length", 0);
        });
    });

    describe("the scene", () => {
        /** @returns {Cypress.Chainable<Array>} the chunks the buffer's mirror keeps, oldest first */
        function sealedRows() {
            return cy.window().then((win) => new Cypress.Promise((resolve) => {
                var req = win.indexedDB.open("countly_recordings");
                req.onsuccess = () => {
                    var all = req.result.transaction("buffer").objectStore("buffer").getAll();
                    all.onsuccess = () => {
                        req.result.close();
                        resolve(all.result);
                    };
                };
            })).then((rows) => rows.sort((a, b) => a.t0 - b.t0));
        }
        /**
         * The nodes of the chunks the buffer's mirror keeps, each as its last frame drew it.
         * @returns {Cypress.Chainable<Map>} id -> {id, parent, kind, x, y, w, h, style, text, flags}
         */
        function sealedNodes() {
            return sealedRows().then((rows) => {
                var nodes = new Map();
                rows.forEach((row) => {
                    var data = row.chunk.data;
                    data.frames.forEach((frame) => {
                        frame[5].forEach((id) => nodes.delete(id));
                        frame[4].forEach((n) => nodes.set(n[0], { id: n[0], parent: n[1], kind: n[2], x: n[3], y: n[4], w: n[5], h: n[6], style: data.styles[n[7]], text: n[8], flags: n[9] }));
                    });
                });
                return nodes;
            });
        }
        const texts = (nodes) => [...nodes.values()].map((n) => n.text).filter(Boolean);
        /** @returns {string} what is given as JSON, without the times in it, which can have any digits */
        const withoutTimes = (value) => JSON.stringify(value).replace(/\b\d{13}\b/g, "0");

        it("draws a closed <details> as its summary only, and what it holds once it opens", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var details = win.document.createElement("details");
                details.id = "faq";
                details.innerHTML = "<summary>How is Enterprise priced?</summary><p>Per deployment, billed annually.</p>";
                win.document.body.appendChild(details);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                expect(texts(nodes)).to.include("How is Enterprise priced?");
                expect(texts(nodes), "a closed answer is not drawn").not.to.include("Per deployment, billed annually.");
            });
            cy.window().then((win) => {
                win.document.getElementById("faq").open = true;
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                expect(texts(nodes), "the answer, once open").to.include("Per deployment, billed annually.");
            });
        });

        it("draws a text where it is: past the padding, under a block on its first line, with its line height", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var h = win.document.createElement("h1");
                h.id = "mixed";
                h.style.cssText = "padding: 24px; margin: 0; font-size: 32px; line-height: 40px; background: #111; color: #eee";
                h.innerHTML = "<span style=\"display: block\">Countly.</span>Product intelligence";
                win.document.body.appendChild(h);
                var d = win.document.createElement("h3");
                d.id = "padded";
                d.style.cssText = "padding: 24px; margin: 0; font-size: 32px; line-height: 40px";
                d.textContent = "Padded title";
                win.document.body.appendChild(d);
                var p = win.document.createElement("p");
                p.style.cssText = "margin: 0; font-size: 16px";
                p.textContent = "Plain paragraph";
                win.document.body.appendChild(p);
                var c = win.document.createElement("h2");
                c.id = "centred";
                c.style.cssText = "margin: 0; width: 600px; text-align: center; font-size: 20px; line-height: 24px";
                c.textContent = "Centred title";
                win.document.body.appendChild(c);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var block = all.find((n) => n.text === "Countly.");
                var text = all.find((n) => n.text === "Product intelligence");
                var heading = nodes.get(text.parent);
                expect(text.kind, "a text node of its own").to.equal(1);
                expect(heading.text, "the heading itself carries no text").to.equal(null);
                expect(text.x, "past the padding").to.be.within(heading.x + 22, heading.x + 26);
                expect(text.y, "on the second line, under the block").to.be.within(block.y + block.h - 1, block.y + block.h + 1);
                // beside an element, a text has its line's own box, as a paragraph's lines have
                expect(text.h, "its line box").to.be.within(40, 41);
                // alone in its element, it is as wide as the page drew it, for a replay to narrow a wider font to
                expect(all.find((n) => n.text === "Padded title").h, "its line box").to.be.within(40, 41);
                expect(text.style[10], "the line height").to.equal("40px");
                expect(text.style[0], "no background of its own").to.equal("rgba(0, 0, 0, 0)");
            });
            cy.window().then((win) => {
                // the text's own width in the page
                var range = win.document.createRange();
                range.selectNodeContents(win.document.getElementById("padded").firstChild);
                return range.getBoundingClientRect().width;
            }).then((width) => sealedNodes().then((nodes) => {
                var text = [...nodes.values()].find((n) => n.text === "Padded title");
                expect(text.w, "the text's width").to.equal(Math.ceil(width) + 1);
            }));
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                // a text at its box's corner stays in its element
                var plain = all.find((n) => n.text === "Plain paragraph");
                expect(plain.kind).to.equal(0);
                // centred text keeps the page's middle
                var centred = all.find((n) => n.text === "Centred title");
                var title = nodes.get(centred.parent);
                expect(centred.kind).to.equal(1);
                expect(centred.x + centred.w / 2, "the text's middle").to.be.within(title.x + title.w / 2 - 2, title.x + title.w / 2 + 2);
            });
        });

        it("keeps a paragraph whole, up to 2000 characters", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            var long = "Enterprise is priced per deployment. ".repeat(30).trim();
            var longer = "x".repeat(2500);
            cy.window().then((win) => {
                [long, longer].forEach((text) => {
                    var p = win.document.createElement("p");
                    p.textContent = text;
                    win.document.body.appendChild(p);
                });
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var shown = texts(nodes);
                expect(long.length, "the paragraph's length").to.be.above(1000);
                var lines = shown.filter((text) => text.includes("Enterprise") || long.includes(text));
                expect(lines.length, "the paragraph's lines").to.be.above(1);
                expect(lines.join(" "), "a 1100-character paragraph, whole").to.equal(long);
                expect(shown, "a longer one, cut at 2000").to.include("x".repeat(2000));
            });
        });

        it("says which way a text runs, where it is cut, what the stylesheet adds, and each border", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = ".edit::before{content:'['} .edit::after{content:']'} .cut{width:120px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}";
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<div dir='rtl'>\u0645\u0631\u062d\u0628\u0627.</div><div>Left to right.</div>"
                    + "<div class='cut'>A label far too long for the box it is in</div><div><span class='edit'>edit</span></div>"
                    + "<div style='border-bottom:2px solid rgb(1, 2, 3)'>Underlined heading</div>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var named = (text) => all.find((n) => n.text === text);
                expect(named("\u0645\u0631\u062d\u0628\u0627.").style[12], "right to left").to.equal("rtl");
                expect(named("Left to right.").style.length, "left to right: nothing added").to.equal(12);
                var cut = named("A label far too long for the box it is in");
                expect([cut.w, cut.flags & (16 | 64)], "cut with an ellipsis").to.deep.equal([120, 16 | 64]);
                var edit = named("edit");
                expect(named("[").x + named("[").w, "before the text").to.be.closeTo(edit.x, 2);
                expect(named("]").x, "after the text").to.be.closeTo(edit.x + edit.w, 2);
                expect(named("Underlined heading").style.slice(12), "its bottom border only").to.deep.equal(["", ";;2px solid rgb(1, 2, 3);"]);
            });
        });

        it("masks the copy a page draws of what is typed in a field, and no other text that reads the same", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.innerHTML = "<div style='position:relative;width:300px;height:30px'><div style='position:absolute;left:0;top:4px'>from:<span>janedoe</span></div>"
                    + "<input value='from:janedoe' style='position:absolute;left:0;top:0;width:300px;height:30px;color:transparent;border:0'><i style='position:absolute;left:150px;top:4px;z-index:2'>A menu over it</i></div>"
                    + "<div style='position:relative;height:40px'><code>let shown = 1;</code><textarea readonly style='position:absolute;inset:0;color:transparent'>let shown = 1;</textarea></div><p>Saved: <b>janedoe</b></p>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var shown = texts(nodes);
                expect(shown.filter((text) => text === "janedoe").length, "in the page's own text only").to.equal(1);
                expect(shown, "what else is drawn there").to.include.members(["A menu over it", "let shown = 1;"]);
                expect(shown, "the copy over the field").to.include("*******");
                expect(shown.join(" "), "nor the rest of it").to.not.include("from:");
            });
        });

        it("masks all a page draws over a code field it hides the text of", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.innerHTML = "<div style='position:relative;width:200px;height:30px'><b style='position:absolute;left:10px;top:4px'>4</b><b style='position:absolute;left:60px;top:4px'>7</b>"
                    + "<input autocomplete='one-time-code' value='47' style='position:absolute;left:0;top:0;width:200px;height:30px;color:transparent;border:0'></div><p>Enter the code</p>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var shown = texts(nodes);
                expect(shown.filter((text) => text === "4" || text === "7")).to.deep.equal([]);
                expect(shown).to.include("Enter the code");
            });
        });

        it("draws a web component from its own markup, what the page put in it, and what changes in it later", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var host = win.document.createElement("x-card");
                host.innerHTML = "Slotted text<i slot='unused'>Never drawn</i>";
                host.attachShadow({ mode: "open" }).innerHTML = "<p id='own'>Own text</p><slot></slot>";
                win.document.body.appendChild(host);
                win.setTimeout(() => {
                    host.shadowRoot.getElementById("own").textContent = "Own text, changed";
                }, 1000);
            });
            cy.wait(5000);
            sealedNodes().then((nodes) => {
                var shown = texts(nodes);
                expect(shown).to.include("Slotted text");
                expect(shown).to.include("Own text, changed");
                expect(shown).to.not.include("Never drawn");
            });
        });

        it("draws a text beside an element where it is, a list's markers, and code with its indent", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            var forkLeft;
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.innerHTML = "<button id='fork' style='width:200px'>Fork <b>987</b></button><ol start='4'><li>Fourth</li></ol><ul><li>Any</li></ul><pre>if (a) {\n    b();\n}</pre>";
                win.document.body.appendChild(box);
                var range = win.document.createRange();
                range.selectNodeContents(win.document.getElementById("fork").firstChild);
                forkLeft = range.getBoundingClientRect().left + win.scrollX;
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var fork = all.find((n) => n.text === "Fork");
                expect(fork.x, "the button's text, beside its count").to.be.closeTo(forkLeft, 1);
                expect(texts(nodes)).to.include.members(["4.", "\u2022", "if (a) {", "    b();"]);
                expect(all.find((n) => n.text === "4.").x).to.be.below(all.find((n) => n.text === "Fourth").x);
            });
        });

        it("says where a later element is painted, the page's own background, and draws an editor's text masked", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 4 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.documentElement.style.background = "rgb(24, 25, 27)";
                var box = win.document.createElement("div");
                box.innerHTML = "<header style='position:sticky;top:0;z-index:5;background:#fff'>Bar on top</header><section id='flow'><p>First</p></section><div contenteditable='true'>My private draft</div>";
                win.document.body.appendChild(box);
                win.setTimeout(() => {
                    var late = win.document.createElement("p");
                    late.textContent = "Loaded later";
                    win.document.getElementById("flow").appendChild(late);
                }, 1000);
            });
            cy.wait(5000);
            sealedRows().then((rows) => {
                var data = rows.map((row) => row.chunk.data);
                var nodes = data.flatMap((d) => d.frames.flatMap((f) => f[4].map((n) => ({ full: f[1], n: n, style: d.styles[n[7]] }))));
                var idOf = (text) => nodes.find((x) => x.n[8] === text).n[0];
                var late = nodes.find((x) => x.n[8] === "Loaded later");
                expect(late.full, "it came in a diff").to.equal(0);
                expect(late.n[10], "after what is before it on the page, not after the bar").to.equal(idOf("First"));
                var page = nodes.filter((x) => x.style[0] === "rgb(24, 25, 27)").pop();
                expect(page.n.slice(1, 5), "the page's background").to.deep.equal([0, 0, 0, 0]);
                expect(page.n[10], "painted first").to.equal(0);
                var shown = nodes.map((x) => x.n[8]);
                expect(shown, "the editor's text, masked").to.include("** ******* *****");
                expect(shown.filter((t) => /private|draft/.test(t || "")), "and nowhere as typed").to.deep.equal([]);
            });
        });

        it("cuts what a list cuts, placed elements in it too, and not a menu that drops out of a bar", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            var listBottom;
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                var row = (name) => "<div style='position:relative;height:40px;background:rgb(7,7,7)'><b style='position:absolute;left:0;top:10px'>" + name + "</b></div>";
                box.innerHTML = "<div id='list' style='position:relative;height:60px;overflow:hidden'>" + row("Row one") + row("Row two") + row("Row three") + "</div>"
                    + "<div style='position:relative'><div style='height:20px;overflow:hidden'>Bar<div style='position:absolute;top:30px'>Dropped menu</div></div></div><div style='height:60px'></div>"
                    + "<div style='position:relative;height:20px;-webkit-mask-image:linear-gradient(#000,#000);mask-image:linear-gradient(#000,#000)'>Now<div style='position:absolute;top:20px'>Next, masked away</div></div>"
                    + "<div style='height:0;overflow:hidden'><div>Folded away</div></div><span style='overflow:hidden'><b>Inline, not cut</b></span>";
                win.document.body.appendChild(box);
                listBottom = Math.round(win.document.getElementById("list").getBoundingClientRect().bottom + win.scrollY);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var shown = texts(nodes);
                expect(shown).to.include.members(["Row one", "Row two", "Dropped menu"]);
                expect(shown, "under the list's edge").to.not.include("Row three");
                expect(shown, "outside a mask").to.not.include("Next, masked away");
                expect(shown, "in a box folded to no height").to.not.include("Folded away");
                expect(shown, "an inline element cuts nothing").to.include("Inline, not cut");
                var rows = [...nodes.values()].filter((n) => n.style[0] === "rgb(7, 7, 7)");
                expect(rows.map((n) => n.h), "the second row's visible part").to.deep.equal([40, 20]);
                expect(rows[1].y + rows[1].h).to.equal(listBottom);
            });
        });

        it("paints layers as the page does: an inner z-index counts only in its own context, and a box behind stays behind", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = "#bar::after{content:'';position:absolute;inset:0;z-index:-1;background:rgb(5,5,5)}";
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<div style='position:relative;z-index:10;background:rgb(1,1,1)'>Menu<div style='position:absolute;z-index:1'>Menu item</div></div>"
                    + "<div style='position:fixed;inset:0;z-index:5;background:rgba(2,2,2,.5)'></div>"
                    + "<div style='position:relative;z-index:0'><div style='position:absolute;z-index:999'>Card label</div></div>"
                    + "<nav id='bar' style='position:relative;z-index:1'>Bar text</nav>";
                win.document.body.appendChild(box);
            });
            // the second chunk: its keyframe has all of it
            cy.wait(4800);
            sealedRows().then((rows) => {
                var data = rows[rows.length - 1].chunk.data;
                expect(data.ordered).to.equal(1);
                var frame = data.frames[0][4];
                var at = (test) => frame.findIndex((n) => test(n, data.styles[n[7]]));
                var text = (t) => at((n) => n[8] === t);
                var overlay = at((n, style) => style[0].indexOf("rgba(2, 2, 2") === 0);
                expect(overlay, "the overlay").to.be.above(-1);
                expect(text("Menu item"), "in a menu over the overlay").to.be.above(overlay);
                expect(text("Card label"), "in a card under it, whatever its own z-index").to.be.below(overlay);
                expect(at((n, style) => style[0] === "rgb(5, 5, 5)"), "the bar's ground").to.be.below(text("Bar text"));
            });
        });

        it("masks a code editor that is typed in through a hidden field, and shows its line numbers and one that is read only", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var editor = (text, attr) => "<div class='ace_editor'><textarea style='opacity:0;width:2px;height:1px' " + attr + "></textarea>"
                    + "<div class='ace_gutter'><div>77</div></div><div class='ace_content'><div class='ace_line'>" + text + "</div></div></div>";
                var box = win.document.createElement("div");
                box.innerHTML = editor("typed secret", "") + editor("shown code", "readonly");
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var shown = texts(nodes);
                expect(shown).to.include.members(["***** ******", "shown code"]);
                expect(shown.filter((t) => t === "77").length, "both editors' line numbers").to.equal(2);
                expect(shown).to.not.include("typed secret");
            });
        });

        it("draws a picture element's image at the image's own size", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.innerHTML = "<picture><img width='210' height='130' src='data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA='></picture>"
                    + "<svg width='40' height='30'><path d='M0 0h20v20z'></path></svg><svg width='70' height='50'><defs><path d='M0 0h9v9z'></path></defs><g style='display:none'><path d='M0 0h9v9z'></path></g></svg>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var images = [...nodes.values()].filter((n) => n.kind === 4);
                expect(images.map((n) => [n.w, n.h]), "and an inline drawing, but not one that shows nothing").to.deep.equal([[210, 130], [40, 30]]);
            });
        });

        it("keeps no key from the address, draws a close button's cross, and a slightly padded text where it is", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.innerHTML = "<button aria-label='Close' style='position:absolute;left:40px;top:300px;width:30px;height:30px;border:0;padding:0;background:url(data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=) center/14px no-repeat'></button>"
                    + "<div style='position:absolute;left:100px;top:300px;padding:4px;font:16px/20px Arial'>Slightly padded</div>";
                win.document.body.appendChild(box);
                win.location.hash = "#/account?access_token=topsecret";
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var cross = [...nodes.values()].find((n) => n.kind === 4);
                expect([cross.x, cross.y, cross.w, cross.h]).to.deep.equal([48, 308, 14, 14]);
                var text = [...nodes.values()].find((n) => n.text === "Slightly padded");
                expect([text.x, text.y]).to.deep.equal([104, 304]);
            });
            sealedRows().then((rows) => {
                var places = rows.flatMap((row) => row.chunk.overlay.location.map((entry) => entry[1]));
                expect(places.some((place) => /#\/account$/.test(place)), "the place in the site").to.equal(true);
                expect(JSON.stringify(rows)).to.not.include("topsecret");
            });
        });

        it("keeps no place of the pointer over what the page hides, also in a web component", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var doc = win.document;
                var box = doc.createElement("div");
                box.innerHTML = "<div class='cly-mask'><button id='key'>5</button></div><div class='cly-block'><button id='blocked'>6</button></div><div class='cly-mask' id='host'></div>";
                doc.body.appendChild(box);
                doc.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<button>7</button>";
                var at = (el, type, x) => el.dispatchEvent(new win.MouseEvent(type, { bubbles: true, composed: true, clientX: x, clientY: 9 }));
                [["key", 501], ["blocked", 502]].forEach((hidden) => {
                    ["mousedown", "mouseup"].forEach((type) => at(doc.getElementById(hidden[0]), type, hidden[1]));
                });
                at(doc.getElementById("host").shadowRoot.querySelector("button"), "mousedown", 503);
                at(doc.getElementById("key"), "mousemove", 504);
                at(doc.getElementById("pay"), "mousedown", 601);
            });
            cy.wait(2500);
            sealedRows().then((rows) => {
                var across = rows.flatMap((row) => row.chunk.overlay.pointer.map((entry) => entry[1]));
                expect(across, "the button that is not hidden").to.include(601);
                expect(across.filter((x) => x > 500 && x < 600), "the hidden ones").to.deep.equal([]);
            });
        });

        /**
         * Goes over two screens that hide more, and expects the first text hidden and the second screen left out
         * @param {Object} conf - of a page where "/quiet/*" hides every text and "/pin" all
         */
        function expectScreensHidden(conf) {
            var uploads = acceptUploads();
            openPage(uploads, conf, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            var show = (win, text) => {
                win.document.body.innerHTML = "<h1>" + text + "</h1>";
            };
            var press = (win, x) => win.document.body.dispatchEvent(new win.MouseEvent("mousedown", { bubbles: true, composed: true, clientX: x, clientY: 9 }));
            var home;
            cy.window().then((win) => {
                home = win.location.pathname;
                show(win, "Welcome home");
                press(win, 601);
            });
            cy.wait(2500);
            cy.window().then((win) => show(win, "Card 4242 early"));
            cy.wait(400);
            cy.window().then((win) => {
                win.history.pushState({}, "", "/pin");
                show(win, "Card 4242 late");
                press(win, 501);
            });
            cy.wait(2500);
            cy.window().then((win) => {
                win.history.pushState({}, "", "/quiet/jane@example.com");
                show(win, "Balance 12500");
            });
            cy.wait(2500);
            cy.window().then((win) => {
                win.history.pushState({}, "", home);
                show(win, "Back home");
            });
            cy.wait(3500);
            sealedRows().then((rows) => {
                var kept = withoutTimes(rows.map((row) => row.chunk));
                ["4242", "12500", "jane@"].forEach((text) => expect(kept, text).not.to.include(text));
                ["Welcome home", "Back home", "******* *****", "/quiet/*"].forEach((text) => expect(kept, text).to.include(text));
                var screens = rows.flatMap((row) => row.chunk.data.frames).flatMap((frame) => frame[4]).filter((node) => node[9] & 2048);
                expect(screens.length, "the box of the screen that is not recorded").to.be.above(0);
                expect(screens[0][2]).to.equal(6);
                var across = rows.flatMap((row) => row.chunk.overlay.pointer.map((entry) => entry[1]));
                expect(across).to.include(601);
                expect(across).not.to.include(501);
                var addresses = rows.flatMap((row) => row.chunk.overlay.location.map((entry) => entry[1]));
                expect(addresses).to.include.members([home, "/pin", "/quiet/*"]);
            });
        }

        it("hides the screens the project names, also what was drawn just before their address came", () => {
            expectScreensHidden({ recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec_scr: [{ v: "/quiet/*", m: "text" }, { v: "/pin", m: "all" }] } } });
        });

        it("hides the screens the page's own options name in the same way", () => {
            expectScreensHidden({ recording: { keyframe_interval: 2, masked_screens: [{ screen: "/quiet/*", level: "strict" }], blocked_screens: ["/pin"] } });
        });

        [
            { name: "a screen", own: { masking_level: "inputs", blocked_screens: ["/pin"] }, server: { rec_scr: [] }, to: "/pin", told: { rec_mask: "inputs", rec_scr: [{ v: "/pin", m: "all" }] } },
            { name: "the texts and the address", own: { masking_level: "strict" }, server: { rec_mask: "inputs" }, to: "/orders/jane@example.com", told: { rec_mask: "strict", rec_scr: [] } }
        ].forEach(({ name, own, server, to, told }) => {
            it("goes on hiding " + name + " when the settings that come later hide less, and says so", () => {
                var uploads = acceptUploads();
                openPage(uploads, { recording: Object.assign({ enabled: true, keyframe_interval: 2 }, own), behavior_settings: NO_SETTINGS }, true);
                cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
                deliverServerSettings(server);
                cy.window().then((win) => {
                    win.history.pushState({}, "", to);
                    win.document.body.innerHTML = "<h1>Order of Kim</h1>";
                });
                cy.wait(2500);
                sealedRows().then((rows) => {
                    var kept = JSON.stringify(rows.map((row) => row.chunk));
                    ["Order", "Kim", "jane"].forEach((shown) => expect(kept, shown).not.to.include(shown));
                });
                cy.window().then((win) => {
                    var rid = win.Countly.recording.send({ after: 1 });
                    recordingUploads(uploads, () => rid).then((chunks) => {
                        chunks.forEach((chunk) => expect(chunk.meta.settings.values).to.deep.include(told));
                    });
                });
            });
        });

        // the page draws "/pin" and changes its address half a second later, which changes nothing else on it
        ["in the parts of a study and of a trigger that end in between", "in what is only kept"].forEach((where) => {
            it("shows nothing of a hidden screen that the page draws shortly before its address changes, " + where, () => {
                var sent = readChunkContents();
                var endsInBetween = where !== "in what is only kept";
                var study = { id: "study_screens", until: Date.now() + 3600000, md: 600, idle: 300, ia: false, av: false };
                openPage([], { recording: { keyframe_interval: 60 }, behavior_settings: { c: { rec_st: endsInBetween ? study : undefined, rec_scr: [{ v: "/pin", m: "all" }] } } }, true);
                cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
                sent.watch();
                sent.addText("Your cart");
                cy.wait(1500);
                cy.window().then((win) => {
                    if (endsInBetween) {
                        win.Countly.recording.send({ after: 0.4 });
                    }
                    win.document.body.innerHTML = "<h1>Card 4242</h1>";
                    win.setTimeout(() => win.history.pushState({}, "", "/pin"), 500);
                });
                cy.wait(2500);
                cy.window().then((win) => endsInBetween || win.Countly.recording.send({ after: 0.1 }));
                cy.wait(2000);
                sent.read().then(({ chunks }) => {
                    chunks.forEach((text, i) => expect(text.includes("4242"), "part " + i).to.equal(false));
                    expect(chunks.filter((text) => text.includes("Your cart"))).to.have.length(endsInBetween ? 2 : 1);
                });
            });
        });

        /**
         * Opens a page that only a study records, in parts of 2 seconds, while the project hides "/pin"
         * @returns {Object} as from readChunkContents
         */
        function openStudyOnly() {
            var sent = readChunkContents();
            var study = { id: "study_screens", until: Date.now() + 3600000, md: 600, idle: 300, ia: false, av: false };
            openPage([], { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec: undefined, rec_st: study, rec_scr: [{ v: "/pin", m: "all" }] } } }, true);
            cy.window().its("Countly.recording").invoke("status").its("study.id").should("equal", "study_screens");
            sent.watch();
            return sent;
        }

        it("shows nothing of a hidden screen that the page draws shortly before its address changes, in a study alone", () => {
            var sent = openStudyOnly();
            cy.window().then((win) => {
                var show = (text) => {
                    win.document.body.innerHTML = "<h1>" + text + "</h1>";
                };
                // (a part ends at least once between the screen and its address)
                [0, 3200, 6400, 9600, 12800].forEach((start) => {
                    win.setTimeout(() => show("Card 4242"), start);
                    win.setTimeout(() => win.history.pushState({}, "", "/pin"), start + 700);
                    win.setTimeout(() => {
                        win.history.pushState({}, "", "/home");
                        show("Welcome home");
                    }, start + 1100);
                });
            });
            cy.wait(18000);
            sent.read().then(({ chunks }) => {
                chunks.forEach((text, i) => expect(text.includes("4242"), "part " + i).to.equal(false));
                expect(chunks.join()).to.include("Welcome home");
            });
        });

        it("masks what the page masks while a part of a study waits a second, as the project hides screens", () => {
            var sent = openStudyOnly();
            cy.window().then((win) => {
                // (a part ends at least once between the text and its mask)
                [0, 1200, 2400, 3600, 4800].forEach((start) => {
                    win.setTimeout(() => {
                        win.document.body.innerHTML = "<h1>Card 4242</h1><p>Your cart</p>";
                    }, start);
                    win.setTimeout(() => win.Countly.recording.mask(win.document.querySelector("h1")), start + 700);
                });
            });
            cy.wait(9000);
            sent.read().then(({ chunks }) => {
                chunks.forEach((text, i) => expect(text.includes("4242"), "part " + i).to.equal(false));
                expect(chunks.join()).to.include("Your cart");
            });
        });

        it("keeps a hidden screen hidden after its address is left, until the page draws the next one", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec_scr: [{ v: "/pin", m: "all" }] } } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.history.pushState({}, "", "/pin");
                win.document.body.innerHTML = "<h1>Card 4242</h1><p>Loading</p>";
            });
            cy.wait(1500);
            cy.window().then((win) => win.history.pushState({}, "", "/home"));
            cy.wait(1500);
            cy.window().then((win) => {
                win.document.querySelector("p").textContent = "Loading home";
            });
            cy.wait(1500);
            cy.window().then((win) => {
                win.document.body.innerHTML = "<h1>Welcome home</h1>";
            });
            cy.wait(3500);
            sealedRows().then((rows) => {
                var kept = withoutTimes(rows.map((row) => row.chunk));
                expect(kept).not.to.include("4242");
                expect(kept).to.include("Welcome home");
            });
        });

        it("records what reads as an email, a card, an IBAN or a phone number only as what it is", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec_mask: "sensitive" } } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.history.pushState({}, "", "/users/jane@example.com/orders/12345");
                win.document.body.innerHTML = "<style>.after::after { content: 'joe@example.org' }</style><p>Welcome <b>jane</b>@example.com to your page</p>" +
                    "<p style='width:90px'>Pay with 4111 1111 1111 1111 now</p><div style='display:flex;gap:20px'><div>Card</div><div>5555</div><div>5555</div><div>5555</div><div>4444</div></div>" +
                    "<table><tr><td>4111</td><td>1111</td><td>1111</td><td>1111</td><td>visits</td></tr></table>" +
                    "<button>Call +90 532 123 45 67</button><input type='submit' value='TR33 0006 1005 1978 6457 8413 26'>" +
                    "<input placeholder='you@example.net'><p class='after'>Order 1234567 costs 19.90</p><p class='cly-mask'>kim@example.com</p><div id='host'></div>";
                win.document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<p>shadow@example.com</p>";
            });
            cy.wait(2500);
            cy.window().then((win) => {
                win.document.querySelector("b").textContent = "someone.else";
            });
            cy.wait(3000);
            sealedRows().then((rows) => {
                var kept = JSON.stringify(rows.map((row) => row.chunk));
                ["@", "jane", "someone", "joe", "kim"].forEach((text) => expect(kept, text).not.to.include(text));
                var nodes = rows.flatMap((row) => row.chunk.data.frames).flatMap((frame) => frame[4]);
                var texts = nodes.map((node) => node[8]).filter(Boolean);
                ["5555", "4444", "532", "0006", "8413"].forEach((text) => expect(texts.join("|"), text).not.to.include(text));
                ["Welcome ", " to your page"].forEach((text) => expect(texts.some((shown) => shown.trim() === text.trim()), text).to.equal(true));
                ["Call [phone]", "[iban]", "[email]", "4111", "visits", "Order 1234567 costs 19.90"].forEach((text) => expect(texts, text).to.include(text));
                expect(texts.filter((text) => text.includes("[card]")).length, "both cards").to.be.above(1);
                nodes.filter((node) => node[8]).forEach((node) => expect(!!(node[9] & 4096), node[8]).to.equal(/\[(email|card|iban|phone)\]/.test(node[8])));
                var addresses = rows.flatMap((row) => row.chunk.overlay.location.map((entry) => entry[1]));
                expect(addresses).to.include("/users/*/orders/12345");
            });
        });

        it("hides the copies of a card number, an email and a coloured query while they are typed", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec_mask: "sensitive" } } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.body.innerHTML = "<input id='card' value='41111111111'><p>4111 1111 111\u2022 \u2022\u2022\u2022\u2022</p><p>Card 4111-1111-111</p>" +
                    "<input type='email' value='jane@ex'><p>We will write to jane@ex soon</p><p>Order 12345</p>" +
                    "<div style='position:relative'><input value='find jane@example.com now' style='position:absolute;left:0;top:0;width:400px;height:30px;color:transparent'>" +
                    "<div style='position:absolute;left:0;top:0;width:400px;height:30px'>find <b>jane@example.com</b> now</div></div>";
            });
            cy.wait(3000);
            sealedRows().then((rows) => {
                var kept = withoutTimes(rows.map((row) => row.chunk.data));
                ["1111", "jane", "find"].forEach((text) => expect(kept, text).not.to.include(text));
                ["Card [card]", "We will write to [email] soon", "Order 12345"].forEach((text) => expect(kept, text).to.include(text));
            });
        });

        it("shows what the page asks to show where all text is masked, and nothing a mask, a rule or the person typing hides", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec_mask: "strict", rec_scr: [{ v: "/quiet", m: "text" }] } } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.body.innerHTML = "<style>.after::after { content: 'Added' }</style><p id='before'>Balance 512</p>" +
                    "<div class='cly-show'><h1>Our prices</h1><p style='position:relative;z-index:1'>Layered</p><p class='after'>Write to jane@example.com</p>" +
                    "<p class='cly-mask'>Secret one</p><p class='cly-mask cly-show'>Secret two</p><p contenteditable='true'>Typed note</p>" +
                    "<input placeholder='Your name'><input value='Typed value'><button id='buy'>Buy now</button><button id='mixed'>Pay <b class='cly-mask'>Kim</b></button><div id='host'></div></div>" +
                    "<div class='cly-mask'><p class='cly-show'>Secret three</p></div><button id='other'>Hidden button</button><p id='later'>Later on</p>";
                win.document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<p>In a component</p>";
            });
            cy.wait(2500);
            cy.window().then((win) => {
                win.Countly.recording.show(win.document.getElementById("later"));
            });
            cy.wait(2500);
            cy.window().then((win) => {
                win.history.pushState({}, "", "/quiet");
                win.document.body.innerHTML = "<p class='cly-show'>Ruled out</p>";
            });
            cy.wait(2500);
            sealedRows().then((rows) => {
                var kept = withoutTimes(rows.map((row) => row.chunk));
                ["Our prices", "Layered", "Write to [email]", "Added", "Your name", "Buy now", "In a component", "Later on"].forEach((text) => expect(kept, text).to.include(text));
                ["512", "Secret", "Typed", "Kim", "jane", "Hidden button", "Ruled"].forEach((text) => expect(kept, text).not.to.include(text));
            });
        });

        ["start", "end"].forEach((side) => {
            it("shows only the " + side + " of a text, and nothing of what is private, typed, sensitive or a number", () => {
                var uploads = acceptUploads();
                openPage(uploads, { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec_mask: "partial", rec_part: side } } }, true);
                cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
                cy.window().then((win) => {
                    win.document.body.innerHTML = "<style>.after::after { content: 'Added by the style' }</style><p>Your order is on its way</p><p>Welcome back <b>Jane Smith</b></p>" +
                        "<nav style='display:flex'><a>Our products</a><a>Shipping rates</a></nav><p style='text-transform:uppercase'>Free delivery</p><p>Balance 98765</p>" +
                        "<p>Write to jane@example.com</p><p style='width:80px'>A long text over several lines of the page</p><p class='cly-mask'>Private words here</p><p class='cly-block'>Blocked words here</p>" +
                        "<p class='cly-show'>Shown in whole</p><p class='after'></p><input placeholder='Search the shop'><input value='Typed value'><p contenteditable='true'>Typed words here</p>" +
                        "<button id='pay'>Continue to payment</button>";
                });
                cy.wait(2500);
                sealedRows().then((rows) => {
                    var nodes = rows.flatMap((row) => row.chunk.data.frames).flatMap((frame) => frame[4]);
                    var shown = nodes.map((node) => node[8]).filter(Boolean);
                    var expected = side === "start"
                        ? ["Conti*** ** *******", "Your or*** ** ** *** ***", "Our ********", "Ship**** *****", "FREE ********", "Bala*** *****", "Write to [email]", "Added ** *** *****", "Sear** *** ****", "Shown in whole"]
                        : ["******** ** **yment", "**** ***** ** ** its way", "*** *****cts", "******** *ates", "**** ****VERY", "******* *****", "***** ** [email]", "***** ** *** style", "****** *** shop", "Shown in whole"];
                    expected.forEach((text) => expect(shown, text).to.include(text));
                    var kept = shown.join("|");
                    ["98765", "jane", "Jane", "Private", "Blocked", "words", "here", "Typed"].concat(side === "start" ? ["Smith", "Jan"] : ["order", "Balance"]).forEach((text) => expect(kept, text).not.to.include(text));
                    nodes.filter((node) => node[8] && node[8].includes("*") && node[2] < 2).forEach((node) => expect(node[9] & (2 | 8192), node[8]).not.to.equal(0));
                });
            });
        });

        it("tells no hidden key by a box that comes up on it, nor by one made again", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            var keys = "display:grid;grid-template-columns:repeat(3,80px);gap:8px";
            cy.window().then((win) => {
                win.document.body.innerHTML = "<div id='pad' class='cly-mask' style='" + keys + "'>" + [1, 2, 3, 4, 5, 6].map((n) => "<div class='key' style='height:50px;position:relative'>" + n + "</div>").join("") + "</div><p>Pin</p>";
            });
            cy.wait(2500);
            cy.window().then((win) => {
                var pad = win.document.getElementById("pad");
                pad.children[1].style.background = "rgb(1, 2, 3)";
                pad.children[2].insertAdjacentHTML("beforeend", "<span style='position:absolute;inset:0;background:rgb(1,2,3)'><b style='display:block;width:20px;height:20px;background:rgb(1,2,4)'></b></span>");
                pad.children[3].outerHTML = "<div class='key' style='height:50px;position:relative;color:rgb(1, 2, 5)'>4</div>";
                pad.insertAdjacentHTML("beforeend", "<div style='position:absolute;left:100px;top:40px;width:40px;height:60px'>5</div>");
                win.document.querySelector("p").textContent = "Pin now";
            });
            cy.wait(2500);
            sealedRows().then((rows) => {
                var kept = JSON.stringify(rows.map((row) => row.chunk.data));
                expect(kept).to.include("Pin now");
                expect(kept).not.to.match(/rgb\(1, 2, [345]\)/);
                var last = rows[rows.length - 1].chunk.data.frames[0][4].filter((node) => node[8] === "*");
                expect(last.length).to.equal(6);
            });
        });

        it("hides the cells a page shows a code in, whatever field it is typed in", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.body.innerHTML = "<div style='opacity:0;height:1px'><input value='4829'></div><div id='cells'>" +
                    ["4", "8", "2", "9"].map((n) => "<span style='display:inline-block;width:40px'>" + n + "</span>").join("") + "</div><p>Code 4829</p><p>4829</p>";
            });
            cy.wait(3000);
            sealedRows().then((rows) => {
                var texts = rows.flatMap((row) => row.chunk.data.frames).flatMap((frame) => frame[4]).map((node) => node[8]).filter(Boolean);
                expect(texts.filter((text) => /^\s*[\d]+\s*$/.test(text))).to.deep.equal([]);
                expect(texts).to.include("Code 4829");
            });
        });

        it("masks the whole page from its root, and what is masked from code when the page writes its class again", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.body.innerHTML = "<p id='name'>Jane Doe</p><p>Orders</p>";
            });
            cy.wait(2500);
            cy.window().then((win) => {
                win.Countly.recording.mask(win.document.getElementById("name"));
                win.document.getElementById("name").className = "title";
            });
            cy.wait(2500);
            sealedRows().then((rows) => {
                var kept = JSON.stringify(rows.map((row) => row.chunk.data));
                expect(kept).not.to.include("Jane");
                expect(kept).to.include("Orders");
            });
            cy.window().then((win) => {
                win.document.documentElement.classList.add("cly-mask");
                win.document.body.innerHTML = "<p>Secret plan</p>";
            });
            cy.wait(2500);
            sealedRows().then((rows) => {
                var kept = JSON.stringify(rows.map((row) => row.chunk.data));
                expect(kept).not.to.include("Secret");
                expect(kept).to.include("****** ****");
            });
        });

        it("ends with an opt-out, and sends nothing of what waited", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.wait(2500);
            cy.window().then((win) => {
                win.Countly.recording.send({ after: 1 });
                win.Countly.opt_out();
                expect(win.Countly.recording.status().buffering).to.equal(false);
            });
            cy.wait(2500);
            sealedRows().then((rows) => {
                expect(rows.length).to.equal(0);
                expect(uploads.length).to.equal(0);
            });
            cy.window().then((win) => {
                win.Countly.opt_in();
                expect(win.Countly.recording.status().buffering).to.equal(true);
            });
        });

        it("sends what was recorded for an app to that app, and starts anew for the next one", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.wait(2500);
            cy.window().then((win) => {
                win.document.body.innerHTML = "<p>Second app</p>";
                win.Countly.recording.send({ after: 60 });
                win.Countly.change_app_key("ANOTHER_APP");
                expect(win.Countly.recording.status().bufferedMs).to.be.below(1000);
            });
            cy.wait(2500);
            sealedRows().then((rows) => {
                expect(rows.length).to.be.above(0);
                expect(new Set(rows.map((row) => row.tab)).size).to.equal(1);
            });
        });

        it("keeps its own errors from the page's calls and crash reports", () => {
            var uploads = acceptUploads();
            var failed = 0;
            cy.on("uncaught:exception", () => {
                failed++;
                return false;
            });
            openPage(uploads, { recording: { keyframe_interval: 2, triggers: { events: ["buy"] } } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.body.innerHTML = "<p>Shop</p>";
                win.getComputedStyle = () => {
                    throw new Error("broken by the page");
                };
                expect(() => win.Countly.add_event({ key: "buy" })).not.to.throw();
            });
            cy.wait(3000);
            cy.window().then(() => expect(failed).to.equal(0));
        });

        it("masks what was chosen or typed wherever the page draws it, and what it keeps from view", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.body.innerHTML = "<div role='combobox'>Chosen one</div><button aria-haspopup='listbox'>Chosen two</button><div class='css-1a select__single-value'>Chosen three</div>" +
                    "<input role='button' value='Typed four'><p style='-webkit-text-security:disc'>Secret five</p><p style='filter:blur(6px)'>Secret six</p>" +
                    "<button aria-haspopup='menu'>Menu</button><p style='filter:blur(1px)'>Soft</p>";
            });
            cy.wait(3000);
            sealedRows().then((rows) => {
                var kept = JSON.stringify(rows.map((row) => row.chunk.data));
                ["Chosen", "Typed", "Secret"].forEach((text) => expect(kept, text).not.to.include(text));
                ["Menu", "Soft"].forEach((text) => expect(kept, text).to.include(text));
            });
        });

        it("shows no copy of what is typed where the page asks to show texts", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 }, behavior_settings: { c: { rec_mask: "strict" } } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.body.innerHTML = "<input value='Jane Doe'><div class='cly-show'><p>Jane Doe</p><p>Pricing</p></div>";
            });
            cy.wait(3000);
            sealedRows().then((rows) => {
                var kept = JSON.stringify(rows.map((row) => row.chunk.data));
                expect(kept).not.to.include("Jane");
                expect(kept).to.include("Pricing");
            });
        });

        it("keeps the look of a hidden key as it is pressed, and changes that of others", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var doc = win.document;
                var box = doc.createElement("div");
                var look = "style='background:rgb(1, 2, 3);width:60px;height:40px;";
                box.innerHTML = "<div class='cly-mask'><button class='key' " + look + "'>5</button><button class='key' " + look + "position:relative;z-index:1'>6</button></div>" +
                    "<button class='key cly-block' " + look + "'>7</button><button class='key' " + look + "'>Open</button>";
                doc.body.appendChild(box);
            });
            cy.wait(600);
            cy.window().then((win) => {
                win.document.querySelectorAll(".key").forEach((key) => {
                    key.style.background = "rgb(9, 8, 7)";
                    key.style.transform = "scale(0.9)";
                });
            });
            cy.wait(2500);
            sealedRows().then((rows) => {
                var looks = {};
                rows.forEach((row) => row.chunk.data.frames.forEach((frame) => frame[4].forEach((node) => {
                    var fill = row.chunk.data.styles[node[7]][0];
                    if (fill === "rgb(1, 2, 3)" || fill === "rgb(9, 8, 7)") {
                        looks[node[0]] = (looks[node[0]] || new Set()).add(fill + " " + node[5]);
                    }
                })));
                var seen = Object.keys(looks).map((id) => [...looks[id]].join(", ")).sort();
                expect(seen).to.deep.equal(["rgb(1, 2, 3) 60", "rgb(1, 2, 3) 60", "rgb(1, 2, 3) 60", "rgb(1, 2, 3) 60, rgb(9, 8, 7) 54"]);
            });
        });

        it("draws what a script animates in once it is there, inside a web component too, and hides a shown password's length", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 4 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var host = win.document.createElement("x-panel");
                host.attachShadow({ mode: "open" }).innerHTML = "<div style='width:300px;height:50px;background:rgb(3,3,3)'>Panel</div>";
                win.document.body.appendChild(host);
                host.shadowRoot.firstElementChild.animate([{ opacity: 0.2 }, { opacity: 1 }], 700);
                var field = win.document.createElement("input");
                field.type = "password";
                field.value = "hunter2secret";
                win.document.body.appendChild(field);
                win.setTimeout(() => {
                    field.type = "text";
                }, 1200);
            });
            cy.wait(4500);
            sealedRows().then((rows) => {
                var data = rows[0].chunk.data;
                var drawn = data.frames.flatMap((f) => f[4].map((n) => ({ text: n[8], style: data.styles[n[7]] })));
                var panel = drawn.filter((n) => n.style[0] === "rgb(3, 3, 3)");
                expect(Number(panel[0].style[8]), "first seen on its way in").to.be.below(1);
                expect(panel[panel.length - 1].style[8], "and again once there, before the next keyframe").to.equal("1");
                expect(drawn.map((n) => n.text)).to.not.include("*".repeat("hunter2secret".length));
            });
        });

        it("does not keep reading a page that starts a new animation each time one ends", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 4 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.style.cssText = "width:50px;height:50px;background:rgb(4,4,4)";
                win.document.body.appendChild(box);
                var again = () => {
                    box.animate([{ transform: "translateX(0)" }, { transform: "translateX(200px)" }], 90).onfinish = again;
                };
                again();
            });
            cy.wait(9000);
            sealedRows().then((rows) => {
                expect(rows.length, "sealed chunks").to.be.at.least(2);
                expect(rows[1].chunk.data.frames.length, "frames in the second one, with nothing else changing").to.be.at.most(3);
            });
        });

        it("leaves out what is clipped away, and draws a stylesheet's box that is moved, or placed in an ancestor", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = "#strip{position:absolute;left:100px;top:300px;width:200px;height:40px}#strip::before{content:'';position:absolute;left:50%;top:0;width:400px;height:40px;transform:translateX(-50%);background:rgb(6,6,6)}"
                    + "#strip span::after{content:'';position:absolute;left:0;bottom:0;width:80px;height:4px;background:rgb(8,8,8)}";
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<a style='position:absolute;width:20px;height:30px;border:3px solid;clip:rect(1px,1px,1px,1px);overflow:hidden'>Skip to content</a><div id='strip'><span>Active</span></div>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var box = (colour) => all.filter((n) => n.style[0] === colour).map((n) => [n.x, n.y, n.w, n.h]);
                expect(all.some((n) => n.text === "Skip to content" || n.style[2].indexOf("3px") === 0), "the skip link").to.equal(false);
                expect(box("rgb(6, 6, 6)"), "the strip").to.deep.equal([[0, 300, 400, 40]]);
                expect(box("rgb(8, 8, 8)"), "the line under the active item").to.deep.equal([[100, 336, 80, 4]]);
            });
        });

        it("draws what is visible in a hidden element, not the element, and an icon beside a name for screen readers in its place", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = "#icon{position:absolute;left:200px;top:300px;width:40px;height:40px;font:20px/40px icons}#icon::before{content:'\\e902'}";
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<div style='position:fixed;inset:0;visibility:hidden;background:rgb(4,4,9)'>Hidden text<button style='visibility:visible'>Support</button><p>Hidden too</p></div>"
                    + "<a id='icon'><span style='position:absolute;left:30px;width:1px;height:1px;overflow:hidden'>Basket</span></a>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                expect(texts(nodes)).to.include("Support");
                expect(texts(nodes).filter((t) => /Hidden/.test(t))).to.deep.equal([]);
                expect(all.some((n) => n.style[0] === "rgb(4, 4, 9)"), "the hidden element's box").to.equal(false);
                var icon = all.find((n) => n.kind === 4);
                expect([icon.x, icon.y, icon.w, icon.h], "the icon, in the middle").to.deep.equal([210, 310, 20, 20]);
            });
        });

        it("records text as big as it is drawn, a label the stylesheet replaced, and a picture under a box's contents", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = "#label{font-size:0;width:120px;height:40px;display:flex;justify-content:center;align-items:center;border:0;padding:0}#label::after{content:'Accept all';font:14px/20px Arial}";
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<div style='transform:scale(.5);transform-origin:0 0;width:400px'><div style='font:20px/30px Arial'>Half as big</div></div>"
                    + "<button id='label'>Accept</button><div id='hero' style='width:300px;height:80px;background:url(data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=) center/cover'><b>On a picture</b></div>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var half = all.find((n) => n.text === "Half as big");
                expect([half.style[4], half.style[10], half.h]).to.deep.equal(["10px", "15px", 15]);
                expect(texts(nodes)).to.include("Accept all");
                expect(texts(nodes)).to.not.include("Accept");
                expect(all.find((n) => n.w === 300 && n.h === 80).flags & 256, "the picture").to.equal(256);
            });
        });

        it("keeps a picture placed behind the page over the page's own background", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.body.style.background = "rgb(250, 250, 240)";
                var img = win.document.createElement("img");
                img.src = "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=";
                img.style.cssText = "position:absolute;left:0;top:0;width:333px;height:111px;z-index:-1";
                win.document.body.appendChild(img);
            });
            // the second chunk: its keyframe has all of it
            cy.wait(4800);
            sealedRows().then((rows) => {
                var data = rows[rows.length - 1].chunk.data;
                var frame = data.frames[0][4];
                var grounds = frame.map((n, i) => data.styles[n[7]][0] === "rgb(250, 250, 240)" ? i : -1).filter((i) => i >= 0);
                expect(grounds.length, "the background, once").to.equal(1);
                expect(frame.findIndex((n) => n[2] === 4 && n[5] === 333), "the picture").to.be.above(grounds[0]);
            });
        });

        it("cuts what an inset clip path cuts, leaves out a card's back and a canvas's fallback, and shows a list not chosen from", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.innerHTML = "<div style='position:absolute;left:0;top:300px;width:400px;height:50px;background:rgb(3,1,4);clip-path:inset(0 0 0 100px)'><i style='position:absolute;left:10px;top:5px'>Cut away</i><i style='position:absolute;left:200px;top:5px'>Left to see</i></div>"
                    + "<div style='position:absolute;left:100px;top:400px;width:200px;height:40px;background:rgb(3,1,5);box-shadow:0 0 0 900px rgb(3,1,5);clip-path:inset(0 -900px)'></div>"
                    + "<div style='transform-style:preserve-3d;transform:rotateY(180deg)'><div style='backface-visibility:hidden'>Front of the card</div><div style='backface-visibility:hidden;transform:rotateY(180deg)'>Back of the card</div></div>"
                    + "<canvas width='50' height='50'>For old browsers</canvas><select id='open'><option value=''>Please select</option><option value='1'>First</option></select><select id='chosen'><option value=''>Please pick</option><option value='tr' selected>Turkey</option></select>"
                    + "<div style='width:320px;height:33px;background:url(\"\") center/cover'></div>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var shown = texts(nodes);
                expect(shown).to.include.members(["Left to see", "Back of the card", "Please select", "******"]);
                ["Cut away", "Front of the card", "For old browsers", "Please pick", "Turkey"].forEach((text) => expect(shown).to.not.include(text));
                var box = (colour) => all.find((n) => n.style[0] === colour);
                expect([box("rgb(3, 1, 4)").x, box("rgb(3, 1, 4)").w]).to.deep.equal([100, 300]);
                expect(box("rgb(3, 1, 5)").style[17], "where the shadow is cut").to.equal("0 -900 0 -900");
                expect(all.some((n) => n.flags & 256), "a picture with no address").to.equal(false);
            });
        });

        it("cuts an embedded page and a stylesheet's text to their box, and draws a veil fixed to the screen and a picture in its own size", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = "#menu::after{content:'';position:fixed;inset:0;background:rgba(1,2,3,.5)}#chat{position:absolute;left:300px;top:300px;width:60px;height:60px;overflow:hidden}#chat::after{content:'Ask us anything';position:absolute;left:70px;top:10px}"
                    + "#nav.menu-open::after{content:'';position:absolute;left:0;top:167px;width:700px;height:900px;background:rgba(3,2,1,.4)}";
                
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<div id='nav' class='menu-open'></div><div id='menu'>Menu</div><div id='chat'>Chat</div>"
                    + "<div style='position:absolute;left:20px;top:100px;width:200px;height:120px;overflow:hidden'><iframe style='border:0;width:200px;height:260px'></iframe></div>"
                    + "<div id='card' style='position:absolute;left:400px;top:100px;width:250px;height:210px;background:url(data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=) no-repeat'><b>On a card</b></div>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var frame = all.find((n) => n.kind === 7);
                expect([frame.x, frame.y, frame.w, frame.h], "the embedded page, cut").to.deep.equal([20, 100, 200, 120]);
                cy.window().then((win) => {
                    var veil = all.find((n) => n.style[0] === "rgba(1, 2, 3, 0.5)");
                    // (a scroll bar that takes its own room is not under it, and can be part of a pixel wide)
                    var seen = win.document.scrollingElement;
                    expect([veil.x, veil.y, veil.h, veil.flags & 1], "the veil").to.deep.equal([0, 0, seen.clientHeight, 1]);
                    expect(veil.w, "the width of the veil").to.be.closeTo(seen.clientWidth, 1);
                });
                var dim = all.find((n) => n.style[0] === "rgba(3, 2, 1, 0.4)");
                expect([dim.x, dim.y, dim.w, dim.h], "a box placed in the page itself").to.deep.equal([0, 167, 700, 900]);
                expect(texts(nodes)).to.include("Chat");
                expect(texts(nodes)).to.not.include("Ask us anything");
                expect(all.find((n) => n.w === 250 && n.h === 210).flags & 256, "the card's picture").to.equal(256);
            });
        });

        it("places what a stylesheet writes: two on a line, a long one over lines, one over the contents, and one on its side", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = ".gen{position:absolute;left:50px;font:16px/20px Arial}#two{top:300px;width:300px}#two::before{content:'Cheese';margin-right:8px}#two::after{content:'an hour ago'}"
                    + "#long{top:340px;width:150px;height:60px}#long::after{content:'A long line of text that goes on over some lines'}"
                    + "#over{top:420px;width:200px;height:60px;display:flex;flex-direction:column}#over::before{content:'Soup recipes';display:block}"
                    + "#side{top:500px;left:200px;width:100px;height:90px;display:flex;align-items:center}#side::before{content:'Advert';display:block;transform:rotate(-90deg)}";
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<div class='gen' id='two'></div><div class='gen' id='long'></div><div class='gen' id='over'><b>Tomato soup</b></div><div class='gen' id='side'><i>Ad</i></div>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var of = (text) => [...nodes.values()].find((n) => n.text && n.text.indexOf(text) === 0);
                expect(of("an hour ago").x, "after the first one").to.be.at.least(of("Cheese").x + of("Cheese").w + 6);
                expect([of("A long line").kind, of("A long line").w, of("A long line").h], "as wide as its element, to break its lines in").to.deep.equal([0, 150, 60]);
                expect([of("Soup recipes").x, of("Soup recipes").y], "over the title").to.deep.equal([50, 420]);
                expect(of("Tomato soup").y).to.be.at.least(438);
                expect(of("Advert").style[15]).to.equal("-90");
                expect(of("Advert").h, "higher than wide").to.be.above(of("Advert").w);
            });
        });

        it("leaves out a label moved off its box and a fade, cuts a sliding text, and draws the ring of the field in focus over its label", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.innerHTML = "<a style='position:absolute;left:20px;top:300px;width:200px;height:50px;overflow:hidden;text-indent:-9999px'>Read the story</a>"
                    + "<div style='position:absolute;left:20px;top:360px;width:300px;height:90px;background:rgb(7,7,9);mask-image:linear-gradient(#000,transparent)'></div>"
                    + "<div style='position:absolute;left:100px;top:470px;width:200px;height:30px;overflow:hidden'><span style='position:absolute;left:-60px;white-space:nowrap;font:16px/30px Arial'>Breaking news that slides over the page all day long</span></div>"
                    + "<a style='position:absolute;left:20px;top:520px;text-decoration:underline;text-decoration-color:transparent'>Phones</a>"
                    + "<input id='mail' value='typed' style='position:absolute;left:20px;top:560px;width:200px;height:50px;box-sizing:border-box;border:1px solid transparent;outline:3px solid rgb(3,41,79);padding:20px 12px 4px'>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                expect(texts(nodes)).to.not.include("Read the story");
                expect(all.some((n) => n.w === 300 && n.h === 90), "the fade").to.equal(false);
                var cut = all.find((n) => /^Breaking news/.test(n.text)).style[17].split(" ").map(Number);
                expect(cut[3], "cut on the left").to.equal(60);
                expect(cut[1], "and on the right").to.be.above(0);
                expect(all.find((n) => n.text === "Phones").style[11]).to.not.contain("underline");
                var mail = all.find((n) => n.kind === 3 && n.w === 200 && n.h === 50);
                expect(mail.style[9]).to.equal("rgb(3, 41, 79) 0px 0px 0px 3px");
                expect(mail.style[14]).to.equal("12 12 20 4");
            });
        });

        it("records that a picture is behind the whole page, and a ring drawn inside a box as thin as it is", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                win.document.documentElement.style.background = "rgb(2, 90, 14) url(data:image/gif;base64,R0lGODlhAQABAAAAACw=) 50% 0 / cover";
                var box = win.document.createElement("div");
                box.innerHTML = "<div style='width:310px;height:120px;background:rgb(255,255,255);outline:1px solid rgb(0,0,0);outline-offset:-2px'>Privacy</div>";
                win.document.body.appendChild(box);
            });
            cy.wait(4800);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var page = all.find((n) => n.style[0] === "rgb(2, 90, 14)");
                expect(page.flags & 256, "a picture").to.equal(256);
                expect(all.find((n) => n.w === 310 && n.h === 120).style[9]).to.equal("rgb(255, 255, 255) 0px 0px 0px 1px inset, rgb(0, 0, 0) 0px 0px 0px 2px inset");
            });
        });

        it("draws an open dialog over the whole page with its backdrop under it, wherever it is in the markup", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = "dialog::backdrop{background:rgba(4,5,6,.6)}";
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<div style='position:relative;z-index:1;width:100px;height:40px;overflow:hidden'><dialog style='width:300px;height:120px'>Subscribe now</dialog></div>"
                    + "<div style='position:fixed;left:0;top:0;width:500px;height:60px;z-index:9999;background:rgb(7,8,9)'>Header</div>";
                win.document.body.appendChild(box);
                win.document.querySelector("dialog").showModal();
            });
            // the second chunk: its keyframe has the page in its paint order
            cy.wait(4800);
            sealedRows().then((rows) => {
                var data = rows[rows.length - 1].chunk.data;
                var frame = data.frames[0][4];
                var at = (match) => frame.findIndex(match);
                var fill = (n) => data.styles[n[7]][0];
                var header = at((n) => fill(n) === "rgb(7, 8, 9)");
                var veil = at((n) => fill(n) === "rgba(4, 5, 6, 0.6)");
                var dialog = at((n) => n[8] === "Subscribe now");
                expect(header, "the header").to.be.at.least(0);
                expect(veil, "the backdrop over the header").to.be.above(header);
                expect(dialog, "the dialog over the backdrop").to.be.above(veil);
                expect(frame[veil][9] & 1, "fixed to the screen").to.equal(1);
            });
        });

        it("draws code in a paragraph as a box on each line, a button's text where it is, and says what is a drawing", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.innerHTML = "<p id='para' style='position:absolute;left:20px;top:300px;width:260px;margin:0;font:16px/24px Arial'>Set the edition of it to <code style='background:rgb(9,1,2)'>edition = 2024 in the file</code> first</p>"
                    + "<button style='position:absolute;left:20px;top:400px;width:300px;height:40px;text-align:left;padding:0 10px;border:0;font:16px Arial'>Events</button>"
                    + "<button style='position:absolute;left:400px;top:400px;width:120px;height:40px;transform:rotate(-90deg);border:0;font:16px Arial'>Feedback</button>"
                    + "<svg style='position:absolute;left:20px;top:460px' width='90' height='30'><rect width='90' height='2'/></svg><p style='position:absolute;left:20px;top:500px;margin:0;font:16px Arial'>Phone&nbsp;&nbsp;&nbsp;&nbsp;Address</p>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var strips = all.filter((n) => n.style[0] === "rgb(9, 1, 2)");
                expect(strips.length, "a box on each of its lines").to.equal(2);
                strips.forEach((n) => expect(n.h, "no higher than a line").to.be.below(24));
                expect(texts(nodes)).to.include("Set the edition of it to");
                var events = all.find((n) => n.text === "Events");
                expect([events.kind, events.x]).to.deep.equal([1, 30]);
                var feedback = all.find((n) => n.text === "Feedback");
                expect(feedback.style[15]).to.equal("-90");
                expect(all.find((n) => n.w === 90 && n.h === 30).flags & 512, "the drawing").to.equal(512);
                expect(texts(nodes)).to.include("Phone\u00a0\u00a0\u00a0\u00a0Address");
            });
        });

        it("records what a script puts beside the body, how much of a text shows through faded parents, and a glow as one", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var bar = win.document.createElement("div");
                bar.style.cssText = "position:fixed;left:0;bottom:0;width:300px;height:50px;background:rgb(8,2,1)";
                bar.innerHTML = "<span>We use cookies</span>";
                win.document.documentElement.appendChild(bar);
                var box = win.document.createElement("div");
                box.innerHTML = "<div style='opacity:.5'><div style='opacity:.4'><p id='faded'>Hardly there</p></div></div><p id='full'>All there</p>"
                    + "<div style='width:310px;height:90px;background:rgb(8,2,2);filter:blur(40px)'></div>"
                    + "<h2 style='background:linear-gradient(90deg,rgba(0,0,0,0),rgb(126,100,251));-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent'>Burning title</h2>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var of = (text) => all.find((n) => n.text === text);
                expect(of("We use cookies"), "beside the body").to.not.equal(undefined);
                expect(of("Hardly there").style[8]).to.equal("0.2");
                expect(of("All there").style[8]).to.equal("1");
                expect(all.find((n) => n.w === 310 && n.h === 90).style[18]).to.equal("blur(40px)");
                expect(of("Burning title").style[1]).to.equal("rgb(126, 100, 251)");
            });
        });

        it("reads the lines beside a large first letter, takes an icon's name for an icon, and cuts a fixed picture as its mask does", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = "#story{position:absolute;left:20px;top:300px;width:300px;margin:0;font:16px/20px Arial}#story::first-letter{float:left;font-size:60px;line-height:60px}";
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<p id='story'>Thomas did not know that his employer was closely tracking the health care costs of the employees of the company where he worked for years</p>"
                    + "<span id='icon' style=\"position:absolute;left:400px;top:300px;font:24px 'Material Icons'\">arrow_right</span>"
                    + "<div id='strip' style='position:absolute;left:0;top:480px;width:200px;height:30px;background:url(data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=)'>Texture</div>"
                    + "<div style='position:absolute;left:0;top:520px;width:400px;height:60px;clip-path:inset(0)'><img style='position:fixed;left:0;top:0;width:900px;height:640px' src='data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA='></div>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var lines = texts(nodes);
                expect(lines, "the large letter alone").to.include("T");
                expect(parseFloat(all.find((n) => n.text === "T").style[4])).to.be.above(40);
                expect(lines.some((t) => /^homas did/.test(t)), "the line beside it").to.equal(true);
                expect(all.filter((n) => /^homas did/.test(n.text))[0].text.length, "one line of it, not all").to.be.below(50);
                expect(lines).to.not.include("arrow_right");
                expect(all.find((n) => n.w === 200 && n.h === 30).flags & 1024, "the texture").to.equal(1024);
                expect(all.some((n) => n.w === 400 && n.h === 60 && n.y === 520 && n.flags & 1), "the fixed picture, cut").to.equal(true);
            });
        });

        it("records a tilted box as it is before it is turned, with how far, and all that is in it", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var css = win.document.createElement("style");
                css.textContent = "#card::after{content:'';position:absolute;left:10px;top:350px;width:100px;height:10px;background:rgb(7,7,7)}";
                win.document.head.appendChild(css);
                var box = win.document.createElement("div");
                box.innerHTML = "<div id='card' style='position:absolute;left:100px;top:100px;width:300px;height:400px;rotate:-4deg;background:rgb(250,250,250);font:16px/24px Arial'>"
                    + "<p style='margin:0;width:300px'>Choose where to store the data of your organization, as it cannot be moved to another place later</p>"
                    + "<input placeholder='Your name' style='position:absolute;left:20px;top:200px;width:200px;height:40px;box-sizing:border-box'>"
                    + "<button style='position:absolute;left:20px;top:260px;width:200px;height:40px'>Create</button></div>"
                    + "<div style='position:absolute;left:500px;top:100px;width:200px;height:40px;transform:skewY(5deg);background:rgb(9,9,9)'></div>";
                win.document.body.appendChild(box);
            });
            cy.wait(2500);
            sealedNodes().then((nodes) => {
                var all = [...nodes.values()];
                var card = all.find((n) => n.style[0] === "rgb(250, 250, 250)");
                expect([card.x, card.y, card.w, card.h, card.style[19]], "the card").to.deep.equal([100, 100, 300, 400, "-4"]);
                var lines = all.filter((n) => n.kind === 1 && n.style[19] && n.text !== "Create");
                expect(lines.map((n) => n.text).join(" ")).to.equal("Choose where to store the data of your organization, as it cannot be moved to another place later");
                expect(lines.length, "a node for each line").to.be.at.least(3);
                lines.forEach((n) => {
                    expect(n.h, "as high as a line").to.be.within(24, 25);
                    expect(n.style[19]).to.equal("-4");
                });
                [all.find((n) => n.text === "Your name"), all.find((n) => n.kind === 2 && n.w === 200)].forEach((n) => {
                    expect([n.w, n.h, n.style[19]]).to.deep.equal([200, 40, "-4"]);
                });
                var made = all.find((n) => n.style[0] === "rgb(7, 7, 7)");
                expect([made.w, made.h, made.style[19]], "what its stylesheet adds").to.deep.equal([100, 10, "-4"]);
                // its middle is 90 left of and 155 under the card's, turned by 4 degrees
                expect(made.x + 50).to.be.within(170, 172);
                expect(made.y + 5).to.be.within(460, 462);
                expect(all.find((n) => n.style[0] === "rgb(9, 9, 9)").style[19], "a slanted box").to.equal(undefined);
            });
        });

        it("reads the page again when a stylesheet arrives late", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 5 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.intercept("GET", "**/late.css", (req) => req.reply({ delay: 1500, headers: { "content-type": "text/css" }, body: "#late{width:321px;height:45px;background:rgb(9,7,5)}" }));
            cy.window().then((win) => {
                var box = win.document.createElement("div");
                box.innerHTML = "<div id='late'>Late</div>";
                win.document.body.appendChild(box);
                var link = win.document.createElement("link");
                link.rel = "stylesheet";
                link.href = "/late.css";
                win.document.head.appendChild(link);
            });
            cy.wait(6500);
            // in the chunk it arrived in, not only in the next one's keyframe
            sealedRows().then((rows) => {
                var data = rows[0].chunk.data;
                expect(data.frames.some((frame) => frame[4].some((n) => n[5] === 321 && data.styles[n[7]][0] === "rgb(9, 7, 5)")), "as the stylesheet draws it").to.equal(true);
            });
        });

        it("keeps a text's font stack, so a site's own webfont still replays in its kind of face", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 2 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var p = win.document.createElement("p");
                p.textContent = "Private product intelligence";
                p.style.fontFamily = "Switzer, system-ui, -apple-system, sans-serif";
                win.document.body.appendChild(p);
            });
            // a chunk sealed with the text in it, as the buffer's mirror keeps it
            cy.wait(2500);
            cy.window().then((win) => new Cypress.Promise((resolve) => {
                var req = win.indexedDB.open("countly_recordings");
                req.onsuccess = () => {
                    var all = req.result.transaction("buffer").objectStore("buffer").getAll();
                    all.onsuccess = () => {
                        req.result.close();
                        resolve(all.result);
                    };
                };
            })).then((rows) => {
                var fonts = [];
                rows.forEach((row) => row.chunk.data.styles.forEach((style) => fonts.push(style[6])));
                expect(fonts, "fonts in the sealed chunks").to.include("Switzer, system-ui, sans-serif");
            });
        });

        it("reads the page again when a CSS animation ends, so text it brings in replays when it shows", () => {
            var uploads = acceptUploads();
            openPage(uploads, { recording: { keyframe_interval: 3 } }, true);
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().then((win) => {
                var style = win.document.createElement("style");
                style.textContent = "@keyframes cly-test-in { from { opacity: 0; } to { opacity: 1; } }";
                win.document.head.appendChild(style);
                var p = win.document.createElement("p");
                p.textContent = "Fades in late";
                // starts after the capture the insertion itself causes, and changes no markup when it ends
                p.style.animation = "cly-test-in 300ms 700ms both";
                win.document.body.appendChild(p);
            });
            cy.wait(3500);
            cy.window().then((win) => new Cypress.Promise((resolve) => {
                var req = win.indexedDB.open("countly_recordings");
                req.onsuccess = () => {
                    var all = req.result.transaction("buffer").objectStore("buffer").getAll();
                    all.onsuccess = () => {
                        req.result.close();
                        resolve(all.result);
                    };
                };
            })).then((rows) => {
                // the text's opacity in each frame that drew it, in order
                var opacities = [];
                rows.sort((a, b) => a.t0 - b.t0).forEach((row) => {
                    var data = row.chunk.data;
                    data.frames.forEach((frame) => frame[4].forEach((node) => {
                        if (node[8] === "Fades in late") {
                            opacities.push(data.styles[node[7]][8]);
                        }
                    }));
                });
                expect(opacities[opacities.length - 1], "the text's opacity in the last frame that drew it: " + JSON.stringify(opacities)).to.equal("1");
            });
        });
    });

    // (it opens the database of the pages in the window of the tests, where it stays open until the last test of the mirror)
    describe("what waits to be sent", () => {
        it("takes at most 20 MB of the site's storage, with what an earlier page left: the oldest parts go", () => {
            var outboxModule = require("../../modules/recording/outbox.js");
            var user = { app_key: "app", device_id: "ada", id_type: 0 };
            var openOutbox = () => outboxModule.createOutbox({ clock: Date.now, log: () => {}, info: () => user, sendFile: () => false });
            var add = (outbox, rid) => outbox.add(Object.assign({ rid: rid, stream: "s", seq: 0, final: true, ct0: 1, ct1: 2, meta: {}, blob: new Blob([new Uint8Array(8 * 1024 * 1024)]) }, user));
            // (what earlier tests left can wait there too)
            var ours = () => waitingRecordings().then((rids) => rids.filter((rid) => /^large\d$/.test(rid)).sort());
            var first = openOutbox();
            var next = null;
            ["large1", "large2", "large3"].forEach((rid) => {
                cy.wait(300).then(() => add(first, rid));
            });
            cy.wait(1000);
            ours().should("deep.equal", ["large2", "large3"]);
            cy.then(() => {
                next = openOutbox();
                add(next, "large4");
            });
            cy.wait(1000);
            ours().should("deep.equal", ["large3", "large4"]);
            cy.then(() => [first, next].forEach((outbox) => outbox.keepOnly(() => false)));
        });
    });

    describe("the buffer's mirror", () => {
        var mirrorModule = require("../../modules/recording/buffer-mirror.js");
        var kept = () => Object.keys(window.sessionStorage).filter((key) => key.indexOf("cly_rec_buf:") === 0);
        function chunk(t0, chars) {
            return { t0: t0, t1: t0 + 1000, format: "cly-wire/1", data: { frames: ["x".repeat(chars)] }, overlay: {}, screen: {} };
        }

        it("a chunk sealed just before the page closes is kept for the next page while its write is not done", () => {
            var mirror = mirrorModule.createBufferMirror({ clock: Date.now, log: () => {} });
            var now = Date.now();
            mirror.put("s-late", chunk(now - 9000, 10));
            mirror.keepUnwritten();
            expect(kept(), "not written yet").to.have.length(1);
            cy.wait(500).then(() => mirror.load("s-late", now - 40000, "cly-wire/1", () => true)).then((chunks) => {
                expect(chunks.map((c) => c.t0), "written and kept, there once").to.deep.equal([now - 9000]);
                expect(kept()).to.deep.equal([]);
                mirror.keepUnwritten();
                expect(kept(), "written").to.deep.equal([]);
                mirror.clear("s-late");
            });
        });

        it("a page that redirects at once does not lose what the page before it kept: it stays until it is stored", () => {
            var mirror = mirrorModule.createBufferMirror({ clock: Date.now, log: () => {} });
            var now = Date.now();
            expect(mirror.keepClosing("s-quick", chunk(now - 3000, 10))).to.equal(true);
            // the page in between: it starts to load, and is gone before anything is written
            var loading = mirror.load("s-quick", now - 40000, "cly-wire/1", () => true);
            expect(kept(), "while it is not stored yet").to.have.length(1);
            cy.then(() => loading).then((chunks) => {
                expect(chunks.map((c) => c.t0)).to.deep.equal([now - 3000]);
                expect(kept(), "once it is").to.deep.equal([]);
            });
            // read twice, it is there once
            cy.then(() => {
                mirror.keepClosing("s-quick", chunk(now - 3000, 10));
                return mirror.load("s-quick", now - 40000, "cly-wire/1", () => true);
            }).then((chunks) => {
                expect(chunks.map((c) => c.t0)).to.deep.equal([now - 3000]);
                mirror.clear("s-quick");
            });
        });

        it("what a closing page keeps of a chunk is newer than what is stored of it, for the next page and the one after it", () => {
            var mirror = mirrorModule.createBufferMirror({ clock: Date.now, log: () => {} });
            var now = Date.now();
            var one = Object.assign(chunk(now - 3000, 10), { interactions: ["kept"] });
            var load = () => mirror.load("s-told", now - 40000, "cly-wire/1", () => true);
            mirror.put("s-told", one);
            cy.wait(500).then(() => {
                // told of as the page closes: there is no time left to store that
                one.interactions = [];
                expect(mirror.keepClosing("s-told", one)).to.equal(true);
                return load();
            }).then((chunks) => {
                expect(chunks.map((c) => c.interactions), "on the next page").to.deep.equal([[]]);
                return load();
            }).then((chunks) => {
                expect(chunks.map((c) => c.interactions), "on the one after it").to.deep.equal([[]]);
                mirror.clear("s-told");
            });
        });

        it("a closing page keeps a chunk of up to 1 MB in the tab's storage, which is the site's too, and not a larger one", () => {
            var warnings = [];
            var mirror = mirrorModule.createBufferMirror({ clock: Date.now, log: (level, message) => warnings.push(level + ": " + message) });
            var now = Date.now();
            expect(mirror.keepClosing("s-test", chunk(now - 3000, 500 * 1024))).to.equal(true);
            expect(mirror.keepClosing("s-test", chunk(now - 2000, mirrorModule.KEEP_LIMIT))).to.equal(false);
            expect(warnings).to.have.length(1);
            expect(warnings[0]).to.match(/^warning: the closing page's last seconds are too large to keep for the next page \(\d+ KB\)$/);
            expect(kept()).to.have.length(1);
            // the next page takes it into its buffer, out of the tab's storage and into IndexedDB
            cy.then(() => mirror.load("s-test", now - 40000, "cly-wire/1", () => true)).then((chunks) => {
                expect(chunks.map((c) => c.t0)).to.deep.equal([now - 3000]);
                expect(kept()).to.deep.equal([]);
            });
            // so the page after that has it too
            cy.then(() => mirror.load("s-test", now - 40000, "cly-wire/1", () => true)).then((chunks) => {
                expect(chunks.map((c) => c.t0)).to.deep.equal([now - 3000]);
                mirror.clear("s-test");
            });
            // the spec's own connection would hold back the later pages' fresh database
            cy.then(() => require("../../modules/recording/db.js").openDb()).then((db) => {
                db.close();
            });
        });
    });

    describe("on other pages", () => {
        it("on a page with zone.js, keeps its timers, listeners and DOM observer out of the zone, and records", () => {
            var uploads = acceptUploads();
            hp.haltAndClearStorage(() => {
                cy.visit("./cypress/fixtures/recording_zone_free.html");
            });
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            // a change on the page, for the recorder's observer and its timer
            cy.window().then((win) => {
                win.document.getElementById("text").textContent = "changed";
            });
            cy.wait(2500).then(() => {
                cy.window().then((win) => {
                    expect(win.zoned.timers, "timers started with the patched functions").to.equal(0);
                    expect(win.zoned.observers, "observers made with the patched constructor").to.equal(0);
                    expect(win.zoneFree.observers, "the recorder's observer").to.be.above(0);
                    expect(win.zoneFree.timers, "timers started with the browser's own functions").to.be.above(0);
                    ["mousemove", "mousedown", "touchstart", "keydown", "hashchange", "popstate", "scroll", "resize", "visibilitychange", "input", "change", "submit", "transitionend", "pagehide", "pageshow"].forEach((type) => {
                        expect(win.zoned.listeners, "listeners added with the patched function").not.to.include(type);
                    });
                    expect(win.zoneFree.listeners, "the recorder's own listeners").to.include.members(["mousemove", "input", "submit", "pagehide"]);
                    // it still records: a triggered recording of the seconds so far
                    var rid = win.Countly.recording.send({ reason: "tests", after: 1 });
                    expect(rid).to.match(/^r[0-9a-f]{24}$/);
                    recordingUploads(uploads, () => rid).then((chunks) => {
                        expect(chunks.length).to.be.above(0);
                    });
                });
            });
        });

        it("with the loader, loaded before it: the loader and the SDK take over the global object it made, and the first view carries the stream", () => {
            acceptUploads();
            hp.haltAndClearStorage(() => {
                cy.visit("./cypress/fixtures/recording_loader.html");
            });
            cy.window().its("Countly.recording.version").should("equal", "0.1.0");
            cy.window().its("Countly.recording").invoke("status").its("buffering").should("equal", true);
            cy.window().its("sameObject").should("equal", true);
            queuedView("landing").then((view) => {
                cy.window().then((win) => {
                    var stream = win.sessionStorage.getItem("cly_rsid");
                    expect(stream).to.match(/^s[0-9a-f]{24}$/);
                    expect(view.rsid, "the view made before init").to.equal(stream);
                });
            });
        });
    });
});
