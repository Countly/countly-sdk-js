/**
 * The address of the server as the web SDK takes it. One without "http://" or
 * "https://" is read once, as the browser reads a link on the page: "/countly"
 * and "countly" are paths of the site, or of the page's base element, and
 * "//host" has the page's protocol.
 * @param {any} address - the address as the site gives it
 * @returns {any} the absolute address, or what was given when the page gives none for it
 */
export function readAsLink(address) {
  if (typeof address !== 'string' || !address.trim() || /^\s*https?:\/\//i.test(address)) return address;
  const page = typeof document !== 'undefined' ? document.baseURI : (typeof location !== 'undefined' ? location.href : '');
  if (!/^https?:/i.test(page)) return address;
  try {
    const { href } = new URL(address.trim(), page);
    return /^https?:/i.test(href) ? href : address;
  } catch {
    return address;
  }
}
