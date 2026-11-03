// @vitest-environment jsdom
/**
 * "?" opens the keys sheet the status bar promises (W5-191; LLD §13.7, the
 * App-Session and UX-1 to UX-4 artboards).
 *
 * The status bar said "? keys" on every screen, and nothing bound "?": the
 * window had no keys sheet, while `packages/ui`'s buttons hide their keys from
 * a screen reader because "the keys sheet (`?`) is where they are announced".
 * The cockpit's `?` draws one. The window's now lists the keys of the screen
 * in front and its own, in the names of the system it runs on, on `?` and on a
 * click of the bar's "? keys"; `Esc` and Close put it away, and focus goes back
 * where it was.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIONS } from "@svatah/yam-screens";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";
import { goTo, press } from "./keys-harness.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window.navigator, "userAgent");
});

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
} as const;

async function windowOn(platform: keyof typeof AGENT): Promise<Mounted> {
  Object.defineProperty(window.navigator, "userAgent", { value: AGENT[platform], configurable: true });
  return mountShell(access());
}

const sheetOf = (shell: Mounted): HTMLElement | null => shell.container.ownerDocument.querySelector<HTMLElement>("#keys-sheet");

async function opened(shell: Mounted): Promise<HTMLElement> {
  return waitFor(() => {
    const sheet = sheetOf(shell);
    expect(sheet, "the keys sheet is open").not.toBeNull();
    return sheet!;
  });
}

/** Each row of a section: its key as drawn, and what it does. */
function rowsOf(sheet: HTMLElement, title: string): Array<[string, string]> {
  const heading = within(sheet).getByRole("heading", { name: title });
  const section = heading.closest("section")!;
  return [...section.querySelectorAll(".sv-keys-sheet-row")].map((row) => [row.querySelector("dt")!.textContent ?? "", row.querySelector("dd")!.textContent ?? ""]);
}

describe("the keys sheet (W5-191)", () => {
  it("opens on ?, as a dialog named Keys, with the screen's keys and the window's", async () => {
    const shell = await windowOn("darwin");
    press(shell, "?");
    const sheet = await opened(shell);
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(within(sheet).getByRole("heading", { level: 2 }).textContent).toBe("Keys");
    expect(sheet.getAttribute("aria-labelledby"), "the dialog is named by its heading").toBe(within(sheet).getByRole("heading", { level: 2 }).id);
    // Session, in Do: its own three keys, and none of the record keys it has only while recording.
    expect(rowsOf(sheet, "On Session")).toEqual([
      ["C", "Connect"],
      ["S", "Refresh the tree"],
      ["R", "Check what you can connect to again"],
    ]);
    const everywhere = rowsOf(sheet, "Everywhere");
    // Escape as its key cap says it: ⎋ read as "⊘" (W5-152).
    expect(everywhere.map(([key]) => key)).toEqual(["⌘K", "?", "⌘⇧A", "⌃⌥⇧Esc", "Esc"]);
    expect(everywhere[0]![1]).toBe("Search or run a command");
    // The keys are said here, not hidden: this is where a screen reader hears them (controls.tsx).
    expect(sheet.querySelector("dt kbd[aria-hidden]"), "a key in the sheet is hidden from a screen reader").toBeNull();
  });

  it("names the keys in Linux's names on Linux", async () => {
    const shell = await windowOn("linux");
    await goTo(shell, "flows");
    press(shell, "?", "other");
    const sheet = await opened(shell);
    expect(rowsOf(sheet, "On Flows").map(([key]) => key)).toContain("Ctrl+Enter");
    expect(rowsOf(sheet, "On Flows").map(([key]) => key)).toContain("Ctrl+S");
    expect(rowsOf(sheet, "Everywhere").map(([key]) => key)).toEqual(["Ctrl+K", "?", "Ctrl+Shift+A", "Ctrl+Alt+Shift+Esc", "Esc"]);
    expect(sheet.textContent ?? "", "a macOS glyph on Linux").not.toMatch(/[⌘⌥⇧⌃⎋↵]/);
  });

  it("opens from the status bar's ? keys, and Esc gives focus back to it", async () => {
    const shell = await windowOn("darwin");
    const button = shell.container.querySelector<HTMLButtonElement>("#open-keys-sheet");
    expect(button, "the status bar's ? keys is a button").not.toBeNull();
    expect(button!.tagName).toBe("BUTTON");
    expect(button!.textContent?.replace(/\s+/g, " ").trim()).toBe("? keys");
    button!.focus();
    fireEvent.click(button!);
    const sheet = await opened(shell);
    await waitFor(() => expect(sheet.contains(shell.container.ownerDocument.activeElement), "focus moves into the sheet").toBe(true));
    fireEvent.keyDown(shell.container.ownerDocument.activeElement!, { key: "Escape" });
    await waitFor(() => expect(sheetOf(shell), "Esc closes it").toBeNull());
    expect(shell.container.ownerDocument.activeElement, "focus is back on ? keys").toBe(button);
  });

  it("closes on Close, and on ? again, with focus back where it was", async () => {
    const shell = await windowOn("darwin");
    const rail = shell.container.querySelector<HTMLElement>("#rail-session")!;
    rail.focus();
    press(shell, "?");
    const sheet = await opened(shell);
    fireEvent.click(within(sheet).getByRole("button", { name: /^Close/ }));
    await waitFor(() => expect(sheetOf(shell), "Close closes it").toBeNull());
    expect(shell.container.ownerDocument.activeElement, "focus is back on the rail").toBe(rail);

    press(shell, "?");
    await opened(shell);
    press(shell, "?");
    await waitFor(() => expect(sheetOf(shell), "? closes it as it opened it").toBeNull());
  });

  it("is not opened by a ? typed into a field", async () => {
    const shell = await windowOn("darwin");
    const field = shell.container.querySelector<HTMLInputElement>("#workspace input");
    expect(field, "Session has a field").not.toBeNull();
    field!.focus();
    fireEvent.keyDown(field!, { key: "?", shiftKey: true });
    await settle();
    expect(sheetOf(shell)).toBeNull();
  });

  it("keeps the screen's keys from running while it is open", async () => {
    const shell = await windowOn("darwin");
    press(shell, "?");
    await opened(shell);
    const refresh = ACTIONS.find((one) => one.id === "surface.refresh")!;
    const ran = vi.spyOn(refresh, "run").mockResolvedValue({ ok: true, message: "" });
    vi.spyOn(refresh, "availableWhen").mockReturnValue(true);
    press(shell, "S");
    await settle();
    expect(ran, "S refreshed the tree under the sheet").not.toHaveBeenCalled();
    ran.mockRestore();
  });
});
