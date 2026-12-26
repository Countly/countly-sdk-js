/** The round constants of SHA-256 */
var ROUND_CONSTANTS = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

/**
 * The bytes of a text in UTF-8, as TextEncoder gives them, also in browsers without it
 * @param {String} text - the text
 * @returns {Array<Number>} the bytes
 */
function utf8Bytes(text) {
    var bytes = [];
    for (var i = 0; i < text.length; i++) {
        var code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdfff) {
            var next = code < 0xdc00 ? text.charCodeAt(i + 1) : 0;
            if (next >= 0xdc00 && next <= 0xdfff) {
                code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
                i++;
            }
            else {
                code = 0xfffd;
            }
        }
        if (code < 0x80) {
            bytes.push(code);
        }
        else if (code < 0x800) {
            bytes.push(0xc0 | code >> 6, 0x80 | code & 63);
        }
        else if (code < 0x10000) {
            bytes.push(0xe0 | code >> 12, 0x80 | code >> 6 & 63, 0x80 | code & 63);
        }
        else {
            bytes.push(0xf0 | code >> 18, 0x80 | code >> 12 & 63, 0x80 | code >> 6 & 63, 0x80 | code & 63);
        }
    }
    return bytes;
}

/**
 * The SHA-256 hash of a text, for pages without the browser's own (crypto.subtle), which pages without https do not have
 * @param {String} text - the text
 * @returns {String} the hash as hexadecimal text in upper case
 */
function sha256(text) {
    var bytes = utf8Bytes(text);
    var bits = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) {
        bytes.push(0);
    }
    for (var shift = 7; shift >= 0; shift--) {
        bytes.push(Math.floor(bits / Math.pow(2, shift * 8)) & 255);
    }
    var hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var rotate = (word, count) => word >>> count | word << 32 - count;
    var words = [];
    for (var start = 0; start < bytes.length; start += 64) {
        var state = hash.slice();
        for (var i = 0; i < 64; i++) {
            if (i < 16) {
                var at = start + i * 4;
                words[i] = bytes[at] << 24 | bytes[at + 1] << 16 | bytes[at + 2] << 8 | bytes[at + 3];
            }
            else {
                var early = words[i - 15];
                var late = words[i - 2];
                words[i] = words[i - 16] + (rotate(early, 7) ^ rotate(early, 18) ^ early >>> 3) + words[i - 7] + (rotate(late, 17) ^ rotate(late, 19) ^ late >>> 10) | 0;
            }
            var a = state[0];
            var e = state[4];
            var first = state[7] + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + (e & state[5] ^ ~e & state[6]) + ROUND_CONSTANTS[i] + words[i] | 0;
            var second = (rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + (a & state[1] ^ a & state[2] ^ state[1] & state[2]) | 0;
            state.pop();
            state.unshift(first + second | 0);
            state[4] = state[4] + first | 0;
        }
        for (var j = 0; j < 8; j++) {
            hash[j] = hash[j] + state[j] | 0;
        }
    }
    return hash.map((word) => ("0000000" + (word >>> 0).toString(16)).slice(-8)).join("").toUpperCase();
}

export { sha256 };
