/**
 * The size a window may be given where no window manager runs (CA-D06;
 * W4-72), without an X server.
 *
 * With no window manager, the X server resizes any window any client asks it
 * to, and nothing keeps a window to the sizes its application allows. The
 * helper does, as a window manager would (ICCCM §4.1.2.3, WM_NORMAL_HINTS):
 * a fixed-size dialog stays its size, and the surface's read-back refuses the
 * resize with what the window is. Its `allowed_size` runs here in python3, as
 * it is in the program; the live suite (test/x11/clipboard-window.test.ts)
 * shows the window keeping its size on a real X server, with and without one.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { findPython } from "../src/drivers/x11.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";

/** The helper's `allowed_size`, as it is in the program: from its `def` to the next one. */
function allowedSize(): string {
  const from = X11_HELPER.indexOf("def allowed_size(");
  if (from < 0) throw new Error("the helper has no allowed_size: nothing keeps a resize to the window's size hints");
  const to = X11_HELPER.indexOf("\ndef ", from + 1);
  return X11_HELPER.slice(from, to < 0 ? undefined : to);
}

const python = findPython();

/** `allowed_size(width, height, hints)` for each case, as python3 answers it. */
function sizes(cases: ReadonlyArray<[number, number, readonly number[] | null]>): Array<[number, number]> {
  const body = `${allowedSize()}\nimport json, sys\nprint(json.dumps([list(allowed_size(w, h, hints)) for (w, h, hints) in json.loads(sys.argv[1])]))\n`;
  const run = spawnSync(python!, ["-I", "-c", body, JSON.stringify(cases)], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout) as Array<[number, number]>;
}

/** WM_NORMAL_HINTS as the X server holds it: 18 longs, the flags first, the base size at 15 and 16. */
function hints(flags: number, min: [number, number], max: [number, number], base: [number, number] = [0, 0]): number[] {
  const all = new Array<number>(18).fill(0);
  all[0] = flags;
  [all[5], all[6], all[7], all[8]] = [min[0], min[1], max[0], max[1]];
  [all[15], all[16]] = base;
  return all;
}

const P_MIN = 16;
const P_MAX = 32;
const P_BASE = 256;

describe.skipIf(python === undefined)("the size a window may be given where no window manager runs (W4-72)", () => {
  it("keeps a fixed-size window its size: smallest and largest the same", () => {
    expect(sizes([[400, 300, hints(P_MIN | P_MAX, [300, 200], [300, 200])]])).toEqual([[300, 200]]);
  });

  it("keeps a resize between the smallest and the largest the application allows, each where it says", () => {
    const both = hints(P_MIN | P_MAX, [200, 100], [800, 600]);
    expect(sizes([
      [100, 50, both],
      [1000, 900, both],
      [400, 300, both],
      [100, 900, hints(P_MIN, [200, 100], [0, 0])],
      [1000, 50, hints(P_MAX, [0, 0], [800, 600])],
    ])).toEqual([
      [200, 100],
      [800, 600],
      [400, 300],
      [200, 900],
      [800, 50],
    ]);
  });

  it("gives the size asked where the application sets no hints, or none of these", () => {
    expect(sizes([
      [400, 300, null],
      [400, 300, []],
      // USPosition | USSize only, as many applications set: values in the min and max places are not hints.
      [400, 300, hints(1 | 2, [300, 200], [300, 200])],
      // A largest of 0 is no largest.
      [400, 300, hints(P_MAX, [0, 0], [0, 0])],
    ])).toEqual([
      [400, 300],
      [400, 300],
      [400, 300],
      [400, 300],
    ]);
  });

  /*
   * W4-116. ICCCM 4.1.2.3: where an application gives a base size and no
   * smallest, the base size stands in for the smallest. A dialog fixed at
   * its base size, with a largest the same and no smallest, was let shrink to
   * any size.
   */
  it("takes the base size for the smallest where the application gives a base size and no smallest (W4-116)", () => {
    expect(sizes([
      [100, 100, hints(P_BASE | P_MAX, [0, 0], [300, 200], [300, 200])],
      [100, 900, hints(P_BASE, [0, 0], [0, 0], [200, 150])],
      // A smallest given is the smallest, whatever the base size.
      [100, 100, hints(P_BASE | P_MIN, [120, 110], [0, 0], [300, 200])],
      // A base size its flag does not set is no hint.
      [100, 100, hints(P_MAX, [0, 0], [300, 200], [300, 200])],
    ])).toEqual([
      [300, 200],
      [200, 900],
      [120, 110],
      [100, 100],
    ]);
  });
});
