# Spike: XTEST input from a helper process, checked by an oracle in the page

Status: **thrown away, as spikes are.** Run 2026-10-04 in the assessment container to answer one question before the design committed to an approach: *can Yam inject pointer and keyboard input on Linux X11 with no native module, through a long-lived helper, and can an external oracle prove where it landed?* The answer shaped [design](../design.md) §13.2 and the [wave 3a](../tasks.md#wave-3a--computer-control-on-linux-x11-the-parts) tasks; the code below is evidence, not a starting point to copy.

## Environment

Ubuntu 24.04 container, Node 22.22.0, Python 3 with only the standard library, `Xvfb` from the image, `libX11.so.6` and `libXtst.so.6` present, no window manager, no `xdotool`, no `python-xlib`. Chromium 141 driven headed by Playwright 1.62.1 through a symlinked browser directory, because the image's Chromium revision (1194) is not the one Playwright 1.62.1 names (1234) — the [assessment](../assessment.md#setup) records the same workaround for the test suite.

## Method

1. Start `Xvfb :79 -screen 0 1280x800x24`.
2. Launch a **headed** Chromium on that display, positioned at the origin, scale factor 1, with a page that records `mousedown`, `mouseup`, `click`, `dblclick`, `contextmenu`, `wheel` and `keydown` with their screen coordinates and `isTrusted`.
3. Compute the page's origin on the screen from `window.screenX/Y` and the browser chrome's height.
4. Start the helper below as one long-lived process speaking JSON lines, and send it moves, presses, typing, a chord, a held modifier, a scroll and `release-all`.
5. Read the page's log back through Playwright — the oracle is the page, not the helper's own report — and capture the root window with ImageMagick's `import`.

## Result

```json
{
 "aim": { "x": 200, "y": 247 },
 "landed": { "x": 200, "y": 247, "on": "target" },
 "clicks": 4, "dblclick": true, "contextmenu": true,
 "wheel": [120, 240],
 "allTrusted": true,
 "typed": "Hello, Yam! 42 #ok", "typedExact": true, "keydowns": 25, "active": "field",
 "ctrlA": [0, 18],
 "releasedAll": { "ok": true, "held": 0 },
 "capture": "1280x800",
 "timings": [["move+left click", 12.1], ["double click", 11], ["right click (menu suppressed by page)", 5.2],
             ["type 18 chars", 140.2], ["ctrl+a chord", 11.4], ["wheel down x3", 31.1]]
}
```

Every claim the spike set out to test held:

- **Position.** The click aimed at screen point (200, 247) arrived at (200, 247) on the intended element. No scaling was involved (scale factor 1), so this proves the injection path, not CC-17.
- **Kinds.** Single, double (recognised by the browser as `dblclick`, not as two clicks), right, and wheel (X buttons 4 and 5) all arrived; every event was `isTrusted`.
- **Keyboard.** Eighteen characters including shifted punctuation typed exactly; `ctrl+a` selected all eighteen.
- **Release.** A held `Shift_L` was released by `release-all`, which reported nothing left held.
- **Cost.** 5–31 ms per pointer step and about 8 ms per typed character through one process — inside the 50 ms budget with room for the guard.
- **Capture.** `import -window root` returned 1280×800.

## What it found that the design had to absorb

**A menu is another window, and it takes the input.** The first run right-clicked before typing and every later event went nowhere: Chromium's native context menu opened as an override-redirect window and grabbed the pointer and keyboard, so the click on the text field and eighteen keystrokes were consumed by the menu. Nothing reported an error — the helper injected exactly what it was asked to. Two consequences, both now in the design:

- The guard (design §12.4) must attribute override-redirect and transient windows to the application that owns them (`WM_TRANSIENT_FOR`, or the X Resource extension's client id where `_NET_WM_PID` is absent), or a menu of a granted application would be refused and a menu of another would be let through.
- "Dispatched" is not "done" (`SF-11`). An input batch reports `verified: false`, and an agent is expected to capture after it, which is the computer-use convention anyway.

**The pointer's position is the page's business too.** The run that scrolled before typing missed the field, because the wheel moved the page under a point computed before the scroll. This is CC-08's staleness in miniature: a point is only meaningful in the frame it was read from.

## What it does not show

No window manager (so no EWMH client list, no focus policy beyond pointer-root), no scale other than 1, no second display, no Unicode beyond ASCII, no capture through `XGetImage` (the design's choice; `import` stood in), no guard, and no fault injection. Wave 3's driver conformance suite exists to cover exactly these.

## The helper

```python
"""Minimal XTest input driver over ctypes: no native module, no pip install.

Reads JSON lines on stdin, one command each, and answers one JSON line each:
  {"op":"move","x":..,"y":..}  {"op":"button","button":1,"down":true}
  {"op":"key","keysym":"Return","down":true}  {"op":"type","text":"..."}
  {"op":"pointer"}  {"op":"screen"}
It is long-lived, so an agent's batch costs one process, not one per event.
"""
import ctypes, ctypes.util, json, sys, time

x11 = ctypes.cdll.LoadLibrary(ctypes.util.find_library("X11"))
xtst = ctypes.cdll.LoadLibrary(ctypes.util.find_library("Xtst"))
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
x11.XDefaultRootWindow.restype = ctypes.c_ulong
x11.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XStringToKeysym.argtypes = [ctypes.c_char_p]
x11.XKeysymToKeycode.restype = ctypes.c_ubyte
x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x11.XFlush.argtypes = [ctypes.c_void_p]
x11.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
x11.XDisplayWidth.argtypes = [ctypes.c_void_p, ctypes.c_int]
x11.XDisplayHeight.argtypes = [ctypes.c_void_p, ctypes.c_int]
x11.XQueryPointer.argtypes = [ctypes.c_void_p, ctypes.c_ulong] + [ctypes.c_void_p] * 7
xtst.XTestQueryExtension.argtypes = [ctypes.c_void_p] + [ctypes.POINTER(ctypes.c_int)] * 4
xtst.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]

dpy = x11.XOpenDisplay(None)
if not dpy:
    print(json.dumps({"ok": False, "error": "no X display"})); sys.exit(1)
a, b, c, d = (ctypes.c_int() for _ in range(4))
if not xtst.XTestQueryExtension(dpy, ctypes.byref(a), ctypes.byref(b), ctypes.byref(c), ctypes.byref(d)):
    print(json.dumps({"ok": False, "error": "XTEST extension absent"})); sys.exit(1)
root = x11.XDefaultRootWindow(dpy)
held = set()  # keycodes and buttons this driver pressed, so a stop can release them

def keycode(name):
    sym = x11.XStringToKeysym(name.encode())
    if sym == 0:
        raise ValueError(f"unknown keysym {name}")
    code = x11.XKeysymToKeycode(dpy, sym)
    if code == 0:
        raise ValueError(f"keysym {name} has no keycode in this layout")
    return code

SHIFTED = set('~!@#$%^&*()_+{}|:"<>?ABCDEFGHIJKLMNOPQRSTUVWXYZ')
NAMES = {" ": "space", "\n": "Return", "\t": "Tab", "-": "minus", "=": "equal", ",": "comma", ".": "period",
         "/": "slash", ";": "semicolon", "'": "apostrophe", "[": "bracketleft", "]": "bracketright",
         "\\": "backslash", "`": "grave", "!": "exclam", "@": "at", "#": "numbersign", "$": "dollar",
         "%": "percent", "^": "asciicircum", "&": "ampersand", "*": "asterisk", "(": "parenleft",
         ")": "parenright", "_": "underscore", "+": "plus", "{": "braceleft", "}": "braceright",
         "|": "bar", ":": "colon", '"': "quotedbl", "<": "less", ">": "greater", "?": "question", "~": "asciitilde"}

def tap(code, shift=False):
    sh = keycode("Shift_L")
    if shift: xtst.XTestFakeKeyEvent(dpy, sh, 1, 0)
    xtst.XTestFakeKeyEvent(dpy, code, 1, 0)
    xtst.XTestFakeKeyEvent(dpy, code, 0, 0)
    if shift: xtst.XTestFakeKeyEvent(dpy, sh, 0, 0)

for line in sys.stdin:
    cmd = json.loads(line)
    op = cmd["op"]
    try:
        if op == "move":
            xtst.XTestFakeMotionEvent(dpy, -1, int(cmd["x"]), int(cmd["y"]), 0)
        elif op == "button":
            xtst.XTestFakeButtonEvent(dpy, int(cmd["button"]), 1 if cmd["down"] else 0, 0)
            (held.add if cmd["down"] else held.discard)(("b", int(cmd["button"])))
        elif op == "key":
            code = keycode(cmd["keysym"])
            xtst.XTestFakeKeyEvent(dpy, code, 1 if cmd["down"] else 0, 0)
            (held.add if cmd["down"] else held.discard)(("k", code))
        elif op == "type":
            for ch in cmd["text"]:
                name = NAMES.get(ch, ch)
                tap(keycode(name), shift=ch in SHIFTED)
                x11.XFlush(dpy); time.sleep(0.004)
        elif op == "release-all":
            for kind, code in list(held):
                if kind == "b": xtst.XTestFakeButtonEvent(dpy, code, 0, 0)
                else: xtst.XTestFakeKeyEvent(dpy, code, 0, 0)
            held.clear()
        elif op == "pointer":
            rr, cr = ctypes.c_ulong(), ctypes.c_ulong()
            rx, ry, wx, wy = (ctypes.c_int() for _ in range(4))
            m = ctypes.c_uint()
            x11.XQueryPointer(dpy, root, ctypes.byref(rr), ctypes.byref(cr), ctypes.byref(rx), ctypes.byref(ry),
                              ctypes.byref(wx), ctypes.byref(wy), ctypes.byref(m))
            print(json.dumps({"ok": True, "x": rx.value, "y": ry.value})); sys.stdout.flush(); continue
        elif op == "screen":
            print(json.dumps({"ok": True, "width": x11.XDisplayWidth(dpy, 0), "height": x11.XDisplayHeight(dpy, 0)}))
            sys.stdout.flush(); continue
        x11.XSync(dpy, 0)
        print(json.dumps({"ok": True, "held": len(held)}))
    except Exception as error:  # an answer for every command, never a dead pipe
        print(json.dumps({"ok": False, "error": str(error)}))
    sys.stdout.flush()
```

## The harness

Run from `packages/adapter-playwright`, so `playwright` resolves, with `PLAYWRIGHT_BROWSERS_PATH` pointing at a browser of the revision Playwright expects. `HELPER` is the path of the file above.

```js
import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
const HELPER = process.env.HELPER;
const DISPLAY = ":79";
const xvfb = spawn("Xvfb", [DISPLAY, "-screen", "0", "1280x800x24", "-nolisten", "tcp"], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const env = { ...process.env, DISPLAY };
const browser = await chromium.launch({ headless: false, env, args: ["--window-position=0,0", "--window-size=1280,800", "--force-device-scale-factor=1"] });
const page = await browser.newPage({ viewport: null });
await page.setContent(`<!doctype html><body style="margin:0;height:3000px">
<input id="field" style="position:absolute;left:400px;top:300px;width:300px;height:30px">
<div id="target" style="position:absolute;left:100px;top:100px;width:200px;height:120px;background:#3a6"></div>
<script>window.log=[];
for (const t of ["mousedown","mouseup","click","dblclick","contextmenu","wheel","keydown"]) addEventListener(t, e => log.push({t, x:e.screenX, y:e.screenY, b:e.button, k:e.key, dy:e.deltaY, isTrusted:e.isTrusted, id:e.target.id}), true);
addEventListener("contextmenu", e => e.preventDefault());
</script>`);
const origin = await page.evaluate(() => ({ x: window.screenX + (window.outerWidth - window.innerWidth), y: window.screenY + (window.outerHeight - window.innerHeight) }));
const driver = spawn("python3", [HELPER], { env });
const replies = []; createInterface({ input: driver.stdout }).on("line", (l) => replies.push(JSON.parse(l)));
driver.stderr.on("data", (d) => process.stderr.write(d));
const send = async (cmd) => { const n = replies.length; driver.stdin.write(JSON.stringify(cmd) + "\n"); while (replies.length === n) await new Promise((r) => setTimeout(r, 2)); return replies[n]; };
const click = async (b = 1) => { await send({ op: "button", button: b, down: true }); await send({ op: "button", button: b, down: false }); };
const timings = [];
const timed = async (label, fn) => { const t = performance.now(); await fn(); timings.push([label, +(performance.now() - t).toFixed(1)]); };
const box = await page.locator("#target").boundingBox();
const aim = { x: Math.round(origin.x + box.x + box.width / 2), y: Math.round(origin.y + box.y + box.height / 2) };
await timed("move+left click", async () => { await send({ op: "move", ...aim }); await click(1); });
await timed("double click", async () => { await click(1); await click(1); });
await timed("right click (menu suppressed by page)", () => click(3));

const fb = await page.locator("#field").boundingBox();
await send({ op: "move", x: Math.round(origin.x + fb.x + 10), y: Math.round(origin.y + fb.y + 10)  });
await click(1);
const text = "Hello, Yam! 42 #ok";
await timed(`type ${text.length} chars`, () => send({ op: "type", text }));
await timed("ctrl+a chord", async () => { await send({ op: "key", keysym: "Control_L", down: true }); await send({ op: "key", keysym: "a", down: true }); await send({ op: "key", keysym: "a", down: false }); await send({ op: "key", keysym: "Control_L", down: false }); });
await send({ op: "key", keysym: "Shift_L", down: true });
await timed("wheel down x3", async () => { for (let i = 0; i < 3; i++) await click(5); });
const heldReply = await send({ op: "pointer" });
const released = await send({ op: "release-all" });
await new Promise((r) => setTimeout(r, 300));
const log = await page.evaluate(() => window.log);
const value = await page.locator("#field").inputValue();
const selected = await page.evaluate(() => { const f = document.getElementById("field"); return [f.selectionStart, f.selectionEnd]; });
execFileSync("import", ["-display", DISPLAY, "-window", "root", "/tmp/root.png"]);
const ident = execFileSync("identify", ["-format", "%wx%h", "/tmp/root.png"]).toString().trim();
const down = log.find((e) => e.t === "mousedown");
console.log(JSON.stringify({ aim, landed: { x: down.x, y: down.y, on: down.id }, clicks: log.filter((e) => e.t === "click").length, dblclick: log.some((e) => e.t === "dblclick"), contextmenu: log.some((e) => e.t === "contextmenu"), wheel: log.filter((e) => e.t === "wheel").map((e) => e.dy), allTrusted: log.every((e) => e.isTrusted), typed: value, typedExact: value === text, keydowns: log.filter((e) => e.t === "keydown").length, active: await page.evaluate(() => document.activeElement?.id), ctrlA: selected, releasedAll: released, capture: ident, timings }, null, 1));
driver.stdin.end(); await browser.close(); xvfb.kill();
```
