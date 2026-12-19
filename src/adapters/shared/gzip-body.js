/**
 * Request compression (guide § Request Compression): bodies of at least
 * MIN_BYTES and at most MAX_BYTES are sent gzip-compressed, with URL_MARKER as
 * the only query of the URL. The server refuses a compressed body that is
 * larger than MAX_BYTES once decoded.
 */
export const REQUEST_COMPRESSION = /* @__PURE__ */ Object.freeze({
  MIN_BYTES: 1024,
  MAX_BYTES: 1048576,
  URL_MARKER: 'content_encoding=gzip',
});

/**
 * Run bytes through a CompressionStream and collect what it gives back.
 * @param {Uint8Array} plain
 * @returns {Promise<Uint8Array>}
 */
function gzipBytes(plain) {
  const stream = new CompressionStream('gzip');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  const readAll = () => reader.read().then(({ done, value }) => {
    if (done) return undefined;
    chunks.push(value);
    total += value.length;
    return readAll();
  });
  writer.write(plain).catch(() => { /* reported by the read side */ });
  writer.close().catch(() => { /* reported by the read side */ });
  return readAll().then(() => {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  });
}

/**
 * Compress a text body with the platform's CompressionStream.
 * @param {any} body - the encoded request body, checksum included
 * @returns {Promise<{ bytes: Uint8Array, plainLength: number } | null>} null
 *   when the body is not text, is outside MIN_BYTES..MAX_BYTES, the runtime
 *   has no CompressionStream, compressing fails, or the result is not smaller
 */
function gzipText(body) {
  if (typeof body !== 'string' || typeof CompressionStream === 'undefined' || typeof TextEncoder === 'undefined') {
    return Promise.resolve(null);
  }
  const plain = new TextEncoder().encode(body);
  if (plain.length < REQUEST_COMPRESSION.MIN_BYTES || plain.length > REQUEST_COMPRESSION.MAX_BYTES) {
    return Promise.resolve(null);
  }
  return Promise.resolve()
    .then(() => gzipBytes(plain))
    .then((bytes) => (bytes.length < plain.length ? { bytes, plainLength: plain.length } : null), () => null);
}

/**
 * The gzip data (RFC 1952) of a request body.
 * @param {any} body - the encoded request body, checksum included
 * @returns {Promise<Uint8Array|null>} null when the body goes plain: it is
 *   not text, is smaller than MIN_BYTES or larger than MAX_BYTES, the runtime
 *   has no CompressionStream, compressing fails, or the result is not smaller
 */
export function gzipRequestBody(body) {
  return gzipText(body).then((result) => (result ? result.bytes : null));
}

/**
 * Compress the body of a request the core asked to compress
 * (`request.compress`). Only a POST body whose URL has no query is
 * compressed, because the marker has to be the only query of the URL.
 * @param {{ compress?: boolean, method?: string }} request
 * @param {string} url - the URL the request goes to
 * @param {any} body - the encoded body
 * @returns {Promise<{ url: string, body: Uint8Array, compressed: { from: number, to: number } } | null>}
 *   the URL with the marker, the gzip data and the sizes in bytes, or null when the body goes plain
 */
export function compressForRequest(request, url, body) {
  if (!request || request.compress !== true || request.method === 'GET' || typeof url !== 'string' || url.indexOf('?') !== -1) {
    return Promise.resolve(null);
  }
  return gzipText(body).then((result) => (result ? {
    url: `${url}?${REQUEST_COMPRESSION.URL_MARKER}`,
    body: result.bytes,
    compressed: { from: result.plainLength, to: result.bytes.length },
  } : null));
}
