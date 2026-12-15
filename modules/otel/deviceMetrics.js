// The resources of the device, as far as a browser tells them. It does not tell how busy the processor is: the number of
// its cores and, with the longTasks setting, the time the page was blocked are the closest there is.

var BYTES_PER_GB = 1073741824;

/**
 * Prepares the sampling of the device's resources. What cannot change while the page is open is recorded once for each
 * device ID and app, the rest with every sample. A value the browser does not give is left out.
 * @param {Object} bridge - the telemetry of a Countly instance
 * @returns {Function} records a sample
 */
function registerDeviceMetrics(bridge) {
    var nav = typeof navigator !== "undefined" ? navigator : {};
    var fixedFor = null;

    /**
     * Records one value as a gauge
     * @param {string} name - metric name
     * @param {*} value - the value, left out when it is not a number
     * @param {string} unit - its unit
     */
    var gauge = function (name, value, unit) {
        if (typeof value === "number" && isFinite(value)) {
            bridge.recordMetric(name, value, { unit: unit });
        }
    };
    return function () {
        if (!bridge.isActive()) {
            return;
        }
        if (fixedFor !== bridge.identity()) {
            fixedFor = bridge.identity();
            gauge("device.cpu.logical_count", nav.hardwareConcurrency, "{cpu}");
            gauge("device.memory.total", nav.deviceMemory * BYTES_PER_GB, "By");
        }
        var heap = typeof performance !== "undefined" && performance.memory;
        if (heap) {
            gauge("device.memory.heap.used", heap.usedJSHeapSize, "By");
            gauge("device.memory.heap.total", heap.totalJSHeapSize, "By");
            gauge("device.memory.heap.limit", heap.jsHeapSizeLimit, "By");
        }
        var connection = nav.connection;
        if (connection) {
            gauge("device.network.rtt", connection.rtt, "ms");
            gauge("device.network.downlink", connection.downlink, "Mbit/s");
        }
        if (nav.storage && typeof nav.storage.estimate === "function") {
            nav.storage.estimate().then(function (estimate) {
                gauge("device.storage.used", estimate.usage, "By");
                gauge("device.storage.quota", estimate.quota, "By");
            }).catch(function () {
                // a browser can refuse this, as in a frame of another site
            });
        }
    };
}

export { registerDeviceMetrics };
