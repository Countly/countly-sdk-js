// Countly Session Replay recording module (countly_recording.js). Load it after the
// Countly SDK and before Countly.init, so it attaches during init and the page's first view
// carries the tab's stream (loaded after init, it attaches at once). It records the screen with the active recorder (cly-wire built in; rrweb
// through the plugin/rrweb file) and sends recordings to the Countly server:
//
// - triggered recordings: a rolling buffer of the last `window` seconds, sent with `after`
//   more seconds when a trigger fires (a crash, an event, a view, or Countly.recording.send());
// - Behaviour study recordings: whole sessions of devices the server put into a study,
//   streamed as they are recorded.
//
// Everything with analytical meaning is sent as ordinary Countly events by the SDK, also the clicks, changed
// fields and sent forms of a recording ("[CLY]_action"); the recording holds only what is needed to draw the screen.
import { createWireRecorder, maskRecorded } from "./wire.js";
import { createCapture } from "./capture.js";
import { createOutbox } from "./outbox.js";
import { createBufferMirror } from "./buffer-mirror.js";
import { CHANGE_MS, HIDES, followScreens, hiddenOfText, hidesAsMuchAs, matchesScope, readRules, rulesOf } from "./screens.js";
import { choose } from "./settings.js";
import { createLeftovers } from "./leftovers.js";
import { MASKED } from "./hidden-places.js";
import * as zoneFree from "./zone-free.js";
import { guard, guardAll, onFailure } from "./guard.js";

var VERSION = "0.1.0";
// how long a page waits for its server settings before deciding that nothing records (see syncStream)
var SETTINGS_WAIT_MS = 3000;
// the segment "source" of the events that the recorder itself found
var SOURCE = "session-replay";
// how many of the last clicks are remembered, as each of them can still turn out to be a frustration click
var MOST_CLICKS = 50;
var DEFAULTS = {
    enabled: false,
    window: 40,
    after: 10,
    max_duration: 300,
    max_bytes: 2000000,
    max_per_day: 10,
    keyframe_interval: 8,
    sample_rate: 1,
    recorder: "wire",
    triggers: { crash: { fatal: true, nonfatal: true }, events: [], views: [] },
    masking_level: "sensitive",
    shown_part: "start",
    masked_screens: [],
    blocked_screens: []
};
var SERVER_KEYS = {
    rec: "enabled", rec_sr: "sample_rate", rec_w: "window", rec_a: "after", rec_md: "max_duration",
    rec_mb: "max_bytes", rec_pd: "max_per_day", rec_mask: "masking_level", rec_part: "shown_part"
};

var recorders = { wire: createWireRecorder };
var pendingRecorders = window.__countlyRecorders || [];

/**
 * @param {string} prefix - id prefix
 * @returns {string} a random id the server accepts ([A-Za-z0-9_-], ≤ 64)
 */
function randomId(prefix) {
    var bytes = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    return prefix + Array.prototype.map.call(bytes, function(b) {
        return ("0" + b.toString(16)).slice(-2);
    }).join("");
}

/**
 * @param {string} text - device id
 * @returns {number} a stable number in [0, 1)
 */
function hashUnit(text) {
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967296;
}

/**
 * Does a segment value match a trigger condition (a value, or {$lt, $lte, $gt, $gte, $eq, $ne})?
 * @param {*} value - event segment value
 * @param {*} rule - condition
 * @returns {boolean} true when it matches
 */
function matchesRule(value, rule) {
    if (rule === null || typeof rule !== "object") {
        return value === rule;
    }
    var ops = { $lt: function(a, b) {
        return a < b;
    }, $lte: function(a, b) {
        return a <= b;
    }, $gt: function(a, b) {
        return a > b;
    }, $gte: function(a, b) {
        return a >= b;
    }, $eq: function(a, b) {
        return a === b;
    }, $ne: function(a, b) {
        return a !== b;
    } };
    return Object.keys(rule).every(function(op) {
        return ops[op] ? ops[op](value, rule[op]) : false;
    });
}

// chunks a closing page could not compress, as `<prefix><rid>:<seq>` (see keepForNextPage)
var CLOSING_PREFIX = "cly_rec_closing:";

// what hides as much as each of these does, besides itself
var MASKED_BY = { maskAllText: [], maskTextPart: ["maskAllText"], maskSensitiveText: ["maskTextPart", "maskAllText"], maskAllInputs: [] };

/**
 * @param {Object} privacy - {maskTextPart, screens}
 * @returns {boolean} true when a part of the texts shows, on some screen at least
 */
function showsParts(privacy) {
    return !!privacy.maskTextPart || (privacy.screens || []).some(function(rule) {
        return rule.m === "partial";
    });
}

/**
 * Does a privacy setting hide everything another one hides?
 * @param {Object|undefined} privacy - {maskAllText, maskTextPart, showsEnd, maskSensitiveText, maskAllInputs, screens}
 * @param {Object} wanted - the same
 * @returns {boolean} true when it does
 */
function masksAsMuchAs(privacy, wanted) {
    if (privacy && !privacy.maskAllText && showsParts(wanted) && !!privacy.showsEnd !== !!wanted.showsEnd) {
        return false;
    }
    return Object.keys(MASKED_BY).every(function(key) {
        return !wanted[key] || !!privacy && [key].concat(MASKED_BY[key]).some(function(other) {
            return privacy[other];
        });
    }) && hidesAsMuchAs(privacy && privacy.screens, wanted.screens);
}

/**
 * gzip a chunk's JSON with the browser's CompressionStream.
 * @param {Object} chunk - envelope
 * @returns {Promise<Blob>} gzip bytes, with their type
 */
function gzip(chunk) {
    var stream = new Blob([JSON.stringify(chunk)]).stream().pipeThrough(new CompressionStream("gzip"));
    return new Response(stream, { headers: { "Content-Type": "application/gzip" } }).blob();
}

/**
 * The recording module for one Countly instance.
 * @param {Object} Countly - the SDK instance
 * @returns {Object} the public Countly.recording API
 */
function createRecordingModule(Countly) {
    var bridge = Countly._internals.recording;
    var log = function(level, message) {
        Countly._internals.log(level === "error" ? "[ERROR] " : level === "warning" ? "[WARNING] " : "[DEBUG] ", "[recording] " + message);
    };
    // what a warning was given about
    var warned = [];

    /**
     * Gives a warning in the log, only the first time it is about something.
     * @param {string} about - an option
     * @param {string} message - the warning
     */
    function warnOnce(about, message) {
        if (warned.indexOf(about) === -1) {
            warned.push(about);
            log("warning", message);
        }
    }

    // the settings without those of the server: the page's own options, read once, and the defaults
    // (without init options the SDK reads them from the Countly object, where a page can have a list of calls for this module)
    var init = bridge.initConfig();
    var own = choose({ recording: Array.isArray(init) ? null : init }, { recording: DEFAULTS }, function(option, result) {
        warnOnce(option, "the option " + option + " is not valid: " + result);
    }).recording;
    var ownScreens = rulesOf(own.masked_screens, own.blocked_screens, function(option) {
        warnOnce(option, "the option recording." + option + " is not valid: an entry without a screen or with the level \"inputs\" is ignored, one without a valid level hides all of its screen");
    });
    // wall clock, the same as the SDK's event timestamps (without their +1 ms de-duplication)
    var clock = Date.now;
    var capture = null;
    var recorder = null;
    // the privacy the running capture was started with
    var capturePrivacy = null;
    // what the project hides on the screen the page is on
    var screens = followScreens({
        rules: function() {
            return privacyNow().screens;
        },
        location: window.location,
        clock: clock,
        page: createLeftovers(document.documentElement)
    });
    // sealed chunks of the last `window` seconds (plus the one that reaches past it)
    var buffer = [];
    // the chunks of the running capture: in others the same node id is another element
    var ownChunks = new WeakSet();
    // how often what waits was gone through for what may not be sent any more
    var dropped = 0;
    var watchesNavigation = false;
    // triggered recordings still in their `after` seconds
    var openTriggered = [];
    // interactions of an open recording that can still turn out to be on a hidden screen
    var waiting = [];
    // finished chunks of recordings that can still turn out to show one: {chunks, send(chunks)}
    var held = [];
    // set while the page is away, until it is back and read the mirror, as the next page of the tab can tell of what is kept here: the
    // chunks of each recording that opened meanwhile
    var untold = null;
    // the last clicks: {t, segments, segmentation: the name and the words of the element as the recording shows them, ids: the
    // scene ids of the words, wasOpen: whether a recording was open, event: until it is known who records the click}
    var clicks = [];
    var study = null;
    var studyRecording = null;
    // set while the page closes or recording stops: the study recording's chunk sealed then is its last
    var ending = false;
    // set while the page closes: there is no time left to compress, so chunks wait in localStorage
    var leaving = false;
    var lastRid = null;
    var bufferWanted = false;
    var stopped = false;
    // until this page's server settings arrive, or SETTINGS_WAIT_MS pass, the tab's stream is on
    // whenever consent allows, also before anything records: the page's first view leaves before
    // them, and a recording they start must still find it
    var awaitingSettings = true;
    var settingsTimer = zoneFree.setTimer(settingsArrived, SETTINGS_WAIT_MS);
    var mirror = createBufferMirror({ clock: clock, log: log });
    var outbox = createOutbox({ clock: clock, log: log, info: bridge.info, sendFile: bridge.sendFile });

    /** @returns {Object} whose recordings are made now: {app_key, device_id, id_type}, without an ID in offline mode */
    function readOwner() {
        var info = bridge.info();
        return { app_key: info.app_key, device_id: info.isTemporaryId ? undefined : info.device_id, id_type: info.id_type };
    }
    var owner = readOwner();

    /**
     * @param {Object} user - from readOwner
     * @returns {string} the user and the app a stream belongs to, as the tab's storage names them
     */
    function markOf(user) {
        return JSON.stringify([user.app_key, user.device_id]);
    }

    /**
     * @returns {Object} the effective settings: server > init > defaults. Without "enabled" (rec) only a study (rec_st) records
     */
    function settings() {
        var server = (bridge.serverConfig() || {}).c || {};
        var given = {
            // crash triggers: one switch each for unhandled (rec_tcf) and handled (rec_tcn) errors
            triggers: { crash: { fatal: server.rec_tcf, nonfatal: server.rec_tcn }, events: server.rec_te, views: server.rec_tv },
            recorder: (server.rec_r && server.rec_r.web) || undefined
        };
        Object.keys(SERVER_KEYS).forEach(function(key) {
            given[SERVER_KEYS[key]] = server[key];
        });
        var s = choose(given, own);
        s.privacy = {
            maskAllText: s.masking_level === "strict",
            maskTextPart: s.masking_level === "partial",
            maskSensitiveText: s.masking_level === "sensitive",
            maskAllInputs: true,
            showsEnd: s.shown_part === "end",
            screens: Array.isArray(server.rec_scr) ? readRules(server.rec_scr) : ownScreens
        };
        s.study = server.rec_st && server.rec_st.until > Date.now() ? server.rec_st : null;
        return s;
    }

    /**
     * What is hidden now. A capture goes on with what it began with when settings that come later hide less, as its recordings
     * say what they hide. When they hide more a new one begins, see dropLessMasked.
     * @returns {Object} the privacy of the settings
     */
    function privacyNow() {
        return capture ? capturePrivacy : settings().privacy;
    }

    /** @returns {number} what is hidden of the texts of the screen the page is on, one of HIDES */
    function textHides() {
        return hiddenOfText(privacyNow(), screens.now());
    }

    /**
     * The settings a recording starts with, by their SDK Manager keys, and when the server gave them (its clock).
     * @returns {Object} {at, values}
     */
    function usedSettings() {
        var s = settings();
        var privacy = privacyNow();
        var crash = s.triggers.crash || {};
        var names = function(list) {
            return (list || []).map(function(rule) {
                return typeof rule === "string" ? rule : rule && rule.key;
            }).filter(function(name) {
                return typeof name === "string";
            }).slice(0, 50).map(function(name) {
                return name.slice(0, 256);
            });
        };
        var used = {
            values: {
                rec: s.enabled,
                rec_mask: privacy.maskAllText ? "strict" : privacy.maskTextPart ? "partial" : privacy.maskSensitiveText ? "sensitive" : "inputs",
                rec_part: privacy.showsEnd ? "end" : "start",
                rec_scr: privacy.screens.slice(0, 50).map(function(rule) {
                    return { v: rule.v.slice(0, 256), m: rule.m };
                }),
                rec_sr: Math.round(s.sample_rate * 10000) / 100,
                rec_w: s.window,
                rec_a: s.after,
                rec_md: s.max_duration,
                rec_mb: s.max_bytes,
                rec_pd: s.max_per_day,
                rec_tcf: !!crash.fatal,
                rec_tcn: !!crash.nonfatal,
                rec_te: names(s.triggers.events),
                rec_tv: names(s.triggers.views)
            }
        };
        var at = (bridge.serverConfig() || {}).t;
        if (typeof at === "number") {
            used.at = at;
        }
        return used;
    }

    /** @returns {string} this tab's recording stream id, kept for the tab's life while the user and the app stay the same */
    function streamId() {
        try {
            var id = window.sessionStorage.getItem("cly_rsid");
            // (the page before can have been another user's, or another app's)
            if (!id || window.sessionStorage.getItem("cly_rsid_of") !== markOf(owner)) {
                id = randomId("s");
                window.sessionStorage.setItem("cly_rsid", id);
                window.sessionStorage.setItem("cly_rsid_of", markOf(owner));
            }
            return id;
        }
        catch {
            return randomId("s");
        }
    }

    /**
     * The user the tab's stream was begun for goes on with it under another device ID.
     * @param {Object} before - the owner with the ID before
     */
    function keepStream(before) {
        try {
            if (window.sessionStorage.getItem("cly_rsid_of") === markOf(before)) {
                window.sessionStorage.setItem("cly_rsid_of", markOf(owner));
            }
        }
        catch {
            // no storage: each use makes a new one
        }
    }

    /** Recordings sent today by this device, for max_per_day. */
    function dailyCount(add) {
        var key = "cly_rec_day";
        var today = new Date().toISOString().slice(0, 10);
        var state = { day: today, n: 0 };
        try {
            var stored = JSON.parse(window.localStorage.getItem(key) || "null");
            if (stored && stored.day === today) {
                state = stored;
            }
            if (add) {
                state.n += add;
                window.localStorage.setItem(key, JSON.stringify(state));
            }
        }
        catch {
            // storage unavailable: no daily cap across page loads
        }
        return state.n;
    }

    /**
     * The fields every chunk of a recording carries (the server never decodes chunk bytes).
     * @param {Object} rec - recording
     * @returns {Object} meta
     */
    function meta(rec) {
        var info = bridge.info();
        var m = {
            kind: rec.kind,
            format: recorder.format,
            recorder: { name: recorder.name, version: recorder.version },
            sdk: { name: info.sdk_name, version: info.sdk_version },
            platform: "web",
            screen: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 },
            t0: rec.t0,
            settings: rec.settings
        };
        if (info.app_version) {
            m.app_version = String(info.app_version);
        }
        if (rec.kind === "study") {
            m.study = rec.study;
        }
        else {
            m.trigger = rec.trigger;
        }
        return m;
    }

    /**
     * Queue one chunk of a recording for upload.
     * @param {Object} rec - recording
     * @param {Object} chunk - sealed chunk
     * @param {boolean} final - the recording's last chunk
     */
    function send(rec, chunk, final) {
        var seq = rec.seq++;
        var envelope = {
            v: 1, rid: rec.rid, stream: rec.stream, seq: seq, format: chunk.format, recorder: chunk.recorder,
            t0: chunk.t0, t1: chunk.t1, keyframe: true, screen: chunk.screen, overlay: chunk.overlay, data: chunk.data
        };
        var job = {
            app_key: owner.app_key, device_id: owner.device_id, id_type: owner.id_type,
            rid: rec.rid, stream: rec.stream, seq: seq, final: final, ct0: chunk.t0, ct1: chunk.t1, meta: meta(rec), privacy: chunk.privacy
        };
        if (leaving) {
            keepForNextPage(job, envelope);
            return;
        }
        queue(job, envelope);
    }

    /**
     * Sends finished chunks: at once, or, while the project hides screens, a moment later, when they can not turn out to show
     * a hidden one any more.
     * @param {Array} chunks - the chunks
     * @param {Function} sendThem - (chunks): gets those that are left then
     */
    function sendSoon(chunks, sendThem) {
        var one = { chunks: chunks, send: sendThem };
        held.push(one);
        if (leaving || !privacyNow().screens.length) {
            sendHeld();
            return;
        }
        zoneFree.setTimer(function() {
            sendHeld(one);
        }, CHANGE_MS);
    }

    /**
     * Sends the chunks that are held back, the oldest first.
     * @param {Object} [last] - the last entry to send, all of them when it is left out
     */
    function sendHeld(last) {
        held.splice(0, last ? held.indexOf(last) + 1 : held.length).forEach(function(one) {
            one.send(one.chunks);
        });
    }

    /** @returns {boolean} true for a job of another user or app than the ones here now */
    function isOfOthers(job) {
        var info = bridge.info();
        // (the SDK takes up no ID for a visitor who opted out on an earlier page)
        var id = info.device_id || Countly._internals.getValueFromStorage("cly_id");
        return job.app_key !== info.app_key || (!!job.device_id && job.device_id !== id);
    }

    /** @returns {boolean} true for a job recorded with all that the settings of now hide; those of another app follow its own */
    function maskedEnough(job) {
        return job.app_key !== bridge.info().app_key || !job.privacy || masksAsMuchAs(job.privacy, settings().privacy);
    }

    /**
     * Drops what waits to be sent and may not be any more.
     * @param {Function} isWanted - (job): false for one to drop
     */
    function dropWaiting(isWanted) {
        dropped++;
        outbox.keepOnly(isWanted);
    }

    /**
     * Compress the chunk and hand it to the outbox.
     * @param {Object} job - upload job without its blob
     * @param {Object} envelope - the chunk
     */
    function queue(job, envelope) {
        var epoch = dropped;
        gzip(envelope).then(function(blob) {
            job.blob = blob;
            // (it can have been withdrawn, or the masking become stricter, while it was compressed)
            if (epoch === dropped || (isOfOthers(job) && maskedEnough(job))) {
                outbox.add(job);
            }
        }).catch(function(e) {
            log("error", "could not compress a chunk: " + e);
        });
    }

    /**
     * The page is closing: compression would not finish before it is gone (it runs in tasks
     * the closed page never gets), so keep the chunk as it is; the next page load sends it.
     * @param {Object} job - upload job without its blob
     * @param {Object} envelope - the chunk
     */
    function keepForNextPage(job, envelope) {
        try {
            window.localStorage.setItem(CLOSING_PREFIX + job.rid + ":" + job.seq, JSON.stringify({ job: job, envelope: envelope }));
        }
        catch (e) {
            log("warning", "could not keep chunk " + job.seq + " of " + job.rid + " for the next page: " + e);
        }
    }

    /**
     * Send the chunks an earlier page kept while it closed.
     * @param {Function} [isWanted] - (job): false for one to drop
     */
    function sendKeptChunks(isWanted) {
        var kept = [];
        try {
            for (var i = 0; i < window.localStorage.length; i++) {
                var key = window.localStorage.key(i);
                if (key && key.indexOf(CLOSING_PREFIX) === 0) {
                    kept.push(key);
                }
            }
            kept.forEach(function(key) {
                var item = JSON.parse(window.localStorage.getItem(key));
                window.localStorage.removeItem(key);
                if (!isWanted || isWanted(item.job)) {
                    queue(item.job, item.envelope);
                }
            });
        }
        catch (e) {
            log("warning", "could not send the chunks kept by an earlier page: " + e);
        }
        if (kept.length) {
            log("debug", "sending " + kept.length + " chunk(s) kept by an earlier page");
        }
    }

    /**
     * A new chunk was sealed: it joins the buffer, the triggered recordings still recording
     * their `after` seconds, and the study recording.
     * @param {Object} chunk - sealed chunk
     */
    function onChunk(chunk) {
        var s = settings();
        // stays on the device: a later page keeps the chunk only if it masks enough for it
        chunk.privacy = capturePrivacy;
        ownChunks.add(chunk);
        if (bufferWanted) {
            var tab = streamId();
            buffer.push(chunk);
            // a closing page's IndexedDB write never commits: its last chunk waits in the tab's sessionStorage
            if (!leaving || !mirror.keepClosing(tab, chunk)) {
                mirror.put(tab, chunk);
            }
            var from = chunk.t1 - s.window * 1000;
            // keep the chunk that reaches back past the window start whole
            while (buffer.length > 1 && buffer[1].t0 <= from) {
                mirror.remove(tab, buffer.shift());
            }
        }
        openTriggered.forEach(function(rec) {
            rec.chunks.push(chunk);
        });
        if (studyRecording) {
            var rec = studyRecording;
            var ended = ending ? "closed" : endOfStudyRecording(rec, chunk);
            sendSoon([chunk], function(chunks) {
                chunks.forEach(function(one) {
                    send(rec, one, !!ended);
                });
            });
            if (ended) {
                log("debug", "study recording " + rec.rid + " ended: " + ended);
                studyRecording = null;
                if (ended === "max duration" && Date.now() - capture.lastActivity() < 60000) {
                    startStudyRecording();
                }
            }
        }
    }

    /**
     * A field was changed or a form was sent: which one it is, and never what was entered.
     * @param {Event} event - the "change" of the field or the "submit" of the form
     * @param {number} t - when it was
     */
    function onInput(event, t) {
        var type = event.type === "submit" ? "submit" : "input";
        var segmentation = null;
        try {
            segmentation = bridge.describe(event.target);
            if (type === "input" && event.target.form) {
                // (also one that the field joins from outside)
                segmentation.form = bridge.describe(event.target.form).sel;
            }
        }
        catch {
            // (a form gives its field named "tagName" in place of its own)
            return;
        }
        if (bridge.hasConsent(type)) {
            note(type, { t: t, segmentation: segmentation, ids: [] });
        }
    }

    /**
     * Notes the clicks that the site did not track itself, once the page is done with them. One that the page still handles goes
     * to the tracking of the site first.
     */
    function noteClicks() {
        clicks.forEach(function(click) {
            if (click.event) {
                bridge.trackClick(click.event);
            }
            if (click.event) {
                click.event = null;
                note("click", click);
            }
        });
    }

    /** @returns {boolean} true while a triggered recording is open, or a study that collects interactions records */
    function isOpen() {
        return openTriggered.length > 0 || (!!studyRecording && !!study && !!study.ia);
    }

    /**
     * Something the visitor did that the site does not track itself: told of while a recording is open, else kept with the
     * seconds before a trigger.
     * @param {string} type - "click", "rage_click", "dead_click", "error_click", "input" or "submit"
     * @param {Object} found - one of the last clicks, or {t, segmentation, ids} of a field or a form
     * @returns {boolean} false when it is neither told of nor kept
     */
    function note(type, found) {
        var one = { t: found.t, segmentation: Object.assign({ type: type, source: SOURCE }, found.segments, found.segmentation), ids: found.ids };
        var isTold = found.wasOpen || isOpen();
        if (!capture || !(isTold || bufferWanted) || !capture.note(one, !isTold)) {
            return false;
        }
        if (isTold) {
            tell(one);
        }
        return true;
    }

    /**
     * Tells of an interaction of an open recording: at once, or, while the project hides screens, when nothing can drop it any
     * more.
     * @param {Object} one - {t, segmentation, ids}, with record(segmentation, t) for a click that the site tracks itself
     */
    function tell(one) {
        var left = privacyNow().screens.length ? one.t + CHANGE_MS - clock() : 0;
        if (left > 0 && !leaving) {
            // (one timer, for the oldest)
            if (waiting.push(one) === 1) {
                zoneFree.setTimer(tellWaiting, left);
            }
        }
        else if (one.record) {
            one.record(one.segmentation, one.t);
        }
        else {
            bridge.record("[CLY]_action", one.segmentation, one.t);
        }
    }

    /** Tells of the interactions that waited long enough, and of all when the page goes away. */
    function tellWaiting() {
        noteClicks();
        waiting.splice(0).forEach(tell);
    }

    /**
     * Drops the last clicks and the interactions that wait. One that the site tracks itself goes on waiting, but without what
     * the recording shows of it.
     * @param {Function} [isKept] - (one): true for one that stays as it is, none does when it is left out
     */
    function dropUntold(isKept) {
        clicks = isKept ? clicks.filter(isKept) : [];
        waiting = waiting.filter(function(one) {
            var stays = !!isKept && isKept(one);
            one.segmentation = stays ? one.segmentation : {};
            return stays || !!one.record;
        });
    }

    /**
     * A triggered recording opened: the interactions kept with its chunks are told of, each with its own time and only once.
     * @param {Array} chunks - its chunks so far
     */
    function tellKept(chunks) {
        if (untold) {
            untold.push(chunks);
            return;
        }
        chunks.filter(function(chunk) {
            return chunk.interactions && chunk.interactions.length;
        }).forEach(function(chunk) {
            chunk.interactions.filter(function(one) {
                // (one that was found late is kept with a later chunk than the one of its time, which can be gone)
                return one.t >= chunks[0].t0;
            }).forEach(tell);
            chunk.interactions = [];
            mirror.put(streamId(), chunk);
        });
    }

    /**
     * @param {Object} rec - study recording
     * @param {Object} chunk - its latest chunk
     * @returns {string|null} why it ends with this chunk, or null
     */
    function endOfStudyRecording(rec, chunk) {
        if (!study || Date.now() >= study.until) {
            return "study ended";
        }
        if (chunk.t1 - rec.t0 >= study.md * 1000) {
            return "max duration";
        }
        if (chunk.t1 - capture.lastActivity() >= study.idle * 1000) {
            return "idle";
        }
        return null;
    }

    /**
     * The tab's stream on the SDK's requests: on while capturing, and while this page
     * still waits for its server settings; off otherwise.
     */
    function syncStream() {
        var on = !stopped && bridge.hasConsent() && bridge.isTracking() && (!!capture || awaitingSettings);
        bridge.setStream(on ? streamId() : null);
    }

    /** This page's server settings arrived (or will not): the stream stays on only while capturing. */
    function settingsArrived() {
        if (awaitingSettings) {
            awaitingSettings = false;
            zoneFree.clearTimer(settingsTimer);
            syncStream();
        }
    }

    /** Begin what the settings and consent allow, and set the stream to match. */
    function ensureCapture() {
        startCapture();
        syncStream();
    }

    /** Begin the rolling buffer and/or study capture, as the settings and consent allow. */
    function startCapture() {
        if (stopped || !bridge.hasConsent() || !bridge.isTracking()) {
            if (capture && !bridge.isTracking()) {
                dropAll(false);
            }
            else if (capture) {
                endRecordings();
            }
            return;
        }
        // a page the browser prepares in case the visitor goes there is no visit yet
        if (document.prerendering) {
            zoneFree.listen(document, "prerenderingchange", ensureCapture, { once: true });
            return;
        }
        var s = settings();
        var info = bridge.info();
        bufferWanted = s.enabled && hashUnit(String(info.device_id || "")) < s.sample_rate;
        study = s.study && (!s.study.scope || s.study.scope.some(function(p) {
            return matchesScope(p, window.location.pathname);
        })) ? s.study : null;
        if (capture && !masksAsMuchAs(capturePrivacy, s.privacy)) {
            dropLessMasked();
        }
        if (!bufferWanted && !study) {
            if (capture) {
                endRecordings();
            }
            return;
        }
        if (typeof CompressionStream === "undefined") {
            log("warning", "this browser cannot compress recordings (no CompressionStream); not recording");
            return;
        }
        if (!capture) {
            // only cly-wire knows how to hide a screen, a part of a text or what is sensitive in it
            var isForWire = s.privacy.screens.length > 0 || s.privacy.maskSensitiveText || s.privacy.maskTextPart;
            var factory = (!isForWire && recorders[s.recorder]) || recorders.wire;
            if (factory !== recorders[s.recorder]) {
                warnOnce("recorder", "recorder \"" + s.recorder + "\" " + (isForWire ? "cannot hide what the settings hide" : "is not loaded") + "; using cly-wire");
            }
            capturePrivacy = s.privacy;
            recorder = factory({ privacy: s.privacy, clock: clock, screens: screens });
            ownChunks = new WeakSet();
            capture = createCapture({ recorder: recorder, keyframeInterval: s.keyframe_interval, clock: clock, onChunk: onChunk, onHide: dropSince, onInput: onInput, screens: screens, textHides: textHides });
            bridge.setStream(streamId());
            capture.start();
            bridge.watchClicks(guard(function() {
                return !!capture && (bufferWanted || isOpen());
            }, false));
            log("debug", "capture started with " + recorder.format + (study ? " for study " + study.id : ""));
            if (bufferWanted) {
                restoreBuffer(s);
            }
        }
        if (study && !studyRecording) {
            startStudyRecording();
            if (study.ia) {
                bridge.trackStudyScrolls(guard(function() {
                    return !!studyRecording && screens.now() !== HIDES.ALL;
                }, false));
            }
            if (study.av) {
                watchNavigation();
            }
        }
    }

    /**
     * The settings mask more than the running capture does: what it recorded and did not send yet is dropped, and
     * the capture ends, for startCapture to begin a new one. Triggered recordings go on with what comes after.
     */
    function dropLessMasked() {
        dropWaiting(maskedEnough);
        noteClicks();
        dropUntold();
        held = [];
        capture.stop(true);
        capture = null;
        capturePrivacy = null;
        buffer = [];
        mirror.clear(streamId());
        var now = clock();
        openTriggered.forEach(function(rec) {
            rec.chunks = [];
            rec.t0 = now;
            rec.settings = usedSettings();
        });
        log("debug", "the masking became stricter: what was recorded before is dropped");
    }

    /**
     * The page came to a screen that hides more: what the last chunks show since a moment before is dropped too.
     * @param {number} since - ms
     */
    function dropSince(since) {
        var tab = streamId();
        var cut = [];
        var isBefore = function(one) {
            return one.t <= since;
        };
        dropUntold(isBefore);
        var trim = function(chunk) {
            if (chunk.t1 <= since || !chunk.data || !Array.isArray(chunk.data.frames)) {
                return true;
            }
            if (cut.indexOf(chunk) === -1) {
                cut.push(chunk);
                chunk.data.frames = chunk.data.frames.filter(function(frame) {
                    return frame[0] <= since;
                });
                chunk.overlay.pointer = chunk.overlay.pointer.filter(function(entry) {
                    return entry[0] <= since;
                });
                chunk.interactions = (chunk.interactions || []).filter(isBefore);
            }
            return chunk.data.frames.length > 0;
        };
        var before = buffer;
        buffer = buffer.filter(trim);
        before.forEach(function(chunk) {
            if (cut.indexOf(chunk) === -1) {
                return;
            }
            if (buffer.indexOf(chunk) === -1) {
                mirror.remove(tab, chunk);
            }
            else {
                mirror.put(tab, chunk);
            }
        });
        openTriggered.concat(held).forEach(function(rec) {
            rec.chunks = rec.chunks.filter(trim);
        });
    }

    /**
     * Masks what was recorded of an element before the page masked it and is not sent yet.
     * @param {Element} el - the element
     */
    function maskRecordedOf(el) {
        var ids = capture && recorder.recordedIds ? recorder.recordedIds(el) : null;
        if (!ids || !ids.size) {
            return;
        }
        var tab = streamId();
        // (a kept click with words of it goes without them)
        var takeWords = function(interactions) {
            interactions.forEach(function(one) {
                if (one.ids.some(function(id) {
                    return ids.has(id);
                })) {
                    delete one.segmentation.txt;
                }
            });
        };
        var mask = function(chunk) {
            chunk.data.frames.forEach(function(frame) {
                maskRecorded(frame[4], ids);
            });
            takeWords(chunk.interactions);
        };
        capture.eachFrame(function(nodes) {
            maskRecorded(nodes, ids);
        });
        takeWords(capture.interactions());
        takeWords(waiting);
        takeWords(clicks);
        buffer.filter(function(chunk) {
            return ownChunks.has(chunk);
        }).forEach(function(chunk) {
            mask(chunk);
            mirror.put(tab, chunk);
        });
        openTriggered.concat(held).forEach(function(rec) {
            rec.chunks.filter(function(chunk) {
                return ownChunks.has(chunk) && buffer.indexOf(chunk) === -1;
            }).forEach(mask);
        });
    }

    /**
     * Put back the chunks the tab's previous pages left in the window, ahead of this page's; not those masked less. A page that is
     * back from the back/forward cache drops the interactions that a page after it told of: they are gone from the mirror.
     * @param {Object} s - settings
     */
    function restoreBuffer(s) {
        var started = capture;
        var here = buffer.slice();
        mirror.load(streamId(), clock() - s.window * 1000, recorder.format, function(chunk) {
            return masksAsMuchAs(chunk.privacy, s.privacy);
        }).then(function(previous) {
            var opened = untold || [];
            untold = null;
            if (capture !== started || !bufferWanted) {
                return;
            }
            here.forEach(function(chunk) {
                if (!previous.some(function(one) {
                    return one.t0 === chunk.t0 && one.t1 === chunk.t1 && (one.interactions || []).length > 0;
                })) {
                    chunk.interactions = [];
                }
            });
            opened.forEach(tellKept);
            if (!previous.length) {
                return;
            }
            var firstHere = buffer.length ? buffer[0].t0 : Infinity;
            buffer = previous.filter(function(chunk) {
                return chunk.t1 <= firstHere;
            }).concat(buffer);
            log("debug", "buffer restored " + previous.length + " chunk(s) from earlier pages of this tab");
        });
    }

    /** Start a study recording (at load, and again after one ends at its maximum duration). */
    function startStudyRecording() {
        var t0 = clock();
        studyRecording = { rid: randomId("r"), kind: "study", study: study.id, stream: streamId(), t0: t0, seq: 0, settings: usedSettings() };
        lastRid = studyRecording.rid;
        bridge.record("[CLY]_recording_start", { rid: studyRecording.rid, kind: "study", study: study.id, fmt: recorder.format, rec_v: recorder.name + "@" + recorder.version }, t0);
        if (study.av) {
            Countly.track_pageview(window.location.pathname);
        }
    }

    /** Studies on apps without page views: a view on every route change of a single-page app. */
    function watchNavigation() {
        if (watchesNavigation) {
            return;
        }
        watchesNavigation = true;
        var last = window.location.pathname;
        var check = function() {
            if (studyRecording && window.location.pathname !== last) {
                last = window.location.pathname;
                Countly.track_pageview(last);
            }
        };
        ["pushState", "replaceState"].forEach(function(name) {
            var original = window.history[name];
            window.history[name] = function() {
                var result = original.apply(this, arguments);
                zoneFree.setTimer(check, 0);
                return result;
            };
        });
        zoneFree.listen(window, "popstate", check);
        zoneFree.listen(window, "hashchange", check);
    }

    /** Sends what the open recordings hold, and ends all recording here. */
    function endRecordings() {
        noteClicks();
        openTriggered.slice().forEach(finishTriggered);
        if (studyRecording && capture) {
            ending = true;
            capture.seal();
            ending = false;
        }
        sendHeld();
        studyRecording = null;
        stopCapture();
    }

    /**
     * Ends all recording here, without a last chunk.
     * @param {boolean} isWithdrawn - what waits to be sent may not be either
     */
    function dropAll(isWithdrawn) {
        openTriggered.forEach(function(rec) {
            zoneFree.clearTimer(rec.timer);
        });
        openTriggered = [];
        studyRecording = null;
        dropUntold();
        held = [];
        stopCapture();
        if (isWithdrawn) {
            dropWaiting(isOfOthers);
        }
    }

    /** The next user, or the next app, does not go on with this tab's stream. */
    function renewStream() {
        try {
            window.sessionStorage.removeItem("cly_rsid");
            window.sessionStorage.removeItem("cly_rsid_of");
        }
        catch {
            // no storage: each use makes a new one
        }
    }

    function stopCapture() {
        if (capture) {
            capture.stop();
            capture = null;
        }
        clicks = [];
        buffer = [];
        mirror.clear(streamId());
        bridge.setStream(null);
    }

    /** The trigger key as a recording holds it. */
    function triggerKey(key) {
        return key ? String(key).slice(0, 256) : undefined;
    }

    /**
     * Turn the buffer into a triggered recording: the past `window` seconds,
     * and `after` more seconds; sent once it has ended.
     * While a recording of the same trigger is open, it covers this one too.
     * @param {string} type - crash, event, view or api
     * @param {string} key - event key, view name or api reason
     * @param {number} [after] - seconds to keep recording, overriding the setting
     * @returns {string|null} recording id
     */
    function trigger(type, key, after) {
        if (!capture || !bufferWanted) {
            return null;
        }
        var open = type === "api" ? null : openTriggered.filter(function(r) {
            return r.trigger.type === type && r.trigger.key === triggerKey(key);
        })[0];
        if (open) {
            // an error thrown in a loop would otherwise use up the day's recordings with copies of the same seconds
            return open.rid;
        }
        var s = settings();
        if (dailyCount(0) >= s.max_per_day) {
            log("warning", "max_per_day (" + s.max_per_day + ") recordings reached; not recording this " + type);
            return null;
        }
        dailyCount(1);
        // The buffer holds sealed chunks only: seal the one in progress, or a trigger soon
        // after a seal (or before the first) would lose the seconds just before it.
        capture.seal();
        var now = clock();
        var chunks = buffer.slice();
        var t0 = chunks.length ? chunks[0].t0 : now;
        var rec = {
            rid: randomId("r"), kind: "triggered", stream: streamId(), t0: t0, seq: 0, chunks: chunks,
            trigger: { type: type, ts: now }, settings: usedSettings()
        };
        if (key) {
            rec.trigger.key = triggerKey(key);
        }
        lastRid = rec.rid;
        bridge.record("[CLY]_recording_start", { rid: rec.rid, kind: "triggered", trigger: type, trigger_key: rec.trigger.key, fmt: recorder.format, rec_v: recorder.name + "@" + recorder.version }, t0);
        openTriggered.push(rec);
        tellKept(chunks);
        var seconds = Math.min(typeof after === "number" ? after : s.after, s.max_duration);
        rec.timer = zoneFree.setTimer(function() {
            finishTriggered(rec);
        }, seconds * 1000);
        log("debug", "triggered recording " + rec.rid + " (" + type + (key ? " " + key : "") + ")");
        return rec.rid;
    }

    /**
     * The triggered recording has ended: seal the current chunk and send all of them.
     * @param {Object} rec - recording
     */
    function finishTriggered(rec) {
        zoneFree.clearTimer(rec.timer);
        if (capture) {
            capture.seal();
        }
        openTriggered = openTriggered.filter(function(r) {
            return r !== rec;
        });
        var s = settings();
        sendSoon(rec.chunks, function(chunks) {
            // keep the newest chunks within max_bytes (sizes are estimated from the JSON)
            var total = 0;
            var kept = [];
            for (var i = chunks.length - 1; i >= 0; i--) {
                total += JSON.stringify(chunks[i].data).length;
                if (total > s.max_bytes && kept.length) {
                    break;
                }
                kept.unshift(chunks[i]);
            }
            kept.forEach(function(chunk, index) {
                send(rec, chunk, index === kept.length - 1);
            });
        });
    }

    // --- SDK notifications ---------------------------------------------------------------------
    onFailure(function(e, isLast) {
        log("error", "the recorder failed: " + e);
        if (isLast) {
            stopped = true;
            dropAll(false);
        }
    });
    bridge.attach(guardAll({
        onEvent: function(event) {
            // (what the recorder records itself starts no recording: the kept clicks of one would start the next)
            if (!capture || event.key === "[CLY]_recording_start" || Object(event.segmentation).source === SOURCE) {
                return;
            }
            var t = settings().triggers;
            if (event.key === "[CLY]_view" && event.segmentation && event.segmentation.visit) {
                if ((t.views || []).indexOf(event.segmentation.name) !== -1) {
                    trigger("view", event.segmentation.name);
                }
                return;
            }
            (t.events || []).some(function(rule) {
                var key = typeof rule === "string" ? rule : rule && rule.key;
                if (key !== event.key) {
                    return false;
                }
                var sg = (rule && rule.sg) || {};
                var segments = event.segmentation || {};
                if (Object.keys(sg).every(function(k) {
                    return matchesRule(segments[k], sg[k]);
                })) {
                    trigger("event", event.key);
                    return true;
                }
                return false;
            });
        },
        onCrash: function(crash) {
            var c = settings().triggers.crash || {};
            if (crash.nonfatal ? c.nonfatal : c.fatal) {
                trigger("crash", crash.nonfatal ? "nonfatal" : "fatal");
            }
        },
        /** The consent was given or withdrawn: a withdrawal ends what records, and what was recorded before is still sent. */
        onConsent: function() {
            if (!bridge.hasConsent()) {
                dropUntold();
                endRecordings();
            }
            ensureCapture();
        },
        /** The visitor opted out, or is an agent the site ignores: what waits to be sent is dropped too. */
        onOptOut: function() {
            dropAll(true);
        },
        onOptIn: function() {
            ensureCapture();
        },
        onHalt: function() {
            dropAll(false);
            renewStream();
        },
        /**
         * The device ID or the app key is another one now.
         * @param {boolean} isSame - true for the same user (a merge, or the end of offline mode), whose recording goes on.
         * Otherwise what is recorded so far is sent as the one before, and the next one gets a stream of its own
         */
        onUserChange: function(isSame) {
            if (isSame) {
                var before = owner;
                owner = readOwner();
                keepStream(before);
                outbox.merged(before.device_id, owner);
                return;
            }
            dropUntold();
            endRecordings();
            renewStream();
            owner = readOwner();
            outbox.inUse(owner.device_id);
            ensureCapture();
        },
        onServerConfig: function() {
            ensureCapture();
            settingsArrived();
        },
        /** The page goes away or to the background, and the SDK sends the events it has by now or leaves them to the next page. */
        onLeave: function() {
            leaving = true;
            tellWaiting();
            leaving = false;
        },
        /** The user or the app is about to be another one: the clicks until now are recorded for this one. */
        onUserLeave: function() {
            noteClicks();
            dropUntold();
            waiting.splice(0).forEach(function(one) {
                one.record(one.segmentation, one.t);
            });
        },
        /**
         * A click that the page is about to get. What the recording shows of the clicked element is read before the page changes it.
         * @param {Object} click - {event, time, segments} as the SDK read it
         * @param {Element} element - the link or button it landed on, or the clicked element
         * @param {boolean} isControl - whether it is a link or a button
         */
        onClick: function(click, element, isControl) {
            if (!capture || element.ownerDocument !== document || capture.hidesClick(click.event)) {
                return;
            }
            var words = recorder.wordsOf ? recorder.wordsOf(element, !isControl) : { text: "", ids: [] };
            var segmentation = Object.assign({ sel: click.segments.sel }, words.text ? { txt: words.text } : {});
            click.shown = { t: click.time, segments: click.segments, segmentation: segmentation, ids: words.ids, wasOpen: isOpen(), event: click.event };
            clicks = clicks.slice(1 - MOST_CLICKS).concat(click.shown);
            // (a timer, as nothing tells of the end of a click that the page stops on its way)
            zoneFree.setTimer(noteClicks, 0);
        },
        /**
         * The SDK found what a click was: one that the site tracks itself, or a frustration click that only the recorder looks for.
         * @param {string} type - "click", "rage_click", "dead_click" or "error_click"
         * @param {Object} click - as onClick got it
         * @param {Function} [record] - (segmentation, t): records the one of the site, with what the recording shows of the element
         * @returns {boolean} true when it is recorded or kept, now or within a second
         */
        onFound: function(type, click, record) {
            var shown = click.shown;
            if (clicks.indexOf(shown) === -1) {
                return false;
            }
            if (!record) {
                return note(type, shown);
            }
            if (type === "click") {
                shown.event = null;
            }
            tell({ t: shown.t, segmentation: shown.segmentation, ids: shown.ids, record: record });
            return true;
        }
    }));

    zoneFree.listen(window, "pagehide", function() {
        // the tab is going away: end what is open, keep what is not compressed yet for the
        // next page load, and send what is ready in keepalive requests
        leaving = true;
        tellWaiting();
        sendHeld();
        openTriggered.slice().forEach(finishTriggered);
        mirror.keepUnwritten();
        // seal the page's last seconds: the study ends with them, the buffer mirror keeps them for the next page
        if ((studyRecording || bufferWanted) && capture) {
            ending = true;
            capture.seal();
            ending = false;
        }
        leaving = false;
        untold = capture ? [] : null;
        outbox.flushOnHide();
    });

    zoneFree.listen(window, "pageshow", function(e) {
        // back from the back/forward cache: send what the page kept, and follow the ended study recording with a new one
        if (e.persisted) {
            sendKeptChunks();
            ensureCapture();
            if (untold) {
                restoreBuffer(settings());
            }
        }
    });

    // (an earlier page can have left what may not be sent any more)
    dropWaiting(bridge.isOptedOut() ? isOfOthers : maskedEnough);
    outbox.restore();
    sendKeptChunks(bridge.isOptedOut() ? isOfOthers : maskedEnough);
    ensureCapture();

    return guardAll({
        /** Start the rolling buffer (when init did not, or after stop()). */
        start: function() {
            stopped = false;
            ensureCapture();
        },
        /**
         * Send a recording now: the past window and `after` more seconds.
         * @param {Object} [options] - {reason, after}
         * @returns {string|null} recording id, or null when nothing is being recorded
         */
        send: function(options) {
            options = options || {};
            return trigger("api", options.reason || "api", options.after);
        },
        /** Stop recording; open recordings are sent first. */
        stop: function() {
            stopped = true;
            endRecordings();
        },
        /** @param {Element} el - mask this element's text in recordings */
        mask: function(el) {
            if (el && el.classList && !el.hasAttribute(MASKED)) {
                maskRecordedOf(el);
                el.classList.add("cly-mask");
                el.setAttribute(MASKED, "");
            }
        },
        /** @param {Element} el - stop masking this element's text */
        unmask: function(el) {
            if (el && el.classList) {
                el.classList.remove("cly-mask");
                el.removeAttribute(MASKED);
            }
        },
        /**
         * Show this element's text in recordings where all text is masked. What is typed, and what cly-mask, cly-block
         * or a screen's rule hides, stays hidden, and an email, a card number, an IBAN or a phone number is shown as what it is.
         * @param {Element} el - the element
         */
        show: function(el) {
            if (el && el.classList) {
                el.classList.add("cly-show");
            }
        },
        /** @param {Element} el - mask this element's text again where all text is */
        unshow: function(el) {
            if (el && el.classList) {
                el.classList.remove("cly-show");
            }
        },
        /** @returns {Object} what is being recorded */
        status: function() {
            var oldest = buffer.length ? buffer[0].t0 : null;
            return {
                buffering: !!capture && bufferWanted,
                bufferedMs: oldest ? clock() - oldest : 0,
                study: studyRecording ? { id: studyRecording.study, rid: studyRecording.rid } : null,
                recorder: recorder ? recorder.format : null,
                lastRid: lastRid,
                pendingUploads: outbox.size(),
                version: VERSION
            };
        }
    });
}

/**
 * Registers a recorder (the rrweb plugin calls this when it loads).
 * @param {string} name - recorder name, as the rec_r setting names it
 * @param {function} factory - (options) => recorder adapter
 */
function registerRecorder(name, factory) {
    recorders[name] = factory;
}

pendingRecorders.forEach(function(entry) {
    registerRecorder(entry[0], entry[1]);
});
window.__countlyRecorders = { push: function(entry) {
    registerRecorder(entry[0], entry[1]);
} };

/**
 * Attach to an initialized SDK instance, once, and make its API `Countly.recording`.
 * @param {Object} Countly - the global Countly object, which carries the API
 * @param {Object} instance - the SDK instance to record for
 */
function attachTo(Countly, instance) {
    if (Countly.recording && Countly.recording.version) {
        return;
    }
    var queued = Array.isArray(Countly.recording) ? Countly.recording : [];
    Countly.recording = createRecordingModule(instance);
    Countly.recording.version = VERSION;
    queued.forEach(function(call) {
        if (Countly.recording[call[0]]) {
            Countly.recording[call[0]].apply(null, call.slice(1));
        }
    });
}

// the global Countly object the init hook was left on: a page that puts another one there gets the hook too
var waitingOn = null;

/**
 * Attach to the SDK. Loaded after init, at once. Loaded before it, during init
 * (`Countly._onInit`), before the page's first requests are made, so they carry the tab's
 * stream. As a fallback, it looks again every 200 ms.
 *
 * Loaded before the SDK (or before the loader, countly-sdk-web/loader), it makes the global
 * Countly object itself: the SDK and the loader take over the one they find, so the hook
 * left on it runs at init.
 */
function attach() {
    var Countly = window.Countly = window.Countly || {};
    if (Countly._internals && Countly._internals.recording && Countly.app_key) {
        attachTo(Countly, Countly);
        return;
    }
    if (Countly.recording && Countly.recording.version) {
        return;
    }
    if (waitingOn !== Countly) {
        waitingOn = Countly;
        Countly._onInit = function(instance) {
            try {
                attachTo(Countly, instance);
            }
            catch (e) {
                instance._internals.log("[ERROR] ", "[recording] could not attach: " + e);
            }
        };
    }
    zoneFree.setTimer(attach, 200);
}

if (typeof window !== "undefined") {
    attach();
}

export { createRecordingModule, registerRecorder, matchesRule, matchesScope, hashUnit };
