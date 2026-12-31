// Chunk uploads: one request of the SDK per chunk, in order, with retries. Kept apart from the
// SDK's request queue so a large chunk never holds back events. Jobs are mirrored to IndexedDB,
// so chunks a closed tab could not send go up on the next page load of the site.

import { openDb, STORES } from "./db.js";
import * as zoneFree from "./zone-free.js";

var STORE = STORES.OUTBOX;
var PATH = "/i/session-replays/chunk";
var MAX_JOBS = 400;
// how much can wait, compressed: it is in the site's storage
var MAX_BYTES = 20 * 1024 * 1024;
// a chunk no server took for this long is dropped
var MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// how long a recording waits that is put off without a time, and how long nothing is sent after a server problem: each time
// it happens again twice as long as the last time, at most an hour
var PUT_OFF_MS = 60 * 1000;
var PAUSE_MS = 30 * 1000;
var LONGEST_WAIT_MS = 60 * 60 * 1000;
// how often it looks whether the SDK sends again, or there is an ID to send under
var LOOK_AGAIN_MS = 10 * 1000;
// what a page that is going away sends at most: a browser takes 64 KB from it, the tools of the site included
var LAST_BYTES = 32 * 1024;
// how long before that a try can have failed because the browser ended it: Firefox does as soon as the next page is asked for
var ENDED_MS = 10 * 1000;

/**
 * @param {Object} options - {clock, log(level, message), info(): the SDK's app and user, sendFile: the SDK's function for a request with a file}
 * @returns {Object} outbox: add, merged, inUse, keepOnly, flushOnHide, restore, size
 */
function createOutbox(options) {
    var jobs = [];
    var busy = false;
    // set while nothing can be sent (no network, a server problem), since when, and how often that was in a row
    var pauseTimer = null;
    var pausedAt = 0;
    var pauses = 0;
    // when a try got no answer last
    var unansweredAt = 0;
    // looks again at what waits on its own, while the rest goes on
    var wakeTimer = null;
    var dbPromise = openDb();
    var restored = false;
    // the recordings that are put off, by rid: {until, wait}, when each goes on and how long it waited last; the others go on
    var waits = {};
    // the recordings whose last try failed, by rid: {at, pauses}, when that was, and how many pauses in a row it was, 0 without an answer
    var failures = {};
    // what the jobs still to come from storage have to meet
    var wanted = [];
    var isLoaded = false;
    // the device IDs merged into another one on this page: that one, {device_id, id_type}, by the ID before
    var mergedInto = {};
    // the IDs that ended offline mode on this page: [{at, user}]
    var endings = [];

    /**
     * @param {string} mode - "readwrite" or "readonly"
     * @param {function} fn - (store) => void
     */
    function withStore(mode, fn) {
        dbPromise.then(function(db) {
            if (!db) {
                return;
            }
            try {
                fn(db.transaction(STORE, mode).objectStore(STORE));
            }
            catch {
                // storage full or closed: the job stays in memory only
            }
        });
    }

    /** @param {Object} job - upload job to write to storage */
    function save(job) {
        withStore("readwrite", function(store) {
            store.put(job);
        });
    }

    /**
     * Keeps with a recording's first job, the one that is tried, what the next page has to know of it.
     * @param {string} rid - recording id
     */
    function remember(rid) {
        jobs.filter(function(j) {
            return j.rid === rid;
        }).slice(0, 1).forEach(function(job) {
            save(Object.assign(job, { put_off: waits[rid], failed: failures[rid] }));
        });
    }

    /**
     * Lets a recording wait and the others go on: longer each time, as the reason can last and each try costs the visitor's
     * data plan.
     * @param {string} rid - recording id
     * @param {number} [asked] - how long the server wants it to wait, in ms
     */
    function putOff(rid, asked) {
        var wait = Math.min(LONGEST_WAIT_MS, Math.max(asked || PUT_OFF_MS, waits[rid] ? waits[rid].wait * 2 : 0));
        waits[rid] = { until: options.clock() + wait, wait: wait };
        delete failures[rid];
        remember(rid);
        options.log("warning", "recording " + rid + " waits " + wait / 1000 + " s");
    }

    /**
     * Gives a job the ID its own was merged into, and one recorded in offline mode the ID that ended it, or there is by now.
     * @param {Object} job - upload job
     */
    function giveId(job) {
        var now = options.info();
        var ending = endings.filter(function(one) {
            return one.at >= job.ct1;
        })[0];
        var user = job.device_id ? mergedInto[job.device_id] : ending ? ending.user : now;
        if (user && !user.isTemporaryId && job.app_key === now.app_key) {
            job.device_id = user.device_id;
            job.id_type = user.id_type;
            save(job);
        }
    }

    /** @returns {Promise<Array>} the jobs in storage, none where there is no storage */
    function stored() {
        return dbPromise.then(function(db) {
            return new Promise(function(resolve) {
                try {
                    var req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
                    req.onsuccess = function() {
                        resolve(req.result);
                    };
                    req.onerror = function() {
                        resolve([]);
                    };
                }
                catch {
                    resolve([]);
                }
            });
        });
    }

    /**
     * Drops the oldest jobs while there are too many or they are too large together.
     * @param {Object} [latest] - the job that was just made, which stays
     */
    function makeRoom(latest) {
        var bytes = jobs.reduce(function(sum, job) {
            return sum + job.blob.size;
        }, 0);
        jobs.forEach(function(job) {
            if (job !== latest && (jobs.length > MAX_JOBS || bytes > MAX_BYTES)) {
                options.log("warning", "recording outbox is full, dropping the oldest chunk");
                bytes -= job.blob.size;
                forget(job);
                // (it can be the one that the next page reads the wait of the recording from)
                remember(job.rid);
            }
        });
    }

    /** Pick up jobs a previous page load left behind. Nothing is sent before: they are older, and say what still waits. */
    function restore() {
        if (restored) {
            return;
        }
        restored = true;
        stored().then(function(left) {
            var latest = jobs[jobs.length - 1];
            var known = new Set(jobs.map(function(j) {
                return j.id;
            }));
            left.forEach(function(job) {
                var isWanted = wanted.every(function(meets) {
                    return meets(job);
                });
                if (!isWanted) {
                    forget(job);
                }
                else if (!known.has(job.id)) {
                    if (job.put_off) {
                        waits[job.rid] = job.put_off;
                    }
                    if (job.failed) {
                        failures[job.rid] = job.failed;
                    }
                    giveId(job);
                    jobs.push(job);
                }
            });
            wanted = [];
            isLoaded = true;
            jobs.sort(function(a, b) {
                return a.created - b.created;
            });
            makeRoom(latest);
            resumePause();
            pump();
        });
    }

    /**
     * @param {Object} job - the finished job
     */
    function forget(job) {
        jobs = jobs.filter(function(j) {
            return j.id !== job.id;
        });
        withStore("readwrite", function(store) {
            store.delete(job.id);
        });
    }

    /**
     * Whether this page may send a job: one recorded for another app on this site waits for a page of that app, and one
     * recorded in offline mode for a device ID.
     * @param {Object} job - upload job
     * @returns {boolean} true when it may
     */
    function isSendable(job) {
        return job.app_key === options.info().app_key && !!job.device_id;
    }

    /**
     * @param {Object} job - upload job
     * @returns {boolean} true when it can go now: this page may send it, and its recording is not put off
     */
    function isReady(job) {
        return isSendable(job) && (!waits[job.rid] || waits[job.rid].until <= options.clock());
    }

    /**
     * @param {Object} job - upload job
     * @returns {number} when the last try of its recording failed, 0 when it did not
     */
    function failedAt(job) {
        return failures[job.rid] ? failures[job.rid].at : 0;
    }

    /**
     * The jobs that can go now, oldest first. Those of recordings whose last try failed come after all others, the latest one
     * last: a firewall can stop one part for good, or the server refuse it, which must not hold back the rest.
     * @returns {Array} jobs
     */
    function ready() {
        return jobs.filter(isReady).sort(function(a, b) {
            return failedAt(a) - failedAt(b);
        });
    }

    /**
     * Sends a job as the user it was recorded for.
     * @param {Object} job - upload job
     * @param {Function} done - (status, answer), see the SDK's sendFile
     * @param {boolean} [isLast] - the page is going away
     * @returns {boolean} false when the SDK sends nothing now
     */
    function send(job, done, isLast) {
        var fields = { rid: job.rid, stream: job.stream, seq: job.seq, final: job.final ? 1 : 0, ct0: job.ct0, ct1: job.ct1, meta: JSON.stringify(job.meta) };
        return options.sendFile(PATH, { device_id: job.device_id, t: job.id_type }, fields, { field: "chunk", name: "chunk.gz", blob: job.blob }, done, isLast);
    }

    /** @returns {number} how long the pause is that began last, in ms */
    function pauseTime() {
        return Math.min(LONGEST_WAIT_MS, PAUSE_MS * Math.pow(2, pauses - 1));
    }

    /** @param {number} time - how long nothing is sent, in ms */
    function hold(time) {
        pauseTimer = zoneFree.setTimer(function() {
            pauseTimer = null;
            pump();
        }, time);
    }

    /**
     * Sends nothing for a while: the server, or what is in front of it, has a problem.
     * @param {string} reason - what was answered, for the log
     */
    function pause(reason) {
        pauses++;
        pausedAt = options.clock();
        options.log("warning", "no recording is sent for " + pauseTime() / 1000 + " s, as the answer was " + reason);
        hold(pauseTime());
    }

    /**
     * Goes on with the pause of the page before, or each page would send the same chunk to a server that never takes it. Not
     * when there was no answer: the network can be back.
     */
    function resumePause() {
        jobs.forEach(function(job) {
            if (job.failed && job.app_key === options.info().app_key && job.failed.at > pausedAt) {
                pausedAt = job.failed.at;
                pauses = job.failed.pauses;
            }
        });
        var left = Math.min(pauseTime(), pausedAt + pauseTime() - options.clock());
        if (pauses && left > 0) {
            hold(left);
        }
    }

    /**
     * What the answer to an upload means, for its recording and for the others.
     * @param {Object} job - upload job
     * @param {number} status - the HTTP status, 0 without an answer
     * @param {Object|null} answer - the JSON object with a "result" that was answered, null for anything else
     */
    function follow(job, status, answer) {
        var isDone = !!answer && status < 300;
        var isPutOff = status === 409 || status === 429;
        if (isDone || isPutOff) {
            pauses = 0;
            // the server is there, so there is a problem only with the recordings whose last try failed
            delete failures[job.rid];
            Object.keys(failures).forEach(function(rid) {
                putOff(rid);
            });
        }
        if (isDone) {
            // (it arrived, or the server does not need it)
            delete waits[job.rid];
            forget(job);
        }
        else if (isPutOff) {
            // the user is not known yet, or a limit is reached
            putOff(job.rid, answer && answer.retry_after > 0 ? answer.retry_after * 1000 : 0);
        }
        else {
            pause((status || "none") + (answer ? ", " + answer.result : ""));
            unansweredAt = status ? 0 : pausedAt;
            failures[job.rid] = { at: pausedAt, pauses: status ? pauses : 0 };
            remember(job.rid);
        }
    }

    /** Send the first job that can go, then the next. */
    function pump() {
        if (busy || pauseTimer || !isLoaded || !jobs.length) {
            return;
        }
        var now = options.clock();
        jobs.filter(function(j) {
            return now - j.created > MAX_AGE_MS;
        }).forEach(forget);
        jobs.filter(function(j) {
            return !j.device_id;
        }).forEach(giveId);
        var own = jobs.filter(isSendable);
        var job = ready()[0];
        // nothing tells when the SDK sends again, or when there is an ID to send under
        var delay = LOOK_AGAIN_MS;
        if (job) {
            busy = true;
            if (send(job, function(status, answer) {
                busy = false;
                follow(job, status, answer);
                pump();
            })) {
                return;
            }
            busy = false;
        }
        else if (own.length) {
            // the first that may be sent again
            delay = Math.max(1000, Math.min.apply(null, own.map(function(j) {
                return waits[j.rid].until - now;
            })));
        }
        if (jobs.length) {
            zoneFree.clearTimer(wakeTimer);
            wakeTimer = zoneFree.setTimer(pump, delay);
        }
    }

    return {
        /**
         * Queue one chunk upload.
         * @param {Object} job - {app_key, device_id, id_type, rid, stream, seq, final, ct0, ct1, meta, blob}
         */
        add: function(job) {
            job.id = job.rid + ":" + job.seq;
            job.created = options.clock();
            giveId(job);
            jobs.push(job);
            makeRoom(job);
            save(job);
            restore();
            pump();
        },

        /**
         * The server merges a device ID into another one: the first is gone then, so what waits under it goes under the second.
         * @param {string|undefined} oldId - the ID before, none at the end of offline mode
         * @param {Object} user - {device_id, id_type}: the ID it is merged into, and its type
         */
        merged: function(oldId, user) {
            if (oldId) {
                mergedInto[oldId] = user;
            }
            else {
                // (a chunk can still be compressed, and another user come before it is here)
                endings.push({ at: options.clock(), user: user });
            }
            delete mergedInto[user.device_id];
            Object.keys(mergedInto).forEach(function(id) {
                if (mergedInto[id].device_id === oldId) {
                    mergedInto[id] = user;
                }
            });
            jobs.forEach(giveId);
        },

        /**
         * Another user goes on: when their device ID was merged into another one before, that is over.
         * @param {string|undefined} id - the ID they have, none in offline mode
         */
        inUse: function(id) {
            delete mergedInto[id];
        },

        /**
         * Drops what may not be sent any more.
         * @param {Function} isWanted - (job): false for one to drop, also of the ones an earlier page left, which can still be on their way here
         */
        keepOnly: function(isWanted) {
            wanted = isLoaded ? [] : wanted.concat(isWanted);
            jobs.filter(function(job) {
                return !isWanted(job);
            }).forEach(forget);
        },

        /** The page is going away: one more try for what can go now. IndexedDB keeps it for the next page. */
        flushOnHide: function() {
            if (!isLoaded || (pauseTimer && options.clock() - unansweredAt > ENDED_MS)) {
                return;
            }
            var left = LAST_BYTES;
            ready().slice(0, 10).forEach(function(job) {
                if (job.blob.size <= left && send(job, function() {}, true)) {
                    left -= job.blob.size;
                }
            });
        },

        restore: restore,
        size: function() {
            return jobs.length;
        }
    };
}

export { createOutbox };
