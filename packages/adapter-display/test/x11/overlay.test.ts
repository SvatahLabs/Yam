/**
 * Yam's mark on the screen, absent from an agent's screenshots on X11
 * (PA-19, design §16.2; CA-D05).
 *
 * An X server keeps no window out of a capture, so where a compositor runs
 * the helper hides the mark for the length of each screenshot, and without
 * one the app shows none and the driver says why. Here, on Xvfb with
 * xcompmgr started by this file, a stand-in for the mark — a click-through,
 * override-redirect window of depth 32, as Electron makes the app's
 * transparent one (mutter shadows an opaque window, and the mark has no
 * shadow), titled as the app titles it, from a process whose
 * executable is named `Yam` (a copy of the system's python3, so `/proc/<pid>/exe`
 * names it as the packaged app's would be) — over an in-scope application's
 * window: absent from the frame's pixels, which show the application under
 * it, and back on the screen after. The same window from a plain python3 is
 * listed and masked as any other. Without the compositor, the driver says the
 * mark is unavailable, in words, and the stand-in is listed and masked.
 *
 * It needs xcompmgr in the image (Debian and Ubuntu: xcompmgr), and starts
 * and stops it on the suite's display, so it runs alone there, as every file
 * of this suite does. On a desktop whose window manager composites (mutter
 * owns `_NET_WM_CM_S0`), it uses that compositor and starts none; the half
 * without a compositor cannot be shown there, and the case says so (W5-80).
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { copyFileSync, chmodSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { takeFrame } from "../../src/capture.js";
import { findPython } from "../../src/drivers/x11.js";
import { countColour } from "../../src/mask.js";
import { decodePng } from "../../src/png.js";
import type { GuardSet } from "../../src/scope.js";
import type { Box } from "../../src/types.js";
import { x11Bench, x11Here, xEnv } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";
const compositor = spawnSync("sh", ["-c", "command -v xcompmgr"], { encoding: "utf8" }).stdout.trim();
/** Whether a compositor already owns the display's `_NET_WM_CM_S0`: a desktop's window manager, such as mutter (W5-80). */
function composited(on: string): boolean {
  const python = findPython();
  if (python === undefined) return false;
  const asked = spawnSync(python, ["-I", "-c", COMPOSITED], { encoding: "utf8", env: { ...process.env, DISPLAY: on }, timeout: 10_000 });
  return asked.stdout.trim() === "yes";
}
const COMPOSITED = [
  "import ctypes, ctypes.util, os",
  "x = ctypes.cdll.LoadLibrary(ctypes.util.find_library('X11'))",
  "x.XOpenDisplay.restype = ctypes.c_void_p; x.XInternAtom.restype = ctypes.c_ulong; x.XGetSelectionOwner.restype = ctypes.c_ulong",
  "x.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]; x.XGetSelectionOwner.argtypes = [ctypes.c_void_p, ctypes.c_ulong]",
  "d = x.XOpenDisplay(os.environ['DISPLAY'].encode())",
  "print('yes' if d and x.XGetSelectionOwner(d, x.XInternAtom(d, b'_NET_WM_CM_S0', 0)) else 'no')",
].join("\n");
const desktop = here.ready && composited(display);
const ready = here.ready && (compositor !== "" || desktop);
const why = !here.ready ? (here.why ?? "") : "xcompmgr is not installed (Debian and Ubuntu: xcompmgr) and no compositor runs on the display, so no compositor can run here";

const rgb = (hex: number): [number, number, number] => [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
const IN = 0x2e8b57;
const MARK = 0xd9480f;
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** The stand-in mark: a window as the app's mark is to the helper, and what the root shows at its centre, on asking. */
const MARK_PROGRAM = String.raw`
import ctypes, json, os, sys
x = ctypes.CDLL("libX11.so.6")
xext = ctypes.CDLL("libXext.so.6")
c_ulong, c_int, c_uint, c_void_p = ctypes.c_ulong, ctypes.c_int, ctypes.c_uint, ctypes.c_void_p
class Attrs(ctypes.Structure):
    _fields_ = [("background_pixmap", c_ulong), ("background_pixel", c_ulong), ("border_pixmap", c_ulong), ("border_pixel", c_ulong),
                ("bit_gravity", c_int), ("win_gravity", c_int), ("backing_store", c_int), ("backing_planes", c_ulong),
                ("backing_pixel", c_ulong), ("save_under", c_int), ("event_mask", ctypes.c_long), ("do_not_propagate_mask", ctypes.c_long),
                ("override_redirect", c_int), ("colormap", c_ulong), ("cursor", c_ulong)]
class Visual(ctypes.Structure):
    _fields_ = [("visual", c_void_p), ("visualid", c_ulong), ("screen", c_int), ("depth", c_int), ("klass", c_int),
                ("red_mask", c_ulong), ("green_mask", c_ulong), ("blue_mask", c_ulong), ("colormap_size", c_int), ("bits_per_rgb", c_int)]
class Image(ctypes.Structure):
    _fields_ = [("width", c_int), ("height", c_int), ("xoffset", c_int), ("format", c_int), ("data", c_void_p)]
x.XOpenDisplay.restype = c_void_p
x.XDefaultRootWindow.restype, x.XDefaultRootWindow.argtypes = c_ulong, [c_void_p]
x.XCreateWindow.restype = c_ulong
x.XCreateWindow.argtypes = [c_void_p, c_ulong, c_int, c_int, c_uint, c_uint, c_uint, c_int, c_uint, c_void_p, c_ulong, ctypes.POINTER(Attrs)]
x.XMatchVisualInfo.argtypes = [c_void_p, c_int, c_int, c_int, ctypes.POINTER(Visual)]
x.XCreateColormap.restype, x.XCreateColormap.argtypes = c_ulong, [c_void_p, c_ulong, c_void_p, c_int]
x.XStoreName.argtypes = [c_void_p, c_ulong, ctypes.c_char_p]
x.XMapRaised.argtypes = [c_void_p, c_ulong]
x.XSync.argtypes = [c_void_p, c_int]
x.XGetImage.restype = ctypes.POINTER(Image)
x.XGetImage.argtypes = [c_void_p, c_ulong, c_int, c_int, c_uint, c_uint, c_ulong, c_int]
x.XFree.argtypes = [c_void_p]
xext.XShapeCombineRectangles.argtypes = [c_void_p, c_ulong, c_int, c_int, c_int, c_void_p, c_int, c_int, c_int]
box, colour = json.loads(sys.argv[1]), int(sys.argv[2])
d = x.XOpenDisplay(None)
root = x.XDefaultRootWindow(d)
# Of depth 32, as Electron makes the app's transparent mark: a compositor that shadows opaque windows (mutter) shadows
# none of these, and a shadow the stand-in has and the mark has not is no part of the mark. Plain depth on a server
# with no 32-bit visual.
argb = Visual()
if x.XMatchVisualInfo(d, 0, 32, 4, ctypes.byref(argb)):  # TrueColor
    attrs = Attrs(background_pixel=0xFF000000 | colour, border_pixel=0, override_redirect=1, colormap=x.XCreateColormap(d, root, argb.visual, 0))
    w = x.XCreateWindow(d, root, box[0], box[1], box[2], box[3], 0, 32, 1, argb.visual, (1 << 1) | (1 << 3) | (1 << 9) | (1 << 13), ctypes.byref(attrs))  # CWBackPixel, CWBorderPixel, CWOverrideRedirect, CWColormap
else:
    attrs = Attrs(background_pixel=colour, override_redirect=1)
    w = x.XCreateWindow(d, root, box[0], box[1], box[2], box[3], 0, 0, 1, None, (1 << 1) | (1 << 9), ctypes.byref(attrs))  # CWBackPixel, CWOverrideRedirect
x.XStoreName(d, w, b"Yam mark")
xext.XShapeCombineRectangles(d, w, 2, 0, 0, None, 0, 0, 0)  # ShapeInput, set to nothing: click-through
x.XMapRaised(d, w)
x.XSync(d, 0)
print(json.dumps({"id": "0x%x" % w, "pid": os.getpid(), "exe": os.readlink("/proc/self/exe")}), flush=True)
for line in sys.stdin:
    if line.strip() == "seen":
        image = x.XGetImage(d, root, box[0] + box[2] // 2, box[1] + box[3] // 2, 1, 1, 0xFFFFFFFF, 2)
        pixel = ctypes.cast(image.contents.data, ctypes.POINTER(ctypes.c_uint32))[0] & 0xFFFFFF
        x.XFree(image.contents.data)
        x.XFree(image)
        print(json.dumps({"seen": pixel}), flush=True)
`;

/** A stand-in mark from `python`, over `box`. */
async function standIn(python: string, box: Box): Promise<{ id: string; exe: string; seen(): Promise<number>; close(): void }> {
  const child: ChildProcessWithoutNullStreams = spawn(python, ["-I", "-c", MARK_PROGRAM, JSON.stringify([box.x, box.y, box.width, box.height]), String(MARK)], { env: xEnv(display), stdio: ["pipe", "pipe", "pipe"] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += String(chunk)));
  const first = await lines.next();
  if (first.done === true) throw new Error(`the stand-in mark did not start: ${errors}`);
  const hello = JSON.parse(String(first.value)) as { id: string; exe: string };
  return {
    ...hello,
    async seen() {
      child.stdin.write("seen\n");
      return (JSON.parse(String((await lines.next()).value)) as { seen: number }).seen;
    },
    close() {
      child.kill();
    },
  };
}

describe.skipIf(!ready)(`Yam's mark is absent from screenshots on X11 (CA-D05)${ready ? "" : ` — skipped: ${why}`}`, () => {
  it("hides the mark for each screenshot where a compositor runs, lists a look-alike, and says unavailable without one", async () => {
    const bench = await x11Bench({ display });
    const folder = mkdtempSync(join(tmpdir(), "yam-x11-mark-"));
    // The app's executable as /proc names it: a copy of python3 called Yam, never a link, which /proc resolves.
    const yam = join(folder, "Yam");
    copyFileSync(realpathSync(findPython()!), yam);
    chmodSync(yam, 0o755);
    let xcompmgr: ReturnType<typeof spawn> | undefined;
    const marks: Array<{ close(): void }> = [];
    try {
      const app = { pids: [bench.apps.in.pid] };
      const guard: GuardSet = { view: app, pointer: app, keyboard: app, excluded: {} };
      await bench.open("in", { x: 100, y: 100, width: 800, height: 500 }, { colour: IN });
      const shoot = async (): Promise<{ inApp: number; mark: number }> => {
        const image = decodePng((await takeFrame(bench.driver, {}, guard)).png);
        return { inApp: countColour(image, rgb(IN)), mark: countColour(image, rgb(MARK)) };
      };
      const ids = async (): Promise<string[]> => (await bench.x11.windows()).map((one) => one.id);

      // ── A compositor: the mark's window is left out of the table and hidden from the frame ──
      if (!desktop) xcompmgr = spawn(compositor, ["-n"], { env: xEnv(display), stdio: "ignore" });
      let how = await bench.x11.markHow();
      for (let waited = 0; !how.shown && waited < 3000; waited += 100) {
        await sleep(100);
        how = await bench.x11.markHow();
      }
      expect(how).toEqual({ shown: true });
      await bench.settle();
      const before = await shoot();
      expect(before.inApp).toBeGreaterThan(0);

      const mark = await standIn(yam, { x: 300, y: 200, width: 300, height: 200 });
      marks.push(mark);
      expect(mark.exe).toBe(yam);
      await bench.settle();
      await sleep(200);
      expect(await mark.seen(), "the compositor shows the stand-in mark before the screenshot").toBe(MARK);
      expect(await ids()).not.toContain(mark.id);
      const hidden = await shoot();
      expect(hidden, "none of the mark's pixels, and the application under it whole").toEqual({ inApp: before.inApp, mark: 0 });
      let back = await mark.seen();
      for (let waited = 0; back !== MARK && waited < 1000; waited += 50) {
        await sleep(50);
        back = await mark.seen();
      }
      expect(back, "the mark is on the screen again after the screenshot").toBe(MARK);

      // A look at whether the screen is still (design §12.5) shows no one its pixels, so it leaves the mark up: no blink.
      const looked = await bench.x11.look("primary");
      expect(await mark.seen(), "the mark is on the screen right after a look").toBe(MARK);
      expect((await bench.x11.look("primary")).sameAs(looked)).toBe(true);

      // The same window from a plain python3: listed, and masked as another program's.
      const lookAlike = await standIn(findPython()!, { x: 620, y: 200, width: 200, height: 200 });
      marks.push(lookAlike);
      await bench.settle();
      await sleep(200);
      expect(await ids()).toContain(lookAlike.id);
      const masked = await shoot();
      expect(masked.mark).toBe(0);
      expect(masked.inApp).toBeLessThan(before.inApp);
      lookAlike.close();
      marks.pop();

      // ── No compositor: the driver says the mark is unavailable, and the stand-in is listed and masked ──
      // A desktop's own compositor is its window manager's, and is not stopped here: that half is shown on Xvfb (W5-80).
      if (xcompmgr === undefined) return;
      xcompmgr.kill();
      await new Promise((done) => xcompmgr!.once("exit", done));
      xcompmgr = undefined;
      how = await bench.x11.markHow();
      for (let waited = 0; how.shown && waited < 3000; waited += 100) {
        await sleep(100);
        how = await bench.x11.markHow();
      }
      expect(how).toEqual({ shown: false, why: expect.stringMatching(/^This X server has no compositing manager, so Yam cannot keep a mark on the screen out of an agent's screenshots/) });
      await bench.settle();
      expect(await ids()).toContain(mark.id);
      const plain = await shoot();
      expect(plain.mark).toBe(0);
      expect(plain.inApp).toBe(before.inApp - 300 * 200);
    } finally {
      for (const one of marks) one.close();
      xcompmgr?.kill();
      rmSync(folder, { recursive: true, force: true });
      await bench.dispose();
    }
  }, 60_000);
});
