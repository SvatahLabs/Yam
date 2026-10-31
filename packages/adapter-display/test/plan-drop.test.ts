/**
 * A drop onto a terminal is typing into it (W5-10, the owner's answer of
 * 2026-10-30: "Count a drag onto a terminal (Recommended)"). A press on one
 * window released over another drops what was dragged there, and a terminal
 * types what is dropped on it. The plan the access point decides on marks
 * each release that ends a press on another window — a drag's end, an `up`
 * after a `down` elsewhere in the batch or held from the last call — so that
 * the broker can ask for what typing there needs. A release over the window
 * it was pressed on is no drop: a click, a selection, a scroll inside one
 * terminal stay pointer-only, as W4-43's rule keeps them.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet, InputPlan } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const TERMINAL = { pid: 20, start: "t20", executable: "/usr/libexec/gnome-terminal-server", name: "gnome-terminal-" };
const everything: DisplayGuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

/** gedit on the left, two windows of one terminal on the right, and a frame of them. */
async function desktop() {
  const driver = new FakeDriver(new FakeScreen());
  driver.screen.focus = driver.screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 600, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
  driver.screen.open({ owner: TERMINAL, bounds: { x: 700, y: 0, width: 500, height: 380 }, colour: [20, 20, 20], title: "one — Terminal" });
  driver.screen.open({ owner: TERMINAL, bounds: { x: 700, y: 420, width: 500, height: 380 }, colour: [30, 30, 30], title: "two — Terminal" });
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-plan-drop-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  const space = (x: number, y: number) => ({ space: "display" as const, display: "primary", x, y });
  return { surface, space };
}

/** Each planned event as [index, type, the application's name under it, whether it drops]. */
const marks = (plan: InputPlan) => plan.events.map((one) => [one.index, one.type, typeof one.pointer === "number" ? plan.applications[one.pointer]!.name : null, one.drop === true]);

describe("a release over another window than the press is a drop (W5-10)", () => {
  it("marks a drag's end over a terminal when it began on another window, and only its end", async () => {
    const { surface, space } = await desktop();
    const plan = await surface.resolveInput({ events: [{ type: "drag", from: space(100, 100), to: space(900, 200) }] });
    expect(plan.refused).toBeUndefined();
    expect(marks(plan)).toEqual([
      [0, "drag", "gedit", false],
      [0, "drag", "gnome-terminal-", true],
    ]);
  });

  it("does not mark a drag inside one terminal window, a click there, or a scroll", async () => {
    const { surface, space } = await desktop();
    const plan = await surface.resolveInput({
      events: [
        { type: "drag", from: space(720, 40), to: space(1100, 300) },
        { type: "click", at: space(900, 200) },
        { type: "scroll", at: space(900, 200), direction: "down", amount: 3 },
      ],
    });
    expect(plan.events.some((one) => one.drop === true)).toBe(false);
  });

  it("marks a drag from one terminal window to the other: a drop, though the application is the same", async () => {
    const { surface, space } = await desktop();
    const plan = await surface.resolveInput({ events: [{ type: "drag", from: space(900, 200), to: space(900, 600) }] });
    expect(plan.events.map((one) => one.drop === true)).toEqual([false, true]);
  });

  it("marks an up over a terminal after a down on another window in the batch, and not one over the window pressed", async () => {
    const { surface, space } = await desktop();
    const across = await surface.resolveInput({ events: [{ type: "down", at: space(100, 100) }, { type: "move", at: space(900, 200) }, { type: "up", at: space(900, 200) }] });
    expect(marks(across)).toEqual([
      [0, "down", "gedit", false],
      [1, "move", "gnome-terminal-", false],
      [2, "up", "gnome-terminal-", true],
    ]);
    const inside = await surface.resolveInput({ events: [{ type: "down", at: space(720, 40) }, { type: "up", at: space(1100, 300) }] });
    expect(inside.events.some((one) => one.drop === true)).toBe(false);
  });

  it("marks an up over a terminal when the button was held from the last call on another window", async () => {
    const { surface, space } = await desktop();
    const held = await surface.input({ events: [{ type: "down", at: space(100, 100) }] }, { guard: everything });
    expect(held.held?.button).toBe("left");
    const over = await surface.resolveInput({ events: [{ type: "move", at: space(900, 200) }, { type: "up", at: space(900, 200) }] });
    expect(marks(over)).toEqual([
      [0, "move", "gnome-terminal-", false],
      [1, "up", "gnome-terminal-", true],
    ]);
    const back = await surface.resolveInput({ events: [{ type: "up", at: space(300, 300) }] });
    expect(back.events.some((one) => one.drop === true)).toBe(false);
  });
});
