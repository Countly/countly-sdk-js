// What a file of the drop-in build becomes in countly-sdk-web.

const BANNER = '/*! Countly Web SDK | https://github.com/Countly/countly-sdk-web | MIT License */\n';

/**
 * Replace a text that has to be there exactly once.
 * @param {string} text
 * @param {RegExp} find
 * @param {string} by
 * @returns {string}
 */
function replaceOnce(text, find, by) {
  if ([...text.matchAll(new RegExp(find.source, `${find.flags}g`))].length !== 1) throw new Error(`expected exactly once: ${find}`);
  return text.replace(find, () => by);
}

/**
 * A script-tag bundle as countly-sdk-web serves it: with its banner, and
 * without the source map line, as the map stays here.
 * @param {string} code
 * @returns {string}
 */
export const toWebBundle = (code) => BANNER + code.replace(/\r\n/g, '\n').replace(/\n\/\/# sourceMappingURL=[^\n]*\n?$/, '\n');

/**
 * The loader, which loads the SDK from the package it is part of.
 * @param {string} code
 * @returns {string}
 */
export const toWebLoader = (code) => replaceOnce(code.replace(/\n\/\/# sourceMappingURL=[^\n]*\n?$/, '\n'), /import\((["'])countly-sdk-javascript\/legacy\1\)/, 'import("countly-sdk-web")');

/**
 * The push worker, whose comment names the file a site imports.
 * @param {string} code
 * @returns {string}
 */
export const toWebWorker = (code) => replaceOnce(code, /countly-sdk-javascript@<version>\/dist\/countly_sw\.js/, 'countly-sdk-web@<version>/lib/countly_sw.js');

/**
 * The declarations of the classic API as the module "countly-sdk-web".
 * @param {string} text
 * @returns {string}
 */
export function toWebTypes(text) {
  const found = text.replace(/\r\n/g, '\n').match(/^declare namespace Countly \{\n([\s\S]*?)\n\}\n\nexport default Countly;/m);
  if (!found) throw new Error('the declarations have no namespace Countly with a default export');
  const body = found[1].split('\n').map((line) => (line ? `  ${line}` : line)).join('\n');
  return `declare module "countly-sdk-web" {\n  namespace Countly {\n${body}\n  }\n\n  export default Countly;\n}\n\ninterface Window {\n  Countly: any;\n}\n`;
}

/**
 * The declarations of the loader.
 * @param {string} text
 * @returns {string}
 */
export const toWebLoaderTypes = (text) => replaceOnce(text, /^import Countly from '\.\/index';$/m, '/// <reference path="./lib/countly.d.ts" />\nimport Countly from "countly-sdk-web";')
  .replace(/^\/\/ .*\n/, '');

/** The files countly-sdk-web gets: its path, the built file, and what changes in it. */
export const WEB_FILES = [
  ['lib/countly.js', 'dist/legacy/index.umd.js', toWebBundle],
  ['lib/countly.min.js', 'dist/legacy/index.umd.min.js', toWebBundle],
  ['lib/countly_sw.js', 'dist/countly_sw.js', toWebWorker],
  ['lib/countly.d.ts', 'dist/types/legacy/index.d.ts', toWebTypes],
  ['loader.js', 'dist/legacy/loader.esm.js', toWebLoader],
  ['loader.d.ts', 'dist/types/legacy/loader.d.ts', toWebLoaderTypes],
];

/**
 * A package.json or package-lock.json with a new version of the package itself.
 * @param {string} text
 * @param {string} version
 * @returns {string}
 */
export function withVersion(text, version) {
  const content = JSON.parse(text);
  content.version = version;
  if (content.packages?.['']) content.packages[''].version = version;
  return `${JSON.stringify(content, null, 2)}\n`;
}

/**
 * Whether a version such as "26.8.1" is lower than another one.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function isLower(a, b) {
  const [x, y] = [a, b].map((version) => version.split('.').map(Number));
  const at = [0, 1, 2].find((i) => (x[i] || 0) !== (y[i] || 0));
  return at !== undefined && (x[at] || 0) < (y[at] || 0);
}
