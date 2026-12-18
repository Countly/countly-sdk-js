// The traces outside the sampled share are still recorded, and their spans wait here until the first span of the trace
// in this page ends. Then the trace is sent when one of its spans failed, recorded an exception or took longer than
// keepSlowerThanMs, and dropped otherwise. Every span carries in its trace state how many spans it stands for
// (OpenTelemetry's sampling threshold, the `th` value of the `ot` entry), so the server can count the real traffic.

import { SamplingDecision, SpanStatusCode, TraceFlags, createTraceState, isSpanContextValid, trace } from "@opentelemetry/api";
import { TraceIdRatioBasedSampler } from "@opentelemetry/sdk-trace";

var MAX_HELD_SPANS = 2000;
var MAX_HOLD_MS = 5 * 60 * 1000;
var SWEEP_EVERY_MS = 1000;
// a span kept whatever the share stands for itself
var KEPT_WHOLE = "th:0";

/**
 * The OpenTelemetry sampling threshold of a share: the hex digits of (1 - share) * 2^56, without trailing zeros. A
 * double holds 13 of the 14 digits exactly; the last one would only show how the share is stored.
 * @param {number} share - the share of traces kept, more than 0 and less than 1
 * @returns {string} the `th` value
 */
function thresholdOf(share) {
    var rest = 1 - share;
    var digits = "";
    for (var i = 0; i < 13; i++) {
        rest *= 16;
        var digit = Math.min(15, Math.floor(rest));
        digits += digit.toString(16);
        rest -= digit;
    }
    return digits.replace(/0+$/, "") || "0";
}

/**
 * The trace state of a span context with the `ot` entry set to a threshold
 * @param {Object=} context - a span context, or nothing
 * @param {string} value - the value of the `ot` entry
 * @returns {Object} the trace state
 */
function withThreshold(context, value) {
    return (context && context.traceState ? context.traceState : createTraceState()).set("ot", value);
}

/**
 * Keeps a share of the traces, whole, and records the others too so that the hold can keep the ones that went wrong.
 * A span follows its parent in this page; otherwise its trace ID decides, also when another system started the trace.
 * @param {number} share - the share of traces kept, more than 0 and less than 1, or 0 to keep only the ones that went wrong
 */
function ShareSampler(share) {
    this._byTraceId = new TraceIdRatioBasedSampler(share);
    this._kept = "th:" + thresholdOf(share);
}

/**
 * Decides about a new span
 * @param {Object} context - the context it starts in
 * @param {string} traceId - its trace ID
 * @returns {Object} the sampling result
 */
ShareSampler.prototype.shouldSample = function (context, traceId) {
    var parent = trace.getSpanContext(context);
    if (parent && isSpanContextValid(parent) && !parent.isRemote) {
        return { decision: parent.traceFlags & TraceFlags.SAMPLED ? SamplingDecision.RECORD_AND_SAMPLED : SamplingDecision.RECORD };
    }
    if (this._byTraceId.shouldSample(context, traceId).decision === SamplingDecision.RECORD_AND_SAMPLED) {
        return { decision: SamplingDecision.RECORD_AND_SAMPLED, traceState: withThreshold(parent, this._kept) };
    }
    return { decision: SamplingDecision.RECORD };
};

/**
 * Names the sampler in OpenTelemetry's diagnostics
 * @returns {string} its description
 */
ShareSampler.prototype.toString = function () {
    return "ShareSampler{" + this._byTraceId.toString() + "}";
};

/**
 * How long a span took
 * @param {Object} span - an ended span
 * @returns {number} milliseconds
 */
function durationMs(span) {
    return span.duration[0] * 1000 + span.duration[1] / 1e6;
}

/**
 * The span as it is sent when its trace is kept for having gone wrong: sampled, and standing for itself
 * @param {Object} span - an ended span outside the share
 * @returns {Object} the span to send
 */
function keptWhole(span) {
    var context = span.spanContext();
    var kept = Object.create(span);
    var sent = { traceId: context.traceId, spanId: context.spanId, traceFlags: TraceFlags.SAMPLED, traceState: withThreshold(context, KEPT_WHOLE), isRemote: context.isRemote };
    kept.spanContext = function () {
        return sent;
    };
    return kept;
}

/**
 * Holds the spans of the traces outside the sampled share until the trace can be judged
 * @param {number} slowerThanMs - a trace with a span that took longer is kept
 * @param {Function} send - takes a span to send
 * @param {Function=} now - the clock, in milliseconds
 */
function TraceHold(slowerThanMs, send, now) {
    this._slowerThanMs = slowerThanMs;
    this._send = send;
    this._now = now || Date.now;
    this._traces = {};
    this._held = 0;
    this._decided = {};
    this._sweptAt = 0;
}

/**
 * Takes an ended span outside the share: holds it, or follows the decision already made for its trace
 * @param {Object} span - the span
 */
TraceHold.prototype.add = function (span) {
    var traceId = span.spanContext().traceId;
    var now = this._now();
    if (now - this._sweptAt >= SWEEP_EVERY_MS) {
        this._sweptAt = now;
        this._forget(now);
    }
    var decided = this._decided[traceId];
    if (decided) {
        if (decided.keep) {
            this._send(keptWhole(span));
        }
        return;
    }
    var held = this._traces[traceId] || (this._traces[traceId] = { since: now, spans: [], bad: false });
    held.spans.push(span);
    held.bad = held.bad || this._isBad(span);
    this._held++;
    var parent = span.parentSpanContext;
    if (!parent || parent.isRemote) {
        this._decide(traceId);
    }
    while (this._held > MAX_HELD_SPANS) {
        this._decide(this._oldest());
    }
};

/**
 * Judges every trace held now as it stands, as when the page goes away or the user changes
 */
TraceHold.prototype.decideAll = function () {
    Object.keys(this._traces).forEach(this._decide, this);
};

/**
 * Forgets everything held and decided, without sending it
 */
TraceHold.prototype.clear = function () {
    this._traces = {};
    this._held = 0;
    this._decided = {};
};

/**
 * Tells whether a span went wrong
 * @param {Object} span - an ended span
 * @returns {boolean} true when it failed, recorded an exception or was slow
 */
TraceHold.prototype._isBad = function (span) {
    return span.status.code === SpanStatusCode.ERROR || durationMs(span) > this._slowerThanMs || span.events.some(function (event) {
        return event.name === "exception";
    });
};

/**
 * Sends a held trace when it went wrong, drops it otherwise, and remembers the decision for its later spans
 * @param {string} traceId - the trace
 */
TraceHold.prototype._decide = function (traceId) {
    var held = this._traces[traceId];
    if (!held) {
        return;
    }
    delete this._traces[traceId];
    this._held -= held.spans.length;
    this._decided[traceId] = { keep: held.bad, at: this._now() };
    if (held.bad) {
        held.spans.forEach(function (span) {
            this._send(keptWhole(span));
        }, this);
    }
};

/**
 * The trace held the longest
 * @returns {string} its trace ID
 */
TraceHold.prototype._oldest = function () {
    var traces = this._traces;
    return Object.keys(traces).reduce(function (oldest, traceId) {
        return oldest && traces[oldest].since <= traces[traceId].since ? oldest : traceId;
    }, null);
};

/**
 * Judges the traces held too long as they stand, and forgets old decisions
 * @param {number} now - the time now, in milliseconds
 */
TraceHold.prototype._forget = function (now) {
    Object.keys(this._traces).forEach(function (traceId) {
        if (now - this._traces[traceId].since > MAX_HOLD_MS) {
            this._decide(traceId);
        }
    }, this);
    Object.keys(this._decided).forEach(function (traceId) {
        if (now - this._decided[traceId].at > MAX_HOLD_MS) {
            delete this._decided[traceId];
        }
    }, this);
};

export { MAX_HELD_SPANS, MAX_HOLD_MS, ShareSampler, TraceHold, thresholdOf };
