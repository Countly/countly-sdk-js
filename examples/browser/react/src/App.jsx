import { useState } from 'react';
import { useCountly } from './CountlyProvider.jsx';
import { LogPanel } from './LogPanel.jsx';
import { logLine } from './log.js';

export default function App() {
  const client = useCountly();
  const [userId, setUserId] = useState('');
  const [shouldCrash, setShouldCrash] = useState(false);

  if (shouldCrash) {
    // ErrorBoundary will catch this and report it to crashes.
    throw new Error('Demo render-time crash');
  }

  const identify = () => {
    if (!userId.trim()) return;
    // Stable user identifier. changeDeviceID({ merge: true }) migrates
    // anonymous activity onto the real user id.
    client.changeDeviceID(userId.trim(), { merge: true });
    client.users.set({ username: userId.trim() });
    logLine('ok', `identified as ${userId.trim()}`);
  };

  const track = (event) => {
    client.events.track(event);
    logLine('ok', `events.track('${event.key}')`);
  };

  return (
    <div className="container">
      <header className="masthead">
        <h1>Countly SDK — React</h1>
        <p>
          Context provider + hooks integration. Replace <code>YOUR_APP_KEY</code> in{' '}
          <code>src/main.jsx</code> to send to a real server; until then sends fail
          and appear in the log below.
        </p>
      </header>

      <section className="card">
        <h3>Identify user</h3>
        <input value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="user id" />
        <button onClick={identify}>changeDeviceID + users.set</button>
      </section>

      <section className="card">
        <h3>Events</h3>
        <button onClick={() => track({ key: 'cta_click', segmentation: { area: 'hero' } })}>
          events.track('cta_click')
        </button>
        <button onClick={() => track({ key: 'add_to_cart', count: 1, sum: 19.99, segmentation: { sku: 'CLY-42' } })}>
          events.track('add_to_cart')
        </button>
      </section>

      <section className="card">
        <h3>SPA views</h3>
        <p>spa-views watches history.pushState; trigger a route change:</p>
        <button onClick={() => history.pushState({}, '', '/dashboard')}>navigate /dashboard</button>
        <button onClick={() => history.pushState({}, '', '/settings')}>navigate /settings</button>
      </section>

      <section className="card">
        <h3>Error boundary</h3>
        <button onClick={() => setShouldCrash(true)}>Throw render error</button>
      </section>

      <section className="card">
        <h3>Lifecycle</h3>
        <button onClick={() => client.flush().then(() => logLine('ok', 'flushed')).catch((e) => logLine('error', `flush failed: ${e.message}`))}>flush</button>
      </section>

      <LogPanel />
    </div>
  );
}
