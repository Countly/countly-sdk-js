# React example

React 18 + Vite. Demonstrates the **provider pattern**: a single Countly
client instance lives in React context for the lifetime of the app.

## What it shows

- `createCountly(config)` — creates the client once, outside of the components,
  so that `React.StrictMode` cannot stop it
- `CountlyProvider` — gives the client to the tree
- `useCountly()` — hook to grab the client from any component
- `ErrorBoundary` — class component that forwards React render errors to
  `client.crashes.report(error, { componentStack })`
- `spaViews({ initialView: true })` — auto-tracks `history.pushState` /
  `popstate` route changes
- User identification via `changeDeviceID({ merge: true })` + `users.set(...)`

## Setup

```bash
npm install
```

The `file:../../..` dependency resolves to the local SDK in this repo.
Run `npm run build` in the repo root first if you haven't.

## Run

```bash
npm run dev
```

Open <http://localhost:5174>. Replace `YOUR_APP_KEY` in `src/main.jsx`.

## Provider pattern

Wrap your tree once near the root:

```jsx
const countly = createCountly({ appKey: '...', url: '...' });

<CountlyProvider client={countly}>
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
</CountlyProvider>
```

Then in any descendant:

```jsx
const client = useCountly();
client.events.track({ key: 'cta_click' });
```

## Expected output

- Browser console shows SDK debug logs
- Navigation buttons fire `[CLY]_view` events via `spa-views`
- "Throw render error" triggers the boundary; a crash request is queued
