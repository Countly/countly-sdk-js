/* eslint-disable require-jsdoc */
var hp = require("../support/helper");

describe("Pages of old websites", () => {
    it("Works next to an old library that replaced Function.prototype.bind and Array.from", () => {
        cy.visit("./tests/cypress/fixtures/old_library.html");
        hp.waitFunction(hp.getTimestampMs(), 1500, 100, () => {
            cy.fetch_local_request_queue("OLD_LIBRARY_APP_KEY").then((rq) => {
                const events = rq.filter((req) => req.events).flatMap((req) => JSON.parse(req.events));
                expect(rq.filter((req) => req.begin_session).length).to.equal(1);
                expect(events.map((event) => event.key)).to.include.members(["[CLY]_orientation", "[CLY]_view", "old_library_page"]);
            });
        });
    });
    it("Works without an error in a sandboxed frame, where reading cookies and storage throws", () => {
        cy.visit("./tests/cypress/fixtures/sandboxed_frame.html");
        cy.window().its("report", { timeout: 8000 }).then((report) => {
            expect(report.error).to.equal(null);
            expect(report.deviceId).to.have.length(36);
            expect(report.events).to.equal(true);
        });
    });
});
