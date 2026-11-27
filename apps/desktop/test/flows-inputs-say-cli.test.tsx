// @vitest-environment jsdom
/**
 * Flows says, where the person looks, that a flow whose stories need inputs
 * runs from the command line (YB-24, option C; the owner, 2026-11-26, (j);
 * release-0.2.2.md §3).
 *
 * The toolbar draws a greyed Run and nothing beside it; its reason was in the
 * command palette alone. Now Flows draws the sentence under its toolbar, and
 * the greyed Run says it on hover. The fixture's `booking-workflow.flow` has
 * “Book a slot”, which needs `location`, and “Pay for a slot”, which needs
 * `card`; `booking-compensation.flow` needs none.
 *
 * Shown failing on 063e0fa5: Run was offered, and nothing said why it would fail.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

const SENTENCE =
  "“Book a slot” and “Pay for a slot” need inputs that Yam's window cannot give yet: location, card. Run them from the command line, with --input for each: yam run --flow flows/booking-workflow.flow --input location=… --input card=…";

describe("Flows on a flow whose stories need inputs (YB-24)", () => {
  it("draws Run greyed, says why under the toolbar and on Run's hover, and says nothing on a flow that needs none", async () => {
    const shell = await mountShell(access());
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    const run = (): HTMLButtonElement => shell.container.querySelector<HTMLButtonElement>('[data-toolbar-action="run.flow"]')!;
    await waitFor(() => expect(run()).not.toBeNull());
    // The first file, booking-compensation.flow, needs no input.
    expect(shell.container.querySelector("#flows-needs-inputs")).toBeNull();
    expect(run().disabled).toBe(false);

    const row = await waitFor(() => {
      const one = [...shell.container.querySelectorAll<HTMLElement>("#flows-list [role='row'], #flows-list tr, #flows-list li")].find((el) => (el.textContent ?? "").includes("booking-workflow.flow"));
      expect(one).toBeDefined();
      return one!;
    });
    fireEvent.click(row);
    await waitFor(() => expect(shell.container.querySelector("#flows-needs-inputs")?.textContent).toBe(SENTENCE));
    expect(run().disabled).toBe(true);
    expect(run().getAttribute("title")).toBe(SENTENCE);
  });
});
