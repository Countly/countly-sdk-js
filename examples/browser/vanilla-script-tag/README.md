# vanilla-script-tag

Plain HTML page that loads the SDK via a `<script>` tag and uses the **legacy
global API** (`Countly.q.push(...)`, `Countly.init(...)`, `Countly.add_event(...)`).

This is the easiest migration path from `countly-sdk-web` — the legacy global
surface is preserved by the shim that ships in `dist/legacy/index.umd.min.js`.

## What it shows

- Pre-init queue (`Countly.q.push(['track_pageview', ...])`) replayed after init
- `Countly.init({ app_key, url, debug })` using the legacy snake_case config keys
- Calling `add_event`, `track_pageview`, `log_error` post-init
- Reaching the modern client at `Countly.i['YOUR_APP_KEY']` for advanced calls
  like `client.flush()`

## Setup

From the repo root:

```bash
npm install
npm run build           # builds dist/legacy/index.umd.min.js
```

## Run

Open `index.html` directly in a browser (no dev server needed — the script tag
uses a relative path to `dist/`). Replace `YOUR_APP_KEY` and the `url` in the
inline `<script>` block with your Countly server credentials.

## Expected output

- Browser console shows SDK debug logs (`logLevel: debug`)
- Clicking buttons appends to the on-page log
- Network tab shows requests to `https://api.count.ly/i` (or your replacement URL)
