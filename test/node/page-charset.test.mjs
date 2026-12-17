// A page that declares no charset, or another one than UTF-8, reads a script in that charset
// when the script's own answer names none. The builds must still be valid JavaScript there.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

/**
 * Compile a built file as a page in a one-byte charset reads it, without running it.
 * @param {string} file - path from the repository root
 * @returns {void}
 */
function compileAsOneByteCharset(file) {
    const bytes = fs.readFileSync(new URL("../../" + file, import.meta.url));
    new vm.Script(new TextDecoder("windows-1252").decode(bytes), { filename: file });
}

test("the script-tag build is valid JavaScript on a page that is not UTF-8", () => {
    assert.doesNotThrow(() => compileAsOneByteCharset("dist/countly_umd.js"));
});
