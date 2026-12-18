// A stand-in for the telemetry endpoints of a Countly server, for the tests of the OpenTelemetry build. It answers as
// the server does: the app key in a header, JSON, any origin without credentials, and no header of an answer but the
// basic ones readable from another origin.
import { createServer } from "node:http";

const SIGNAL_PATHS = ["/v2/v1/traces", "/v2/v1/metrics", "/v2/v1/logs"];

/**
 * The Cypress tasks that run the server:
 *  otlpStart, starts it on a free port and gives its URL. One that runs is stopped first, so that what the page of an
 *  earlier test still sends as it is left does not arrive among the requests of the next test;
 *  otlpReply, sets the answers of the next telemetry requests in order: {status, headers, body, delay, hangUp, path};
 *  one with a path is for a request to that path only. After them every request is taken;
 *  otlpRequests, gives the requests that arrived, those of the SDK itself and of the page included;
 *  otlpStop, stops it
 * @returns {Object} the tasks
 */
export function otlpTasks() {
    let server = null;
    let requests = [];
    let replies = [];

    /**
     * The answer to a telemetry request
     * @param {string} path - the path it was sent to
     * @param {Object} headers - its headers
     * @returns {Object} status, headers and body
     */
    const answerTo = (path, headers) => {
        if (!headers["x-countly-app-key"]) {
            return { status: 400, body: "{\"code\":3,\"message\":\"app key is required\"}" };
        }
        const index = replies.findIndex((reply) => !reply.path || reply.path === path);
        return index === -1 ? { status: 200 } : replies.splice(index, 1)[0];
    };

    /**
     * Reads a request, keeps it and answers it
     * @param {IncomingMessage} req - the request
     * @param {ServerResponse} res - the response
     */
    const handle = (req, res) => {
        const path = req.url.split("?")[0];
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Connection", "close");
        if (req.method === "OPTIONS") {
            res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            res.setHeader("Access-Control-Allow-Headers", "Content-Type, Content-Encoding, X-Countly-App-Key, traceparent");
            res.writeHead(204);
            res.end();
            return;
        }
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (chunk) => {
            body += chunk;
        });
        req.on("end", () => {
            const isTelemetry = SIGNAL_PATHS.indexOf(path) !== -1 && req.method === "POST";
            const answer = isTelemetry ? answerTo(path, req.headers) : { status: 200 };
            requests.push({ method: req.method, path, url: req.url, headers: req.headers, body, status: answer.status || 0, at: Date.now() });
            setTimeout(() => {
                if (answer.hangUp) {
                    req.socket.destroy();
                    return;
                }
                res.writeHead(answer.status, Object.assign({ "Content-Type": "application/json" }, answer.headers));
                res.end(answer.body || "{}");
            }, answer.delay || 0);
        });
    };
    /**
     * Stops the server
     * @returns {Promise} settles once it is stopped
     */
    const stop = () => new Promise((resolve) => {
        if (!server) {
            resolve(null);
            return;
        }
        server.close(() => resolve(null));
        server.closeAllConnections();
        server = null;
    });
    return {
        otlpStart() {
            return stop().then(() => new Promise((resolve, reject) => {
                requests = [];
                replies = [];
                server = createServer(handle);
                server.on("error", reject);
                server.listen(0, () => resolve("http://localhost:" + server.address().port));
            }));
        },
        otlpReply(list) {
            replies = list;
            return null;
        },
        otlpRequests() {
            return requests;
        },
        otlpStop: stop
    };
}
