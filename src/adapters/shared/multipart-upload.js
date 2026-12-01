import { formFields } from '../../core/payload-encode.js';
import { sendViaXhr, hasFetch } from './xhr-send.js';
import { sdkSetTimeout, sdkClearTimeout } from '../../core/zone-free.js';

/**
 * Decode a base64 (or `data:` URL) string into a Blob. Cross-platform: `atob`
 * and `Blob` are globals in browsers and edge runtimes — no
 * FileReader (which is browser-only).
 * @param {string} base64
 * @param {string} [type]
 * @returns {Blob}
 */
function base64ToBlob(base64, type) {
  const raw = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: type || 'application/octet-stream' });
}

/**
 * Send an image-upload envelope as a `multipart/form-data` POST. SHARED by the
 * browser and edge transports — `fetch` + `FormData` + `Blob` + `atob`
 * are global in both target runtimes, so the send logic is identical.
 *
 * Wire contract (guide § Security and Privacy, multipart requests):
 *   - the picture rides as the form field `user_details[picture]` (a Blob rebuilt
 *     from the side-channel base64), EXCLUDED from the checksum;
 *   - every other parameter is a separate text field with its plain value, not
 *     URL-encoded, sorted by key, because the server copies the field text into
 *     the request as it is;
 *   - `checksum256`, when a salt is set, is the last text field. It was
 *     computed over the same fields joined as key=value pairs with "&", the
 *     string the server rebuilds from the fields it receives;
 *   - Content-Type is NOT set, so the runtime emits the `multipart/form-data`
 *     boundary itself;
 *   - `keepalive` is NOT set (image bodies exceed the browser ~64KB keepalive cap).
 *
 * @param {import('../../core/types.js').CountlyRequest & { upload: { base64: string, name?: string, type?: string, field?: string } }} request
 * @param {Record<string, string>} [headers] - the custom request headers
 * @returns {Promise<import('../../core/types.js').TransportResult>}
 */
export async function sendMultipartUpload(request, headers = {}) {
  const start = Date.now();
  const fd = new FormData();
  for (const [k, v] of formFields(request.payload)) fd.append(k, v);
  if (request.payload && request.payload.checksum256 !== undefined && request.payload.checksum256 !== null) {
    fd.append('checksum256', String(request.payload.checksum256));
  }
  const u = request.upload;
  fd.append(u.field || 'user_details[picture]', base64ToBlob(u.base64, u.type), u.name || 'avatar');

  if (!hasFetch()) {
    return sendViaXhr({ url: request.url, method: 'POST', headers: { ...headers }, body: fd, timeoutMs: request.timeoutMs });
  }
  let controller = null;
  let timeoutId = null;
  if (request.timeoutMs > 0 && typeof AbortController !== 'undefined') {
    controller = new AbortController();
    timeoutId = sdkSetTimeout(() => controller.abort(), request.timeoutMs);
  }
  try {
    const res = await fetch(request.url, { method: 'POST', headers: { ...headers }, body: fd, signal: controller?.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, body: text, durationMs: Date.now() - start };
  } catch (e) {
    return { ok: false, status: 0, body: '', durationMs: Date.now() - start, error: e };
  } finally {
    if (timeoutId !== null) sdkClearTimeout(timeoutId);
  }
}
