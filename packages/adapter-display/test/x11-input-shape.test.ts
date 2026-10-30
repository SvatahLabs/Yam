/**
 * The X11 helper's reading of a window's input shape (W4-35; design §11.3,
 * §11.4), without an X server.
 *
 * Its `input_shape`, `input_parts` and `clip` run here in python3, as they are
 * in the program, under a stand-in for libXext's `XShapeGetRectangles` that
 * answers as the server does: a window with no input shape set has its whole
 * box, border included; a click-through display has none. The row the table
 * makes carries `inputShape` only where the window takes input over less than
 * its box, so the frame's table looks through it there (`windowAt`); on Xvfb
 * it is the conformance case "click-through", with a compositor and without.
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
import ctypes, json, sys
c_int, byref = ctypes.c_int, ctypes.byref
class XRectangle(ctypes.Structure):
    _fields_ = [("x", ctypes.c_short), ("y", ctypes.c_short), ("width", ctypes.c_ushort), ("height", ctypes.c_ushort)]
ERRORS, INPUT, ASKED = [], {}, []
class X11(object):
    def XFree(self, p):
        return 0
class Xext(object):
    def XShapeGetRectangles(self, d, window, kind, count, ordering):
        ASKED.append(kind)
        rects = INPUT.get(window)
        if rects is None:
            ERRORS.append(3)  # BadWindow
            count._obj.value = 0
            return None
        count._obj.value = len(rects)
        if not rects:
            return None
        out = (XRectangle * len(rects))()
        for i, (x, y, w, h) in enumerate(rects):
            out[i].x, out[i].y, out[i].width, out[i].height = x, y, w, h
        return out
x11, xext, dpy, server_shape, have_shape = X11(), Xext(), None, True, True
`;

const python = findPython();

function run(body: string): unknown {
  const program = [PRELUDE, ...["def clip(", "def input_shape(", "def input_parts("].map(definition), body].join("\n");
  const ran = spawnSync(python!, ["-I", "-c", program], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  if (ran.status !== 0) throw new Error(ran.stderr);
  return JSON.parse(ran.stdout.trim().split("\n").at(-1)!);
}

describe.skipIf(python === undefined)("the X11 helper's input shapes (W4-35)", () => {
  it("reads SHAPE's input region, on the screen, and says where a window takes less input than its box", () => {
    const got = run(String.raw`
# A plain window at (100, 50), 200x100 with a border of 2: the server answers its box, border included.
INPUT.update({1: [(-2, -2, 204, 104)], 2: [], 3: [(0, 0, 50, 100)], 4: [(-2, -2, 104, 104), (102, -2, 100, 104)]})
box = {"x": 98, "y": 48, "width": 204, "height": 104}
rows = [input_parts(input_shape(w, 100, 50), box) for w in (1, 2, 3, 4, 5)]
print(json.dumps({"rows": rows, "asked": sorted(set(ASKED))}))`);
    expect(got).toEqual({
      rows: [
        null, // it takes input everywhere: no inputShape, as before
        [], // a click-through display: none at all
        [{ x: 100, y: 50, width: 50, height: 100 }], // a part, clipped to the box
        null, // two parts that make the whole box
        null, // the server could not say (BadWindow): never looked through
      ],
      asked: [2], // ShapeInput, never the bounding shape
    });
  });

  it("looks through nothing where the server has no SHAPE, or the helper cannot read it", () => {
    const got = run(String.raw`
INPUT.update({2: []})
box = {"x": 0, "y": 0, "width": 10, "height": 10}
have_shape = False
unread = input_parts(input_shape(2, 0, 0), box)
have_shape, server_shape = True, False
noServer = input_parts(input_shape(2, 0, 0), box)
print(json.dumps({"unread": unread, "noServer": noServer, "asked": ASKED}))`);
    expect(got).toEqual({ unread: null, noServer: null, asked: [] });
  });

  it("puts inputShape on the row it makes for a window on the screen, and asks for it in the table's batches", () => {
    const rowOf = definition("def row_of(");
    expect(rowOf).toMatch(/row\["inputShape"\] = inputs/);
    expect(definition("def table(")).toMatch(/asked\.ask_input_shapes\(/);
  });
});
