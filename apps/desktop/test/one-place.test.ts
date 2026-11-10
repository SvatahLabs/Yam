/**
 * One place (D1) and focus (YB-13).
 *
 * A request from an agent whose harness can show a form is asked in that
 * harness's prompt: Yam's desktop neither notifies nor comes forward for it,
 * and its window says where it is asked. A client with no form is asked in
 * Yam as before, with a notification. And when Yam came forward for a
 * request, through its notification, it steps back once that request is
 * answered, so the agent's next click lands in the application it works in.
 */
import { describe, expect, it } from "vitest";
import { notificationFor, notificationToShow, stepBackAfter } from "../src/main/residency.js";

const request = (extra: Record<string, unknown> = {}) => ({ id: "ar_1", status: "pending", principal: "a_1", preview: ["click in TextEdit"], asks: [{ permission: "input.pointer", scope: ["TextEdit"] }], ...extra });

describe("one place (D1)", () => {
  it("does not notify, nor come forward, for a request asked in a harness's prompt", () => {
    const event = { kind: "access.requested", label: "claude-code (MCP)", request: request({ askedIn: { harness: "claude-code" } }) };
    expect(notificationFor(event)).toBeUndefined();
    expect(notificationToShow(event, { focused: false })).toBeUndefined();
  });

  it("still notifies for a client with no form: Yam's window is its place", () => {
    const event = { kind: "access.requested", label: "generic-client (MCP)", request: request() };
    expect(notificationToShow(event, { focused: false })?.title).toBe("Unpaired generic-client wants to click in TextEdit");
  });
});

describe("focus after an answer (YB-13)", () => {
  const decided = (status: string, id = "ar_1") => ({ kind: "access.decided", request: { id, status } });

  it("steps back on macOS once the request it came forward for is answered", () => {
    expect(stepBackAfter(decided("approved"), "ar_1", "darwin")).toBe(true);
    expect(stepBackAfter(decided("denied"), "ar_1", "darwin")).toBe(true);
  });

  it("does not for another request, one still waiting, one it did not come forward for, or another system", () => {
    expect(stepBackAfter(decided("approved", "ar_2"), "ar_1", "darwin")).toBe(false);
    expect(stepBackAfter(decided("pending"), "ar_1", "darwin")).toBe(false);
    expect(stepBackAfter(decided("approved"), undefined, "darwin")).toBe(false);
    expect(stepBackAfter(decided("approved"), "ar_1", "linux")).toBe(false);
    expect(stepBackAfter({ kind: "access.requested", request: { id: "ar_1", status: "pending" } }, "ar_1", "darwin")).toBe(false);
  });
});
