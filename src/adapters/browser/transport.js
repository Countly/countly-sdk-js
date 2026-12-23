import { toQueryString, utf8ByteLength } from '../../core/payload-encode.js';
import { sendMultipartUpload } from '../shared/multipart-upload.js';
import { sendViaXhr, hasFetch } from '../shared/xhr-send.js';
import { compressForRequest } from '../shared/gzip-body.js';
import { sdkSetTimeout, sdkClearTimeout, sdkAddListener } from '../../core/zone-free.js';

/**
 * The most bytes of a request that is sent with keepalive. A browser allows
 * 64 KB of such requests for each page, and the page's own tools need their
 * part of it when the page is left.
 */
const KEEPALIVE_BYTES = 16 * 1024;

/**
 * How long a browser takes at most to refuse keepalive, in milliseconds. A
 * request that fails later was on its way, so the server may have it.
 */
const REFUSAL_MS = 50;

let watchesPage = false;
let pageLeft = false;

/**
 * Notice when the page is left, ahead of the listeners of the page: a browser
 * then ends the requests on their way for the page, although it goes on to send
 * those with keepalive.
 */
const watchPage = () => {
  if (watchesPage || typeof window === 'undefined') return;
  watchesPage = true;
  sdkAddListener(window, 'pagehide', () => { pageLeft = true; }, true);
  sdkAddListener(window, 'pageshow', () => { pageLeft = false; }, true);
};

/**
 * Browser transport: the browser's `fetch`, `XMLHttpRequest` where there is
 * none or the page replaced it, plus sendBeacon for the pagehide drain. Small
 * requests have keepalive, so that the browser finishes them after the page is
 * left. A request that ends for that reason has `pageLeft` in its result.
 *
 * Wire format:
 *   - GET  → params on the query string (form-urlencoded)
 *   - POST → form-urlencoded body, Content-Type: application/x-www-form-urlencoded
 *   - POST with `request.compress` → the gzip data of that body when it is
 *     between 1 KB and 1 MB, with `content_encoding=gzip` as the URL query;
 *     the result then carries `compressed: { from, to }` (bytes)
 *
 * @param {{ useSendBeacon?: boolean, headers?: Record<string,string> }} [opts]
 */
export function browserTransport(opts = {}) {
  const useSendBeacon = opts.useSendBeacon !== false;
  const baseHeaders = { ...(opts.headers ?? {}) };
  // false once a request failed also without keepalive, as with a content blocker, until one gets through
  let repeatHelps = true;
  watchPage();
  return {
    async send(request) {
      if (request.upload) return sendMultipartUpload(request, baseHeaders);
      const start = Date.now();
      let url = request.url; let body = undefined;
      const headers = { ...baseHeaders };
      const encoded = typeof request.wire === 'string'
        ? request.wire
        : toQueryString(request.payload);
      if (request.method === 'GET') {
        url = `${url}?${encoded}`;
      } else {
        body = encoded;
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
      }
      const gzip = await compressForRequest(request, url, body);
      if (gzip) {
        url = gzip.url;
        body = gzip.body;
      }
      const withSizes = (result) => (gzip ? { ...result, compressed: gzip.compressed } : result);
      if (!hasFetch()) {
        return withSizes(await sendViaXhr({ url, method: request.method, headers, body, timeoutMs: request.timeoutMs }));
      }
      let controller = null;
      let timeoutId = null;
      if (request.timeoutMs > 0 && typeof AbortController !== 'undefined') {
        controller = new AbortController();
        timeoutId = sdkSetTimeout(() => controller.abort(), request.timeoutMs);
      }
      const keepalive = body === undefined || (typeof body === 'string' ? utf8ByteLength(body) : body.length) <= KEEPALIVE_BYTES;
      const sendWith = (options) => fetch(url, { method: request.method, headers, body, signal: controller?.signal, ...options });
      let canBeRefusal = keepalive;
      const refusalTimer = keepalive ? sdkSetTimeout(() => { canBeRefusal = false; }, REFUSAL_MS) : null;
      try {
        let res;
        try {
          res = await sendWith({ keepalive });
        } catch (e) {
          // a browser refuses keepalive while the page has too many such requests on their way, and one before
          // Chrome 81 always with custom headers; the request did not leave the browser then
          if (!canBeRefusal || !repeatHelps || pageLeft || controller?.signal.aborted) throw e;
          try {
            res = await sendWith({ keepalive: false });
          } catch (again) {
            repeatHelps = false;
            throw again;
          }
        }
        repeatHelps = true;
        const text = await res.text();
        return withSizes({ ok: res.ok, status: res.status, body: text, durationMs: Date.now() - start });
      } catch (e) {
        return withSizes({ ok: false, status: 0, body: '', durationMs: Date.now() - start, error: e, ...(pageLeft ? { pageLeft } : {}) });
      } finally {
        if (refusalTimer !== null) sdkClearTimeout(refusalTimer);
        if (timeoutId !== null) sdkClearTimeout(timeoutId);
      }
    },
    /**
     * Add custom headers to the following requests (a header with the same
     * name is replaced).
     * @param {Record<string, string>} headers
     */
    addHeaders(headers) { Object.assign(baseHeaders, headers); },
    /**
     * The custom headers the following requests carry.
     * @returns {Record<string, string>} a copy
     */
    headers() { return { ...baseHeaders }; },
    /**
     * Attempt to drain `envelope.payload` via navigator.sendBeacon (unload path).
     */
    beacon(url, payload) {
      if (!useSendBeacon || typeof navigator?.sendBeacon !== 'function') return false;
      const body = toQueryString(payload);
      const blob = new Blob([body], { type: 'application/x-www-form-urlencoded' });
      return navigator.sendBeacon(url, blob);
    },
  };
}
