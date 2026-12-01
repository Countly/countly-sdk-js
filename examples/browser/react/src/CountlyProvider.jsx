import { createContext, useContext, useEffect, useMemo } from 'react';
import {
  createClient,
  sessions,
  events,
  views,
  users,
  crashes,
  spaViews,
} from 'countly-sdk-javascript';

const CountlyContext = createContext(null);

/**
 * Provides a singleton Countly client to the React tree.
 *
 * The client is created once via useMemo so React StrictMode's double-render
 * does not produce two clients. We tear it down on unmount.
 */
export function CountlyProvider({ config, children }) {
  const client = useMemo(() => {
    return createClient(config)
      .use(sessions())
      .use(events())
      .use(views())
      .use(spaViews({ initialView: true })) // auto-track route changes via history API
      .use(users())
      .use(crashes());
    // We intentionally do NOT include `config` in the dep array — the client
    // is expected to be stable for the app's lifetime. Re-create the provider
    // (e.g. with a different `key`) if you need to swap configs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    client.sessions.begin();
    return () => {
      // Async destroy is fire-and-forget on unmount.
      client.destroy();
    };
  }, [client]);

  return <CountlyContext.Provider value={client}>{children}</CountlyContext.Provider>;
}

/** Hook returning the Countly client. Throws if no provider is mounted. */
export function useCountly() {
  const client = useContext(CountlyContext);
  if (!client) throw new Error('useCountly() must be used inside <CountlyProvider>');
  return client;
}
