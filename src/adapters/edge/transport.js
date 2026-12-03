import { encodeParams } from '../../core/payload-encode.js';
import { sendMultipartUpload } from '../shared/multipart-upload.js';
import { compressForRequest } from '../shared/gzip-body.js';
import { sdkSetTimeout, sdkClearTimeout } from '../../core/zone-free.js';

/**
 * Edge transport — explicitly for edge-runtime environments
 * (Cloudflare Workers, Vercel Edge, Deno Deploy). Same shape as the browser
 * adapter but assumes only the platform-standard `fetch` global is available
 * (no `keepalive`, no `navigator.sendBeacon`, no Node-only APIs).
 *
 * Wire format:
 *   - GET  → params on the query string
 *   - POST → form-urlencoded body, Content-Type: application/x-www-form-urlencoded
 *     (the Countly server's /i endpoint parses
 *     application/x-www-form-urlencoded only — NOT JSON).
 *   - POST with `request.compress` → the gzip data of that body when it is
 *     between 1 KB and 1 MB, with `content_encoding=gzip` as the URL query;
 *     the result then carries `compressed: { from, to }` (bytes)
 *
 * @param {{ headers?: Record<string,string> }} [opts]
 */
export function edgeTransport(opts = {}) {
  const baseHeaders = { ...(opts.headers ?? {}) };
  return {
    async send(request) {
      if (request.upload) return sendMultipartUpload(request, baseHeaders);
      const start = Date.now();
      let url = request.url; let body;
      const headers = { ...baseHeaders };
      const encoded = typeof request.wire === 'string'
        ? request.wire
        : new URLSearchParams(encodeParams(request.payload)).toString();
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
      let controller = null;
      let timeoutId = null;
      if (request.timeoutMs > 0 && typeof AbortController !== 'undefined') {
        controller = new AbortController();
        timeoutId = sdkSetTimeout(() => controller.abort(), request.timeoutMs);
      }
      try {
        const res = await fetch(url, { method: request.method, headers, body, signal: controller?.signal });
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
  };
}
