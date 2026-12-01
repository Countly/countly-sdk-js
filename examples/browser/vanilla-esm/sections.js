import { logLine } from './ui.js';

export function buildSections(client) {
  // Cross-control state shared within a section.
  let widgets = [];         // feedback: last fetched widget list
  let traceId = null;       // apm: last started custom trace
  let rcUnsubscribe = null; // remote-config: active download callback

  const csv = (s) => s.split(',').map((v) => v.trim()).filter(Boolean);
  const firstWidget = () => {
    if (!widgets.length) throw new Error('run getWidgets() first');
    return widgets[0];
  };

  return [
    {
      id: 'core',
      title: 'Core client',
      blurb: 'Lifecycle, queues and diagnostics on the client object itself.',
      controls: [
        { label: 'flush()', run: async () => { await client.flush(); return 'queues drained'; } },
        { label: 'flushQueues()', hint: 'discard queued data without sending', run: () => client.flushQueues() },
        { label: 'snapshotQueues()', run: () => { const s = client.snapshotQueues(); return { bufferedEvents: s.eq.length, queuedRequests: s.rq.length }; } },
        { label: 'has(pluginName)', inputs: [{ id: 'name', value: 'events' }], run: (get) => client.has(get('name')) },
        { label: 'get(pluginName)', hint: 'returns the plugin API object', run: (get) => (client.get(get('name')) ? 'present' : undefined) },
        { label: 'sendHealthCheck()', hint: 'needs a reachable server', run: () => client.sendHealthCheck() },
        { label: 'halt()', hint: 'pause timers + persistence', run: () => client.halt() },
        { label: 'resume()', run: () => client.resume() },
        { label: 'changeServerUrl(url)', inputs: [{ id: 'url', value: 'https://try.count.ly' }], run: (get) => client.changeServerUrl(get('url')) },
        { label: 'addDirectRequest({ ... })', hint: 'raw /i request — migration path', run: () => client.addDirectRequest({ direct_demo: '1' }) },
        { label: 'replaceAllAppKeysInQueueWithCurrentAppKey()', run: () => client.replaceAllAppKeysInQueueWithCurrentAppKey() },
        { label: 'removeDifferentAppKeysFromQueue()', run: () => client.removeDifferentAppKeysFromQueue() },
        { label: 'destroy()', hint: 'terminal — reload the page afterwards', run: () => client.destroy() },
      ],
    },
    {
      id: 'consent',
      title: 'Consent',
      blurb: 'With the default requireConsent: false every feature is already allowed and these calls only book-keep. Set requireConsent: true at init to gate features until consent is given.',
      controls: [
        { label: 'giveConsent(feature)', inputs: [{ id: 'feature', value: 'events' }], run: (get) => client.giveConsent(get('feature')) },
        { label: 'removeConsent(feature)', inputs: [{ id: 'feature', value: 'events' }], run: (get) => client.removeConsent(get('feature')) },
        { label: 'hasConsent(feature)', inputs: [{ id: 'feature', value: 'events' }], run: (get) => client.hasConsent(get('feature')) },
        { label: 'getConsent()', run: () => client.getConsent() },
      ],
    },
    {
      id: 'device-id',
      title: 'Device ID & modes',
      blurb: 'Identity management plus offline/test modes.',
      controls: [
        { label: 'deviceId / deviceIdType', run: () => `${client.deviceId} (${client.deviceIdType})` },
        { label: 'setID(id)', inputs: [{ id: 'id', placeholder: 'new device id' }], run: (get) => client.setID(get('id')) },
        { label: 'changeDeviceID(id)', inputs: [{ id: 'id', placeholder: 'new device id' }], run: (get) => client.changeDeviceID(get('id')) },
        { label: 'changeDeviceID(id, { merge: true })', inputs: [{ id: 'id', placeholder: 'known user id' }], run: (get) => client.changeDeviceID(get('id'), { merge: true }) },
        { label: 'enableOfflineMode()', hint: 'temporary id; requests are held', run: () => client.enableOfflineMode() },
        { label: 'disableOfflineMode(newId?)', inputs: [{ id: 'id', placeholder: 'optional new id' }], run: (get) => client.disableOfflineMode(get('id') || undefined) },
        { label: 'setTestMode(true)', hint: 'hold the request queue', run: () => client.setTestMode(true) },
        { label: 'setTestMode(false)', run: () => client.setTestMode(false) },
      ],
    },
    {
      id: 'events',
      title: 'Events',
      controls: [
        { label: "track({ key: 'login' })", run: () => client.events.track({ key: 'login', count: 1, segmentation: { method: 'sso' } }) },
        { label: "track({ key: 'purchase', sum })", inputs: [{ id: 'sum', value: '19.99' }], run: (get) => client.events.track({ key: 'purchase', count: 1, sum: Number(get('sum')), segmentation: { sku: 'CLY-42' } }) },
        { label: "startEvent('checkout')", hint: 'begins a timed event', run: () => client.events.startEvent('checkout') },
        { label: "endEvent({ key: 'checkout' })", hint: 'emits with dur in seconds', run: () => client.events.endEvent({ key: 'checkout', segmentation: { step: 'done' } }) },
        { label: "cancelEvent('checkout')", run: () => client.events.cancelEvent('checkout') },
        { label: 'events.flush()', hint: 'fold buffered events into the request queue', run: () => client.events.flush() },
      ],
    },
    {
      id: 'sessions',
      title: 'Sessions',
      controls: [
        { label: 'begin()', run: () => client.sessions.begin() },
        { label: 'update()', run: () => client.sessions.update() },
        { label: 'update(30)', hint: 'explicit duration in seconds', run: () => client.sessions.update(30) },
        { label: 'end()', run: () => client.sessions.end() },
        { label: 'recordActivity()', hint: 'resets the inactivity timer', run: () => client.sessions.recordActivity() },
        { label: 'isActive()', run: () => client.sessions.isActive() },
      ],
    },
    {
      id: 'views',
      title: 'Views',
      controls: [
        { label: 'track(name, segments)', inputs: [{ id: 'name', value: '/cart' }], run: (get) => client.views.track(get('name'), { source: 'showcase' }) },
        { label: 'start(name)', inputs: [{ id: 'name', value: '/checkout' }], run: (get) => client.views.start(get('name')) },
        { label: 'startAutoStoppedView(name)', hint: 'opens; auto-stops on the next open', inputs: [{ id: 'name', value: '/auto' }], run: (get) => client.views.startAutoStoppedView(get('name')) },
        { label: 'getViewName()', run: () => client.views.getViewName() },
        { label: 'addSegmentationToView(name, segs)', inputs: [{ id: 'name', value: '/checkout' }], run: (get) => client.views.addSegmentationToView(get('name'), { theme: 'dark' }) },
        { label: 'stop(name?)', hint: 'empty input stops all open views', inputs: [{ id: 'name', value: '/checkout' }], run: (get) => client.views.stop(get('name') || undefined) },
      ],
    },
    {
      id: 'users',
      title: 'User profiles',
      blurb: 'Each call sends a user_details request immediately.',
      controls: [
        { label: 'set({ username, email })', inputs: [{ id: 'username', value: 'ada' }, { id: 'email', value: 'ada@example.com' }], run: (get) => client.users.set({ username: get('username'), email: get('email') }) },
        { label: "setOnce({ first_seen })", run: () => client.users.setOnce({ first_seen: new Date().toISOString().slice(0, 10) }) },
        { label: "inc('logins')", run: () => client.users.inc('logins') },
        { label: "mul('score', 2)", run: () => client.users.mul('score', 2) },
        { label: "max('high_score', 100)", run: () => client.users.max('high_score', 100) },
        { label: "min('response_ms', 5)", run: () => client.users.min('response_ms', 5) },
        { label: "push('tags', 'beta')", run: () => client.users.push('tags', 'beta') },
        { label: "pushUnique('tags', 'vip')", run: () => client.users.pushUnique('tags', 'vip') },
        { label: "pull('tags', 'beta')", run: () => client.users.pull('tags', 'beta') },
        { label: "setProperty('plan', 'pro')", run: () => client.users.setProperty('plan', 'pro') },
        { label: 'save()', hint: 'compat no-op — updates send immediately', run: () => client.users.save() },
        { label: 'uploadUserProfilePicture(blob)', hint: 'sends a demo PNG blob as the profile picture', run: () => client.users.uploadUserProfilePicture(new Blob(['demo-avatar'], { type: 'image/png' }), { name: 'avatar.png', type: 'image/png' }) },
      ],
    },
    {
      id: 'crashes',
      title: 'Crashes',
      controls: [
        { label: 'report(err, segments, { nonfatal: true })', run: () => { try { throw new Error('handled demo error'); } catch (e) { client.crashes.report(e, { area: 'showcase' }, { nonfatal: true }); } } },
        { label: 'report(err) — fatal', run: () => { try { throw new Error('fatal demo error'); } catch (e) { client.crashes.report(e, { area: 'showcase' }); } } },
        { label: 'addBreadcrumb(text)', inputs: [{ id: 'text', value: 'user opened cart' }], run: (get) => client.crashes.addBreadcrumb(get('text')) },
        { label: 'enableCrashReporting()', hint: 'auto-capture unhandled errors', run: () => client.crashes.enableCrashReporting() },
        { label: 'throw unhandled error', hint: 'caught by auto-capture when enabled', run: () => { setTimeout(() => { throw new Error('unhandled demo error'); }, 0); return 'thrown async — watch the log'; } },
        { label: 'disableCrashReporting()', run: () => client.crashes.disableCrashReporting() },
      ],
    },
    {
      id: 'feedback',
      title: 'Feedback widgets & ratings',
      blurb: 'Server-driven widgets (NPS / survey / rating). These need a reachable server with widgets configured — with placeholder credentials the fetches fail and the failure is logged.',
      controls: [
        { label: 'getWidgets()', run: async () => { widgets = await client.feedback.getWidgets(); return widgets; } },
        { label: 'getWidgetData(first widget)', run: () => client.feedback.getWidgetData(firstWidget()) },
        { label: 'presentWidget(first widget)', run: () => client.feedback.presentWidget(firstWidget()) },
        { label: 'presentNPS(first widget)', run: () => client.feedback.showNPS() },
        { label: 'presentSurvey(first widget)', run: () => client.feedback.showSurvey() },
        { label: 'presentRating(first widget)', run: () => client.feedback.showRating() },
        { label: 'reportFeedback(first widget, { rating: 5 })', run: () => client.feedback.reportFeedback(firstWidget(), { rating: 5 }) },
        { label: 'hideWidget()', run: () => client.feedback.hideWidget() },
        { label: 'starRating.show()', run: () => client.starRating.show() },
        { label: 'starRating.hide()', run: () => client.starRating.hide() },
        { label: 'starRating.recordRating({ rating, comment })', inputs: [{ id: 'rating', value: '5' }, { id: 'comment', value: 'love it' }], run: (get) => client.starRating.recordRating({ rating: Number(get('rating')), comment: get('comment'), contactMe: false, email: 'ada@example.com' }) },
      ],
    },
    {
      id: 'remote-config',
      title: 'Remote config & A/B testing',
      blurb: 'Server-fetched config and experiment enrollment. Calls fail (and log) with placeholder credentials.',
      controls: [
        { label: 'fetch()', run: () => client.remoteConfig.fetch() },
        { label: 'downloadSpecificKeys([keys])', inputs: [{ id: 'keys', value: 'theme,banner' }], run: (get) => client.remoteConfig.downloadSpecificKeys(csv(get('keys'))) },
        { label: 'downloadOmittingKeys([keys])', inputs: [{ id: 'keys', value: 'secret' }], run: (get) => client.remoteConfig.downloadOmittingKeys(csv(get('keys'))) },
        { label: 'get(key)', inputs: [{ id: 'key', value: 'theme' }], run: (get) => client.remoteConfig.get(get('key')) },
        { label: 'getAll()', run: () => client.remoteConfig.getAll() },
        { label: 'downloadAllKeys()', run: () => client.remoteConfig.downloadAllKeys() },
        { label: 'getValue(key)', inputs: [{ id: 'key', value: 'theme' }], run: (get) => client.remoteConfig.getValue(get('key')) },
        { label: 'getValues()', run: () => client.remoteConfig.getValues() },
        { label: 'clearAll()', run: () => client.remoteConfig.clearAll() },
        { label: 'abTesting.getValueAndEnroll(key)', inputs: [{ id: 'key', value: 'exp-1' }], run: (get) => client.abTesting.getValueAndEnroll(get('key')) },
        { label: 'isCurrentUsersData', hint: 'freshness flag — false after a device-id change', run: () => client.remoteConfig.isCurrentUsersData },
        { label: 'registerDownloadCallback(cb)', hint: 'click again to unregister', run: () => {
          if (rcUnsubscribe) { rcUnsubscribe(); rcUnsubscribe = null; return 'callback unregistered'; }
          rcUnsubscribe = client.remoteConfig.registerDownloadCallback((err, config) =>
            logLine(err ? 'error' : 'ok', `rc callback: ${err ? err.message : JSON.stringify(config)}`));
          return 'callback registered';
        } },
        { label: 'clear()', hint: 'wipe the local config cache', run: () => client.remoteConfig.clear() },
        { label: 'enrollIntoABTestsForKeys([keys])', inputs: [{ id: 'keys', value: 'exp-1' }], run: (get) => client.abTesting.enrollIntoABTestsForKeys(csv(get('keys'))) },
        { label: 'exitABTestsForKeys([keys]?)', hint: 'empty input exits all tests', inputs: [{ id: 'keys', placeholder: 'empty = all' }], run: (get) => client.abTesting.exitABTestsForKeys(get('keys') ? csv(get('keys')) : undefined) },
        { label: 'getAllExperimentInfo()', run: () => client.abTesting.getAllExperimentInfo() },
        { label: 'enrollIntoVariant(key, variant)', inputs: [{ id: 'key', value: 'exp-1' }, { id: 'variant', value: 'B' }], run: (get) => client.abTesting.enrollIntoVariant(get('key'), get('variant')) },
      ],
    },
    {
      id: 'apm',
      title: 'Performance (APM)',
      controls: [
        { label: 'recordCustomTrace({ name, durationMs })', run: () => client.apm.recordCustomTrace({ name: 'image-resize', durationMs: 120, payload: { size: 'thumb' } }) },
        { label: "startTrace({ name: 'page-load' })", run: () => { traceId = client.apm.startTrace({ name: 'page-load' }); return traceId; } },
        { label: 'endTrace(traceId)', run: () => { if (!traceId) throw new Error('startTrace first'); client.apm.endTrace(traceId, { success: true }); traceId = null; } },
        { label: 'cancelTrace(traceId)', run: () => { if (!traceId) throw new Error('startTrace first'); client.apm.cancelTrace(traceId); traceId = null; } },
        { label: 'recordNetworkTrace({ ... })', run: () => { const end = Date.now(); client.apm.recordNetworkTrace({ name: '/api/items', statusCode: 200, payloadSize: 512, responsePayloadSize: 2048, startedAt: end - 87, endedAt: end }); } },
        { label: "startNetworkRequest('/api/cart', 'req-1')", run: () => client.apm.startNetworkRequest('/api/cart', 'req-1') },
        { label: "endNetworkRequest('req-1', { statusCode: 201, payloadSize: 256 })", run: () => client.apm.endNetworkRequest('req-1', { statusCode: 201, payloadSize: 256 }) },
        { label: 'recordNavigationTiming()', hint: 'reserved no-op in the modern SDK', run: () => client.apm.recordNavigationTiming() },
      ],
    },
    {
      id: 'location',
      title: 'Location & attribution',
      blurb: 'Location is INIT-CONFIG ONLY in the modern SDK — pass createClient({ location: { country, city, ip, latitude, longitude } }); the values ride every begin_session. There is no runtime location setter (grant/deny the "location" consent bucket to include or erase it).',
      controls: [
        { label: 'configured location (init-only)', hint: 'set via createClient({ location }) — no runtime setter', run: () => client.config?.location ?? '(no location configured at init)' },
        { label: 'location.beginSessionFields()', hint: 'the wire fields merged into begin_session', run: () => client.location.beginSessionFields() },
        { label: 'attribution.recordCampaign({ campaign_id })', inputs: [{ id: 'cid', value: 'summer-sale' }], run: (get) => client.attribution.recordCampaign({ campaign_id: get('cid') }) },
        { label: 'attribution.recordDirectAttribution({ campaign_id })', inputs: [{ id: 'cid', value: 'newsletter' }], run: (get) => client.attribution.recordDirectAttribution({ campaign_id: get('cid') }) },
      ],
    },
    {
      id: 'metrics',
      title: 'Metrics',
      controls: [
        { label: 'snapshot()', run: () => client.metrics.snapshot() },
        { label: 'override({ appVersion, custom })', inputs: [{ id: 'v', value: '2.0.0' }], run: (get) => client.metrics.override({ appVersion: get('v'), custom: { flavor: 'showcase' } }) },
        { label: 'record()', hint: 'send the snapshot as a standalone request', run: () => client.metrics.record() },
      ],
    },
    {
      id: 'auto-trackers',
      title: 'Web auto-trackers',
      blurb: 'clicks, scrolls, forms and orientation capture automatically — click anywhere, scroll, rotate the device or submit the demo form and watch the log. spa-views tracks history.pushState navigation.',
      controls: [
        { label: "heatmap.recordClick(100, 200, 'BUTTON')", hint: 'manual heatmap click sample', run: () => client.heatmap.recordClick(100, 200, 'BUTTON') },
        { label: 'heatmap.recordScroll(1200)', hint: 'max scroll depth in px (absolute)', run: () => client.heatmap.recordScroll(1200) },
        { label: 'heatmap.setEnabled(true)', run: () => client.heatmap.setEnabled(true) },
        { label: 'heatmap.setEnabled(false)', run: () => client.heatmap.setEnabled(false) },
        { label: 'heatmap.isEnabled()', run: () => client.heatmap.isEnabled() },
        { label: 'scrolls.flushNow()', hint: 'emit max scroll depth without waiting for pagehide', run: () => client.scrolls.flushNow() },
        { label: 'orientation.recordNow()', run: () => client.orientation.recordNow() },
        { label: 'clicks.track()', hint: 'attach click autotracking', run: () => client.clicks.track() },
        { label: 'scrolls.track()', hint: 'attach scroll-depth tracking', run: () => client.scrolls.track() },
        { label: 'forms.track()', hint: 'attach form-submit tracking', run: () => client.forms.track() },
        { label: 'links.track()', hint: 'attach outbound-link tracking', run: () => client.links.track() },
        { label: 'history.pushState → /dashboard', hint: 'spa-views auto-tracks this', run: () => history.pushState({}, '', '/dashboard') },
        { label: 'spaViews.trackCurrent()', run: () => client.spaViews.trackCurrent() },
        { label: 'spaViews.setNameExtractor(fn)', hint: 'prefixes route names with "custom:"', run: () => client.spaViews.setNameExtractor(() => `custom:${window.location.pathname}`) },
      ],
      extra: () => {
        const form = document.createElement('form');
        form.className = 'demo-form';
        const input = document.createElement('input');
        input.name = 'email';
        input.placeholder = 'you@example.com';
        const button = document.createElement('button');
        button.type = 'submit';
        button.textContent = 'submit demo form (forms plugin)';
        form.append(input, button);
        form.addEventListener('submit', (e) => e.preventDefault());
        return form;
      },
    },
    {
      id: 'content',
      title: 'Content zones',
      blurb: 'Server-driven content blocks. enterContentZone fetches /o/sdk/content and renders matching zones; with placeholder credentials the fetch fails and logs.',
      controls: [
        { label: 'enterContentZone()', run: () => client.content.enterContentZone() },
        { label: 'enterContentZone(filter)', hint: 'filter receives the content params; return false to veto', run: () => client.content.enterContentZone((params) => { logLine('info', 'content filter params', params); return false; }) },
        { label: 'refreshContentZone()', run: () => client.content.refreshContentZone() },
        { label: 'exitContentZone()', run: () => client.content.exitContentZone() },
        { label: 'closeContent()', run: () => client.content.closeContent() },
      ],
    },
    {
      id: 'utm',
      title: 'UTM campaign tags',
      blurb: 'utm() parses utm_* tags from the search query at init, records them as user_details custom props, and exposes freshTags (also merged into the open view segmentation). Append e.g. ?utm_source=demo to the URL and re-initialize to see tags.',
      controls: [
        { label: 'freshTags', hint: 'tags parsed from the URL at init', run: () => client.utm.freshTags },
      ],
    },
  ];
}
