/**
 * A stop mid-typing says how much of the text went, and is answered at once
 * (YB-34; the owner's UAT 2 re-run, rows 4 and 5).
 *
 * The agent was typing 451 characters when the person pressed the stop keys.
 * The macOS helper read the stop file between two characters, 51 in, and
 * refused the rest, ACCESS_STOPPED — without `typed`, which a person's hand
 * (CONTROL_BUSY) and a held key carry; the X11 helper the same. Then the
 * surface let the screen settle and took the screenshot the computer tools
 * ask for: 100 ms to a second, and the capture, while the broker waited
 * 250 ms for the call's own answer, so the agent and the audit were told
 * "whether it took effect is unknown".
 *
 * The helpers' programs run here under stand-ins: the macOS one under a
 * stand-in for the bridge, the X11 one's `type_text` in python3 under
 * stand-ins for Xlib and XTEST. The surface runs on the fake driver. Nothing
 * reaches this computer's display. Shown failing on the old helpers and
 * surface: no `typed` on the stop or the cancellation, and a screenshot
 * settled and taken after the stop and after the call ended.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";
import { findPython } from "../src/drivers/x11.js";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

type Ended = { typed?: number; refused?: string; extra?: Record<string, unknown> };

/** The macOS helper's `typeText` under a stand-in bridge: after `after` characters the stop file is there, or the broker's cancel came. */
function macTyping(after: number, how: "stop" | "cancel"): (text: string) => Ended {
  const inert: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => 0 : key === "isNil" ? () => true : inert),
    apply: () => inert,
    construct: () => inert as object,
  });
  const bridge = new Proxy({}, { get: () => inert });
  const objc = { import() {}, bindFunction() {}, registerSubclass() {}, deepUnwrap: () => [], unwrap: () => undefined, castRefToObject: () => inert };
  const make = new Function(
    "$",
    "ObjC",
    "Ref",
    "__after",
    "__how",
    `${MACOS_HELPER}
var __t = 1000, __sent = 0;
say = function () {};
now = function () { return __t; };
sleepMs = function (ms) { if (ms > 0) __t += ms / 1000; };
pump = function () {};
stoppedByFile = function () { return __how === 'stop' && __sent >= __after; };
heldByOthers = function () { return false; };
checkKeys = function () { return 1; };
postText = function () { __sent++; if (__how === 'cancel' && __sent === __after) CONTROL.cancel = true; };
return function (text) {
  try { return { typed: typeText(text, {}, 0) }; }
  catch (e) { return { refused: e.code, extra: e.extra }; }
  finally { CONTROL.cancel = false; }
};`,
  ) as (bridge: unknown, objc: unknown, ref: () => unknown[], after: number, how: string) => (text: string) => Ended;
  return make(bridge, objc, () => [], after, how);
}

describe("a stop mid-typing on macOS says how many characters went (YB-34)", () => {
  it("answers the stop file read between characters with how many were typed", () => {
    expect(macTyping(51, "stop")("x".repeat(451))).toEqual({ refused: "ACCESS_STOPPED", extra: { typed: 51 } });
  });

  it("answers the broker's cancel the same way", () => {
    expect(macTyping(51, "cancel")("x".repeat(451))).toEqual({ refused: "CANCELLED", extra: { typed: 51 } });
  });
});

/** One top-level definition of the X11 helper, as it is in the program: from its first line to the next top-level one. */
function definition(head: string): string {
  const from = X11_HELPER.indexOf(`\n${head}`);
  if (from < 0) throw new Error(`the helper has no ${head}`);
  const rest = X11_HELPER.slice(from + 1);
  const end = /\n(?=[A-Za-z_#@])/.exec(rest.slice(1));
  return end === null ? rest : rest.slice(0, end.index + 1);
}

/** The X11 helper's `type_text` under stand-ins: the stop is read at the checkpoint before character `after`. */
function x11Typing(after: number): Ended & { sent: number } {
  const python = findPython();
  if (python === undefined) throw new Error("python3 is needed for the X11 helper's case");
  const program = String.raw`
import json
class Refused(Exception):
    def __init__(self, code, reason, **extra):
        Exception.__init__(self, reason)
        self.code, self.reason, self.extra = code, reason, extra
${definition("class Abandon")}
SENT, CHECKS = [0], [0]
def checkpoint():
    if CHECKS[0] == ${String(after)}:
        raise Abandon("ACCESS_STOPPED", "Agents were stopped by a person. Nothing more was sent.")
    CHECKS[0] += 1
def char_keysym(c):
    return ord(c)
def keymap():
    return ({ord("x"): (53, 0)}, [200], 4)
def pointer_now():
    return (0, 0, 0)
PRESSED_KEYS, MODS, HELD_MASK, REMAPPED = [], {}, 0xFF, {}
dpy, SHIFT_L = None, 0xFFE1
class x11:
    @staticmethod
    def XKeysymToKeycode(display, sym):
        return 50
class Grabbed:
    def __enter__(self):
        return self
    def __exit__(self, *rest):
        return False
def check_keys(guard, typed=None, at=None, carrying=None):
    pass
def check_claimed_keys(codes, at=None, carrying=None, typed=None):
    pass
def fake_key(kc, down):
    if down and kc == 53:
        SENT[0] += 1
def pause(ms):
    pass
${definition("def type_text")}
try:
    print(json.dumps({"typed": type_text(1, "x" * 451, {}, 0), "sent": SENT[0]}))
except Abandon as gone:
    print(json.dumps({"refused": gone.code, "extra": getattr(gone, "extra", {}), "sent": SENT[0]}))
`;
  const out = spawnSync(python, ["-c", program], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(out.stderr);
  return JSON.parse(out.stdout) as Ended & { sent: number };
}

// The X11 helper is a Linux program, run here by a python3 at a POSIX path: there is none on Windows.
describe.skipIf(process.platform === "win32")("a stop mid-typing on X11 says how many characters went (YB-34)", () => {
  it("answers the stop read between characters with how many were typed", () => {
    expect(x11Typing(51)).toEqual({ refused: "ACCESS_STOPPED", extra: { typed: 51 }, sent: 51 });
  });
});

const EDITOR = { pid: 10, start: "t10", executable: "/usr/bin/gedit", name: "gedit" };
const onlyEditor: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: { names: ["gedit"] }, keyboard: { names: ["gedit"] }, excluded: {} };
const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});

/** The fake driver, with the stop pressed once `after` characters are typed, and its captures counted. */
class StoppedTyping extends FakeDriver {
  pressed = 0;
  captures = 0;
  constructor(
    screen: FakeScreen,
    private readonly after: number,
    private readonly captureMs = 0,
  ) {
    super(screen);
  }
  protected override press(keysym: string, char?: string): void {
    super.press(keysym, char);
    this.pressed += 1;
    if (this.pressed === this.after) this.screen.stopped = true;
  }
  override async capture(monitor?: string): ReturnType<FakeDriver["capture"]> {
    this.captures += 1;
    if (this.captureMs > 0) await new Promise((done) => setTimeout(done, this.captureMs));
    return await super.capture(monitor);
  }
}

async function surfaceOn(driver: FakeDriver): Promise<{ surface: ReturnType<typeof createDisplaySurface>; state: string; frame: string }> {
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-display-"));
  dirs.push(state);
  await surface.openDisplay({ id: "primary", stateDir: state });
  const first = await surface.screenshotFrame(join(state, "one.png"), {}, { guard: onlyEditor });
  return { surface, state, frame: first.id };
}

function editorScreen(): FakeScreen {
  const screen = new FakeScreen();
  screen.focus = screen.open({ owner: EDITOR, bounds: { x: 0, y: 0, width: 1280, height: 800 }, colour: [10, 200, 10], title: "Notes — gedit" });
  return screen;
}

describe("a batch a stop cut short is answered at once, without the screenshot after it (YB-34)", () => {
  it("answers how much of the text went, and takes no screenshot after the stop", async () => {
    const driver = new StoppedTyping(editorScreen(), 51);
    const { surface, state, frame } = await surfaceOn(driver);
    driver.captures = 0;
    const ran = await surface.input({ frame, events: [{ type: "type", text: "x".repeat(451) }], screenshot: true }, { guard: onlyEditor, screenshotPath: join(state, "two.png") });
    expect(ran.outcomes).toMatchObject([{ status: "refused", code: "ACCESS_STOPPED", typed: 51 }]);
    expect(ran.frame).toBeUndefined();
    expect(driver.captures, "captures after the stop").toBe(0);
  });

  it("answers at once when the call ends while the screen settles, without the frame", async () => {
    const driver = new StoppedTyping(editorScreen(), Number.POSITIVE_INFINITY, 300);
    const { surface, state, frame } = await surfaceOn(driver);
    const ended = new AbortController();
    const began = Date.now();
    setTimeout(() => ended.abort(), 100);
    const ran = await surface.input({ frame, events: [{ type: "type", text: "abc" }], screenshot: true }, { guard: onlyEditor, screenshotPath: join(state, "two.png"), signal: ended.signal });
    const tookMs = Date.now() - began;
    expect(ran.outcomes).toMatchObject([{ status: "succeeded", typed: 3 }]);
    expect(ran.frame).toBeUndefined();
    // Not the settle's two looks and the capture, 300 ms each.
    expect(tookMs).toBeLessThan(450);
  });
});
