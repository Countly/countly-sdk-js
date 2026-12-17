// Holds the recorded telemetry until the server has taken it and sends it: in batches by size and by time, again after
// an answer that asks for it, and with what is left when the page goes away.

import { JsonLogsSerializer, JsonMetricsSerializer, JsonTraceSerializer } from "@opentelemetry/otlp-transformer";
import { logLevelEnums } from "../Constants.js";
import { sdkClearTimeout, sdkSetTimeout } from "../Utils.js";

// the server answers within 10 seconds also when it cannot take the data, a shorter wait would miss its answer
var REQUEST_TIMEOUT = 15000;
var MAX_REQUEST_BYTES = 1024 * 1024;
// the browser lets all keepalive requests of a page carry 64 KiB together, what is left here stays for the page's own
var KEEPALIVE_BYTES = 48 * 1024;
var KEEPALIVE_REQUESTS = 6;
var SMALLEST_SPLIT = 2048;
var MAX_AGE = 24 * 60 * 60 * 1000;
var FIRST_RETRY = 10000;
var LAST_RETRY = 5 * 60 * 1000;
var LONGEST_RETRY_AFTER = 60 * 60 * 1000;

/**
 * The signals in the order they go out when a page is left: the space for that is small, and errors matter most
 */
var signals = {
    logs: { serializer: JsonLogsSerializer, rejected: "rejectedLogRecords", name: "log records" },
    traces: { serializer: JsonTraceSerializer, rejected: "rejectedSpans", name: "spans" },
    metrics: { serializer: JsonMetricsSerializer, rejected: "rejectedDataPoints", name: "metric collections" }
};
var signalNames = Object.keys(signals);

// what the keepalive requests on their way carry, for every Countly instance of the page
var keepalive = { bytes: 0, requests: 0 };

/**
 * Keeps and sends the telemetry of one Countly instance
 * @param {Object} options - what it works with:
 *  log, the SDK's logger; maxQueueSize, maxBatchSize and scheduledDelayMillis, the settings of those names;
 *  target, gives the base URL and the headers for an app key; fetch, gives the function that makes the requests;
 *  maySend, tells whether data may go out now; canReach, tells whether only the way to the server is open; hasMetrics, tells whether metrics were recorded since they were
 *  collected; collectMetrics, puts those in the queue and gives a promise of that
 */
function Delivery(options) {
    this._options = options;
    this._log = options.log;
    this._queues = {};
    this._stopped = false;
    this._timer = null;
    this._timerAt = 0;
    this._requests = [];
    var self = this;
    signalNames.forEach(function (signal) {
        self._queues[signal] = { items: [], dropped: 0, sending: null, failures: 0, pausedUntil: 0, pausedFor: 0 };
    });
    this._generation = 0;
    this._added = 0;
}

/**
 * Puts a record in its queue. A full queue gives up its oldest record for it.
 * @param {string} signal - traces, metrics or logs
 * @param {Object} record - what the signal's serializer takes
 * @param {string} appKey - the app it belongs to
 */
Delivery.prototype.add = function (signal, record, appKey) {
    if (this._stopped) {
        return;
    }
    var queue = this._queues[signal];
    queue.items.push({ record: record, appKey: appKey, at: Date.now(), order: this._added++ });
    this._trim(queue);
    this.plan(signal, queue.items.length >= this._options.maxBatchSize && !queue.sending ? 0 : undefined);
};

/**
 * Drops the oldest records of a queue in which more than maxQueueSize wait. The ones on their way do not count: they
 * are older than those that wait, so they are the first to go when they come back.
 * @param {Object} queue - one of the queues
 */
Delivery.prototype._trim = function (queue) {
    var tooMany = queue.items.length - this._options.maxQueueSize;
    if (tooMany > 0) {
        queue.dropped += queue.items.splice(0, tooMany).length;
    }
};

/**
 * Plans the next round for a signal, unless one comes sooner already
 * @param {string} signal - traces, metrics or logs
 * @param {number=} delay - milliseconds to wait, scheduledDelayMillis by default; a pause after a failure is kept
 */
Delivery.prototype.plan = function (signal, delay) {
    var wait = typeof delay === "number" ? delay : this._options.scheduledDelayMillis;
    var queue = this._queues[signal];
    var at = Math.max(Date.now() + wait, this._isPaused(queue) ? queue.pausedUntil : 0);
    if (this._stopped || (this._timer !== null && this._timerAt <= at)) {
        return;
    }
    this._clearTimer();
    var self = this;
    this._timerAt = at;
    this._timer = sdkSetTimeout(function () {
        self._timer = null;
        self._round(false);
    }, Math.max(0, at - Date.now()));
};

/**
 * Stops the timer of the next round
 */
Delivery.prototype._clearTimer = function () {
    if (this._timer !== null) {
        sdkClearTimeout(this._timer);
        this._timer = null;
    }
};

/**
 * Collects the metrics and sends what waits
 * @param {boolean} now - true to send also during a pause after a failure
 * @returns {Promise} settles when every request of the round has its answer, never rejects
 */
Delivery.prototype._round = function (now) {
    var self = this;
    if (this._stopped) {
        return Promise.resolve();
    }
    if (!this._options.maySend()) {
        this._planWaiting();
        return Promise.resolve();
    }
    return this._collectMetrics().then(function () {
        return Promise.all(signalNames.map(function (signal) {
            return self._send(signal, now);
        }));
    }).then(function () {
        self._reportDropped();
        self._planWaiting();
    });
};

/**
 * Puts the metrics recorded so far in their queue, unless earlier ones wait there: until those are sent, the new ones
 * add up in the meter, which takes no more memory with time
 * @returns {Promise} settles when they are in the queue
 */
Delivery.prototype._collectMetrics = function () {
    return this._queues.metrics.items.length ? Promise.resolve() : this._options.collectMetrics();
};

/**
 * Plans the next round for every signal that has something waiting
 * @param {number=} delay - milliseconds to wait, scheduledDelayMillis by default
 */
Delivery.prototype._planWaiting = function (delay) {
    var self = this;
    signalNames.forEach(function (signal) {
        if (self._queues[signal].items.length || (signal === "metrics" && self._options.hasMetrics())) {
            self.plan(signal, delay);
        }
    });
};

/**
 * Logs how many records were dropped since the last time
 */
Delivery.prototype._reportDropped = function () {
    var self = this;
    signalNames.forEach(function (signal) {
        var queue = self._queues[signal];
        if (queue.dropped > 0) {
            self._log(logLevelEnums.WARNING, "otel.delivery, dropped " + queue.dropped + " " + signals[signal].name + " that were too many or too old");
            queue.dropped = 0;
        }
    });
};

/**
 * Sends the records of a signal one batch after the other, until none is left or one fails
 * @param {string} signal - traces, metrics or logs
 * @param {boolean} now - true to send also during a pause after a failure
 * @returns {Promise} settles when the last request has its answer, never rejects
 */
Delivery.prototype._send = function (signal, now) {
    var self = this;
    var queue = this._queues[signal];
    var next = function () {
        if (!self._mayGo(queue, now)) {
            return undefined;
        }
        var batch = self._nextBatch(signal, MAX_REQUEST_BYTES);
        return batch ? self._post(signal, batch).then(function (taken) {
            return taken ? next() : undefined;
        }) : next();
    };
    if (queue.sending) {
        return queue.sending.then(function () {
            return now && queue.items.length ? self._send(signal, now) : undefined;
        });
    }
    queue.sending = Promise.resolve().then(next).then(function () {
        queue.sending = null;
    });
    return queue.sending;
};

/**
 * Tells whether the next batch of a queue may go out
 * @param {Object} queue - one of the queues
 * @param {boolean} now - true to send also during a pause after a failure
 * @returns {boolean} true when there is a record and nothing holds it back
 */
Delivery.prototype._mayGo = function (queue, now) {
    return !this._stopped && queue.items.length > 0 && (now || !this._isPaused(queue)) && this._options.maySend();
};

/**
 * Tells whether a failure still holds a queue back. More time left than the pause began with means that the clock was
 * set back since, and the pause is over.
 * @param {Object} queue - one of the queues
 * @returns {boolean} true while it does
 */
Delivery.prototype._isPaused = function (queue) {
    var left = queue.pausedUntil - Date.now();
    return left > 0 && left <= queue.pausedFor;
};

/**
 * Takes the oldest records of one app out of a queue. Records older than a day are dropped, as the server would give
 * them another time.
 * @param {Object} queue - one of the queues
 * @param {number} count - the most records to take
 * @returns {Array<Object>} the records with their app key and time
 */
Delivery.prototype._take = function (queue, count) {
    var oldest = Date.now() - MAX_AGE;
    while (queue.items.length && queue.items[0].at < oldest) {
        queue.items.shift();
        queue.dropped++;
    }
    var end = 0;
    while (end < count && end < queue.items.length && queue.items[end].appKey === queue.items[0].appKey) {
        end++;
    }
    return queue.items.splice(0, end);
};

/**
 * Puts records that were not sent back in their queue, in the order all of them were recorded: requests that went out
 * together can fail in any order
 * @param {Object} queue - the queue they were taken from
 * @param {Array<Object>} items - the records
 */
Delivery.prototype._putBack = function (queue, items) {
    queue.items = items.concat(queue.items).sort(function (one, other) {
        return one.order - other.order;
    });
    this._trim(queue);
};

/**
 * Takes the oldest records of a queue as one request body: at most maxBatchSize of them, and as many as fit in a
 * size. One record is never split, and each collection of metrics is a request of its own.
 * @param {string} signal - traces, metrics or logs
 * @param {number} limit - the most bytes of the body
 * @returns {Object|null} the items and their body, or null when there are none or they could not be written
 */
Delivery.prototype._nextBatch = function (signal, limit) {
    var queue = this._queues[signal];
    var items = this._take(queue, signal === "metrics" ? 1 : this._options.maxBatchSize);
    var count = items.length;
    while (count > 0) {
        var records = items.slice(0, count).map(function (item) {
            return item.record;
        });
        var body;
        try {
            body = signals[signal].serializer.serializeRequest(signal === "metrics" ? records[0] : records);
        }
        catch (e) {
            this._log(logLevelEnums.WARNING, "otel.delivery, could not write " + items.length + " " + signals[signal].name + ": " + e);
            queue.dropped += items.length;
            return null;
        }
        if (body.byteLength <= limit || count === 1) {
            this._putBack(queue, items.slice(count));
            return { items: items.slice(0, count), body: body };
        }
        // a share of the records in step with the size, a little less as their sizes differ
        count = Math.max(1, Math.floor(count * 0.9 * limit / body.byteLength));
    }
    return null;
};

/**
 * Sends one batch and deals with the answer: a batch the server took or refused is gone, one it asks for again, or
 * that did not reach it, goes back to its queue and the next request of the signal waits
 * @param {string} signal - traces, metrics or logs
 * @param {Object} batch - the items and their body
 * @returns {Promise<boolean>} true when the server took it, never rejects
 */
Delivery.prototype._post = function (signal, batch) {
    var self = this;
    var queue = this._queues[signal];
    var generation = this._generation;
    var failures = queue.failures;
    return this._request(signal, batch).then(function (answer) {
        if (generation !== self._generation) {
            return false;
        }
        if (answer.retry) {
            self._putBack(queue, batch.items);
            self._pause(queue, failures, answer.retryAfter);
            self._log(logLevelEnums.DEBUG, "otel.delivery, " + batch.items.length + " " + signals[signal].name + " not sent yet (" + answer.reason + "), trying again in " + Math.round((queue.pausedUntil - Date.now()) / 1000) + " s");
            self.plan(signal);
            return false;
        }
        if (!answer.taken) {
            self._pause(queue, failures);
            self._log(logLevelEnums.WARNING, "otel.delivery, the server refused " + batch.items.length + " " + signals[signal].name + ": " + answer.reason);
            return false;
        }
        queue.failures = 0;
        queue.pausedUntil = 0;
        self._reportRejected(signal, answer.text);
        return true;
    });
};

/**
 * Logs what the server left out of a request it took
 * @param {string} signal - traces, metrics or logs
 * @param {string} text - the body of the answer
 */
Delivery.prototype._reportRejected = function (signal, text) {
    var partial;
    try {
        partial = JSON.parse(text).partialSuccess;
    }
    catch {
        return;
    }
    var rejected = partial ? Number(partial[signals[signal].rejected]) || 0 : 0;
    if (rejected > 0 || (partial && partial.errorMessage)) {
        this._log(logLevelEnums.WARNING, "otel.delivery, the server left out " + rejected + " " + signals[signal].name + ": " + partial.errorMessage);
    }
};

/**
 * Holds the next requests of a signal back after a failure, longer with each failure in a row. Requests that went out
 * together and fail together are one failure.
 * @param {Object} queue - the queue of the signal
 * @param {number} failures - how many failures in a row there were when the request went out
 * @param {number=} retryAfter - milliseconds the server asked to wait
 */
Delivery.prototype._pause = function (queue, failures, retryAfter) {
    var wait = Math.min(FIRST_RETRY * Math.pow(2, failures), LAST_RETRY) * (0.8 + Math.random() * 0.4);
    var until = Date.now() + Math.round(typeof retryAfter === "number" ? Math.min(retryAfter, LONGEST_RETRY_AFTER) : wait);
    queue.pausedUntil = queue.failures > failures ? Math.max(queue.pausedUntil, until) : until;
    queue.pausedFor = queue.pausedUntil - Date.now();
    queue.failures = failures + 1;
};

/**
 * Makes one request, without credentials. It goes on when the page is left, as long as the space the browser has for
 * such requests allows it.
 * @param {string} signal - traces, metrics or logs
 * @param {Object} batch - the items and their body
 * @returns {Promise<Object>} taken, or retry with retryAfter, and the reason or the text of the answer; never rejects
 */
Delivery.prototype._request = function (signal, batch) {
    var self = this;
    var size = batch.body.byteLength;
    var target = this._options.target(batch.items[0].appKey);
    var outlivesPage = keepalive.bytes + size <= KEEPALIVE_BYTES && keepalive.requests < KEEPALIVE_REQUESTS;
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = null;
    if (outlivesPage) {
        keepalive.bytes += size;
        keepalive.requests++;
    }
    if (controller) {
        this._requests.push(controller);
        timer = sdkSetTimeout(function () {
            controller.abort();
        }, REQUEST_TIMEOUT);
    }
    var done = function () {
        if (outlivesPage) {
            outlivesPage = false;
            keepalive.bytes -= size;
            keepalive.requests--;
        }
        if (controller) {
            sdkClearTimeout(timer);
            self._requests = self._requests.filter(function (other) {
                return other !== controller;
            });
        }
    };
    var headers = { "Content-Type": "application/json" };
    Object.keys(target.headers).forEach(function (name) {
        headers[name] = target.headers[name];
    });
    return new Promise(function (resolve) {
        resolve(self._options.fetch()(target.url + "/v1/" + signal, {
            method: "POST",
            headers: headers,
            body: batch.body,
            credentials: "omit",
            keepalive: outlivesPage,
            signal: controller ? controller.signal : undefined
        }));
    }).then(function (response) {
        var status = response.status;
        var again = status === 429 || status === 502 || status === 503 || status === 504;
        var retryAfter = again ? self._retryAfter(response.headers.get("Retry-After")) : undefined;
        // reading the answer to its end also gives the browser's space for keepalive requests back
        return response.text().catch(function () {
            return "";
        }).then(function (text) {
            var taken = status >= 200 && status < 300;
            return { taken: taken, retry: again, retryAfter: retryAfter, text: text, reason: taken ? "" : "HTTP " + status + " " + text.slice(0, 200) };
        });
    }).catch(function (error) {
        return { taken: false, retry: true, reason: String(error) };
    }).then(function (answer) {
        done();
        return answer;
    });
};

/**
 * The wait a Retry-After header asks for
 * @param {string|null} value - the header: seconds or a date
 * @returns {number|undefined} milliseconds, or undefined without a valid value
 */
Delivery.prototype._retryAfter = function (value) {
    if (!value) {
        return undefined;
    }
    var seconds = Number(value);
    var wait = isNaN(seconds) ? Date.parse(value) - Date.now() : seconds * 1000;
    return wait >= 0 ? wait : undefined;
};

/**
 * Sends what waits right away
 * @returns {Promise} settles when every request has its answer, never rejects
 */
Delivery.prototype.flush = function () {
    this._clearTimer();
    return this._round(true);
};

/**
 * Sends what waits while it still may be, as when the page is hidden or left and no later round may come. The requests
 * go out together: first those the browser still finishes after the page is gone, then the rest, which arrive when the
 * page stays open. All but the metrics are on their way when this returns.
 * @param {boolean=} isAllowed - true for records that may be sent although no new ones may be recorded
 * @param {boolean=} isHidden - true when the page is only hidden, as with each change of the tab: a signal the server
 *  could not take then keeps its pause
 * @returns {Promise} settles when every request has its answer, never rejects
 */
Delivery.prototype.leave = function (isAllowed, isHidden) {
    var self = this;
    var generation = this._generation;
    if (this._stopped || !(isAllowed ? this._options.canReach() : this._options.maySend())) {
        return Promise.resolve();
    }
    var postAll = function (signal) {
        return isHidden && self._isPaused(self._queues[signal]) ? [] : self._postAll(signal);
    };
    var requests = postAll("logs").concat(postAll("traces"));
    if (isHidden && this._isPaused(this._queues.metrics)) {
        return Promise.all(requests);
    }
    return this._options.collectMetrics().then(function () {
        return Promise.all(generation === self._generation ? requests.concat(self._postAll("metrics")) : requests);
    });
};

/**
 * Sends every record of a signal at once, in requests that fit in the space the browser has for a page it leaves
 * @param {string} signal - traces, metrics or logs
 * @returns {Array<Promise>} settle when each request has its answer, never reject
 */
Delivery.prototype._postAll = function (signal) {
    var requests = [];
    while (this._queues[signal].items.length) {
        var space = KEEPALIVE_BYTES - keepalive.bytes;
        var fits = space >= SMALLEST_SPLIT && keepalive.requests < KEEPALIVE_REQUESTS;
        var batch = this._nextBatch(signal, fits ? space : MAX_REQUEST_BYTES);
        if (batch) {
            requests.push(this._post(signal, batch));
        }
    }
    return requests;
};

/**
 * Tries again at once, as when the browser is online again
 */
Delivery.prototype.resume = function () {
    var self = this;
    signalNames.forEach(function (signal) {
        self._queues[signal].failures = 0;
        self._queues[signal].pausedUntil = 0;
    });
    this._clearTimer();
    this._planWaiting(0);
};

/**
 * Forgets every record that waits. A request on its way is not made again when it fails.
 * @param {boolean} stopRequests - true to also stop the requests on their way
 */
Delivery.prototype.clear = function (stopRequests) {
    var self = this;
    this._generation++;
    this._clearTimer();
    signalNames.forEach(function (signal) {
        var queue = self._queues[signal];
        queue.items = [];
        queue.dropped = 0;
    });
    if (stopRequests) {
        this._requests.slice().forEach(function (controller) {
            controller.abort();
        });
    }
};

/**
 * Ends the delivery for good
 */
Delivery.prototype.stop = function () {
    this.clear(true);
    this._stopped = true;
};

export { Delivery };
