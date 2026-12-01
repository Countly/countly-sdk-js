/**
 * Shared browser helpers for the feedback family (feedback + star-rating
 * plugins). Faithful ports of legacy countly-sdk-js helpers.
 */

/**
 * Legacy loadCSS: inject a stylesheet <link>, deduped by href so repeated
 * present() calls don't stack tags. No-op outside a browser.
 * @param {string} href
 */
export function loadCSS(href) {
  if (typeof document === 'undefined' || !href) return;
  const existing = document.querySelectorAll('link[rel="stylesheet"]');
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].href === href || existing[i].getAttribute('href') === href) return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.type = 'text/css';
  link.href = href;
  (document.head || document.documentElement).appendChild(link);
}

/**
 * Legacy #getResolution(true): prefer the VISIBLE viewport
 * (min of innerWidth/innerHeight and documentElement.client*), fall back to
 * screen dims when the layout box is 0, apply the iOS devicePixelRatio
 * multiply, and return null when no usable dims exist. Same logic the content
 * plugin uses for the /o/sdk/content resolution + orientation.
 * @returns {{ width: number, height: number } | null}
 */
export function getResolution() {
  if (typeof window === 'undefined' || typeof screen === 'undefined' || !screen) return null;
  let width = screen.width ? parseInt(screen.width, 10) : 0;
  let height = screen.height ? parseInt(screen.height, 10) : 0;
  if (typeof document !== 'undefined' && document.documentElement) {
    const vw = Math.min(window.innerWidth || 0, document.documentElement.clientWidth || 0);
    const vh = Math.min(window.innerHeight || 0, document.documentElement.clientHeight || 0);
    if (vw) width = parseInt(vw, 10);
    if (vh) height = parseInt(vh, 10);
  }
  if (width === 0 || height === 0) return null;
  const platform = (typeof navigator !== 'undefined' && navigator.platform) || '';
  if (platform && /iPad|iPhone|iPod/.test(platform) && window.devicePixelRatio) {
    width = Math.round(width * window.devicePixelRatio);
    height = Math.round(height * window.devicePixelRatio);
  }
  return { width, height };
}
