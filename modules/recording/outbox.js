// Chunk uploads (PLAN.md 8.5): one request per chunk to /v2/session-replays/chunk, in order,
// with retries. Kept apart from the SDK's request queue so a large chunk never holds back
// events. Jobs are mirrored to IndexedDB, so chunks a closed tab could not send go up on
// the next page load of the site.

import { openDb, STORES } from "./db.js";
import { sha256 } from "./sha256.js";
import * as zoneFree from "./zone-free.js";

var STORE = STORES.OUTBOX;
var KEEPALIVE_LIMIT = 60 * 1024;
var MAX_JOBS = 400;
// a chunk no server took for this long is dropped
var MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @param {Object} options - {endpoint(), log(level, message), clock}
 * @returns {Object} outbox: add, merged, keepOnly, flushOnHide, restore, size
 */
function createOutbox(options) {
    var jobs = [];
    var busy = false;
    // set while nothing can be sent (no network, a server problem)
    var retryTimer = null;
    // looks again at what waits on its own, while the rest goes on
    var wakeTimer = null;
    var dbPromise = openDb();
    var restored = false;
    // until when each recording the server put off waits, by rid: the others go on
    var putOff = {};
    // what the jobs still to come from storage have to meet
    var wanted = [];
    var isLoaded = false;
    // the device IDs merged into another one on this page
    var mergedInto = {};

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
            catch (e) {
                // storage full or closed: the job stays in memory only
            }
        });
    }

    /**
     * Gives a job the ID its own was merged into, and one recorded in offline mode the ID there is by now.
     * @param {Object} job - upload job
     */
    function giveId(job) {
        var target = options.endpoint();
        var id = mergedInto[job.device_id] || job.device_id;
        if (!id && !target.isTemporaryId && job.app_key === target.app_key) {
            id = target.device_id;
        }
        if (id !== job.device_id) {
            job.device_id = id;
            withStore("readwrite", function(store) {
                store.put(job);
            });
        }
    }

    /** Pick up jobs a previous page load left behind. */
    function restore() {
        if (restored) {
            return;
        }
        restored = true;
        withStore("readonly", function(store) {
            var req = store.getAll();
            req.onsuccess = function() {
                var known = new Set(jobs.map(function(j) {
                    return j.id;
                }));
                (req.result || []).forEach(function(job) {
                    var isWanted = wanted.every(function(meets) {
                        return meets(job);
                    });
                    if (!isWanted) {
                        forget(job);
                    }
                    else if (!known.has(job.id)) {
                        giveId(job);
                        jobs.push(job);
                    }
                });
                wanted = [];
                isLoaded = true;
                jobs.sort(function(a, b) {
                    return a.created - b.created;
                });
                pump();
            };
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
     * Drop every job of a recording (the server refused it for good).
     * @param {string} rid - recording id
     */
    function dropRecording(rid) {
        jobs.filter(function(j) {
            return j.rid === rid;
        }).forEach(forget);
    }

    /**
     * @param {Object} job - upload job
     * @returns {FormData} multipart body
     */
    function body(job) {
        var form = new FormData();
        form.append("meta", JSON.stringify(job.meta));
        form.append("chunk", job.blob, "chunk.gz");
        return form;
    }

    /**
     * @param {Object} job - upload job
     * @returns {string} request url
     */
    function url(job) {
        var target = options.endpoint(job);
        var query = {
            app_key: job.app_key || target.app_key,
            device_id: job.device_id || target.device_id,
            rid: job.rid,
            stream: job.stream,
            seq: job.seq,
            final: job.final ? 1 : 0,
            ct0: job.ct0,
            ct1: job.ct1,
            t: options.clock()
        };
        var data = Object.keys(query).map(function(k) {
            // the browser sends a "'" in an address as "%27", and the checksum is of what is sent
            return k + "=" + encodeURIComponent(query[k]).replace(/'/g, "%27");
        }).join("&");
        if (target.salt) {
            data += "&checksum256=" + sha256(data + target.salt).toUpperCase();
        }
        return target.url + "/v2/session-replays/chunk?" + data;
    }

    /** @param {number} seconds - wait before the next attempt */
    function retryLater(seconds) {
        zoneFree.clearTimer(retryTimer);
        retryTimer = zoneFree.setTimer(function() {
            retryTimer = null;
            pump();
        }, seconds * 1000);
    }

    /**
     * Whether this page may send a job now. One recorded for another app on this site waits for a page of that app;
     * one without a device ID, recorded before there was one, goes under the ID there is by then.
     * @param {Object} job - upload job
     * @param {Object} target - where uploads go
     * @returns {boolean} true when it can be sent
     */
    function sendable(job, target) {
        return !!target && !!target.url && target.networking !== false && (!job.app_key || job.app_key === target.app_key) && (!!job.device_id || !target.isTemporaryId);
    }

    /** Send the oldest job of a recording that does not wait; on success, the next. */
    function pump() {
        if (busy || retryTimer || !jobs.length) {
            return;
        }
        var now = options.clock();
        jobs.filter(function(j) {
            return now - j.created > MAX_AGE_MS;
        }).forEach(forget);
        var own = jobs.filter(function(j) {
            return sendable(j, options.endpoint());
        });
        var job = own.filter(function(j) {
            return !(putOff[j.rid] > now);
        })[0];
        if (!job) {
            if (jobs.length) {
                // the first that may be sent again, or an ID to send under, which the SDK's own queue waits for too
                var next = own.map(function(j) {
                    return putOff[j.rid] - now;
                });
                zoneFree.clearTimer(wakeTimer);
                wakeTimer = zoneFree.setTimer(pump, next.length ? Math.max(1000, Math.min.apply(null, next)) : 10000);
            }
            return;
        }
        busy = true;
        fetch(url(job), { method: "POST", body: body(job), credentials: "omit" }).then(function(res) {
            return res.json().catch(function() {
                return {};
            }).then(function(answer) {
                busy = false;
                if (res.ok) {
                    forget(job);
                    pump();
                    return;
                }
                if (res.status === 409 || res.status === 429 || res.status >= 500) {
                    // consent or the user not known yet, quota, or a server problem: try again later
                    options.log("warning", "recording chunk " + job.seq + " of " + job.rid + " deferred (" + res.status + ")");
                    putOff[job.rid] = options.clock() + Math.min(3600, (answer && answer.retry_after) || 60) * 1000;
                    if (res.status >= 500) {
                        // nothing else would get through either
                        retryLater(Math.min(3600, (answer && answer.retry_after) || 60));
                    }
                    pump();
                    return;
                }
                // refused for good (no consent, too large, invalid): the rest of the recording would be too
                options.log("error", "recording " + job.rid + " refused (" + res.status + "): " + (answer && answer.error));
                dropRecording(job.rid);
                pump();
            });
        }).catch(function() {
            busy = false;
            retryLater(30);
        });
    }

    return {
        /**
         * Queue one chunk upload.
         * @param {Object} job - {app_key, device_id, rid, stream, seq, final, ct0, ct1, meta, blob}
         */
        add: function(job) {
            job.id = job.rid + ":" + job.seq;
            job.created = options.clock();
            giveId(job);
            if (jobs.length >= MAX_JOBS) {
                options.log("warning", "recording outbox is full, dropping the oldest chunk");
                forget(jobs[0]);
            }
            jobs.push(job);
            withStore("readwrite", function(store) {
                store.put(job);
            });
            restore();
            pump();
        },

        /**
         * The server merges a device ID into another one: the first is gone then, so what waits under it goes under the second.
         * @param {string|undefined} oldId - the ID before, none at the end of offline mode
         * @param {string} newId - the ID it is merged into
         */
        merged: function(oldId, newId) {
            if (oldId) {
                mergedInto[oldId] = newId;
            }
            delete mergedInto[newId];
            Object.keys(mergedInto).forEach(function(id) {
                if (mergedInto[id] === oldId) {
                    mergedInto[id] = newId;
                }
            });
            jobs.forEach(giveId);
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

        /** The page is going away: send what fits a keepalive request now; IndexedDB keeps the rest. */
        flushOnHide: function() {
            jobs.filter(function(job) {
                return sendable(job, options.endpoint());
            }).slice(0, 10).forEach(function(job) {
                if (job.blob.size > KEEPALIVE_LIMIT) {
                    return;
                }
                try {
                    fetch(url(job), { method: "POST", body: body(job), keepalive: true, credentials: "omit" });
                }
                catch (e) {
                    // the next page load sends it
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
