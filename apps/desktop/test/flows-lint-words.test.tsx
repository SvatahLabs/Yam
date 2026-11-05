// @vitest-environment jsdom
/**
 * The app's Flows lint says what is wrong in words, not the check's code
 * (W5-1087). g8 (s5a lg-1, the left window): each diagnostic in Flows began
 * with "W_SECRET_UNSET" above its sentence, after the cockpit's half had been
 * put in words (W5-1056, c103). `yam lint` gives the code.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

describe("the app's Flows lint is in words (W5-1087)", () => {
  it("draws the sentence and no check code", async () => {
    const shell = await mountShell(access());
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(shell.container.querySelector("#flows-lint")?.textContent ?? "").toContain("YAM_SAMPLE_PASSWORD"));
    const rows = Array.from(shell.container.querySelectorAll<HTMLElement>("#flows-lint li")).map((li) => (li.textContent ?? "").replace(/\s+/g, " ").trim());
    expect(rows.length).toBeGreaterThan(0);
    // The fixture's check is W_SECRET_UNSET; its message names ${YAM_SAMPLE_PASSWORD}, which is the person's own.
    for (const row of rows) expect(row, "a diagnostic as drawn").not.toContain("W_SECRET_UNSET");
    expect(shell.container.querySelector("#flows-lint .sv-lint-code")).toBeNull();
    expect(rows.join(" ")).toContain("which is not set");
  });
});
