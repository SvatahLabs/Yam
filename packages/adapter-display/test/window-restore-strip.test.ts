/**
 * A restore through a point judges the window it restored (W5-74; W4-98,
 * CA-D06, design §14.1).
 *
 * In full screen, macOS shows a window's title bar and toolbar as a window
 * of their own: a strip across the top of the display, of the same process,
 * untitled, that slides down under the pointer and closes when full screen
 * ends (G1Oracle's ids 258, 289 and 320 in the wave 5 guest, at 0,−32,
 * 1280×32). A `restore` at a point on the title bar named that strip: the
 * full-screen window came back to its size, and the strip, which the answer
 * was read back from, was gone, so it answered CHECK_FAILED "it is gone"
 * though the window was back (p2: 2 runs of 3). A window operation at a
 * point on such a strip means the full-screen window it belongs to.
 *
 * The fake models macOS's full screen here: `maximize` makes the window the
 * display's whole box and opens the strip over it; a restore sent to either
 * takes the window out of full screen and closes the strip. The live case is
 * the macOS guest's (p2b).
 */
import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import type { WindowChange, WindowChanged } from "../src/driver.js";
import type { Box } from "../src/types.js";
import type { GuardSet } from "../src/scope.js";

const ORACLE = { pid: 6785, start: "t6785", executable: "/Users/lume/G1Oracle.app/Contents/MacOS/G1Oracle", name: "G1Oracle" };
const NOTES = { pid: 70, start: "t70", executable: "/Applications/Notes.app/Contents/MacOS/Notes", name: "Notes" };
const guard: DisplayGuardSet = { view: { names: ["g1oracle"] }, pointer: {}, keyboard: {}, excluded: {}, windows: { names: ["g1oracle"] } };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

/** macOS's full screen: the display's whole box, and a title-bar strip of its own over its top. */
class FullScreens extends FakeDriver {
  readonly strips = new Map<string, string>();
  private readonly boxes = new Map<string, Box>();

  override async changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
    // AXFullScreen set off on the strip's window takes its application's full-screen window out of full screen.
    const main = [...this.strips].find(([, strip]) => strip === id)?.[0] ?? id;
    const sent = await super.changeWindow(main, change, guard);
    if (!sent.sent) return sent;
    const window = this.screen.find(main)!;
    const display = this.screen.monitors[0]!.bounds;
    if (change.action === "maximize" && !this.strips.has(main)) {
      this.boxes.set(main, window.bounds);
      this.screen.move(main, display);
      this.strips.set(main, this.screen.open({ owner: window.owner, bounds: { x: display.x, y: display.y, width: display.width, height: 32 }, colour: [90, 90, 90] }));
    } else if (change.action === "restore" && this.strips.has(main)) {
      this.screen.move(main, this.boxes.get(main)!);
      this.screen.close(this.strips.get(main)!);
      this.strips.delete(main);
    }
    return sent;
  }
}

async function fullScreen() {
  const screen = new FakeScreen();
  const window = screen.open({ owner: ORACLE, bounds: { x: 40, y: 470, width: 420, height: 250 }, colour: [10, 200, 10], title: "G4c max" });
  screen.open({ owner: NOTES, bounds: { x: 600, y: 100, width: 300, height: 200 }, colour: [200, 200, 10], title: "Notes" });
  screen.focus = window;
  const driver = new FullScreens(screen);
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  await surface.openDisplay({ id: "primary", stateDir: "/nowhere" });
  expect(await surface.manageWindow({ action: "maximize", window }, { guard })).toMatchObject({ result: { window, state: "maximized" } });
  return { screen, window, driver, surface };
}

describe("a restore through a point on a full-screen window's title bar (W5-74)", () => {
  it("restores the full-screen window and answers for it, not for its title-bar strip", async () => {
    const { window, driver, surface } = await fullScreen();
    expect(driver.strips.size).toBe(1);
    const restored = await surface.manageWindow({ action: "restore", at: { space: "display", display: "primary", x: 640, y: 12 } }, { guard });
    expect(restored).toMatchObject({ result: { window, state: "normal", bounds: { x: 40, y: 470, width: 420, height: 250 }, verified: true } });
    expect(driver.strips.size).toBe(0);
    await surface.close();
  });

  it("plans the window operation at the full-screen window, for the decision point", async () => {
    const { window, surface } = await fullScreen();
    expect(await surface.resolveWindow({ action: "restore", at: { space: "display", display: "primary", x: 640, y: 12 } })).toMatchObject({ window, application: { name: "G1Oracle" } });
    await surface.close();
  });

  it("keeps a point on another window, and on a strip of its own that no full-screen window is under, as it was", async () => {
    const { surface, window } = await fullScreen();
    const strip = (await surface.resolveWindow({ action: "focus", at: { space: "display", display: "primary", x: 640, y: 400 } })) as { window?: string };
    expect(strip.window).toBe(window);
    // Out of full screen, a narrow window of its own at the top is a window like any other.
    expect(await surface.manageWindow({ action: "restore", window }, { guard })).toMatchObject({ result: { state: "normal" } });
    const screen = new FakeScreen();
    const bar = screen.open({ owner: ORACLE, bounds: { x: 0, y: 0, width: 1280, height: 32 }, colour: [90, 90, 90] });
    screen.open({ owner: ORACLE, bounds: { x: 0, y: 40, width: 800, height: 600 }, colour: [10, 200, 10], title: "Main" });
    const plain = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FullScreens(screen) });
    await plain.openDisplay({ id: "primary", stateDir: "/nowhere" });
    expect(await plain.resolveWindow({ action: "focus", at: { space: "display", display: "primary", x: 640, y: 12 } })).toMatchObject({ window: bar });
    await plain.close();
    await surface.close();
  });
});
