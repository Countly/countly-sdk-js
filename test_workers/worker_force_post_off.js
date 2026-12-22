import Countly from "../Countly.js";

Countly.init({
    app_key: "TEST_APP_KEY",
    url: "https://delivery.count.ly",
    device_id: "device",
    force_post: false
});
Countly.add_event({ key: "from_worker" });
