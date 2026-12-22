# Vue example

Vue 3 + Vite + Composition API. Demonstrates the **composable pattern**: a
single Countly client lives in a module-scoped singleton accessed via
`useCountly()`.

## What it shows

- `useCountly.js` — composable that creates the client lazily, registers the
  core plugins, starts the session, and returns the singleton
- `App.vue` — counter, view tracker, user identifier, and crash button all
  wired through the composable
- Graceful flush on unmount via `onBeforeUnmount`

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

Open <http://localhost:5175>. Replace `YOUR_APP_KEY` in `src/App.vue`.

## Composable pattern

```js
import { useCountly } from './useCountly.js';

const client = useCountly({ appKey: '...', url: '...' });
client.events.track({ key: 'foo' });
```

First call creates and returns the client; subsequent calls return the same
instance. The composable owns the lifecycle (one client for the app), so calling it
from any component is safe.

## Expected output

- Console shows SDK debug logs and Vue lifecycle traces
- Each click queues a /i request visible in the Network tab
