// SHA-256 without waiting: a page that is going away signs its last uploads, and the browser's
// own crypto.subtle answers too late for that.

/**
 * @param {number} count - how many
 * @returns {number[]} the first prime numbers
 */
function primes(count) {
    var found = [];
    for (var n = 2; found.length < count; n++) {
        if (found.every(function(p) {
            return n % p;
        })) {
            found.push(n);
        }
    }
    return found;
}

/**
 * @param {number} x - a number
 * @returns {number} the first 32 bits of its fraction
 */
function fractionBits(x) {
    return ((x - Math.floor(x)) * 0x100000000) | 0;
}

var PRIMES = primes(64);
var ROUND_KEYS = PRIMES.map(function(p) {
    return fractionBits(Math.cbrt(p));
});
var START = PRIMES.slice(0, 8).map(function(p) {
    return fractionBits(Math.sqrt(p));
});

/**
 * @param {number} x - 32 bit word
 * @param {number} n - bits to rotate right by
 * @returns {number} the rotated word
 */
function rotate(x, n) {
    return (x >>> n) | (x << (32 - n));
}

/**
 * @param {string} text - hashed as UTF-8
 * @returns {string} the hash, in lower case hex
 */
function sha256(text) {
    var bytes = new TextEncoder().encode(text);
    var padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    var view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(bytes.length / 0x20000000));
    view.setUint32(padded.length - 4, bytes.length << 3);

    var hash = START.slice();
    var w = new Int32Array(64);
    for (var offset = 0; offset < padded.length; offset += 64) {
        var s = hash.slice();
        for (var i = 0; i < 64; i++) {
            if (i < 16) {
                w[i] = view.getInt32(offset + i * 4);
            }
            else {
                var a = w[i - 15];
                var b = w[i - 2];
                w[i] = w[i - 16] + w[i - 7] + (rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3)) + (rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10));
            }
            var t1 = s[7] + (rotate(s[4], 6) ^ rotate(s[4], 11) ^ rotate(s[4], 25)) + ((s[4] & s[5]) ^ (~s[4] & s[6])) + ROUND_KEYS[i] + w[i];
            var t2 = (rotate(s[0], 2) ^ rotate(s[0], 13) ^ rotate(s[0], 22)) + ((s[0] & s[1]) ^ (s[0] & s[2]) ^ (s[1] & s[2]));
            s = [(t1 + t2) | 0, s[0], s[1], s[2], (s[3] + t1) | 0, s[4], s[5], s[6]];
        }
        for (var j = 0; j < 8; j++) {
            hash[j] = (hash[j] + s[j]) | 0;
        }
    }
    return hash.map(function(word) {
        return (word >>> 0).toString(16).padStart(8, "0");
    }).join("");
}

export { sha256 };
