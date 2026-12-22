import {
  createClient,
  metrics,
  sessions,
  events,
  views,
  users,
  crashes,
} from 'countly-sdk-javascript';

// Module-scoped singleton so all components sharing this composable receive
// the same client instance. This matches the "one Countly client per app"
// recommendation in the SDK README.
let client = null;

/**
 * Vue composable returning the singleton Countly client.
 *
 * @param {object} [config] required only on first call; subsequent calls
 *   ignore it and return the already-created client.
 */
export function useCountly(config) {
  if (client) return client;
  if (!config) throw new Error('useCountly: first call requires a config');

  client = createClient(config)
    .use(metrics()) // device details with every session
    .use(sessions()) // sessions are tracked automatically
    .use(events())
    .use(views())
    .use(users())
    .use(crashes());
  return client;
}
