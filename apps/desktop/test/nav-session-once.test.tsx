// @vitest-environment jsdom
/**
 * The nav says "Session" once (W5-482).
 *
 * Session is a section whose one screen is itself, and the nav drew both: the
 * section's heading "Session" and, under it, its one item "Session" (g3+2's
 * frames). Every other section's items are named apart from it. Now a
 * section whose only screen is the one it opens, named as it is, is its
 * heading alone, which opens it and says when it is current.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

describe("the nav says Session once (W5-482)", () => {
  it("one Session in the nav, which opens Session and is marked current there", async () => {
    const shell = await mountShell(access());
    const nav = shell.container.querySelector("#rail")!;
    const named = [...nav.querySelectorAll("button")].filter((one) => (one.textContent ?? "").trim() === "Session");
    expect(named).toHaveLength(1);
    fireEvent.click(shell.container.querySelector("#section-automations")!);
    await waitFor(() => expect(named[0]!.getAttribute("aria-current")).toBeNull());
    fireEvent.click(named[0]!);
    await waitFor(() => expect(named[0]!.getAttribute("aria-current")).toBe("page"));
    await waitFor(() => expect(shell.container.querySelector("#session-mode-explain")).not.toBeNull());
    // The other sections keep their items.
    expect(nav.querySelector("#rail-flows")).not.toBeNull();
    expect(nav.querySelector("#rail-runs")).not.toBeNull();
  });
});

/*
 * W5-564: since W5-482 the rail's Session was its section's heading, drawn in
 * the heading's small grey type, and read as a label over Flows and Runs, not
 * as a thing to press like them.
 */
describe("the rail's Session reads as a thing to press, as its neighbours do (W5-564)", () => {
  it("is drawn as a rail item, marked current where it shows, and not as a heading", async () => {
    const shell = await mountShell(access());
    const session = shell.container.querySelector("#rail-session")!;
    const flows = shell.container.querySelector("#rail-flows")!;
    expect(session.className).not.toContain("sv-rail-heading");
    expect(session.className.split(" ")[0]).toBe(flows.className.split(" ")[0]);
    expect(session.querySelector(".sv-rail-label")?.textContent).toBe("Session");
    fireEvent.click(session);
    await waitFor(() => expect(session.className).toContain("sv-rail-active"));
  });
});
