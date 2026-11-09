/**
 * The service never relays the harness's answer (I3, D5).
 *
 * The `answer` operation is the MCP server's own call, with its own token, for
 * a request that connection raised. The service relays access operations with
 * its own token, so it must not serve that one at all.
 */
import { describe, expect, it } from "vitest";
import { ACCESS_OPERATIONS } from "@svatah/yam-contract";
import { accessRoutes, relayedByTheService } from "../src/access-routes.js";

const answer = { caller: "asker", service: { path: "/access/requests/:id/answer" } };

describe("the service's access routes", () => {
  it("leave out an operation for the asker", () => {
    expect(relayedByTheService(answer)).toBe(false);
    expect(relayedByTheService({ caller: "person", service: { path: "/access/requests/:id/approve" } })).toBe(true);
  });

  it("leave out the event stream, which the service rebroadcasts on its own", () => {
    expect(relayedByTheService({ caller: "anyone", service: { path: "/access/events" } })).toBe(false);
  });

  it("are every other operation in the catalogue, and none for the asker", () => {
    const routes = accessRoutes(async () => await Promise.reject(new Error("never started")), { others: async () => [], within: 10, running: () => undefined });
    const served = new Set(routes.map((one) => one.name));
    for (const operation of ACCESS_OPERATIONS) {
      const caller: string = operation.caller;
      const expected = caller !== "asker" && operation.service.path !== "/access/events";
      expect(served.has(operation.name), `${operation.name} (${caller})`).toBe(expected);
    }
  });
});
