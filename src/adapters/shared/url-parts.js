// Pure URL-splitting helpers shared by the content and feedback plugins for
// reverse-proxy support. Regex-based (NOT the URL constructor) for IE11 support
// and to avoid DOM access; relative URLs yield an empty origin and a full path.
// This module MUST stay side-effect-free (package.json "sideEffects": false).

// Mirrors src/legacy/utm-referrer.js urlParseRE. Capture groups:
//   [4]="protocol:"  [10]="host[:port]"  [13]=path  [16]="?query"  [17]="#hash"
// eslint-disable-next-line no-useless-escape
export const urlParseRE = /^(((([^:\/#\?]+:)?(?:(\/\/)((?:(([^:@\/#\?]+)(?:\:([^:@\/#\?]+))?)@)?(([^:\/#\?\]\[]+|\[[^\/\]@#?]+\])(?:\:([0-9]+))?))?)?)?((\/?(?:[^\/\?#]+\/+)*)([^\?#]*)))?(\?[^#]+)?)(#.*)?/;

/**
 * Split a URL string into { origin, pathname, search, hash }.
 * @param {string} urlString
 * @returns {{ origin: string, pathname: string, search: string, hash: string }}
 */
export function parseUrlParts(urlString) {
  const parts = { origin: '', pathname: '', search: '', hash: '' };
  if (typeof urlString !== 'string') return parts;
  const matches = urlParseRE.exec(urlString);
  if (!matches) return parts;
  if (matches[4] && matches[10]) parts.origin = matches[4] + '//' + matches[10];
  parts.pathname = matches[13] || '';
  parts.search = matches[16] || '';
  parts.hash = matches[17] || '';
  return parts;
}

/**
 * Remove a single trailing slash if present.
 * @param {string} str
 * @returns {string}
 */
export function stripTrailingSlash(str) {
  return (typeof str === 'string' && str.charAt(str.length - 1) === '/') ? str.slice(0, -1) : str;
}
