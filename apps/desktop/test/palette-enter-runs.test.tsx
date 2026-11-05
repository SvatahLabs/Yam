// @vitest-environment jsdom
/**
 * The palette's Enter runs the row that is drawn selected (W5-1085).
 *
 * g8 on GNOME (s5c le-p, s5d): Ctrl+K, "Bind targets" typed and Enter on
 * Flows started the bind once in four tries, while a click on the row started
 * it every time, and the row looked selected in the frame. The palette had no
 * row chosen by the keys at all: Enter in its field ran nothing, and the row
 * that looked chosen was the one under the pointer.
 *
 * Here the keys are typed as fast as they come, one change per key and Enter
 * at once, without waiting for anything to be drawn in between.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const field = (): HTMLInputElement => document.querySelector<HTMLInputElement>("#command-palette-query")!;
const drawnSelected = (): string[] => Array.from(document.querySelectorAll<HTMLElement>('.sv-palette-row[aria-selected="true"]')).map((one) => one.getAttribute("aria-label") ?? "");

async function onFlows(): Promise<Mounted> {
  const shell = await mountShell(access());
  fireEvent.click(shell.container.querySelector("#rail-flows")!);
  await waitFor(() => expect(shell.container.querySelector<HTMLButtonElement>("#action-record-start")?.disabled).toBe(false));
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  await waitFor(() => expect(document.querySelector("#command-palette-query")).not.toBeNull());
  return shell;
}

/** Each key as its own change, at once, as a person typing quickly or xdotool does. */
function typeQuickly(words: string): void {
  for (let at = 1; at <= words.length; at++) fireEvent.change(field(), { target: { value: words.slice(0, at) } });
}

describe("the palette's Enter runs the row that is drawn selected (W5-1085)", () => {
  it("Ctrl+K, Bind targets typed quickly and Enter on Flows starts the bind, as a click on its row does", async () => {
    // What a click on the row calls: the bind's start.
    const clicked = await onFlows();
    const before = clicked.called().length;
    typeQuickly("Bind targets");
    fireEvent.click(document.querySelector('button.sv-palette-row[aria-label="Bind targets"]')!);
    await waitFor(() => expect(clicked.called().length).toBeGreaterThan(before));
    const byClick = clicked.called().slice(before);
    cleanup();

    for (let attempt = 1; attempt <= 4; attempt++) {
      const shell = await onFlows();
      const from = shell.called().length;
      typeQuickly("Bind targets");
      // The row drawn selected is the one Enter runs, and only one row is drawn so.
      expect(drawnSelected(), `try ${attempt}: the row drawn selected`).toEqual(["Bind targets"]);
      fireEvent.keyDown(field(), { key: "Enter" });
      await waitFor(() => expect(shell.called().slice(from), `try ${attempt}: Enter calls what the click called`).toEqual(byClick));
      await waitFor(() => expect(document.querySelector("#command-palette")).toBeNull());
      cleanup();
    }
  });

  it("the arrows move the row drawn selected, Enter runs that one, and an Enter that ends a composition runs nothing", async () => {
    const shell = await onFlows();
    typeQuickly("Go to");
    const first = drawnSelected();
    expect(first).toHaveLength(1);
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    const second = drawnSelected();
    expect(second).toHaveLength(1);
    expect(second).not.toEqual(first);
    expect(field().getAttribute("aria-activedescendant")).toBe(document.querySelector('.sv-palette-row[aria-selected="true"]')!.id);
    // An input method's Enter chooses its characters; it does not run the row.
    const from = shell.called().length;
    fireEvent.keyDown(field(), { key: "Enter", isComposing: true });
    expect(document.querySelector("#command-palette")).not.toBeNull();
    expect(shell.called().length).toBe(from);
    fireEvent.keyDown(field(), { key: "Enter" });
    await waitFor(() => expect(document.querySelector("#command-palette")).toBeNull());
  });
});
