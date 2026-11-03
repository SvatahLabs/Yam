// @vitest-environment jsdom
/**
 * One act, one name (W5-286). On the stopped Access, the way out of a stop
 * had three names: the banner said "To let them act again, choose Resume.",
 * the top bar's chip said "Resume", and the bar's button and the palette's
 * action said "Let agents act again". The act's name is the action's own,
 * "Let agents act again": every control that lets agents act again is named
 * so, and no screen says "Resume" for it, in its words or in what a screen
 * reader hears.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent } from "@testing-library/react";
import { STOPPED_BY } from "@svatah/yam-screens";
import { access, mountShell, mountSmall, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const ACT = "Let agents act again";
const flat = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
const STOPPED = access({ stopped: true, stop: { global: true, agents: [], by: STOPPED_BY.app, chord: { keys: "Ctrl+Alt+Shift+Esc", registered: true } } });

/** Each control that lets agents act again, by what it is called: its accessible name, else its words. */
function resumers(root: ParentNode): { id: string; name: string; words: string }[] {
  return [...root.querySelectorAll<HTMLButtonElement>("#access-chip-resume, #action-access-resume, [data-action='access.resume']")].map((one) => ({
    id: one.id,
    name: flat(one.getAttribute("aria-label") ?? one.textContent),
    words: flat(one.textContent),
  }));
}

/** Everything the window says, and every name and hover it gives: where a second name for the act would be. */
function everythingSaid(root: Element): string {
  const names = [...root.querySelectorAll("[aria-label], [title], [aria-description]")].flatMap((one) => [one.getAttribute("aria-label"), one.getAttribute("title"), one.getAttribute("aria-description")]);
  return `${flat(root.textContent)} ${names.filter((one) => one !== null).join(" ")}`;
}

function oneName(view: Mounted, where: string): void {
  const found = resumers(view.container);
  expect(found.length, `${where}: a way out of the stop is in sight`).toBeGreaterThan(0);
  for (const one of found) {
    expect(one.name, `${where}: #${one.id} is named`).toBe(ACT);
    // Its words, where it has any, are its name: not a second name drawn beside the one a screen reader hears.
    if (one.words !== "") expect(one.words, `${where}: #${one.id} says`).toBe(ACT);
  }
  expect(everythingSaid(view.container), `${where}: the act is called Resume somewhere`).not.toMatch(/\bresume\b/i);
}

describe("one screen never names the way out of a stop two ways (W5-286)", () => {
  it("Access, stopped: the banner, the chip and the bar's button say the same act in the same words", async () => {
    const view = await mountShell(STOPPED);
    fireEvent.click(view.container.querySelector("#access-chip-open")!);
    await settle(50);
    const banner = flat(view.container.querySelector("#access-stopped")?.textContent);
    expect(banner, "the banner says the stop").toContain("You stopped every agent in Yam.");
    expect(banner, "the banner says how they act again, in the act's words").toMatch(/let agents act again\.$/i);
    oneName(view, "Access");
  });

  it("Session, stopped: the chip's button is the act, by its name", async () => {
    const view = await mountShell(STOPPED);
    await settle(50);
    oneName(view, "Session");
  });

  it("the small window, stopped: its note and its chip say the act as Access does", async () => {
    const view = await mountSmall(access({ stopped: true, stop: { global: true, agents: [], by: STOPPED_BY.tray } }));
    await settle(50);
    const note = flat(view.container.querySelector("#small-window-stopped")?.textContent);
    expect(note, "the note says who stopped them").toMatch(/^You stopped every agent from Yam's icon in the (menu bar|tray)\./);
    oneName(view, "the small window");
  });
});
