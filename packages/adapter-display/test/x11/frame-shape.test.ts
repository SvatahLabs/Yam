/**
 * A shaped application window inside a frame that is not shaped (W5-416;
 * CC-09, design §11.4).
 *
 * A window manager that composites does not shape its frame to the window
 * inside it: mutter leaves its frame a plain rectangle and draws the
 * application's window clipped by that window's own bounding shape, so what
 * shows through a hole in it is what lies under the frame. The table took
 * the frame's rectangle for the window's shape, and the mask revealed the
 * window under the hole as the in-scope application's pixels.
 *
 * Where a window manager runs, the frame is its own (bench.open with a
 * hole); openbox shapes its frame, mutter does not. Where none runs (Xvfb),
 * the frame is a stand-in window manager's: a client that names itself in
 * _NET_SUPPORTING_WM_CHECK, as EWMH has a manager do, and makes a plain
 * window the application's goes inside, marked managed (WM_STATE). The
 * oracle is the table's own shape, read against the hole the application
 * made, not the frame a capture shows.
 */
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { findPython } from "../../src/drivers/x11.js";
import type { Box } from "../../src/types.js";
import { x11Bench, x11Here, xEnv } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";

const managed = here.ready && /window id/.test(spawnSync("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { encoding: "utf8", env: xEnv(display) }).stdout ?? "");

/** A stand-in window manager: it names itself on the root (EWMH) and makes one plain frame; gone when stdin closes. */
const MANAGER = String.raw`
import ctypes as C, json, sys
x = C.CDLL("libX11.so.6")
x.XOpenDisplay.restype = C.c_void_p; x.XOpenDisplay.argtypes = [C.c_char_p]
x.XDefaultRootWindow.restype = C.c_ulong; x.XDefaultRootWindow.argtypes = [C.c_void_p]
x.XCreateSimpleWindow.restype = C.c_ulong
x.XCreateSimpleWindow.argtypes = [C.c_void_p, C.c_ulong, C.c_int, C.c_int, C.c_uint, C.c_uint, C.c_uint, C.c_ulong, C.c_ulong]
x.XInternAtom.restype = C.c_ulong; x.XInternAtom.argtypes = [C.c_void_p, C.c_char_p, C.c_int]
x.XChangeProperty.argtypes = [C.c_void_p, C.c_ulong, C.c_ulong, C.c_ulong, C.c_int, C.c_int, C.c_void_p, C.c_int]
x.XDeleteProperty.argtypes = [C.c_void_p, C.c_ulong, C.c_ulong]
x.XMapWindow.argtypes = [C.c_void_p, C.c_ulong]; x.XSync.argtypes = [C.c_void_p, C.c_int]
box = json.loads(sys.argv[1])
d = x.XOpenDisplay(None); root = x.XDefaultRootWindow(d)
check = x.XCreateSimpleWindow(d, root, -10, -10, 1, 1, 0, 0, 0)
supporting, window = x.XInternAtom(d, b"_NET_SUPPORTING_WM_CHECK", 0), x.XInternAtom(d, b"WINDOW", 0)
named = (C.c_ulong * 1)(check)
for on in (check, root):
    x.XChangeProperty(d, on, supporting, window, 32, 0, C.cast(named, C.c_void_p), 1)
frame = x.XCreateSimpleWindow(d, root, box[0], box[1], box[2], box[3], 0, 0, 0x404040)
x.XMapWindow(d, frame); x.XSync(d, 0)
print(json.dumps({"frame": "0x%x" % frame}), flush=True)
sys.stdin.read()
x.XDeleteProperty(d, root, supporting); x.XSync(d, 0)
`;

async function standInManager(box: [number, number, number, number]): Promise<{ frame: string; end(): void }> {
  const child = spawn(findPython() ?? "python3", ["-I", "-c", MANAGER, JSON.stringify(box)], { env: xEnv(display), stdio: ["pipe", "pipe", "pipe"] });
  const first = await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next();
  if (first.done === true) throw new Error("the stand-in window manager did not start");
  return { frame: (JSON.parse(String(first.value)) as { frame: string }).frame, end: () => child.stdin.end() };
}

const inside = (box: Box, at: { x: number; y: number }): boolean => at.x >= box.x && at.x < box.x + box.width && at.y >= box.y && at.y < box.y + box.height;

describe.skipIf(!here.ready)(`a shaped window inside a frame on X11 (W5-416)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  it("leaves the hole in the application's own shape out of its row's shape, so the window under the frame claims it", async () => {
    const bench = await x11Bench({ display });
    const ask = (request: Record<string, unknown>) => (bench.driver as unknown as { ask(r: Record<string, unknown>): Promise<Record<string, unknown>> }).ask(request);
    let manager: { frame: string; end(): void } | undefined;
    try {
      const [inApp] = bench.clients;
      // The application's window, with a 100 px hole 80 px in and 70 px down.
      let client: { id: string; box: [number, number, number, number] };
      let frame: { id: string; box: [number, number, number, number] };
      if (managed) {
        const opened = await bench.open("in", { x: 620, y: 140, width: 260, height: 260 }, { hole: { x: 700, y: 210, width: 100, height: 100 } });
        client = { id: opened.id, box: [opened.box.x, opened.box.y, opened.box.width, opened.box.height] };
        await bench.settle();
        const row = ((await ask({ op: "windows" }))["windows"] as Array<{ id: string; frameId?: string; frameBounds?: Box }>).find((one) => one.id === client.id);
        if (row?.frameId === undefined || row.frameBounds === undefined) throw new Error(`the window manager here did not frame the window: ${JSON.stringify(row)}`);
        frame = { id: row.frameId, box: [row.frameBounds.x, row.frameBounds.y, row.frameBounds.width, row.frameBounds.height] };
      } else {
        manager = await standInManager([600, 100, 300, 320]);
        frame = { id: manager.frame, box: [600, 100, 300, 320] };
        client = await inApp!.ask<{ id: string; box: [number, number, number, number] }>({ op: "open", parent: frame.id, box: [20, 40, 260, 260], colour: 0x2e8b57, wmState: true, shapeHole: [80, 70, 100, 100] });
        await bench.settle();
      }
      for (const oneByOne of [false, true]) {
        const rows = (await ask({ op: "windows", oneByOne }))["windows"] as Array<{ id: string; frameId?: string; frameBounds?: Box; bounds: Box; shape?: Box[] }>;
        const row = rows.find((one) => one.id === client.id);
        expect(row?.frameId, JSON.stringify(row)).toBe(frame.id);
        const claimed = row!.shape ?? [row!.frameBounds ?? row!.bounds];
        const claims = (at: { x: number; y: number }): boolean => claimed.some((part) => inside(part, at));
        const [cx, cy] = client.box;
        expect(claims({ x: cx + 130, y: cy + 120 }), `the hole's centre, in ${JSON.stringify(claimed)}${oneByOne ? " (one by one)" : ""}`).toBe(false);
        expect(claims({ x: cx + 81, y: cy + 71 }), "the hole's corner").toBe(false);
        expect(claims({ x: cx + 10, y: cy + 10 }), "the application's own part").toBe(true);
        expect(claims({ x: cx + 79, y: cy + 120 }), "its own part beside the hole").toBe(true);
        expect(claims({ x: frame.box[0] + 5, y: frame.box[1] + 5 }), "the frame's own part").toBe(true);
      }
    } finally {
      manager?.end();
      await bench.dispose();
    }
  }, 60_000);
});
