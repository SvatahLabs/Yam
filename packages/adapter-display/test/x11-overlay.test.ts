/**
 * Yam's mark on the screen on X11 (PA-19, design §16.2; CA-D05), without an
 * X server.
 *
 * The helper's own section for it — from "Yam's mark" to its end — runs here
 * in python3 under a stand-in for libX11 and libXext: whether a compositor
 * runs, which window is a mark and which only looks like one, that the table
 * leaves a mark out only where a compositor runs, and when the screen's pixels
 * still show it. Then the driver, against a fake helper, passes on what the
 * helper says. That a mark is absent from a screenshot's pixels is the live
 * suite's (test/x11/overlay.test.ts).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findPython, X11Driver } from "../src/drivers/x11.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";

const START = "# ── Yam's mark (PA-19; CA-D05)";
const END = "# ── end of Yam's mark";

/** The helper's section for the mark, as it is in the program. */
function section(): string {
  const from = X11_HELPER.indexOf(START);
  const to = X11_HELPER.indexOf(END);
  if (from < 0 || to < from) throw new Error("the helper has no section for Yam's mark");
  return X11_HELPER.slice(from, to);
}

/** What the section needs from the rest of the helper: ctypes names, and libX11 and libXext as stand-ins a scenario sets. */
const PRELUDE = String.raw`
import ctypes, json, os, re, sys, time
c_ulong, c_int, c_uint, c_void_p, POINTER, byref = ctypes.c_ulong, ctypes.c_int, ctypes.c_uint, ctypes.c_void_p, ctypes.POINTER, ctypes.byref
class XRectangle(ctypes.Structure):
    _fields_ = [("x", ctypes.c_short), ("y", ctypes.c_short), ("width", ctypes.c_ushort), ("height", ctypes.c_ushort)]
ERRORS = []
OWNERS, TITLES, INPUT, ASKED = {}, {}, {}, []
class X11(object):
    def XDefaultScreen(self, d):
        return 1
    def XGetSelectionOwner(self, d, name):
        return OWNERS.get(name, 0)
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
        for i, (w, h) in enumerate(rects):
            out[i].width, out[i].height = w, h
        return out
def proto(f, res, *args):
    return f
x11, xext, dpy, root, have_shape = X11(), Xext(), None, 0, True
A_OPACITY = "_NET_WM_WINDOW_OPACITY"
def atom(name):
    return name
def title(window):
    return TITLES.get(window)
`;

const python = findPython();
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** Runs the section, then the scenario, which prints one JSON line. */
function scenario(body: string): Record<string, unknown> {
  const run = spawnSync(python!, ["-I", "-c", `${PRELUDE}\n${section()}\n${body}`], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1)!) as Record<string, unknown>;
}

const YAM = { pid: 4242, executable: "/usr/lib/yam/Yam" };
const row = (id: string, owner: object | null, visible = true): object => ({ id, visible, ...(owner === null ? {} : { owner }) });

describe.skipIf(python === undefined)("the X11 helper's section for Yam's mark", () => {
  it("knows a compositor by an owner of _NET_WM_CM_S<screen>, on the display's own screen", () => {
    const got = scenario(String.raw`
before = compositing()
OWNERS["_NET_WM_CM_S0"] = 7
other = compositing()
OWNERS["_NET_WM_CM_S1"] = 9
print(json.dumps({"none": before, "otherScreen": other, "own": compositing(), "how": mark_how()}))`);
    expect(got).toMatchObject({ none: false, otherScreen: false, own: true, how: { ok: true, shown: true } });
  });

  it("says, in words, why there is no mark where no compositor runs", () => {
    const got = scenario(`print(json.dumps(mark_how()))`);
    expect(got).toEqual({ ok: true, shown: false, why: expect.stringMatching(/^This X server has no compositing manager, so Yam cannot keep a mark .+ screenshots/) });
  });

  it("takes the mark's owner only as an executable named as the Yam app is, by the file it runs", () => {
    const got = scenario(String.raw`
names = ["/usr/lib/yam/Yam", "/opt/Yam Test/Yam Test", "/tmp/out/yam-test", "/usr/bin/python3", "/usr/lib/yam/Yammer", "/usr/lib/yam/Yam (deleted)"]
print(json.dumps({"named": [mark_owner({"pid": 1, "executable": one}) for one in names], "none": mark_owner(None), "unread": mark_owner({"pid": 1})}))`);
    expect(got).toEqual({ named: [true, true, true, false, false, false], none: false, unread: false });
  });

  it("takes a window as taking no input only by its input shape: empty, or Electron's one pixel", () => {
    const got = scenario(String.raw`
INPUT.update({1: [], 2: [(1, 1)], 3: [(1280, 800)], 4: [(1, 1), (1, 1)]})
read = [takes_no_input(w) for w in (1, 2, 3, 4, 5)]
asked = sorted(set(ASKED))
have_shape = False
print(json.dumps({"read": read, "asked": asked, "noShape": takes_no_input(1)}))`);
    // 5 is a window the server cannot read the shape of; without SHAPE, nothing takes no input.
    expect(got).toEqual({ read: [true, true, false, false, false], asked: [2], noShape: false });
  });

  it("leaves a mark out of the table only where a compositor runs, and only one that passes all three", () => {
    const got = scenario(String.raw`
INPUT.update({0x10: [], 0x20: [], 0x30: [], 0x40: [(800, 600)], 0x50: []})
TITLES.update({0x10: "Yam mark", 0x20: "Yam mark", 0x30: "Yam", 0x40: "Yam mark", 0x50: "Yam mark"})
rows = [${JSON.stringify(row("0x10", YAM))}, ${JSON.stringify(row("0x20", { pid: 7, executable: "/usr/bin/python3" }))},
        ${JSON.stringify(row("0x30", YAM))}, ${JSON.stringify(row("0x40", YAM))}, ${JSON.stringify(row("0x50", YAM, false))},
        ${JSON.stringify(row("0x60", null))}]
without = [one["id"] for one in leave_out_marks(rows)]
marks_without = [one["id"] for one in MARKS]
OWNERS["_NET_WM_CM_S1"] = 9
kept = [one["id"] for one in leave_out_marks(rows)]
print(json.dumps({"noCompositor": without, "noCompositorMarks": marks_without, "kept": kept, "marks": [one["id"] for one in MARKS]}))`.replace(/\btrue\b/g, "True").replace(/\bfalse\b/g, "False"));
    expect(got).toEqual({
      noCompositor: ["0x10", "0x20", "0x30", "0x40", "0x50", "0x60"],
      noCompositorMarks: [],
      // Another program's, untitled, taking input, unmapped, unattributed: each listed, and masked, as any other.
      kept: ["0x20", "0x30", "0x40", "0x50", "0x60"],
      marks: ["0x10"],
    });
  });

  it("hides a mark on its top-level, its frame where it has one, and puts it back by removing the property", () => {
    const got = scenario(String.raw`
DONE = []
x11.XChangeProperty = lambda d, w, name, kind, fmt, mode, data, n: DONE.append(["set", w, name, kind, fmt, mode, ctypes.cast(data, POINTER(c_ulong))[0], n])
x11.XDeleteProperty = lambda d, w, name: DONE.append(["delete", w, name])
x11.XSync = lambda d, discard: DONE.append(["sync"])
marks = [{"id": "0x10"}, {"id": "0x20", "frameId": "0x21"}]
set_hidden(marks, True)
set_hidden(marks, False)
print(json.dumps(DONE))`);
    expect(got).toEqual([
      ["set", 0x10, "_NET_WM_WINDOW_OPACITY", 6, 32, 0, 0, 1],
      ["set", 0x21, "_NET_WM_WINDOW_OPACITY", 6, 32, 0, 0, 1],
      ["sync"],
      ["delete", 0x10, "_NET_WM_WINDOW_OPACITY"],
      ["delete", 0x21, "_NET_WM_WINDOW_OPACITY"],
      ["sync"],
    ]);
  });

  it("tells by the pixels whether the screen still shows the mark: its opaque pixels, either byte order", () => {
    const got = scenario(String.raw`
red, clear, grey, blue = bytes([0x0f, 0x48, 0xd9, 0xff]), bytes([0, 0, 0, 0]), bytes([0x80, 0x80, 0x80, 0x00]), bytes([0xff, 0, 0, 0x00])
own = red * 4 + clear * 4
shown = red * 4 + grey * 4
gone = blue * 4 + grey * 4
coincides = red + blue * 3 + grey * 4  # one pixel of what is under it is the mark's colour
msb_own = bytes([0xff, 0xd9, 0x48, 0x0f]) * 4
msb_seen = bytes([0x00, 0xd9, 0x48, 0x0f]) * 4
print(json.dumps({
    "shown": still_showing(own, shown, 0, True), "gone": still_showing(own, gone, 0, True), "coincides": still_showing(own, coincides, 0, True),
    "nothingOpaque": still_showing(clear * 8, gone, 0, True), "noAlpha": still_showing(grey * 8, gone, 0, False),
    "msb": still_showing(msb_own, msb_seen, 1, True),
}))`);
    expect(got).toEqual({ shown: true, gone: false, coincides: false, nothingOpaque: null, noAlpha: true, msb: true });
  });
});

describe("the X11 helper's capture keeps Yam's mark out of the frame", () => {
  const capture = X11_HELPER.slice(X11_HELPER.indexOf("def capture(request):"), X11_HELPER.indexOf("def hello():"));

  it("hides the marks before the grab and puts them back in a finally, on every path", () => {
    expect(capture).toMatch(/set_hidden\(marks, True\)\n {4}try:\n {8}return grab_frame\([^)]*\)\n {4}finally:\n {8}if marks:\n {12}set_hidden\(marks, False\)/);
  });

  it("refuses the frame, in words, when the mark is still there before the grab or in what the frame is taken from", () => {
    expect(capture).toContain('if marks and not wait_hidden(samples):\n        return {"ok": False, "error": "mark", "message": MARK_SHOWN}');
    expect(capture).toMatch(/with Grabbed\(\):\n(?: {8}.*\n)*? {8}clean = all\(row\["id"\] in hidden for row in MARKS\) and \(not marks or marks_hidden\(samples\)\)/);
    expect(capture).toContain('if not clean:\n            return {"ok": False, "error": "mark", "message": MARK_SHOWN}');
  });

  it("leaves the marks out of both ways of reading the table", () => {
    expect(X11_HELPER.match(/ {4}return leave_out_marks\(rows\)\n/g)).toHaveLength(2);
  });
});

/** A fake helper: answers markHow as its mode says. */
const FAKE = String.raw`
const mode = process.argv[4];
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
    if (request.op === "markHow") say(mode === "composited" ? { id: request.id, ok: true, shown: true } : { id: request.id, ok: true, shown: false, why: "No compositor here." });
    else say({ id: request.id, ok: true });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

function fakePython(): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-x11-overlay-"));
  dirs.push(dir);
  const file = join(dir, "python3");
  writeFileSync(file, `#!${process.execPath}\n${FAKE}`);
  chmodSync(file, 0o755);
  return file;
}

describe.skipIf(process.platform === "win32")("the X11 driver passes on whether the mark can be shown", () => {
  for (const [mode, expected] of [
    ["composited", { shown: true }],
    ["plain", { shown: false, why: "No compositor here." }],
  ] as const) {
    it(`answers ${mode === "composited" ? "shown where a compositor runs" : "not shown, with the helper's words, where none does"}`, async () => {
      const driver = new X11Driver({ display: ":99", python: [fakePython()], script: mode });
      try {
        expect(await driver.markHow()).toEqual(expected);
      } finally {
        await driver.close?.();
      }
    });
  }
});
