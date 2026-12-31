// The rolling buffer's mirror in IndexedDB, per tab. A multi-page site starts a
// new document on every navigation; the mirror gives the new page the chunks of the last
// `window` seconds, so a trigger on page two still shows how the user got there. A tab is
// its recording stream (`cly_rsid` in sessionStorage), which also survives navigations.
//
// The chunk a page seals as it closes cannot go to IndexedDB: the write starts after the
// pagehide handler and the closed page never commits it. It is kept in the tab's
// sessionStorage instead (written at once), and the next page's load takes it back. It leaves
// sessionStorage only when IndexedDB has it: a page that redirects at once closes before that.

import { openDb, withStore, STORES } from "./db.js";

// at most this many chunks per tab, whatever the window (8 s chunks: ten minutes)
var MAX_CHUNKS = 75;
// other tabs' chunks older than this are left over from closed tabs
var STALE_MS = 60 * 60 * 1000;
// sessionStorage keys of chunks kept by a closing page: <prefix><tab>:<t0>:<t1>
var CLOSING_PREFIX = "cly_rec_buf:";
// the largest chunk a closing page keeps there (characters): the tab's sessionStorage is the
// site's too, and a few MB of ours would make its own writes fail until the next page takes it
var KEEP_LIMIT = 1024 * 1024;

/**
 * Removes chunks closing pages kept from the tab's sessionStorage.
 * @param {Object[]} rows - what readKept returned
 */
function forgetKept(rows) {
    rows.forEach(function(row) {
        try {
            window.sessionStorage.removeItem(CLOSING_PREFIX + row.id);
        }
        catch {
            // storage off: there is nothing of ours in it
        }
    });
}

/**
 * The chunks closing pages kept in this tab's sessionStorage, which stay in it until forgetKept.
 * @param {string} tab - recording stream; rows of another are dropped
 * @param {function} log - (level, message)
 * @returns {Object[]} rows as the store keeps them ({id, tab, t0, t1, format, chunk})
 */
function readKept(tab, log) {
    var rows = [];
    try {
        var keys = [];
        for (var i = 0; i < window.sessionStorage.length; i++) {
            var key = window.sessionStorage.key(i);
            if (key && key.indexOf(CLOSING_PREFIX) === 0) {
                keys.push(key);
            }
        }
        keys.forEach(function(key) {
            var row = null;
            try {
                row = JSON.parse(window.sessionStorage.getItem(key));
            }
            catch (e) {
                log("warning", "dropped a chunk an earlier page kept: " + e);
            }
            if (row && row.tab === tab && row.chunk && key === CLOSING_PREFIX + row.id) {
                rows.push(row);
            }
            else {
                window.sessionStorage.removeItem(key);
            }
        });
    }
    catch (e) {
        log("warning", "could not read the chunks an earlier page kept: " + e);
    }
    return rows;
}

/**
 * @param {string} tab - recording stream of the tab
 * @param {Object} chunk - sealed chunk
 * @returns {string} the chunk's key
 */
function keyOf(tab, chunk) {
    return tab + ":" + chunk.t0 + ":" + chunk.t1;
}

/**
 * @param {Object} options - {clock, log(level, message)}
 * @returns {Object} mirror: put, keepClosing, remove, load, clear
 */
function createBufferMirror(options) {
    var log = options.log || function() {};
    // chunks on their way to IndexedDB, by key: a page that closes now takes the write with it
    var unwritten = {};
    /**
     * @param {string} tab - recording stream
     * @param {Object} chunk - sealed chunk
     * @returns {boolean} false when it could not be kept (storage full or off)
     */
    function keep(tab, chunk) {
        try {
            var value = JSON.stringify({ id: keyOf(tab, chunk), tab: tab, t0: chunk.t0, t1: chunk.t1, format: chunk.format, chunk: chunk });
            if (value.length > KEEP_LIMIT) {
                log("warning", "the closing page's last seconds are too large to keep for the next page (" + Math.round(value.length / 1024) + " KB)");
                return false;
            }
            window.sessionStorage.setItem(CLOSING_PREFIX + keyOf(tab, chunk), value);
            return true;
        }
        catch (e) {
            log("warning", "could not keep the closing page's last seconds for the next page: " + e);
            return false;
        }
    }
    return {
        /**
         * @param {string} tab - recording stream
         * @param {Object} chunk - sealed chunk
         */
        put: function(tab, chunk) {
            var id = keyOf(tab, chunk);
            unwritten[id] = { tab: tab, chunk: chunk };
            withStore(STORES.BUFFER, "readwrite", function(store) {
                store.transaction.oncomplete = function() {
                    delete unwritten[id];
                };
                store.put({ id: id, tab: tab, t0: chunk.t0, t1: chunk.t1, format: chunk.format, chunk: chunk });
            });
        },

        /** The page is closing: keep what it sealed just before, whose write to IndexedDB may not finish. */
        keepUnwritten: function() {
            Object.keys(unwritten).forEach(function(id) {
                keep(unwritten[id].tab, unwritten[id].chunk);
            });
        },

        /**
         * The page is closing: keep the chunk in the tab's sessionStorage, which is written at
         * once, for the next page's load; not one larger than KEEP_LIMIT.
         * @param {string} tab - recording stream
         * @param {Object} chunk - sealed chunk
         * @returns {boolean} false when it could not be kept (storage full or off)
         */
        keepClosing: keep,

        /**
         * @param {string} tab - recording stream
         * @param {Object} chunk - chunk that left the buffer
         */
        remove: function(tab, chunk) {
            delete unwritten[keyOf(tab, chunk)];
            withStore(STORES.BUFFER, "readwrite", function(store) {
                store.delete(keyOf(tab, chunk));
            });
        },

        /**
         * The tab's chunks that reach into the window, oldest first, of the given format; the
         * rest of the tab's chunks and other tabs' stale ones are deleted. Chunks closing pages
         * kept in sessionStorage join them, and move to IndexedDB for the pages after this one, in
         * place of what is there of the same chunk, which is older.
         * @param {string} tab - recording stream
         * @param {number} since - window start (ms)
         * @param {string} format - the recorder's format; chunks of another are dropped
         * @param {function} accepts - (chunk) false for one that may not be used any more; it is dropped
         * @returns {Promise<Object[]>} chunks
         */
        load: function(tab, since, format, accepts) {
            var kept = readKept(tab, log);
            var wanted = function(row) {
                return row.tab === tab && row.t1 >= since && row.format === format && accepts(row.chunk);
            };
            // without IndexedDB, or when reading it fails, the kept chunks are still the next page's
            var keptOnly = function() {
                forgetKept(kept);
                return kept.filter(wanted).sort(function(a, b) {
                    return a.t0 - b.t0;
                }).slice(-MAX_CHUNKS).map(function(row) {
                    return row.chunk;
                });
            };
            return openDb().then(function(db) {
                if (!db) {
                    return keptOnly();
                }
                return new Promise(function(resolve) {
                    try {
                        var write = db.transaction(STORES.BUFFER, "readwrite");
                        var store = write.objectStore(STORES.BUFFER);
                        var found = [];
                        write.oncomplete = function() {
                            forgetKept(kept);
                            resolve(found);
                        };
                        write.onabort = function() {
                            resolve(keptOnly());
                        };
                        var req = store.getAll();
                        req.onsuccess = function() {
                            var now = options.clock();
                            var keep = [];
                            var seen = {};
                            kept.concat(req.result || []).forEach(function(row) {
                                if (seen[row.id]) {
                                    return;
                                }
                                seen[row.id] = true;
                                if (wanted(row)) {
                                    keep.push(row);
                                    if (kept.indexOf(row) !== -1) {
                                        store.put(row);
                                    }
                                }
                                else if (row.tab === tab || now - row.t1 > STALE_MS) {
                                    store.delete(row.id);
                                }
                            });
                            keep.sort(function(a, b) {
                                return a.t0 - b.t0;
                            });
                            keep.slice(0, Math.max(0, keep.length - MAX_CHUNKS)).forEach(function(row) {
                                store.delete(row.id);
                            });
                            found = keep.slice(-MAX_CHUNKS).map(function(row) {
                                return row.chunk;
                            });
                        };
                    }
                    catch {
                        resolve(keptOnly());
                    }
                });
            });
        },

        /**
         * Forget the tab's chunks (consent withdrawn, recording stopped), and those a closing
         * page kept.
         * @param {string} tab - recording stream
         */
        clear: function(tab) {
            unwritten = {};
            forgetKept(readKept(tab, log));
            withStore(STORES.BUFFER, "readwrite", function(store) {
                var req = store.index("tab").getAllKeys(tab);
                req.onsuccess = function() {
                    (req.result || []).forEach(function(id) {
                        store.delete(id);
                    });
                };
            });
        }
    };
}

export { createBufferMirror, MAX_CHUNKS, KEEP_LIMIT };
