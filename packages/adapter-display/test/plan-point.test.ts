/**
 * The mark is on the display being driven (PA-19; W4-69). The app drew its
 * mark on the primary display whatever the agent drove, because nothing it
 * heard said where a batch lands. The plan the access point decides on now
 * carries each pointer event's point placed on the display — the frame's
 * point through the frame's origin and scale, the point the helper sends —
 * which the broker passes on as the batch starts and once it has run.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { toDisplay } from "../src/frames.js";

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const onlyEditor: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: { names: ["gedit"] }, keyboard: { names: ["gedit"] }, excluded: {} };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

describe("a batch's plan places its pointer events on the display (W4-69)", () => {
  it("gives each pointer event the display point it lands on, a drag both ends, and a key none", async () => {
    const driver = new FakeDriver(new FakeScreen());
    driver.screen.focus = driver.screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-plan-point-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    const plan = await surface.resolveInput({
      frame: frame.id,
      events: [
        { type: "click", at: { x: 100, y: 120 } },
        { type: "type", text: "hi" },
        { type: "drag", from: { x: 10, y: 20 }, to: { x: 300, y: 400 } },
        { type: "move", at: { x: 50, y: 60 } },
      ],
    });
    const placed = (point: { x: number; y: number }) => toDisplay(frame, point);
    expect(plan.refused).toBeUndefined();
    expect(plan.events.map((one) => [one.index, one.type, one.at])).toEqual([
      [0, "click", placed({ x: 100, y: 120 })],
      [1, "type", undefined],
      [2, "drag", placed({ x: 10, y: 20 })],
      [2, "drag", placed({ x: 300, y: 400 })],
      [3, "move", placed({ x: 50, y: 60 })],
    ]);
  });

  /*
   * Two RandR monitors on one output (`xrandr --setmonitor`): Electron sees
   * the output, one display, so the app's mark covered both whichever was
   * driven (W5-60). Each pointer event names the monitor its point is on, by
   * the driver's own bounds, which the app covers instead.
   */
  it("names the monitor each pointer event lands on, by the driver's bounds, and none for a key (W5-60)", async () => {
    const left = { id: "primary", name: "left half", bounds: { x: 0, y: 0, width: 960, height: 800 }, scaleFactor: 1, depth: 24 };
    const right = { id: "m1", name: "right half", bounds: { x: 960, y: 0, width: 960, height: 800 }, scaleFactor: 1, depth: 24 };
    const driver = new FakeDriver(new FakeScreen([left, right]));
    driver.screen.focus = driver.screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 1920, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-plan-monitor-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    const frame = await surface.screenshotFrame(join(state, "left.png"), {}, { guard: onlyEditor });
    const plan = await surface.resolveInput({
      frame: frame.id,
      events: [
        { type: "click", at: { x: 100, y: 120 } },
        { type: "type", text: "hi" },
        { type: "drag", from: { x: 10, y: 20 }, to: { x: 900, y: 400 } },
      ],
    });
    expect(plan.refused).toBeUndefined();
    expect(plan.events.map((one) => [one.index, one.type, one.monitor])).toEqual([
      [0, "click", left.bounds],
      [1, "type", undefined],
      [2, "drag", left.bounds],
      [2, "drag", left.bounds],
    ]);
    // The right half's frame: its points land on the right half, and say so.
    const other = await surface.screenshotFrame(join(state, "right.png"), { display: "m1" }, { guard: onlyEditor });
    const there = await surface.resolveInput({ frame: other.id, events: [{ type: "move", at: { x: 10, y: 10 } }] });
    expect(there.refused).toBeUndefined();
    expect(there.events.map((one) => [one.at, one.monitor])).toEqual([[{ x: 970, y: 10 }, right.bounds]]);
    // And every monitor the driver knows, by its bounds, so the app's mark keeps its corner off all of them (W5-67).
    expect(plan.monitors).toEqual([left.bounds, right.bounds]);
    expect(there.monitors).toEqual([left.bounds, right.bounds]);
  });

  /*
   * A point in an old frame is refused as stale before anything is asked
   * (W5-492). On GNOME (g3+2) an agent pointing into a screenshot taken
   * before another window came over the point was asked about — scope
   * "gjs-console", what the frame showed there — and only then refused
   * STALE_REFERENCE by the helper, as the person answered. The plan now checks
   * the batch's first point as the helper will, before the request.
   */
  it("refuses a batch whose first point into its frame now lands on another application, naming nothing to ask about", async () => {
    const driver = new FakeDriver(new FakeScreen());
    driver.screen.focus = driver.screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-plan-stale-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
    // Fine while the frame holds: the editor is still there.
    const fresh = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 120 } }] });
    expect(fresh.refused).toBeUndefined();
    // Another program's window comes over the point after the screenshot.
    driver.screen.open({ owner: { pid: 20, start: "t20", executable: "/usr/bin/xterm", name: "xterm" }, bounds: { x: 50, y: 50, width: 300, height: 300 }, colour: [0, 0, 0], title: "xterm" });
    for (const events of [[{ type: "click", at: { x: 100, y: 120 } }], [{ type: "drag", from: { x: 100, y: 120 }, to: { x: 500, y: 500 } }]] as const) {
      const plan = await surface.resolveInput({ frame: frame.id, events: [...events] });
      expect(plan.refused, JSON.stringify(plan)).toMatchObject({ index: 0, code: "STALE_REFERENCE", next: { kind: "screenshot" }, details: { kind: "frame" } });
      expect(plan.applications).toEqual([]);
    }
    // A point elsewhere in the same old frame, where the editor still is, is planned as before.
    const elsewhere = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 500, y: 600 } }] });
    expect(elsewhere.refused).toBeUndefined();
    expect(elsewhere.applications.map((one) => one.pid)).toContain(10);
  });

  /*
   * The desktop, in a person's words (W5-412): GNOME's desktop icons are a
   * gjs program's window of type _NET_WM_WINDOW_TYPE_DESKTOP, and the plan
   * says which application drew it, for the decision point to say "the
   * desktop" where it named gjs-console. The words alone: the owner is the
   * same process either way.
   */
  it("marks the application whose desktop window a batch points at or types into, and no other", async () => {
    const driver = new FakeDriver(new FakeScreen());
    const icons = { pid: 40, start: "t40", executable: "/usr/bin/gjs-console", name: "gjs-console" };
    driver.screen.focus = driver.screen.open({ owner: icons, bounds: { x: 0, y: 0, width: 1280, height: 800 }, colour: [40, 40, 90], title: "Desktop Icons 1", desktop: true });
    driver.screen.open({ owner: EDITOR, bounds: { x: 700, y: 0, width: 400, height: 400 }, colour: [10, 200, 10], title: "Notes — gedit" });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-plan-desktop-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    const everything = { all: true };
    const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: { view: everything, pointer: everything, keyboard: everything, excluded: {} } });
    const typed = await surface.resolveInput({ events: [{ type: "type", text: "hi" }] });
    expect(typed.applications).toEqual([expect.objectContaining({ pid: 40, desktop: true })]);
    const plan = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 800, y: 100 } }, { type: "click", at: { x: 100, y: 600 } }] });
    expect(plan.refused).toBeUndefined();
    expect(plan.applications.map((one) => [one.pid, one.desktop === true]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
      [10, false],
      [40, true],
    ]);
  });
});
