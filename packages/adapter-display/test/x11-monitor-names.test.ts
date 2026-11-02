/**
 * A monitor's own name beside "primary" (W5-62; CA-D07, design §13.1), without
 * an X server.
 *
 * The helper calls the first monitor "primary": RandR's primary, or, where
 * none has the flag (monitors made by `xrandr --setmonitor`), the one nearest
 * the top left. That monitor's own name was refused: p1 asked for
 * `--display p1upleft` and was told "There is no display called p1upleft
 * here.", while xrandr listed it under that name. Its `monitors_now` and
 * `monitor_called` run here in python3, as they are in the program, under a
 * stand-in for libXrandr's `XRRGetMonitors` that answers with p1's layout.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { findPython } from "../src/drivers/x11.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";

/** One top-level definition of the helper, as it is in the program: from its first line to the next top-level one. */
function definition(head: string): string {
  const from = X11_HELPER.indexOf(`\n${head}`);
  if (from < 0) throw new Error(`the helper has no ${head}`);
  const rest = X11_HELPER.slice(from + 1);
  const end = /\n(?=[A-Za-z_#@])/.exec(rest.slice(1));
  return end === null ? rest : rest.slice(0, end.index + 1);
}

const PRELUDE = String.raw`
import ctypes, json, re, sys
c_int, byref = ctypes.c_int, ctypes.byref
MONITORS, NAMES = [], {}
class Row(object):
    def __init__(self, name, primary, x, y, width, height):
        self.name, self.primary, self.x, self.y, self.width, self.height = name, primary, x, y, width, height
class X11(object):
    def XDisplayWidth(self, d, s):
        return 3840
    def XDisplayHeight(self, d, s):
        return 2160
    def XDefaultDepth(self, d, s):
        return 24
    def XGetAtomName(self, d, atom):
        return ctypes.addressof(NAMES[atom])
    def XFree(self, p):
        return 0
class Xrandr(object):
    def XRRGetMonitors(self, d, w, active, count):
        count._obj.value = len(MONITORS)
        return list(MONITORS)
    def XRRFreeMonitors(self, got):
        return 0
def monitors(*rows):
    del MONITORS[:]
    for atom, (name, primary, x, y, w, h) in enumerate(rows, 1):
        NAMES[atom] = ctypes.create_string_buffer(name.encode("utf-8"))
        MONITORS.append(Row(atom, primary, x, y, w, h))
x11, xrandr, dpy, root, have_monitors = X11(), Xrandr(), None, 1, True
`;

const python = findPython();

function run(body: string): unknown {
  const program = [PRELUDE, ...["def screen_size(", "def monitors_now(", "def monitor_called("].map(definition), body].join("\n");
  const ran = spawnSync(python!, ["-I", "-c", program], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  if (ran.status !== 0) throw new Error(ran.stderr);
  return JSON.parse(ran.stdout.trim().split("\n").at(-1)!);
}

const named = (listed: Array<{ id: string; alias?: string; name: string }>): Array<[string, string | undefined, string]> => listed.map((one) => [one.id, one.alias, one.name]);

describe.skipIf(python === undefined)("a monitor's own name beside \"primary\" (W5-62)", () => {
  it("lists the first monitor as \"primary\" and by its own name, where no monitor has RandR's primary flag", () => {
    const got = run(String.raw`
# p1's upleft layout: p1primary at the bottom right, p1upleft at the top left, neither flagged primary.
monitors(("p1primary", 0, 1920, 1080, 1920, 1080), ("p1upleft", 0, 0, 0, 1920, 1080))
print(json.dumps(monitors_now()))`) as Array<{ id: string; alias?: string; name: string }>;
    expect(named(got)).toEqual([
      ["primary", "p1upleft", "p1upleft"],
      ["p1primary", undefined, "p1primary"],
    ]);
  });

  it("finds a monitor by \"primary\", by the first one's own name, and by any other's id; and nothing else", () => {
    const got = run(String.raw`
monitors(("p1primary", 0, 1920, 1080, 1920, 1080), ("p1upleft", 0, 0, 0, 1920, 1080))
listed = monitors_now()
found = lambda wanted: (monitor_called(listed, wanted) or {}).get("bounds")
print(json.dumps({w: found(w) for w in ("primary", "p1upleft", "p1primary", "p1-elsewhere", "")}))`);
    expect(got).toEqual({
      primary: { x: 0, y: 0, width: 1920, height: 1080 },
      p1upleft: { x: 0, y: 0, width: 1920, height: 1080 },
      p1primary: { x: 1920, y: 1080, width: 1920, height: 1080 },
      "p1-elsewhere": null,
      "": null,
    });
  });

  it("keeps RandR's primary first, under both names, and gives no other monitor the first one's own name", () => {
    const got = run(String.raw`
# DP-1 is flagged primary, though HDMI-1 is up left; a third monitor's name sanitises to the first one's own.
monitors(("HDMI-1", 0, 0, 0, 1280, 800), ("DP-1", 1, 1280, 0, 1920, 1080), ("dp 1", 0, 0, 800, 1280, 800))
print(json.dumps(monitors_now()))`) as Array<{ id: string; alias?: string; name: string }>;
    expect(named(got)).toEqual([
      ["primary", "dp-1", "DP-1"],
      ["hdmi-1", undefined, "HDMI-1"],
      ["dp-1-2", undefined, "dp 1"],
    ]);
  });

  it("gives no second name to a monitor already called \"primary\", or to the whole screen", () => {
    const got = run(String.raw`
monitors(("Primary", 0, 0, 0, 1280, 800), ("side", 0, 1280, 0, 1024, 768))
two = monitors_now()
monitors(("only", 1, 0, 0, 3840, 2160))
print(json.dumps({"two": two, "one": monitors_now()}))`) as { two: Array<{ id: string; alias?: string; name: string }>; one: Array<{ id: string; alias?: string; name: string }> };
    expect(named(got.two)).toEqual([
      ["primary", undefined, "Primary"],
      ["side", undefined, "side"],
    ]);
    expect(named(got.one)).toEqual([["primary", undefined, "Screen 0"]]);
  });
});
