/**
 * A drop onto a terminal is typing into it (W5-10, the owner's answer of
 * 2026-10-30: "Count a drag onto a terminal (Recommended)"). A press on one
 * window released over another drops what was dragged there, and a terminal
 * types what is dropped on it. The plan the access point decides on marks
 * each release that ends a press on another window — a drag's end, an `up`
 * after a `down` elsewhere in the batch or held from the last call — so that
 * the broker can ask for what typing there needs.
 *
 * And a drop inside one window (W5-111, the owner's answer of 2026-11-01:
 * "Count it as typing (Recommended)"): a terminal takes a drop of its own
 * selection, dragged onto its own prompt, and types it (p2 showed macOS
 * Terminal do it with `input.pointer` alone). So a release over the window
 * its button went down on is a drop too when the pointer moved between them:
 * a `move` or a `drag` in between, or the press and the release at different
 * points, in the batch or with the button held from the last call. A click
 * — a press and a release at one point, nothing moved — a move and a scroll
 * drop nothing.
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

  it("does not mark a click inside one terminal window, a move there, or a scroll", async () => {
    const { surface, space } = await desktop();
    const plan = await surface.resolveInput({
      events: [
        { type: "click", at: space(900, 200) },
        { type: "move", at: space(950, 250) },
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
    const still = await surface.resolveInput({ events: [{ type: "down", at: space(720, 40) }, { type: "up", at: space(720, 40) }] });
    expect(still.events.some((one) => one.drop === true)).toBe(false);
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
    const back = await surface.resolveInput({ events: [{ type: "up", at: space(100, 100) }] });
    expect(back.events.some((one) => one.drop === true)).toBe(false);
  });
});

describe("a release over the window pressed, after the pointer moved, is a drop too (W5-111)", () => {
  it("marks a drag inside one terminal window: a selection dragged onto its own prompt", async () => {
    const { surface, space } = await desktop();
    const plan = await surface.resolveInput({ events: [{ type: "drag", from: space(720, 40), to: space(1100, 300) }] });
    expect(marks(plan)).toEqual([
      [0, "drag", "gnome-terminal-", false],
      [0, "drag", "gnome-terminal-", true],
    ]);
  });

  it("marks an up over the terminal window its down was on when a move came between, or the up is elsewhere", async () => {
    const { surface, space } = await desktop();
    const moved = await surface.resolveInput({ events: [{ type: "down", at: space(720, 40) }, { type: "move", at: space(1100, 300) }, { type: "up" }] });
    expect(marks(moved)).toEqual([
      [0, "down", "gnome-terminal-", false],
      [1, "move", "gnome-terminal-", false],
      [2, "up", "gnome-terminal-", true],
    ]);
    // Moved away and back: the selection was dragged, and dropped where it began.
    const back = await surface.resolveInput({ events: [{ type: "down", at: space(720, 40) }, { type: "move", at: space(1100, 300) }, { type: "up", at: space(720, 40) }] });
    expect(back.events.map((one) => one.drop === true)).toEqual([false, false, true]);
    const apart = await surface.resolveInput({ events: [{ type: "down", at: space(720, 40) }, { type: "up", at: space(1100, 300) }] });
    expect(apart.events.map((one) => one.drop === true)).toEqual([false, true]);
  });

  it("does not mark a press and a release at one point with nothing moved, nor a drag that goes nowhere", async () => {
    const { surface, space } = await desktop();
    const click = await surface.resolveInput({ events: [{ type: "down", at: space(900, 200) }, { type: "wait", durationMs: 10 }, { type: "up", at: space(900, 200) }] });
    expect(click.events.some((one) => one.drop === true)).toBe(false);
    const nowhere = await surface.resolveInput({ events: [{ type: "drag", from: space(900, 200), to: space(900, 200) }] });
    expect(nowhere.events.some((one) => one.drop === true)).toBe(false);
  });

  it("marks an up with the button held from the last call over the window it went down on, when the pointer is elsewhere now", async () => {
    const { surface, space } = await desktop();
    const held = await surface.input({ events: [{ type: "down", at: space(720, 40) }] }, { guard: everything });
    expect(held.held?.button).toBe("left");
    const elsewhere = await surface.resolveInput({ events: [{ type: "up", at: space(1100, 300) }] });
    expect(marks(elsewhere)).toEqual([[0, "up", "gnome-terminal-", true]]);
    const there = await surface.resolveInput({ events: [{ type: "up", at: space(720, 40) }] });
    expect(there.events.some((one) => one.drop === true)).toBe(false);
  });

  it("remembers a move made in an earlier call while the button was held, though the pointer came back", async () => {
    const { surface, space } = await desktop();
    await surface.input({ events: [{ type: "down", at: space(720, 40) }] }, { guard: everything });
    await surface.input({ events: [{ type: "move", at: space(1100, 300) }, { type: "move", at: space(720, 40) }] }, { guard: everything });
    const up = await surface.resolveInput({ events: [{ type: "up", at: space(720, 40) }] });
    expect(marks(up)).toEqual([[0, "up", "gnome-terminal-", true]]);
  });
});
