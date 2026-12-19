/**
 * The health check feature area (sessions, events, views, crashes) of the
 * public method a log line names, so that the log codes it records follow
 * the consent of that area (guide § Health Checks, log codes). Methods of
 * other features have no area.
 */
const AREA_OF_METHOD = /* @__PURE__ */ Object.freeze({
  recordEvent: 'events',
  startEvent: 'events',
  endEvent: 'events',
  cancelEvent: 'events',
  startView: 'views',
  trackView: 'views',
  startAutoStoppedView: 'views',
  startAutomaticView: 'views',
  stopView: 'views',
  stopViewWithName: 'views',
  stopViewWithID: 'views',
  stopAllViews: 'views',
  pauseViewWithID: 'views',
  resumeViewWithID: 'views',
  addSegmentationToViewWithID: 'views',
  addSegmentationToViewWithName: 'views',
  setGlobalViewSegmentation: 'views',
  updateGlobalViewSegmentation: 'views',
  recordError: 'crashes',
  crashSegmentation: 'crashes',
  customCrashSegmentation: 'crashes',
  enableCrashReporting: 'crashes',
  addLog: 'crashes',
  beginSession: 'sessions',
  updateSession: 'sessions',
  endSession: 'sessions',
});

/**
 * @param {string} fn - the public method a log line names
 * @returns {string|undefined} the feature area, or undefined for other features
 */
export function areaOfMethod(fn) {
  return Object.prototype.hasOwnProperty.call(AREA_OF_METHOD, fn) ? AREA_OF_METHOD[fn] : undefined;
}
