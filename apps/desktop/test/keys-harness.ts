/**
 * Pressing the app's keys as a person does, for the keys tests (W5-191,
 * W5-192). Not a test file: the tests that press keys import it.
 */
import { expect } from "vitest";
import { fireEvent, waitFor } from "@testing-library/react";
import { screenById, type ScreenId } from "@svatah/yam-screens";
import { settle, type Mounted } from "./shell-harness.js";

/** A key as the map writes it (`⌘↵`, `⇧R`, `S`), as the keyboard sends it: ⌘ is Ctrl's event off macOS, and the handlers take either. */
export function eventFor(key: string, platform: "darwin" | "other" = "darwin"): KeyboardEventInit {
  const held = /^[⌘⌃⌥⇧]*/.exec(key)![0];
  const last = key.slice(held.length);
  const named: Record<string, string> = { "↵": "Enter", "⎋": "Escape", "↑": "ArrowUp", "↓": "ArrowDown" };
  const shift = held.includes("⇧");
  const letter = named[last] ?? (shift ? last.toUpperCase() : last.toLowerCase());
  return {
    key: letter,
    bubbles: true,
    cancelable: true,
    ...(held.includes("⌘") ? (platform === "darwin" ? { metaKey: true } : { ctrlKey: true }) : {}),
    ...(held.includes("⌃") ? { ctrlKey: true } : {}),
    ...(held.includes("⌥") ? { altKey: true } : {}),
    ...(shift ? { shiftKey: true } : {}),
  };
}

/** Press a key where a person's focus is: the focused element, or the page. */
export function press(shell: Mounted, key: string, platform: "darwin" | "other" = "darwin"): void {
  const document = shell.container.ownerDocument;
  const at = document.activeElement ?? document.body;
  fireEvent.keyDown(at, eventFor(key, platform));
}

/** Go to a screen as a person does: its rail row, or the palette's Go to row. */
export async function goTo(shell: Mounted, screen: ScreenId): Promise<void> {
  const rail = shell.container.querySelector<HTMLElement>(`#rail-${screen}`);
  if (rail !== null) {
    fireEvent.click(rail);
  } else {
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const row = await waitFor(() => {
      const found = shell.container.ownerDocument.querySelector<HTMLElement>(`#palette-go-${screen}`);
      expect(found, `the palette's Go to ${screen}`).not.toBeNull();
      return found!;
    });
    fireEvent.click(row);
  }
  await waitFor(() => expect(shell.container.querySelector("#toolbar-title")?.textContent ?? "").toContain(screenById(screen).title));
  await settle();
}
