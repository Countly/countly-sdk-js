/**
 * Server-friendly send back-off (legacy #checkBackoffConditions):
 * after a SUCCESSFUL queue send whose response took longer
 * than the accepted timeout, pause the whole queue drain — but only when the
 * queue is not crowded (length < cap × fullness ratio) AND the just-sent
 * request was young (age < requestAgeHours). A crowded queue or old backlog
 * must keep draining; the pause would only grow it.
 *
 * @param {Object | (() => Object)} cfg - static config object, or a thunk
 *   returning one — the client passes a thunk reading the live SBS values
 *   (`bom`/`bom_at`/`bom_rqp`/`bom_ra`/`bom_d`, legacy SC cache overrides)
 * so server pushes take effect without a rebuild. Shape:
 *   { enabled, acceptedTimeoutMs, queueFullnessRatio, requestAgeHours, pauseMs }
 * @param {() => number} queueCapAccessor - live queue cap (SBS `rqs` falls
 *   back to cfg.maxQueueSize — must match the request-queue's own cap).
 * @param {{ debug?: Function }} [logger] - optional; logs back-off activation.
 * @param {{ incrementBackoff?: Function, resetConsecutiveBackoff?: Function }} [healthCheck]
 *   - optional health-check counters (SDK Dev Guide § Health Checks). On a check
 *   that ACTIVATES back-off we call incrementBackoff (logBackoffRequest → bom++);
 *   on a check that does NOT back off we call resetConsecutiveBackoff
 *   (logConsecutiveBackoffRequest → finalize cbom, end the run). Mirrors legacy
 *   #checkBackoffConditions.
 */
export function createBackoff(cfg, queueCapAccessor, logger, healthCheck) {
  const cfgOf = typeof cfg === 'function' ? cfg : () => cfg;
  let lastResponseMs = 0;
  let pausedUntil = 0;

  return {
    recordResponseTime(ms) { lastResponseMs = ms; },
    check(envelopeContext) {
      const c = cfgOf();
      if (!c.enabled || this.isPaused()) return;
      const now = Date.now();
      const responseTimeExceeded = lastResponseMs >= c.acceptedTimeoutMs;
      const queueCap = queueCapAccessor();
      const queueNotHalfFull = envelopeContext.queueLength <= queueCap * c.queueFullnessRatio;
      const requestIsYoung   = (now - envelopeContext.enqueuedAt) <= c.requestAgeHours * 3600 * 1000;
      if (responseTimeExceeded && queueNotHalfFull && requestIsYoung) {
        pausedUntil = now + c.pauseMs;
        logger?.debug?.(`checkBackoffConditions, activating request back-off responseTime:[${(lastResponseMs / 1000)}s], queueSize:[${envelopeContext.queueLength}/${queueCap}], pause:[${(c.pauseMs / 1000)}s]`);
        healthCheck?.incrementBackoff();
      } else {
        healthCheck?.resetConsecutiveBackoff();
      }
    },
    isPaused() { return Date.now() < pausedUntil; },
    /** End a running pause (halt). */
    reset() { pausedUntil = 0; },
  };
}
