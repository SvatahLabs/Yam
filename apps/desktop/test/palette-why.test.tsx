// @vitest-environment jsdom
/**
 * The app's palette says why a row is grey (W5-164; TV-08).
 *
 * TV-08: the palette lists every command, the ones that cannot run greyed,
 * with why. The cockpit's gives the action's own reason since W5-162 ("Nothing
 * is stopped."), and "not available on this screen" where the action has
 * none. The app's palette greyed the same rows and said nothing: its rows
 * carried no `detail`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

/** The palette's row for a command, once the palette is open. */
const row = (label: string): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>(`button.sv-palette-row[aria-label="${label}"]`);
const why = (label: string): string | undefined => row(label)?.querySelector(".sv-palette-detail")?.textContent?.trim();

async function openPalette(shell: Mounted, rail: string): Promise<void> {
  fireEvent.click(shell.container.querySelector(`#rail-${rail}`)!);
  await settle(60);
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  await waitFor(() => expect(row("Go to Flows")).not.toBeNull());
}

describe("the app's palette, a greyed row's reason (W5-164)", () => {
  it("gives the action's own reason: \"Nothing is stopped.\" under Let agents act again, on Access with nothing stopped", async () => {
    const shell = await mountShell(access());
    await openPalette(shell, "access");
    const resume = row("Let agents act again");
    expect(resume, "the palette lists it").not.toBeNull();
    expect(resume!.disabled).toBe(true);
    expect(why("Let agents act again")).toBe("Nothing is stopped.");
    // Its name is the label, and the reason is read after it.
    expect(resume!.getAttribute("aria-description")).toBe("Nothing is stopped.");
  });

  it("says \"Not available now.\" where the action gives no reason, and says nothing under one that runs (W5-213)", async () => {
    const shell = await mountShell(access());
    await openPalette(shell, "access");
    expect(row("Apply proposal")!.disabled).toBe(true);
    expect(why("Apply proposal")).toBe("Not available now.");
    expect(row("Go to Flows")!.disabled).toBe(false);
    expect(why("Go to Flows")).toBeUndefined();
  });

  it("gives Heal's reason over a screen with no run", async () => {
    const shell = await mountShell(access());
    await openPalette(shell, "access");
    expect(row("Heal")!.disabled).toBe(true);
    expect(why("Heal")).toBe("There is no run here yet.");
  });
});

describe("the app's palette says why now, on the screen the action is on (W5-213)", () => {
  it("Disconnect, with nothing connected on Session, says so: it said \"Not available on this screen.\"", async () => {
    const shell = await mountShell(access());
    await openPalette(shell, "session");
    expect(row("Disconnect")!.disabled).toBe(true);
    expect(why("Disconnect")).toBe("Nothing is connected yet.");
    expect(why("Read a value")).toBe("Nothing is connected yet.");
  });

  it("the tool server's reason draws its command as a command, and reads it without marks", async () => {
    const shell = await mountShell(access());
    await openPalette(shell, "access");
    const serve = row("Start the tool server")!;
    expect(serve.disabled).toBe(true);
    expect(why("Start the tool server")).toBe("It runs from a terminal, as yam tool serve.");
    expect(serve.querySelector(".sv-palette-detail code")?.textContent).toBe("yam tool serve");
    expect(serve.getAttribute("aria-description")).toBe("It runs from a terminal, as yam tool serve.");
  });
});
