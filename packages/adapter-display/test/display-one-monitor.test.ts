/**
 * A connect by a monitor's id opens that monitor alone (W5-300; the owner,
 * 2026-11-03: "Connect opens one monitor"; computer-control design §4,
 * §10.1, §11.1).
 *
 * A display session was the whole window server (macOS, Windows) or the
 * whole X display, so a connect by a second monitor's id (`display:2`) opened
 * a session whose screenshots were the primary's and whose points went
 * anywhere, decided on the session's names (`primary`, `1`). Now the display
 * adapter says which monitor a name is (`nameDisplay`'s `monitor`), the
 * session opens on it, and from then on:
 * - its names are the monitor's, so every later check is decided on it;
 * - its screenshots are that monitor's, and one of another is refused;
 * - its points never leave it: a point is in a frame of the monitor (the
 *   default) or in display space naming it, and one anywhere else is
 *   refused before anything is sent — or asked — saying which monitor the
 *   session holds.
 * Its holds stay the whole display's, whose one pointer it shares (§10.1).
 * Driven through the fake driver with two monitors side by side, whose
 * screen is the oracle: what it delivered, and where, is in its log.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import type { Monitor } from "../src/types.js";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});
const stateDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "yam-display-one-monitor-"));
  dirs.push(dir);
  return dir;
};

const monitor = (id: string, x: number, alias?: string): Monitor => ({ id, ...(alias === undefined ? {} : { alias }), name: id, bounds: { x, y: 0, width: 1280, height: 800 }, scaleFactor: 1, depth: 24 });
const LEFT = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const RIGHT = { pid: 20, start: "t20", executable: "/usr/bin/gedit", name: "gedit" };
const editors: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: { names: ["gedit"] }, keyboard: { names: ["gedit"] }, excluded: {} };

/** macOS's one window server: the main display "primary" (CGDirectDisplayID 1), the second "2" to its right; an editor on each. */
function twoMonitors() {
  const screen = new FakeScreen([monitor("primary", 0, "1"), monitor("2", 1280)]);
  const left = screen.open({ owner: LEFT, bounds: { x: 0, y: 0, width: 1280, height: 800 }, colour: [10, 200, 10], title: "Left — gedit" });
  screen.open({ owner: RIGHT, bounds: { x: 1280, y: 0, width: 1280, height: 800 }, colour: [200, 10, 10], title: "Right — gedit" });
  screen.focus = left;
  const driver = new FakeDriver(screen);
  const surface = createDisplaySurface({ platform: "darwin", env: {}, driver: () => driver });
  return { screen, driver, surface };
}

describe("a connect by a monitor's id opens that monitor alone (W5-300)", () => {
  it("says which monitor a second display's id is, and that its session opens the window server", async () => {
    const { surface } = twoMonitors();
    expect(await surface.nameDisplay("2", { stateDir: stateDir() })).toEqual({ display: "2", names: ["2"], session: "primary", monitor: "2" });
    // The main display, by either name, is the whole display, as before: no monitor alone.
    expect(await surface.nameDisplay("1", { stateDir: stateDir() })).toEqual({ display: "primary", names: ["primary", "1"], session: "primary" });
  });

  it("opens a session whose names are the monitor's, so every later check is decided on it", async () => {
    const { surface } = twoMonitors();
    await surface.openDisplay({ id: "primary", monitor: "2", stateDir: stateDir() });
    expect(surface.displayName()).toBe("2");
    expect(surface.displayNames()).toEqual(["2"]);
    expect(surface.heldMonitor?.()).toBe("2");
    await surface.close();
  });

  it("takes its screenshots of that monitor, and refuses one of another", async () => {
    const { surface } = twoMonitors();
    const state = stateDir();
    await surface.openDisplay({ id: "primary", monitor: "2", stateDir: state });
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: editors });
    expect(frame).toMatchObject({ display: "2", origin: { x: 1280, y: 0 }, width: 1280, height: 800 });
    await expect(surface.screenshotFrame(join(state, "two.png"), { display: "primary" }, { guard: editors })).rejects.toThrow(/holds the display 2 alone/);
    await surface.close();
  });

  it("sends a point in its frame to that monitor, and refuses one anywhere else before anything is sent", async () => {
    const { screen, surface } = twoMonitors();
    const state = stateDir();
    await surface.openDisplay({ id: "primary", monitor: "2", stateDir: state });
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: editors });
    // In the monitor's own frame: its (100, 100) is the display's (1380, 100).
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }] }, { guard: editors });
    expect(ran.outcomes[0]?.status, JSON.stringify(ran.outcomes)).toBe("succeeded");
    expect(screen.log.filter((one) => one.kind === "button-press").map((one) => [one.x, one.y])).toEqual([[1380, 100]]);
    screen.log.length = 0;
    // In display space naming the primary, or naming the monitor at a point off it: refused, saying which monitor the session holds.
    for (const at of [{ x: 100, y: 100, space: "display" as const, display: "primary" }, { x: 100, y: 100, space: "display" as const, display: "2" }]) {
      const refused = await surface.input({ events: [{ type: "click", at }] }, { guard: editors });
      expect(refused.outcomes[0], JSON.stringify(at)).toMatchObject({ status: "refused", code: "INVALID_ARGUMENT" });
      expect(refused.outcomes[0]?.reason).toMatch(/holds the display 2 alone/);
      expect(refused.outcomes[0]?.reason).toContain("Nothing was sent");
      // And the plan refuses it too, so nobody is asked about it.
      const plan = await surface.resolveInput({ events: [{ type: "click", at }] });
      expect(plan.refused?.message).toMatch(/holds the display 2 alone/);
    }
    expect(screen.log).toEqual([]);
    await surface.close();
  });

  it("keeps a session by the whole display's name as it was: the primary's screenshots, and points on any monitor", async () => {
    const { screen, surface } = twoMonitors();
    const state = stateDir();
    await surface.openDisplay({ id: "primary", stateDir: state });
    expect(surface.displayName()).toBe("primary");
    expect(surface.heldMonitor?.()).toBeUndefined();
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: editors });
    expect(frame).toMatchObject({ display: "primary", origin: { x: 0, y: 0 } });
    const ran = await surface.input({ events: [{ type: "click", at: { x: 100, y: 100, space: "display", display: "2" } }] }, { guard: editors });
    // A display-space point names its monitor and is in that monitor's bounds, as before: (100, 100) is not on display 2.
    expect(ran.outcomes[0]?.reason ?? "").not.toMatch(/alone/);
    const second = await surface.input({ events: [{ type: "click", at: { x: 1380, y: 100, space: "display", display: "2" } }] }, { guard: editors });
    expect(second.outcomes[0]?.status, JSON.stringify(second.outcomes)).toBe("succeeded");
    await vi.waitFor(() => expect(screen.log.some((one) => one.kind === "button-press" && one.x === 1380)).toBe(true));
    await surface.close();
  });
});

/*
 * A pointer act with no point (W5-510): a click, a scroll or a press "where
 * the pointer is" acted wherever the one pointer was, on another monitor too.
 * The display's one pointer is shared, so where it is decides: off the
 * monitor the session holds, refused before anyone is asked and before
 * anything is sent, saying where the pointer is; on it, as before.
 */
describe("a pointer act with no point stays on the monitor a session holds (W5-510)", () => {
  const noPoint = [[{ type: "click" as const }], [{ type: "scroll" as const, direction: "down" as const, amount: 1 }], [{ type: "down" as const }, { type: "up" as const }]];

  it("refuses it when the pointer is on another monitor, in the plan and at the send, saying where the pointer is", async () => {
    const { screen, surface } = twoMonitors();
    await surface.openDisplay({ id: "primary", monitor: "2", stateDir: stateDir() });
    screen.pointer = { x: 100, y: 100 };
    for (const events of noPoint) {
      const plan = await surface.resolveInput({ events });
      expect(plan.refused, JSON.stringify(events)).toMatchObject({ index: 0, code: "INVALID_ARGUMENT", next: { kind: "screenshot" }, details: { kind: "monitor", display: "2" } });
      expect(plan.refused?.message).toMatch(/This session holds the display 2 alone, and the pointer is at \(100, 100\), which is not on it/);
      expect(plan.applications).toEqual([]);
      const ran = await surface.input({ events }, { guard: editors });
      expect(ran.outcomes[0], JSON.stringify(events)).toMatchObject({ status: "refused", code: "INVALID_ARGUMENT" });
      expect(ran.outcomes[0]?.reason).toMatch(/holds the display 2 alone, and the pointer is at \(100, 100\)/);
      expect(ran.outcomes[0]?.reason).toContain("Nothing was sent");
    }
    expect(screen.log.filter((one) => one.kind !== "motion")).toEqual([]);
    await surface.close();
  });

  it("runs it when the pointer is on the monitor, or a point before it in the batch put it there", async () => {
    const { screen, surface } = twoMonitors();
    const state = stateDir();
    await surface.openDisplay({ id: "primary", monitor: "2", stateDir: state });
    screen.pointer = { x: 1380, y: 100 };
    const plan = await surface.resolveInput({ events: [{ type: "click" }] });
    expect(plan.refused).toBeUndefined();
    const ran = await surface.input({ events: [{ type: "click" }] }, { guard: editors });
    expect(ran.outcomes[0]?.status, JSON.stringify(ran.outcomes)).toBe("succeeded");
    expect(screen.log.filter((one) => one.kind === "button-press").map((one) => [one.x, one.y])).toEqual([[1380, 100]]);
    // The pointer off it, and the batch's own move onto it first: the click is where the move left it.
    screen.log.length = 0;
    screen.pointer = { x: 100, y: 100 };
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: editors });
    const moved = [{ type: "move" as const, at: { x: 200, y: 200 } }, { type: "click" as const }];
    expect((await surface.resolveInput({ frame: frame.id, events: moved })).refused).toBeUndefined();
    const second = await surface.input({ frame: frame.id, events: moved }, { guard: editors });
    expect(second.outcomes.map((one) => one.status), JSON.stringify(second.outcomes)).toEqual(["succeeded", "succeeded"]);
    expect(screen.log.filter((one) => one.kind === "button-press").map((one) => [one.x, one.y])).toEqual([[1480, 200]]);
    await surface.close();
  });

  it("leaves a whole-display session's pointer acts as they were, on any monitor", async () => {
    const { screen, surface } = twoMonitors();
    await surface.openDisplay({ id: "primary", stateDir: stateDir() });
    screen.pointer = { x: 1380, y: 100 };
    expect((await surface.resolveInput({ events: [{ type: "click" }] })).refused).toBeUndefined();
    const ran = await surface.input({ events: [{ type: "click" }] }, { guard: editors });
    expect(ran.outcomes[0]?.status, JSON.stringify(ran.outcomes)).toBe("succeeded");
    await surface.close();
  });
});
