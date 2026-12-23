import { toQueryString, utf8ByteLength } from '../../core/payload-encode.js';
import { sendMultipartUpload } from '../shared/multipart-upload.js';
import { sendViaXhr, hasFetch } from '../shared/xhr-send.js';
import { compressForRequest } from '../shared/gzip-body.js';
import { sdkSetTimeout, sdkClearTimeout } from '../../core/zone-free.js';

/**
 * Browser transport: fetch when available, `XMLHttpRequest` otherwise, plus
 * sendBeacon for the pagehide drain.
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
  let headersRefuseKeepalive = false;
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
      const withCustomHeaders = Object.keys(baseHeaders).length > 0;
      const keepalive = !(withCustomHeaders && headersRefuseKeepalive)
        && (body === undefined || (typeof body === 'string' ? utf8ByteLength(body) : body.length) < 60000);
      const sendWith = (options) => fetch(url, { method: request.method, headers, body, signal: controller?.signal, ...options });
      try {
        let res;
        try {
          res = await sendWith({ keepalive });
        } catch (e) {
          // a browser refuses keepalive while the page has too many such requests on their way, and an older one
          // always with custom headers
          if (!keepalive || controller?.signal.aborted) throw e;
          res = await sendWith({ keepalive: false });
          headersRefuseKeepalive = withCustomHeaders;
        }
        const text = await res.text();
        return withSizes({ ok: res.ok, status: res.status, body: text, durationMs: Date.now() - start });
      } catch (e) {
        return withSizes({ ok: false, status: 0, body: '', durationMs: Date.now() - start, error: e });
      } finally {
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
