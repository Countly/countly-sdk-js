/**
 * Encode raw bytes to base64 with a CHUNKED `btoa(String.fromCharCode(...))`,
 * which works in browsers and edge runtimes alike.
 * The chunking is mandatory: spreading a whole large Uint8Array into
 * `String.fromCharCode` overflows the call stack at ~100KB+, which any real
 * image would hit.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function bytesToBase64(bytes) {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * Normalize an image input into `{ base64, name, type }` for an upload envelope,
 * WITHOUT FileReader (browser-only). The SAME call works in a browser and on
 * edge runtimes. Accepts:
 *   - a File/Blob — bytes read via `.arrayBuffer()`;
 *   - a Uint8Array / ArrayBuffer — bytes already in hand (supply `name`/`type`
 *     via opts; raw bytes and Blobs carry no filename);
 *   - a base64 string or a `data:<type>;base64,...` URL — used directly (prefix
 *     stripped; type parsed from the data URL when present).
 *
 * @param {Blob|File|Uint8Array|ArrayBuffer|string} input
 * @param {{ name?: string, type?: string }} [opts]
 * @returns {Promise<{ base64: string, name?: string, type?: string } | null>}
 */
export async function normalizeImageInput(input, opts = {}) {
  if (input == null) return null;
  if (typeof input === 'object' && typeof input.arrayBuffer === 'function') {
    const buf = await input.arrayBuffer();
    return { base64: bytesToBase64(new Uint8Array(buf)), name: input.name || opts.name, type: input.type || opts.type };
  }
  if (input instanceof Uint8Array) {
    return { base64: bytesToBase64(input), name: opts.name, type: opts.type };
  }
  if (input instanceof ArrayBuffer) {
    return { base64: bytesToBase64(new Uint8Array(input)), name: opts.name, type: opts.type };
  }
  if (typeof input === 'string') {
    let base64 = input;
    let type = opts.type;
    const comma = input.indexOf(',');
    if (input.slice(0, 5) === 'data:' && comma !== -1) {
      const meta = input.slice(5, comma);
      type = type || meta.split(';')[0] || undefined;
      base64 = input.slice(comma + 1);
    }
    return { base64, name: opts.name, type };
  }
  return null;
}
