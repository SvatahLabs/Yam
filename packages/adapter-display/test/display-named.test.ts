/**
 * What a display name names, before a session opens on it (W5-174, W5-176;
 * computer-control design §5.2, §10.1; CA-D07).
 *
 * In the macOS guest a grant on `display:primary` did not hold
 * `yam surface connect --display 1`, 1 being the main display's
 * CGDirectDisplayID, and a grant on `display:1` did not hold the primary's
 * screenshot: the broker named the display as the call spelt it. And
 * `--display 999999` asked a person to "see everything on the screen named
 * 999999", while a click there was refused "There is no display called
 * 999999 here." Only the display adapter knows which id is the primary, so the
 * broker asks it: `nameDisplay` answers the screen a name is, by every name it
 * goes by, and the display a session on it opens — or that there is none.
 *
 * The ids, platform by platform, each through the fake driver:
 * - macOS: one window server; the main display is "primary" and its
 *   CGDirectDisplayID, the others their own CGDirectDisplayID.
 * - Windows: one desktop; the primary is "primary" and its device name
 *   (`\\.\DISPLAY1`), the others theirs.
 * - Linux X11: a connect names an X display; the broker's own is "primary"
 *   and `$DISPLAY` in any spelling (`:0`, `:0.0`, `unix:0`), and its first
 *   monitor's RandR name; its other monitors keep their own names; another
 *   X display (`:99`) is itself, when it can be reached.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Monitor } from "../src/types.js";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});
const stateDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "yam-display-named-"));
  dirs.push(dir);
  return dir;
};

const monitor = (id: string, x: number, alias?: string): Monitor => ({
  id,
  ...(alias === undefined ? {} : { alias }),
  name: id,
  bounds: { x, y: 0, width: 1280, height: 800 },
  scaleFactor: 1,
  depth: 24,
});

/** A driver factory over one screen per X display, recording what it was opened on and whether each was closed. */
function drivers(screens: Record<string, readonly Monitor[]>) {
  const opened: Array<{ display: string; lookOnly: boolean; driver: FakeDriver }> = [];
  const make = (options: { display: string; lookOnly?: boolean }): FakeDriver => {
    // An X server answers to its display in any spelling: `:0.0` and `unix:0` are `:0`.
    const monitors = screens[options.display] ?? screens[options.display.replace(/^unix(?=:)/, "").replace(/\.\d+$/, "")];
    if (monitors === undefined) throw new Error(`Can't open display ${options.display}`);
    const driver = new FakeDriver(new FakeScreen(monitors));
    opened.push({ display: options.display, lookOnly: options.lookOnly === true, driver });
    return driver;
  };
  return { opened, make };
}

describe("a display's names on macOS: the main display is primary and its own CGDirectDisplayID (W5-174)", () => {
  const screens = { primary: [monitor("primary", 0, "1"), monitor("2", 1280)] };

  it("names the main display by primary and by its id, one screen, and a second display by its own id alone", async () => {
    const { opened, make } = drivers(screens);
    const surface = createDisplaySurface({ platform: "darwin", env: {}, driver: make });
    const state = stateDir();
    for (const name of ["primary", "1", "PRIMARY"]) {
      const named = await surface.nameDisplay(name, { stateDir: state });
      expect(named, name).toEqual({ display: "primary", names: ["primary", "1"], session: "primary" });
    }
    const second = await surface.nameDisplay("2", { stateDir: state });
    // Not the primary: a grant on the primary does not hold it, and its own grant does not hold the primary.
    expect(second).toEqual({ display: "2", names: ["2"], session: "primary", monitor: "2" });
    // Each listing was only to look, and closed after it.
    expect(opened.length).toBeGreaterThan(0);
    expect(opened.every((one) => one.lookOnly && one.driver.closed)).toBe(true);
  });

  it("says a display it does not list is none, in a click's words (W5-176)", async () => {
    const { make } = drivers(screens);
    const surface = createDisplaySurface({ platform: "darwin", env: {}, driver: make });
    expect(await surface.nameDisplay("999999", { stateDir: stateDir() })).toEqual({ none: "There is no display called 999999 here." });
  });

  it("gives an open session every name its display goes by", async () => {
    const { make } = drivers(screens);
    const surface = createDisplaySurface({ platform: "darwin", env: {}, driver: make });
    await surface.openDisplay({ id: "1", stateDir: stateDir() });
    expect(surface.displayName()).toBe("primary");
    expect(surface.displayNames()).toEqual(["primary", "1"]);
    await surface.close();
  });
});

describe("a display's names on Windows: the primary is primary and its own device name (W5-174)", () => {
  const screens = { primary: [monitor("primary", 0, "\\\\.\\DISPLAY1"), monitor("\\\\.\\DISPLAY2", 1280)] };

  it("names the primary by its device name, and the other by its own", async () => {
    const { make } = drivers(screens);
    const surface = createDisplaySurface({ platform: "win32", env: {}, driver: make });
    const state = stateDir();
    expect(await surface.nameDisplay("\\\\.\\DISPLAY1", { stateDir: state })).toEqual({ display: "primary", names: ["primary", "\\\\.\\DISPLAY1"], session: "primary" });
    expect(await surface.nameDisplay("primary", { stateDir: state })).toEqual({ display: "primary", names: ["primary", "\\\\.\\DISPLAY1"], session: "primary" });
    expect(await surface.nameDisplay("\\\\.\\DISPLAY2", { stateDir: state })).toEqual({ display: "\\\\.\\DISPLAY2", names: ["\\\\.\\DISPLAY2"], session: "primary", monitor: "\\\\.\\DISPLAY2" });
    expect(await surface.nameDisplay("\\\\.\\DISPLAY9", { stateDir: state })).toEqual({ none: "There is no display called \\\\.\\DISPLAY9 here." });
  });
});

describe("a display's names on Linux X11: the broker's own X display in any spelling, and its first monitor's own name (W5-174)", () => {
  const screens = { ":0": [monitor("primary", 0, "edp-1"), monitor("hdmi-1", 1280)], ":99": [monitor("primary", 0)] };

  it("names the broker's X display by primary, $DISPLAY's spellings and its first monitor's name; another monitor by its own", async () => {
    const { opened, make } = drivers(screens);
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":0" }, driver: make });
    const state = stateDir();
    for (const name of ["primary", ":0", ":0.0", "unix:0", "edp-1"]) {
      expect(await surface.nameDisplay(name, { stateDir: state }), name).toEqual({ display: ":0", names: [":0", "primary", "edp-1"], session: ":0" });
    }
    expect(await surface.nameDisplay("hdmi-1", { stateDir: state })).toEqual({ display: "hdmi-1", names: ["hdmi-1"], session: ":0", monitor: "hdmi-1" });
    // Another X display is itself, asked of that display.
    expect(await surface.nameDisplay(":99.0", { stateDir: state })).toEqual({ display: ":99", names: [":99"], session: ":99" });
    expect(opened.some((one) => one.display === ":99.0" || one.display === ":99")).toBe(true);
    expect(opened.every((one) => one.lookOnly && one.driver.closed)).toBe(true);
  });

  it("says an X display it cannot reach, and a name no monitor has, are none (W5-176)", async () => {
    const { make } = drivers(screens);
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":0" }, driver: make });
    const state = stateDir();
    expect(await surface.nameDisplay(":98", { stateDir: state })).toEqual({ none: "There is no display called :98 here." });
    expect(await surface.nameDisplay("999999", { stateDir: state })).toEqual({ none: "There is no display called 999999 here." });
  });

  it("gives an open session on the broker's display every name it goes by, and one on another X display its own", async () => {
    const { make } = drivers(screens);
    const own = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":0" }, driver: make });
    await own.openDisplay({ id: ":0.0", stateDir: stateDir() });
    expect(own.displayNames()).toEqual([":0", "primary", "edp-1"]);
    await own.close();
    const other = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":0" }, driver: make });
    await other.openDisplay({ id: ":99", stateDir: stateDir() });
    expect(other.displayNames()).toEqual([":99"]);
    await other.close();
  });
});
