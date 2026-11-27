/**
 * The GNOME desktop shows in a screenshot under a handover (YB-54).
 *
 * The 0.2.2 UAT, on stock Ubuntu 24.04.5 GNOME 46 on Xorg: under a handover
 * every screenshot was one grey frame, and with gedit in front everything but
 * gedit was masked. YB-35 had given the Desktop Icons window its name, and the
 * guest's own helper read it right; but the window is depth 32, as every GTK
 * window is under a compositor, and names no opaque region, so it may blend,
 * and the mask never reveals a window that may blend. 0.2.2's tests drew it
 * opaque, which the real one never is.
 *
 * The table below is the X11 helper's own, read on the guest's `:0` on
 * 2026-11-27 (`yam-w5l-dev023`, a clone of the UAT's machine) with gedit open,
 * its visible rows as the helper gave them (fingerprints and ancestry left
 * out). Shown failing first: before `desktopOverRoot` the handover revealed
 * gedit's opaque parts alone.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { X11Driver } from "../src/drivers/x11.js";
import { desktopOverRoot } from "../src/drivers/x11-desktop.js";
import { maskImage } from "../src/mask.js";
import type { GuardSet } from "../src/scope.js";
import type { WindowInfo } from "../src/types.js";

const DING_SCRIPT = "/usr/share/gnome-shell/extensions/ding@rastersoft.com/app/ding.js";

/** GNOME Shell's visible window: 1x1, off the screen. */
const SHELL: WindowInfo = {
  id: "0x400003",
  bounds: { x: -100, y: -100, width: 1, height: 1 },
  overrideRedirect: true,
  opaque: true,
  visible: true,
  owner: { pid: 1445, executable: "/usr/bin/gnome-shell", start: "1273", name: "gnome-shell" },
};
/** The desktop: `gjs` running Desktop Icons' script, full screen, depth 32 with no opaque region. */
const DESKTOP: WindowInfo = {
  id: "0x2600008",
  bounds: { x: 0, y: 0, width: 2560, height: 1600 },
  overrideRedirect: false,
  opaque: false,
  visible: true,
  owner: { pid: 2037, executable: "/usr/bin/gjs-console", start: "1365", name: "gjs", script: DING_SCRIPT },
  desktop: true,
  title: "Desktop Icons 1",
} as WindowInfo;
/** gedit, client-side decorated: it may blend, and names its body as drawn opaque. */
const GEDIT: WindowInfo = {
  id: "0x22000f8",
  bounds: { x: 386, y: 33, width: 952, height: 799 },
  overrideRedirect: false,
  opaque: false,
  visible: true,
  owner: { pid: 2795, executable: "/usr/bin/gedit", start: "16842", name: "gedit" },
  title: "Untitled Document 1 - gedit",
  inputShape: [{ x: 402, y: 46, width: 920, height: 767 }],
  opaqueParts: [
    { x: 424, y: 56, width: 876, height: 12 },
    { x: 412, y: 68, width: 900, height: 735 },
  ],
} as WindowInfo;
const GUEST: readonly WindowInfo[] = [SHELL, DESKTOP, GEDIT];

/** What `*` never covers, as the decision point hands it on that guest: the shell's names, and gjs as a program that runs code. */
const SENSITIVE = { names: ["gnome-shell", "desktop icons", "gjs", "gjs-console"] };
/** A handover's view: `*`, and the shell's names by name (YB-31, YB-35). */
const HANDED: Pick<GuardSet, "view" | "excluded" | "sensitive"> = { view: { all: true, names: ["gnome-shell", "desktop icons"] }, excluded: {}, sensitive: SENSITIVE };
const STAR: Pick<GuardSet, "view" | "excluded" | "sensitive"> = { view: { all: true }, excluded: {}, sensitive: SENSITIVE };

const WIDTH = 2560;
const HEIGHT = 1600;
const screen = (): { width: number; height: number; data: Uint8Array } => ({ width: WIDTH, height: HEIGHT, data: new Uint8Array(WIDTH * HEIGHT * 4).fill(180) });
const area = (boxes: readonly { width: number; height: number }[]): number => boxes.reduce((sum, one) => sum + one.width * one.height, 0);
const GEDIT_BODY = area(GEDIT.opaqueParts!);
const GEDIT_SHADOW = 952 * 799 - GEDIT_BODY;

describe("the desktop over nothing but the root counts as drawn opaque (YB-54)", () => {
  it("gives the guest's desktop window its whole box as drawn opaque, and leaves the others as they were", () => {
    const table = desktopOverRoot(GUEST);
    expect(table[1]!.opaqueParts).toEqual([{ x: 0, y: 0, width: 2560, height: 1600 }]);
    expect(table[1]!.opaque).toBe(false);
    expect(table[0]).toBe(SHELL);
    expect(table[2]).toBe(GEDIT);
  });

  it("was masked whole under the handover before, but for gedit's body", () => {
    const masked = maskImage(screen(), { x: 0, y: 0 }, GUEST, HANDED);
    expect(masked.revealed).toBe(GEDIT_BODY);
  });

  it("shows the desktop, the top bar and the dock over it, and gedit under the handover; only gedit's shadow is masked", () => {
    const masked = maskImage(screen(), { x: 0, y: 0 }, desktopOverRoot(GUEST), HANDED);
    expect(masked.revealed).toBe(WIDTH * HEIGHT - GEDIT_SHADOW);
    // The top bar's strip, drawn by the shell over the desktop window, is shown.
    expect(masked.withheld.subarray(0, WIDTH * 30).every((one) => one === 0)).toBe(true);
  });

  it("still masks the desktop under `*` alone: it is the shell's, which only a grant naming it covers", () => {
    const masked = maskImage(screen(), { x: 0, y: 0 }, desktopOverRoot(GUEST), STAR);
    expect(masked.revealed).toBe(GEDIT_BODY);
  });

  it("leaves a desktop window with a visible window below it that meets it as it was", () => {
    const below: WindowInfo = { ...GEDIT, id: "0x9", bounds: { x: 10, y: 10, width: 100, height: 100 }, opaque: true } as WindowInfo;
    const table = desktopOverRoot([below, DESKTOP]);
    expect(table[1]!.opaqueParts).toBeUndefined();
    // One that is hidden, or off the desktop's box, does not count.
    expect(desktopOverRoot([{ ...below, visible: false }, DESKTOP])[1]!.opaqueParts).toBeDefined();
    expect(desktopOverRoot([SHELL, DESKTOP])[1]!.opaqueParts).toBeDefined();
  });

  it("changes nothing for a window that is not the desktop, one already opaque, or one not shown", () => {
    const notDesktop = { ...DESKTOP, desktop: undefined } as unknown as WindowInfo;
    expect(desktopOverRoot([notDesktop])[0]).toBe(notDesktop);
    const opaque = { ...DESKTOP, opaque: true } as WindowInfo;
    expect(desktopOverRoot([opaque])[0]).toBe(opaque);
    const hidden = { ...DESKTOP, visible: false } as WindowInfo;
    expect(desktopOverRoot([hidden])[0]).toBe(hidden);
  });

  it("keeps a shaped desktop to its shape's parts inside its box", () => {
    const shaped = { ...DESKTOP, shape: [{ x: 0, y: 0, width: 100, height: 100 }, { x: 2500, y: 1550, width: 200, height: 200 }] } as WindowInfo;
    expect(desktopOverRoot([shaped])[0]!.opaqueParts).toEqual([
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 2500, y: 1550, width: 60, height: 50 },
    ]);
  });
});

/**
 * A stand-in helper that answers `windows` and `capture` with the guest's table, run by this node through its first
 * line. The driver hands it its program where python3's `-c` argument goes: here, the table itself.
 */
const FAKE_HELPER = String.raw`
const table = JSON.parse(process.argv[4]);
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
say({ hello: true, ok: true, pid: process.pid });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (line.trim() === "") continue;
    const request = JSON.parse(line);
    if (request.op === "windows") say({ id: request.id, ok: true, windows: table });
    else if (request.op === "capture") say({ id: request.id, ok: true, width: 2, height: 1, rgba: Buffer.alloc(8, 9).toString("base64"), windows: table });
    else say({ id: request.id, ok: true });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("the X11 driver gives every table the desktop's parts (YB-54)", () => {
  it("in `windows`, `windowsWithTitles` and `capture` alike, so the table before and after a capture is one table", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-yb54-"));
    dirs.push(dir);
    const python = join(dir, "python3");
    writeFileSync(python, `#!${process.execPath}\n${FAKE_HELPER}`);
    chmodSync(python, 0o755);
    const driver = new X11Driver({ display: ":99", python: [python], script: JSON.stringify(GUEST), stateDir: dir });
    try {
      const whole = [{ x: 0, y: 0, width: 2560, height: 1600 }];
      expect((await driver.windows())[1]!.opaqueParts).toEqual(whole);
      expect((await driver.windowsWithTitles())[1]!.opaqueParts).toEqual(whole);
      expect((await driver.capture()).windows[1]!.opaqueParts).toEqual(whole);
      expect((await driver.windows())[2]!.opaqueParts).toEqual(GEDIT.opaqueParts);
    } finally {
      await driver.close();
    }
  }, 30_000);
});
