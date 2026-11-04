// @vitest-environment jsdom
/**
 * The palette's Take back a permission, with none given (W5-915).
 *
 * g6 on GNOME (R/g6/out/s1/g6-s1-p1-after-enter.png): Ctrl+K, "Take back",
 * Enter: the palette stayed open, with the query and two live actions, and
 * nothing said there was nothing to take back. The row is greyed now, and
 * says why under its label.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

const ROW = 'button.sv-palette-row[aria-label="Take back a permission"]';

describe("the palette's Take back a permission with none given (W5-915)", () => {
  it("is greyed, and says there is nothing to take back", async () => {
    await mountShell(access());
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await waitFor(() => expect(document.querySelector(ROW)).not.toBeNull());
    const row = document.querySelector<HTMLButtonElement>(ROW)!;
    expect(row.disabled).toBe(true);
    expect((row.textContent ?? "").replace(/\s+/g, " ")).toContain("Nothing to take back: no agent has been given a permission.");
  });
});
