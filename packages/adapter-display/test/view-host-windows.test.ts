/**
 * One terminal process, two windows, a person's watch in one of them
 * (W5-491). gnome-terminal-server draws every GNOME Terminal window, as
 * Terminal and iTerm2 draw every one of theirs, and nothing the window system
 * keeps tells which window shows the watch: a tab moves to another window
 * after its shell started, so the `WINDOWID` it was given goes stale, and a
 * title is what the program writes. So the exclusion of the view's host is
 * the process's, and the guard refuses both windows — the watch's and the
 * other — whatever the scope says: never weaker where the window cannot be
 * told (design §10.2).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { OUTCOME_CODES } from "../src/driver.js";

const SERVER = { pid: 30, start: "t30", executable: "/usr/libexec/gnome-terminal-server", name: "gnome-terminal-server" };

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

describe("the program a person's view runs in, with two windows (W5-491)", () => {
  it("refuses a click and a key into either window of it, whatever the scope names, and delivers nothing", async () => {
    const driver = new FakeDriver(new FakeScreen());
    const watch = driver.screen.open({ owner: SERVER, bounds: { x: 0, y: 0, width: 640, height: 800 }, colour: [20, 20, 20], title: "yam access watch" });
    const other = driver.screen.open({ owner: SERVER, bounds: { x: 640, y: 0, width: 640, height: 800 }, colour: [30, 30, 30], title: "bash" });
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    const state = mkdtempSync(join(tmpdir(), "yam-display-view-host-"));
    dirs.push(state);
    await surface.openDisplay({ id: "primary", stateDir: state });
    // Every application, the terminal by name: only the exclusion of the view's host refuses it.
    const terminal = { all: true, names: ["gnome-terminal-server"] };
    const guard: DisplayGuardSet = { view: terminal, pointer: terminal, keyboard: terminal, excluded: { pids: [SERVER.pid] } };
    for (const [window, at] of [
      [watch, { space: "display", display: "primary", x: 100, y: 100 }],
      [other, { space: "display", display: "primary", x: 900, y: 100 }],
    ] as const) {
      driver.screen.focus = window;
      const clicked = await surface.input({ events: [{ type: "click", at }] }, { guard });
      expect([clicked.outcomes[0]?.status, clicked.outcomes[0]?.code], JSON.stringify(clicked)).toEqual(["refused", OUTCOME_CODES.excluded]);
      const typed = await surface.input({ events: [{ type: "type", text: "o" }] }, { guard });
      expect([typed.outcomes[0]?.status, typed.outcomes[0]?.code], JSON.stringify(typed)).toEqual(["refused", OUTCOME_CODES.excluded]);
    }
    expect(driver.screen.log.filter((one) => one.window === watch || one.window === other)).toEqual([]);
    // And the scope alone reaches the other window: what refused it was the exclusion.
    driver.screen.focus = other;
    const allowed = await surface.input({ events: [{ type: "click", at: { space: "display", display: "primary", x: 900, y: 100 } }] }, { guard: { ...guard, excluded: {} } });
    expect(allowed.outcomes[0]?.status, JSON.stringify(allowed)).toBe("succeeded");
  });
});
