/**
 * A pointer another program holds is refused before anyone is asked (W5-1418).
 * While gnome-shell held the pointer grab, a plain click was refused
 * HELD_BY_ANOTHER_PROGRAM, but a shift-click and a ctrl+alt click raised
 * requests for GNOME Shell: their modifiers go to the window with the
 * keyboard, GNOME Shell's, and the plan asked the person for it, about an act
 * the helper then refused as it sent it. The person was asked to allow
 * something that could not run. So the plan asks the driver, where it can
 * say, whether another program holds the pointer, for a batch whose first
 * event is a pointer event (a later one is the helper's alone: an Escape
 * before it may close the menu that holds it), and answers refused with the
 * driver's words.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const SHELL = { pid: 30, start: "t30", executable: "/usr/bin/gnome-shell", name: "gnome-shell" };
const HELD = "Something has taken the pointer for itself, often an open menu. Nothing was sent.";

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

async function desktop(held: string | undefined) {
  const driver = new FakeDriver(new FakeScreen());
  driver.screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 600, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
  // The shell's own window has the keyboard, as gnome-shell's grab gives it.
  driver.screen.focus = driver.screen.open({ owner: SHELL, bounds: { x: 700, y: 0, width: 10, height: 10 }, colour: [0, 0, 0], title: "gnome-shell" });
  const asked: string[] = [];
  Object.assign(driver, {
    pointerHeld: async () => {
      asked.push("held?");
      return held;
    },
  });
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-plan-held-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  const space = (x: number, y: number) => ({ space: "display" as const, display: "primary", x, y });
  return { surface, space, asked };
}

describe("a pointer another program holds is refused before anyone is asked (W5-1418)", () => {
  it("refuses a shift-click and a ctrl+alt click with the driver's words, naming no application to ask about", async () => {
    const { surface, space } = await desktop(HELD);
    for (const modifiers of [["shift"], ["ctrl", "alt"]] as const) {
      const plan = await surface.resolveInput({ events: [{ type: "click", at: space(100, 100), modifiers: [...modifiers] }] });
      expect(plan.refused, modifiers.join("+")).toMatchObject({ index: 0, code: "HELD_BY_ANOTHER_PROGRAM", message: HELD });
      expect(plan.applications).toEqual([]);
      expect(plan.events).toEqual([]);
    }
    const scroll = await surface.resolveInput({ events: [{ type: "scroll", at: space(100, 100), direction: "down", amount: 3 }] });
    expect(scroll.refused).toMatchObject({ code: "HELD_BY_ANOTHER_PROGRAM" });
  });
  it("plans as before when nothing holds the pointer, or the batch starts with a key", async () => {
    const free = await desktop(undefined);
    const plan = await free.surface.resolveInput({ events: [{ type: "click", at: free.space(100, 100), modifiers: ["shift"] }] });
    expect(plan.refused).toBeUndefined();
    expect(plan.applications.map((one) => one.name).sort()).toEqual(["gedit", "gnome-shell"]);
    const held = await desktop(HELD);
    const escapeFirst = await held.surface.resolveInput({ events: [{ type: "key", keys: "Escape" }, { type: "click", at: held.space(100, 100) }] });
    expect(escapeFirst.refused).toBeUndefined();
    expect(held.asked).toEqual([]);
  });
});
