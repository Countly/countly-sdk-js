/**
 * `XMLHttpRequest` send for browsers without `fetch` (the legacy web SDK's
 * transport, kept as the fallback so the script-tag bundle reaches the same
 * browsers). Same result contract as the fetch path: `{ ok, status, body,
 * durationMs }`, status 0 with `error` on a network failure, and a timeout
 * reported with an `AbortError`-named error like an aborted fetch.
 *
 * @param {{ url: string, method: string, headers?: Record<string, string>, body?: any, timeoutMs?: number }} req
 * @returns {Promise<import('../../core/types.js').TransportResult>}
 */
export function sendViaXhr({ url, method, headers = {}, body, timeoutMs }) {
  const start = Date.now();
  return new Promise((resolve) => {
    const done = (result) => resolve({ ...result, durationMs: Date.now() - start });
    let xhr;
    try {
      xhr = new XMLHttpRequest();
      xhr.open(method, url, true);
    } catch (e) {
      done({ ok: false, status: 0, body: '', error: e });
      return;
    }
    for (const name of Object.keys(headers)) {
      try { xhr.setRequestHeader(name, headers[name]); } catch { /* header refused by the browser */ }
    }
    if (typeof timeoutMs === 'number' && timeoutMs > 0) xhr.timeout = timeoutMs;
    xhr.onload = () => done({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, body: xhr.responseText || '' });
    xhr.onerror = (e) => done({ ok: false, status: 0, body: '', error: e || new Error('network error') });
    xhr.ontimeout = () => {
      const err = new Error('request timed out');
      err.name = 'AbortError';
      done({ ok: false, status: 0, body: '', error: err });
    };
    try {
      if (body === undefined) xhr.send();
      else xhr.send(body);
    } catch (e) {
      done({ ok: false, status: 0, body: '', error: e });
    }
  });
}

/** @returns {boolean} true when the runtime offers `fetch` */
export function hasFetch() {
  return typeof fetch === 'function';
}
