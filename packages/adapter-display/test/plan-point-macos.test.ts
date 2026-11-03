/**
 * A first point into a frame on macOS, checked against the window table as
 * the frame has it (W5-570). macOS's window server lists the Dock's window
 * over the whole display, at layer 20, above every application, and, while a
 * notification shows, Notification Center's over the whole display at layer 21
 * (the macOS guest, p2c+2 run 8: layered-after-p2cscr.json). Each paints only
 * part of its box; its shape comes from a capture of it alone (§11.4), so the
 * listing has none. The plan's check of a first point into an old frame
 * (W5-492) read that listing, found the Dock's window at every point, and
 * refused every click into a screenshot STALE_REFERENCE (p2c+2: "every
 * computer_left_click was STALE_REFERENCE").
 *
 * The check now reads the listing as the frame does: a window the frame
 * shaped, unchanged, keeps that shape, and a window over most of the display
 * above the applications whose shape no frame read — Notification Center's,
 * come since the screenshot — says nothing of what is at a point: the
 * helper's hit test, where it is sent, does. A click there is still never
 * sent into the banner.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import type { WindowInfo } from "../src/types.js";

const ORACLE = { pid: 10, start: "t10", executable: "/Applications/G1Oracle.app/Contents/MacOS/G1Oracle", name: "G1Oracle" };
const DOCK = { pid: 20, start: "t20", executable: "/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock", name: "Dock" };
const NOTIFICATIONS = { pid: 30, start: "t30", executable: "/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter", name: "NotificationCenter" };
const onlyOracle: DisplayGuardSet = { view: { names: ["g1oracle"] }, pointer: { names: ["g1oracle"] }, keyboard: { names: ["g1oracle"] }, excluded: {} };
const WHOLE = { x: 0, y: 0, width: 1280, height: 800 };
const BANNER = { x: 920, y: 10, width: 350, height: 80 };

/** macOS's window server, as the helper reads it: a listing with no shapes, and a capture that reads each one's from its pixels. */
class MacLikeDriver extends FakeDriver {
  readonly shapesFromCapture = true;
  constructor(screen: FakeScreen) {
    super(screen, { noInputShapes: true });
  }
  override async windows(): Promise<WindowInfo[]> {
    return (await super.windows()).map(({ shape: _shape, ...row }) => row);
  }
}

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

async function oracleUnderTheDock() {
  const driver = new MacLikeDriver(new FakeScreen());
  driver.screen.focus = driver.screen.open({ owner: ORACLE, bounds: { x: 0, y: 0, width: 1280, height: 740 }, colour: [10, 200, 10], title: "G1Oracle" });
  driver.screen.open({ owner: DOCK, bounds: WHOLE, overrideRedirect: true, shape: [{ x: 300, y: 740, width: 680, height: 60 }], colour: [60, 60, 60], title: "Dock" });
  const surface = createDisplaySurface({ platform: "darwin", env: {}, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-plan-macos-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  const frame = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyOracle });
  return { driver, surface, frame };
}

describe("a first point into a frame on macOS (W5-570)", () => {
  it("plans a click into the application under the Dock's window, as the frame shows it", async () => {
    const { surface, frame } = await oracleUnderTheDock();
    const plan = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 120 } }] });
    expect(plan.refused, JSON.stringify(plan.refused)).toBeUndefined();
    expect(plan.applications.map((one) => one.pid)).toEqual([10]);
    // Another program's window come over the point since is still refused stale, as W5-492 has it.
    const { driver: other, surface: again, frame: old } = await oracleUnderTheDock();
    other.screen.open({ owner: { pid: 40, start: "t40", executable: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", name: "Terminal" }, bounds: { x: 50, y: 50, width: 300, height: 300 }, colour: [0, 0, 0], title: "Terminal" });
    const stale = await again.resolveInput({ frame: old.id, events: [{ type: "click", at: { x: 100, y: 120 } }] });
    expect(stale.refused).toMatchObject({ index: 0, code: "STALE_REFERENCE" });
  });

  it("plans a click away from a notification come since the screenshot, and never sends one into it", async () => {
    const { driver, surface, frame } = await oracleUnderTheDock();
    // Yam's own banner, in Notification Center's window over the whole display.
    const banner = driver.screen.open({ owner: NOTIFICATIONS, bounds: WHOLE, overrideRedirect: true, shape: [BANNER], colour: [230, 230, 230], title: "Notification Center" });
    const away = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 120 } }] });
    expect(away.refused, JSON.stringify(away.refused)).toBeUndefined();
    expect(away.applications.map((one) => one.pid)).toEqual([10]);
    // Under the banner, the frame's G1Oracle is planned; where it is sent, the hit test finds the banner, and nothing reaches it.
    const under = await surface.resolveInput({ frame: frame.id, events: [{ type: "click", at: { x: 1000, y: 40 } }] });
    expect(under.applications.map((one) => one.pid)).not.toContain(20);
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 1000, y: 40 } }] }, { guard: onlyOracle });
    expect(ran.outcomes[0]?.status, JSON.stringify(ran)).toBe("refused");
    expect(driver.screen.log.filter((one) => one.window === banner && one.kind === "button-press")).toEqual([]);
  });
});
