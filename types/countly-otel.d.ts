/// <reference path="./countly-sdk-web.d.ts" />
import Countly from "countly-sdk-web";

/** A value telemetry can carry. A date is sent as text, and null and undefined are left out. */
export type AttributeValue = string | number | boolean | Date | null | undefined | AttributeValue[] | { [key: string]: AttributeValue };

/** Attribute values by name, such as { "cart.size": 3 }. */
export type Attributes = { [name: string]: AttributeValue };

/** What is recorded without a call of the app. */
export interface AutoInstrumentConfig {
  /** Records the load of the page as a span. (default: true) */
  documentLoad?: boolean;
  /** Records each route change of a single-page app as a span. (default: true) */
  spaNavigation?: boolean;
  /** Records the requests made with fetch as spans. A span ends when the headers of the answer arrive. (default: true) */
  instrumentFetch?: boolean;
  /** Records the requests made with XMLHttpRequest as spans. (default: true) */
  instrumentXhr?: boolean;
  /** Records CLS, FCP, INP, LCP and TTFB as gauges. (default: true) */
  webVitals?: boolean;
  /** Records uncaught errors and unhandled promise rejections as log records. (default: true) */
  captureErrors?: boolean;
  /** Records memory, processor cores, storage and network of the device as gauges, as far as the browser tells them. (default: true) */
  deviceMetrics?: boolean;
  /** Counts the time long tasks keep the page from answering. (default: false) */
  longTasks?: boolean;
  /** Records the scripts, styles, images and other files the page loads as spans. (default: false) */
  resourceTiming?: boolean;
  /** Records clicks as spans, with the tag and the id of the element but never its text. (default: false) */
  userInteractions?: boolean;
  /**
   * Adds the W3C traceparent header to requests to the page's own origin and to propagateTargets, so that the spans of
   * your servers join the trace. (default: false)
   */
  propagateTraceHeaders?: boolean;
  /**
   * Other places that get the trace header: a host name, a URL that the request's URL starts with, or a regular
   * expression for the whole URL. Their servers must allow the traceparent header in CORS. (default: [])
   */
  propagateTargets?: Array<string | RegExp>;
}

/** The otel init option of the OpenTelemetry build. An invalid value is ignored with a warning. */
export interface OtelConfig {
  /** Turns telemetry off with false. (default: true) */
  enabled?: boolean;
  /**
   * Base URL of an OpenTelemetry collector to send to instead of the Countly server; "/v1/traces", "/v1/metrics" and
   * "/v1/logs" are added to it. It does not get the app key. An invalid URL turns telemetry off.
   */
  endpoint?: string;
  /** HTTP headers to add to the telemetry requests. The server has to allow them in CORS. (default: {}) */
  headers?: Record<string, string>;
  /**
   * The share of traces that is sent, from 0 to 1. Below 1, a trace outside the share is still sent when one of its
   * spans failed, recorded an exception or took longer than keepSlowerThanMs. Metrics and log records are always sent.
   * (default: 1)
   */
  sampleRate?: number;
  /** With a sampleRate below 1, a trace with a span that took longer than this many milliseconds is always sent. (default: 3000) */
  keepSlowerThanMs?: number;
  /**
   * What every record says about where it comes from. The SDK sets service.name to the host name of the page and
   * service.version to app_version; both can be given here, as can deployment.environment.name. (default: {})
   */
  resourceAttributes?: Attributes;
  /** Records page loads, requests, errors and more without a call of the app: true for the defaults, or what to record. (default: false) */
  autoInstrument?: boolean | AutoInstrumentConfig;
  /** The most records of each kind that wait to be sent; the oldest ones go first. (default: 2048) */
  maxQueueSize?: number;
  /** The most records in one request. (default: 512) */
  maxBatchSize?: number;
  /** The longest a record waits before it is sent, in milliseconds, from 1000 to 86400000, a day. (default: 5000) */
  scheduledDelayMillis?: number;
  /** The most attributes a record keeps. (default: 128) */
  attributeCountLimit?: number;
  /** The most characters a text attribute keeps. Stack traces and log bodies keep 16384. (default: 1024) */
  attributeValueLengthLimit?: number;
}

/** An operation with a duration. Its functions do nothing once it ended, and can be chained. */
export interface Span {
  /** Sets one attribute. */
  setAttribute(key: string, value: AttributeValue): Span;
  /** Sets several attributes. */
  setAttributes(attributes: Attributes): Span;
  /** Tells how the operation went. The message is kept for "error" only. */
  setStatus(code: "unset" | "ok" | "error", message?: string): Span;
  /** Notes something that happened, now or at the given milliseconds since the epoch. */
  addEvent(name: string, attributes?: Attributes, timeMs?: number): Span;
  /** Notes an error and gives the span the status "error". */
  recordException(error: unknown): Span;
  /** The W3C traceparent header of the span, empty when the span is not recorded. */
  traceparent(): string;
  /** Ends the span, now or at the given milliseconds since the epoch. It is sent only then. */
  end(endTimeMs?: number): void;
}

/** Settings of a span. */
export interface SpanOptions {
  /** (default: "internal") */
  kind?: "internal" | "server" | "client" | "producer" | "consumer";
  /** The span this one is a part of. */
  parent?: Span;
  /** The trace of a span made elsewhere that this one is a part of, 32 hex digits. Given together with parentSpanId. */
  traceId?: string;
  /** The span made elsewhere that this one is a part of, 16 hex digits. */
  parentSpanId?: string;
  attributes?: Attributes;
  /** When it started, in milliseconds since the epoch. (default: now) */
  startTimeMs?: number;
}

/** Settings of a metric. */
export interface MetricOptions {
  /** A gauge has a value of its own each time, the values of a counter add up. (default: "gauge") */
  type?: "gauge" | "counter";
  /** Such as "ms" or "By". */
  unit?: string;
  description?: string;
  attributes?: Attributes;
}

/** Settings of a log record. */
export interface LogOptions {
  /** (default: "info") */
  severity?: "trace" | "debug" | "info" | "warn" | "error" | "fatal";
  /** OpenTelemetry's number for a finer severity, 1 to 24. It wins over severity. */
  severityNumber?: number;
  attributes?: Attributes;
  /** The span it belongs to. */
  span?: Span;
}

/** The functions of Countly.otel. They never throw, and record only while the "apm" consent is given or none is required. */
export interface Telemetry {
  /** Starts a span. Before init, or while telemetry may not be recorded, the span records nothing. */
  startSpan(name: string, options?: SpanOptions): Span;
  /** Records a value of a metric: the value of a gauge, or what to add to a counter. Waits for init when called before it. */
  recordMetric(name: string, value: number, options?: MetricOptions): void;
  /** Records a log record. Waits for init when called before it. */
  emitLog(body: string | number | boolean | Error | AttributeValue[] | { [key: string]: AttributeValue }, options?: LogOptions): void;
  /** Records a performance trace in the form report_trace takes as a span. Waits for init when called before it. */
  reportTrace(trace: Parameters<typeof Countly.report_trace>[0], parent?: { traceId: string; parentSpanId: string }): void;
  /** Sends what was recorded right away. The promise settles when the server answered and never rejects. */
  flush(): Promise<void>;
  /** Tells whether telemetry is recorded now. */
  isActive(): boolean;
}

/** The init options of the OpenTelemetry build. */
export interface InitConfig extends Countly.InitConfig {
  /** Settings of the telemetry: true for the defaults, false for off. (default: the defaults, from the first call of Countly.otel) */
  otel?: boolean | OtelConfig;
}

/**
 * The OpenTelemetry build of the SDK: the SDK, and Countly.otel, which records traces, metrics and logs and sends them to
 * the Countly server or to an OpenTelemetry collector.
 */
declare const CountlyWithTelemetry: Omit<typeof Countly, "init"> & {
  init(config?: InitConfig): (Countly.CountlyInstance & { otel: Telemetry }) | undefined;
  /** The telemetry of the first initialized instance; every instance has its own as instance.otel. */
  otel: Telemetry;
};
export default CountlyWithTelemetry;
