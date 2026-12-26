import { getGlobal } from './global.js';

/** @type {{ rounds: number[], start: number[] } | null} */
let constants = null;

/**
 * The constants of SHA-256, computed as the standard defines them, which is
 * shorter than the table: the first 32 bits of the fractions of the cube roots
 * of the first 64 primes, and of the square roots of the first eight.
 * @returns {{ rounds: number[], start: number[] }}
 */
const getConstants = () => {
  if (!constants) {
    const primes = [];
    for (let n = 2; primes.length < 64; n++) if (primes.every((prime) => n % prime)) primes.push(n);
    const bits = (root) => (prime) => (Math.pow(prime, 1 / root) * 0x100000000) | 0;
    constants = { rounds: primes.map(bits(3)), start: primes.slice(0, 8).map(bits(2)) };
  }
  return constants;
};

const rotate = (word, count) => (word >>> count) | (word << (32 - count));

/**
 * The bytes of a text in UTF-8.
 * @param {string} text
 * @returns {ArrayLike<number>}
 */
function utf8Bytes(text) {
  const g = getGlobal();
  if (typeof g.TextEncoder === 'function') return new g.TextEncoder().encode(text);
  const encoded = encodeURIComponent(text);
  const bytes = [];
  for (let i = 0; i < encoded.length; i++) {
    if (encoded.charAt(i) === '%') {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(encoded.charCodeAt(i));
  }
  return bytes;
}

/**
 * The SHA-256 hash of bytes, for pages without the browser's own
 * (`crypto.subtle`), which a page without https does not have.
 * @param {ArrayLike<number>} bytes
 * @returns {number[]} the eight words of the hash
 */
function sha256Words(bytes) {
  const size = (Math.ceil((bytes.length + 9) / 64)) * 64;
  const padded = new Uint8Array(size);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  for (let i = 0, bits = bytes.length * 8; i < 8; i++, bits = Math.floor(bits / 256)) padded[size - 1 - i] = bits % 256;
  const { rounds, start: startWords } = getConstants();
  const hash = startWords.slice();
  const words = new Int32Array(64);
  for (let start = 0; start < size; start += 64) {
    const state = hash.slice();
    for (let i = 0; i < 64; i++) {
      if (i < 16) {
        const at = start + i * 4;
        words[i] = (padded[at] << 24) | (padded[at + 1] << 16) | (padded[at + 2] << 8) | padded[at + 3];
      } else {
        const early = words[i - 15];
        const late = words[i - 2];
        words[i] = words[i - 16] + (rotate(early, 7) ^ rotate(early, 18) ^ (early >>> 3))
          + words[i - 7] + (rotate(late, 17) ^ rotate(late, 19) ^ (late >>> 10));
      }
      const a = state[0];
      const e = state[4];
      const first = (state[7] + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & state[5]) ^ (~e & state[6])) + rounds[i] + words[i]) | 0;
      const second = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & state[1]) ^ (a & state[2]) ^ (state[1] & state[2]))) | 0;
      state.pop();
      state.unshift((first + second) | 0);
      state[4] = (state[4] + first) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + state[i]) | 0;
  }
  return hash;
}

/**
 * The SHA-256 hash of a text as upper-case hex, the form of checksum256, with
 * the browser's own hash where the page has it.
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function sha256Hex(text) {
  const bytes = utf8Bytes(text);
  const subtle = getGlobal().crypto?.subtle;
  if (typeof subtle?.digest !== 'function' || Array.isArray(bytes)) {
    return sha256Words(bytes).map((word) => ('0000000' + (word >>> 0).toString(16)).slice(-8)).join('').toUpperCase();
  }
  const hash = new Uint8Array(await subtle.digest('SHA-256', bytes));
  return [...hash].map((byte) => ('0' + byte.toString(16)).slice(-2)).join('').toUpperCase();
}
