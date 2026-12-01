/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/web_worker_queues.cy.js. Runs the modern
// SDK inside a module Web Worker (see test_workers/worker_queues.esm.js) and
// inspects the worker's in-memory queues marshaled back over postMessage.
//
//   legacy                                modern
//   -----------------------------------   ----------------------------------------
//   new Worker(worker_for_test.js)        new Worker(worker_queues.esm.js)
//   Countly._internals.getLocalQueues()   client.snapshotQueues() -> { rq, eq }
//     -> { requestQ, eventQ }               worker maps rq -> wire, posts { requestQ, eventQ }
//
// Test logic + assertions are UNCHANGED from the legacy spec: 2 events (custom
// key + a [CLY]_view whose segmentation.view is "web_worker" because a worker has
// no window.location) and 2 requests (begin_session + end_session). The
// check_session worker flag (5th arg = true) skips the resolution/density metrics
// a worker cannot collect, exactly as in the legacy harness.
describe("Web Worker Local Queue Tests", () => {
    it("Verify queues for all features", () => {
        // create a worker
        const myWorker = new Worker("../../test_workers/worker_queues.esm.js", { type: "module" });

        // send an event to worker
        myWorker.postMessage({ data: { key: "key" }, type: "event" });
        myWorker.postMessage({ data: "begin_session", type: "session" });
        myWorker.postMessage({ data: "end_session", type: "session" });
        myWorker.postMessage({ data: "home_page", type: "view" });

        // ask for local queues
        myWorker.postMessage({ data: "queues", type: "get" });

        let requestQueue;
        let eventQueue;
        myWorker.onmessage = function(e) {
            requestQueue = e.data.requestQ; // Array of requests
            eventQueue = e.data.eventQ; // Array of events
            myWorker.terminate(); // terminate worker
        };
        cy.wait(3000).then(() => {
            // verify event queue
            expect(eventQueue.length).to.equal(2);
            cy.check_event(eventQueue[0], { key: "key" }, undefined, false);
            cy.check_view_event(eventQueue[1], "home_page", undefined, false);

            // verify request queue
            expect(requestQueue.length).to.equal(2);
            cy.check_session(requestQueue[0], undefined, false, false, true);
            cy.check_session(requestQueue[1], 0, false, false, false);
        });
    });
});
