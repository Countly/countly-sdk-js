// The names telemetry is recorded under. OpenTelemetry calls the first group stable; the others can still change there
// or are the SDK's own, so they are kept in one place.

var attributeNames = {
    URL_FULL: "url.full",
    URL_PATH: "url.path",
    HTTP_METHOD: "http.request.method",
    HTTP_METHOD_ORIGINAL: "http.request.method_original",
    HTTP_STATUS: "http.response.status_code",
    SERVER_ADDRESS: "server.address",
    SERVER_PORT: "server.port",
    ERROR_TYPE: "error.type",
    USER_AGENT: "user_agent.original",
    SERVICE_NAME: "service.name",
    SERVICE_VERSION: "service.version",
    SDK_NAME: "telemetry.sdk.name",
    SDK_VERSION: "telemetry.sdk.version",
    SDK_LANGUAGE: "telemetry.sdk.language",

    DEVICE_ID: "device.id",
    VITAL_RATING: "browser.web_vital.rating",
    ELEMENT_TAG: "browser.element.tag_name",
    ELEMENT_ID: "browser.element.id"
};

var spanNames = {
    PAGE_LOAD: "document_load",
    ROUTE_CHANGE: "route_change",
    CLICK: "click",
    RESOURCE: "resource"
};

var metricNames = {
    VITAL: "browser.web_vital.",
    BLOCKED_TIME: "device.main_thread.blocked_time"
};

export { attributeNames, metricNames, spanNames };
