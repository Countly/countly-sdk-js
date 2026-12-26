import { createContext, useContext } from 'react';
import {
  createClient,
  metrics,
  sessions,
  events,
  views,
  users,
  crashes,
  spaViews,
} from 'countly-sdk-javascript';

/**
 * Creates the Countly client of the app. Call it once, outside of the
 * components: in development, React.StrictMode mounts every component twice and
 * runs the cleanup of its effects in between, so a client that a component
 * creates and destroys would be stopped before the page is used.
 */
export function createCountly(config) {
  return createClient(config)
    .use(metrics()) // device details with every session
    .use(sessions()) // sessions are tracked automatically
    .use(events())
    .use(views())
    .use(spaViews({ initialView: true })) // auto-track route changes via history API
    .use(users())
    .use(crashes());
}

const CountlyContext = createContext(null);

/** Gives the client to the React tree. */
export function CountlyProvider({ client, children }) {
  return <CountlyContext.Provider value={client}>{children}</CountlyContext.Provider>;
}

/** Hook returning the Countly client. Throws if no provider is mounted. */
export function useCountly() {
  const client = useContext(CountlyContext);
  if (!client) throw new Error('useCountly() must be used inside <CountlyProvider>');
  return client;
}
