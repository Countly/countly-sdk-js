// Client factory for the interactive tester. The config form (config-form.js)
// collects createClient() options and calls createShowcaseClient(config) to
// build a fresh instance; main.js owns the current instance and re-inits on
// demand. Every browser-entry plugin is registered so the sections panel can
// exercise the FULL public API surface.
import {
  createClient,
  sessions, events, views, users, crashes,
  remoteConfig, abTesting, apm, feedback, starRating,
  attribution, location, metrics, utm,
  clicks, heatmap, scrolls, forms, links, spaViews, orientation, content,
  BusEvent,
} from 'countly-sdk-javascript';
import { logLine } from './ui.js';

/**
 * Build a fully-plugged client from the given config. The on-page `logger`
 * (mirrors every SDK log into the panel) and the BusEvent fan-out are always
 * installed, regardless of the supplied config.
 * @param {object} userConfig - createClient() options from the config form
 * @returns {import('countly-sdk-javascript').CountlyClient}
 */
export function createShowcaseClient(userConfig = {}) {
  const client = createClient({
    ...userConfig,
    // Always mirror SDK logs into the on-page panel (function opt, not form-set).
    logger: (level, message, data) => logLine(level, message, data),
  })
    .use(sessions())
    .use(events())
    .use(views())
    .use(users())
    .use(crashes())
    .use(remoteConfig())
    .use(abTesting())
    .use(apm())
    .use(feedback())
    .use(starRating())
    .use(attribution())
    .use(location())
    .use(metrics())
    .use(utm({ tags: undefined }))
    .use(clicks())
    .use(heatmap())
    .use(scrolls())
    .use(forms())
    .use(links())
    .use(spaViews())
    .use(orientation())
    .use(content());

  // Surface all queue/network/lifecycle bus traffic in the log panel.
  for (const evt of Object.values(BusEvent)) {
    client.on(evt, (payload) => logLine('bus', `[bus] ${evt}`, payload));
  }
  return client;
}
