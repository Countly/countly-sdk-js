// The first script of the pages of the OpenTelemetry tests: it keeps what the SDK could change on the page and collects
// the violations of the page's content security policy.
window.violations = [];
document.addEventListener("securitypolicyviolation", function (event) {
    window.violations.push(event.violatedDirective + " " + event.blockedURI);
});
window.before = {
    globals: Object.getOwnPropertyNames(window),
    setTimeout: window.setTimeout,
    addEventListener: EventTarget.prototype.addEventListener,
    Promise: window.Promise,
    fetch: window.fetch,
    open: XMLHttpRequest.prototype.open,
    pushState: history.pushState
};
