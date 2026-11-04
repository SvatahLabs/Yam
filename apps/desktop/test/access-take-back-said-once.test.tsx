// @vitest-environment jsdom
/**
 * Take back on an act is said once, with who and what (W5-792).
 *
 * In c71's frame final-c71-act-taken-back-darwin-1280x800-at-200.png the one
 * take-back was said three times, in three wordings: the chip, "Taken back: it
 * will not run" beside its Stop, naming no agent (W3A-21: at every width a
 * person must tell who is connected and what it is using); the banner, "Taken
 * back: it will not run."; and the foot, "Taken back. The agent can no longer
 * do that." Now the banner over Waiting, where the act's row was, says it once
 * with who and what; the chip keeps saying who and what is in use; the foot
 * does not say it again.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

describe("Take back on an act is said once, with who and what (W5-792)", () => {
  it("the banner names the agent and the act; the chip and the foot do not say it again", async () => {
    const grant = { id: "g_click", principal: "p_one", permission: "input.pointer", scope: ["gedit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: new Date().toISOString() };
    const one = await mountShell(access({ grants: [grant] }));
    fireEvent.click(one.container.querySelector("#rail-access")!);
    await waitFor(() => expect(one.container.querySelector("#access-act-g-click")).not.toBeNull());
    const chipBefore = one.container.querySelector("#access-chip")?.textContent ?? "";
    fireEvent.click(one.container.querySelector("#access-act-take-back-g-click")!);
    await waitFor(() => expect(one.fake.calls.some((call) => call.method === "deleteAccessGrantsById")).toBe(true));
    await waitFor(() => expect(one.container.querySelector("#access-not-run")?.textContent ?? "").toMatch(/^Taken back: one\b.* will not move and click your pointer in gedit\.$/));
    const all = one.container.textContent ?? "";
    expect(all.split("Taken back").length - 1, "said once").toBe(1);
    expect(one.container.querySelector("#access-chip")?.textContent ?? "").not.toContain("Taken back");
    expect(one.container.querySelector("#access-chip")?.textContent ?? "").toBe(chipBefore);
    expect(one.container.querySelector("#status-context")?.textContent ?? "").not.toMatch(/Taken back|can no longer/);
    expect(one.container.querySelector("#access-act-g-click")).toBeNull();
  });

  it("a permission that is not an act's is still answered in the foot", async () => {
    const grant = { id: "g_keep", principal: "p_one", permission: "input.pointer", scope: ["gedit"], effect: "allow", lifetime: { kind: "session" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: new Date().toISOString() };
    const one = await mountShell(access({ grants: [grant] }));
    fireEvent.click(one.container.querySelector("#rail-access")!);
    await waitFor(() => expect(one.container.querySelector("#access-revoke-g-keep")).not.toBeNull());
    fireEvent.click(one.container.querySelector("#access-revoke-g-keep")!);
    await waitFor(() => expect(one.container.querySelector("#status-context")?.textContent ?? "").toContain("Taken back. The agent can no longer do that."));
  });
});
