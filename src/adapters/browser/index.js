export { browserTransport } from './transport.js';
export { browserStorage, resolveStorageBackend, resolveTabStorageBackend, isStorageObject } from './storage.js';
export { isBot, isPrerendering, DEFAULT_BOT_REGEX } from './bot-detect.js';
export { onceOpened, holdUntilOpened } from './prerender.js';
export {
  currentUserAgentString,
  currentUserAgentDataString,
  userAgentDeviceDetection,
  userAgentSearchBotDetection,
  parseWindowsVersionFromPlatformVersion,
  getUserAgentClientHints,
} from './user-agent.js';
