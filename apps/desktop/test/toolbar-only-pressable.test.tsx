// @vitest-environment jsdom
/**
 * A bar draws only what can be pressed (W5-601; AX-05).
 *
 * Over a capture with nothing connected, Do's bar drew Stop recording and,
 * greyed beside it, "Check the page or app", with nothing that said why it
 * could not be pressed (R/c55/evidence/frames/after-session-capture-open-do-*).
 * An unavailable action is left out of the bar while it cannot be pressed; it
 * is in the palette, greyed with its reason (W5-164).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const title = (shell: Mounted): string => shell.container.querySelector("#toolbar-title")?.textContent ?? "";
type Raw = Record<string, unknown>;

describe("the bar over a capture with nothing connected (W5-601)", () => {
  it("draws Stop recording alone, and the palette says why Check the page or app cannot be pressed", async () => {
    const shell = await mountShell(access());
    shell.responses.project = { ...(shell.responses.project as Raw), recording: { open: [{ sessionId: "cap-9", kind: "capture" }], ended: [] } } as never;
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(title(shell)).toBe("Flows"));
    fireEvent.click(shell.container.querySelector("#rail-session")!);
    await waitFor(() => expect(shell.container.querySelector("#action-surface-record-stop"), "Stop recording is offered").not.toBeNull());
    await settle();
    const bar = shell.container.querySelector(".sv-toolbar")!;
    const drawn = [...bar.querySelectorAll<HTMLButtonElement>("button[data-toolbar-action]")];
    expect(drawn.filter((one) => one.disabled).map((one) => one.textContent), "greyed in the bar").toEqual([]);
    expect(bar.querySelector("#action-surface-check"), "Check the page or app in the bar").toBeNull();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>('button.sv-palette-row[aria-label="Check the page or app"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(row.disabled).toBe(true);
    expect(row.querySelector(".sv-palette-detail")?.textContent?.trim()).toBe("Nothing is connected yet.");
  });
});
