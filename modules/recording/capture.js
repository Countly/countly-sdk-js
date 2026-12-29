// One capture of the page, cut into chunks: every chunk starts with a
// keyframe, so it can be replayed on its own. The recorder adapter serializes the screen;
// this file owns the chunk timer and the format-independent overlay tracks.

import * as zoneFree from "./zone-free.js";
import { isOverHidden } from "./hidden-places.js";
import { HIDES } from "./screens.js";
import { hideInPath } from "./sensitive.js";

var POINTER_INTERVAL = 50;
var SCROLL_INTERVAL = 100;
// clicks, changed fields and sent forms, in one chunk
var MOST_INTERACTIONS = 50;

/**
 * A path without the parts that can name a person or a record: an email, a number of three digits or
 * more, or a text with characters a URL has to encode.
 * @param {string} path - parts between slashes
 * @returns {string} the path, those parts as "*"
 */
function maskedPath(path) {
    return path.split("/").map(function(part) {
        return /@|%|\d{3,}/.test(part) ? "*" : part;
    }).join("/");
}

/**
 * The address as a recording keeps it: the path, and of what follows a "#" only what names a place in
 * the site ("#/orders/5"). Sites put keys there too ("#access_token=...", "#/reset?token=..."): it
 * ends before the first part that holds a value.
 * @param {Object} location - {pathname, hash}
 * @param {number} [hides] - what the recording hides of the texts, one of HIDES: it hides as much of the address
 * @returns {string} e.g. "/shop#/orders/5"
 */
function addressOf(location, hides) {
    var hash = String(location.hash || "").replace(/%3f/gi, "?").replace(/%26/g, "&").replace(/%3d/gi, "=").split("?")[0];
    var value = hash.indexOf("=");
    if (value !== -1) {
        hash = hash.slice(0, Math.max(hash.lastIndexOf("/", value), hash.lastIndexOf("&", value), 0));
    }
    hash = hash === "#" ? "" : hash;
    var shown = hides >= HIDES.PART ? maskedPath : hides === HIDES.SENSITIVE ? hideInPath : String;
    return shown(location.pathname) + shown(hash);
}

/**
 * @param {Object} options - {recorder, keyframeInterval (s), clock, onChunk(chunk), onHide(since), readClick(event): what the SDK
 * reads of a click, readInput(event): what is read of a changed field or a sent form, onInteraction(key, read, t): what of it to
 * keep with the chunk, if any, screens (from followScreens), textHides(): what is hidden of the texts, one of HIDES}
 * @returns {Object} capture: start, stop, seal, eachFrame, interactions, isRunning, lastActivity
 */
function createCapture(options) {
    var recorder = options.recorder;
    var clock = options.clock || Date.now;
    var interval = Math.max(2, options.keyframeInterval || 8) * 1000;
    var current = null;
    var timer = null;
    var running = false;
    var listeners = [];
    var lastPointer = 0;
    var lastScroll = 0;
    var scrollTimer = null;
    var lastActivity = clock();
    var lastLocation = null;
    // how many interactions were told of or kept in the chunk in progress
    var noted = 0;
    // the button came up over something hidden: when it went down elsewhere, the click is one on what holds both places
    var endedOverHidden = false;
    // rrweb carries its own cursor and scroll; the overlay keeps only what it lacks
    var ownPointer = recorder.format !== "rrweb/2";
    /** @returns {number} what the project hides on this screen, one of HIDES */
    var hides = function() {
        return options.screens ? options.screens.now() : HIDES.NOTHING;
    };

    /** @returns {Object} an empty chunk starting now; its interactions stay on the device */
    function newChunk() {
        noted = 0;
        return {
            t0: clock(),
            t1: clock(),
            frames: [],
            interactions: [],
            overlay: { pointer: [], scroll: [], viewport: [], visibility: [], location: [] },
            screen: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 }
        };
    }

    /** Notes where the page is scrolled to, now. */
    function noteScroll() {
        if (!current || !ownPointer) {
            return;
        }
        lastScroll = clock();
        current.overlay.scroll.push([lastScroll, Math.round(window.scrollX || 0), Math.round(window.scrollY || 0)]);
    }

    var sink = {
        keyframe: function(t, frame) {
            if (current && current.frames.length) {
                finish();
            }
            if (!current) {
                current = newChunk();
            }
            current.t0 = Math.min(current.t0, t);
            current.frames.push(frame);
            current.t1 = Math.max(current.t1, t);
            // every chunk carries its own address, so playback from any chunk shows it
            lastLocation = null;
            noteLocation();
            // and where it is scrolled to, as the scene of the chunk is the one drawn there
            if (!current.overlay.scroll.length) {
                noteScroll();
            }
        },
        delta: function(t, frame) {
            if (!current) {
                return;
            }
            current.frames.push(frame);
            current.t1 = Math.max(current.t1, t);
            // a page that changes its address with history.pushState draws the new screen right after
            noteLocation();
        },
        /** A screen that hides more came up: nothing since a moment before is kept, and a keyframe follows. */
        hide: function(since) {
            if (options.onHide) {
                options.onHide(since);
            }
            if (!current) {
                return;
            }
            current.frames = current.frames.filter(function(frame) {
                return frame.t <= since;
            });
            current.overlay.pointer = current.overlay.pointer.filter(function(entry) {
                return entry[0] <= since;
            });
            current.interactions = current.interactions.filter(function(one) {
                return one.t <= since;
            });
            if (current.frames.length) {
                finish();
            }
            current = null;
        }
    };

    /** Close the current chunk and hand it over. */
    function finish() {
        if (!current || !current.frames.length) {
            return;
        }
        current.t1 = Math.max(current.t1, clock());
        var chunk = current;
        current = null;
        chunk.data = recorder.packChunk(chunk.frames);
        delete chunk.frames;
        chunk.format = recorder.format;
        chunk.recorder = { name: recorder.name, version: recorder.version };
        options.onChunk(chunk);
    }

    /** Seal the chunk now and start the next one with a keyframe. */
    function seal() {
        if (!running) {
            return;
        }
        finish();
        current = newChunk();
        recorder.keyframe();
    }

    /** @param {string} kind - pointer kind for the track */
    function activity() {
        lastActivity = clock();
    }

    /** Address-bar track; also catches SPA navigations between captures. */
    function noteLocation() {
        var href = addressOf(window.location, options.textHides ? options.textHides() : hides());
        if (current && href !== lastLocation) {
            lastLocation = href;
            current.overlay.location.push([clock(), href]);
        }
    }

    /**
     * @param {Object} target - event target
     * @param {string} type - event
     * @param {function} fn - listener
     */
    function listen(target, type, fn) {
        zoneFree.listen(target, type, fn, { capture: true, passive: true });
        listeners.push([target, type, fn]);
    }

    /**
     * @param {number} kind - 0 move, 1 down, 2 up, 3 touch start, 4 touch move, 5 touch end
     * @returns {function} listener recording the pointer
     */
    function pointer(kind) {
        return function(event) {
            activity();
            if (kind === 2) {
                endedOverHidden = isOverHidden(event);
            }
            if (!current || !ownPointer || isOverHidden(event) || hides() === HIDES.ALL) {
                return;
            }
            var t = clock();
            if (kind === 0 || kind === 4) {
                if (t - lastPointer < POINTER_INTERVAL) {
                    return;
                }
                lastPointer = t;
            }
            var point = event.touches && event.touches[0] ? event.touches[0] : (event.changedTouches && event.changedTouches[0]) || event;
            current.overlay.pointer.push([t, Math.round(point.clientX || 0), Math.round(point.clientY || 0), kind]);
        };
    }

    /**
     * Something the visitor did: told of, or kept with the chunk in progress.
     * @param {string} key - the event it is told of with
     * @param {Object|null} read - what was read of it, null for nothing
     */
    function note(key, read) {
        if (!read || !current || noted >= MOST_INTERACTIONS || hides() === HIDES.ALL) {
            return;
        }
        noted++;
        var kept = options.onInteraction(key, read, clock());
        if (kept) {
            current.interactions.push(kept);
        }
    }

    /**
     * A click of the visitor, before the page gets it. One made with the keyboard or by a script has no place.
     * @param {MouseEvent} event - the click
     */
    function noteClick(event) {
        if (!event.isTrusted) {
            return;
        }
        // (read also when it is left out: the browser passes a click on a label on to the label's field)
        var click = options.readClick(event);
        var isOver = endedOverHidden || isOverHidden(event);
        endedOverHidden = false;
        if (event.detail && !isOver) {
            note("[CLY]_recording_click", click);
        }
    }

    /**
     * A field the visitor changed or a form they sent, before the page gets it. Not one that a script says it was.
     * @param {Event} event - the "change" of the field or the "submit" of the form
     */
    function noteInput(event) {
        if (event.isTrusted && !isOverHidden(event, true)) {
            note("[CLY]_recording_input", options.readInput(event));
        }
    }

    return {
        start: function() {
            if (running) {
                return;
            }
            running = true;
            current = newChunk();
            listen(document, "mousemove", pointer(0));
            listen(document, "mousedown", pointer(1));
            listen(document, "mouseup", pointer(2));
            listen(document, "touchstart", pointer(3));
            listen(document, "touchmove", pointer(4));
            listen(document, "touchend", pointer(5));
            listen(document, "keydown", activity);
            listen(window, "click", noteClick);
            listen(window, "change", noteInput);
            listen(window, "submit", noteInput);
            // the address as soon as it changes; history.pushState is caught by the next frame
            listen(window, "hashchange", noteLocation);
            listen(window, "popstate", noteLocation);
            listen(window, "scroll", function() {
                activity();
                if (!current || !ownPointer) {
                    return;
                }
                if (clock() - lastScroll >= SCROLL_INTERVAL) {
                    noteScroll();
                }
                else if (!scrollTimer) {
                    // where the scrolling ends is noted too: the last event of a run is often inside the interval
                    scrollTimer = zoneFree.setTimer(function() {
                        scrollTimer = null;
                        noteScroll();
                    }, SCROLL_INTERVAL);
                }
            });
            listen(window, "resize", function() {
                if (current) {
                    current.overlay.viewport.push([clock(), window.innerWidth, window.innerHeight]);
                }
            });
            listen(document, "visibilitychange", function() {
                if (current) {
                    current.overlay.visibility.push([clock(), document.visibilityState === "hidden" ? 0 : 1]);
                }
            });
            recorder.start(sink, {});
            if (current) {
                current.overlay.scroll.push([clock(), Math.round(window.scrollX || 0), Math.round(window.scrollY || 0)]);
            }
            timer = zoneFree.setRepeat(function() {
                noteLocation();
                // a hidden tab draws nothing new: no empty chunks every few seconds
                if (document.visibilityState !== "hidden") {
                    seal();
                }
            }, interval);
        },

        /** @param {boolean} [discard] - drop the chunk in progress instead of handing it over */
        stop: function(discard) {
            if (!running) {
                return;
            }
            if (!discard) {
                finish();
            }
            running = false;
            zoneFree.clearRepeat(timer);
            zoneFree.clearTimer(scrollTimer);
            scrollTimer = null;
            recorder.stop();
            listeners.forEach(function(l) {
                zoneFree.unlisten(l[0], l[1], l[2], true);
            });
            listeners = [];
            current = null;
        },

        seal: seal,
        /** @param {Function} change - (nodes): changes the nodes of each frame in progress */
        eachFrame: function(change) {
            (current ? current.frames : []).forEach(function(frame) {
                if (frame.upserts) {
                    change(frame.upserts);
                }
            });
        },
        /** @returns {Array} the interactions kept in the chunk in progress */
        interactions: function() {
            return current ? current.interactions : [];
        },
        isRunning: function() {
            return running;
        },
        lastActivity: function() {
            return lastActivity;
        }
    };
}

export { createCapture, addressOf };
