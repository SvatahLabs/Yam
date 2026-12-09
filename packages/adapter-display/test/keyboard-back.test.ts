/**
 * The keyboard given back to the window an agent asked to type into (W5-1106;
 * the owner, 2026-11-04: "Give the keyboard back"), after the person answered
 * Yam in its own window, which took it.
 *
 * The fake driver's act, the surface's read-back within its stated time, the
 * plan that names the window with the keyboard where the driver can give it
 * back, and the X11 helper's message: `_NET_ACTIVE_WINDOW` from a tool acting
 * for a person with the server's time, or without a window manager the window
 * raised and given the input focus at that time. The helper's definitions run
 * here in python3, as they are in the program, under stand-ins for Xlib; no X
 * server, and nothing focused or raised on this computer.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";
import { findPython } from "../src/drivers/x11.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";

const GEDIT = { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit" };
const YAM = { pid: 901, start: "t901", executable: "/opt/Yam/yam", name: "yam" };
/** The batch's guard: it types into gedit, and arranges no window. */
const typesIntoGedit: DisplayGuardSet = { view: { names: ["gedit"] }, pointer: {}, keyboard: { names: ["gedit"] }, excluded: { pids: [YAM.pid] } };

/** gedit's window, and Yam's over it with the keyboard: the person answered there. */
function answeredInYam(options: { geditIgnoresFocus?: boolean } = {}) {
  const screen = new FakeScreen();
  const gedit = screen.open({ owner: GEDIT, bounds: { x: 0, y: 0, width: 600, height: 400 }, colour: [10, 200, 10], title: "notes.txt", ...(options.geditIgnoresFocus === true ? { ignores: ["focus" as const] } : {}) });
  const yam = screen.open({ owner: YAM, bounds: { x: 700, y: 0, width: 400, height: 300 }, colour: [200, 10, 10], title: "Yam" });
  return { screen, gedit, yam };
}

describe("the fake driver gives one window the keyboard (W5-1106)", () => {
  it("raises and focuses it, refuses a window gone or one the guard does not name, and leaves one that ignores a focus as it was", async () => {
    const { screen, gedit, yam } = answeredInYam();
    screen.focus = yam;
    const driver = new FakeDriver(screen);
    const onlyGedit = { ...typesIntoGedit, windows: { pids: [GEDIT.pid] } };
    expect(await driver.giveKeyboard(yam, onlyGedit)).toMatchObject({ sent: false });
    expect(screen.focus).toBe(yam);
    expect(await driver.giveKeyboard(gedit, onlyGedit)).toEqual({ sent: true });
    expect((await driver.focused())?.id).toBe(gedit);
    expect(await driver.giveKeyboard("0x9999", onlyGedit)).toMatchObject({ sent: false, code: "STALE_REFERENCE" });
    const ignoring = answeredInYam({ geditIgnoresFocus: true });
    ignoring.screen.focus = ignoring.yam;
    expect(await new FakeDriver(ignoring.screen).giveKeyboard(ignoring.gedit, onlyGedit)).toEqual({ sent: true });
    expect(ignoring.screen.focus).toBe(ignoring.yam);
  });
});

describe("the display surface gives the keyboard back and reads it back (W5-1106)", () => {
  it("names the window with the keyboard in the plan, gives it back to that window alone, and says when it is taken", async () => {
    const { screen, gedit, yam } = answeredInYam();
    screen.focus = gedit;
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FakeDriver(screen) });
    await surface.openDisplay({ id: "primary", stateDir: "/nowhere" });
    const plan = (await surface.resolveInput({ events: [{ type: "type", text: "hello" }] })) as { keyboardWindow?: string };
    expect(plan.keyboardWindow).toBe(gedit);
    // The person answered in Yam's window, which took the keyboard.
    screen.focus = yam;
    const given = await surface.giveKeyboard(gedit, { guard: typesIntoGedit, withinMs: 1_000 });
    expect(given).toMatchObject({ taken: true });
    expect(screen.focus).toBe(gedit);
    await surface.close();
  });

  it("answers gone for a window that went, and not-taken when the window keeps away from the keyboard past the time", async () => {
    const { screen, gedit, yam } = answeredInYam({ geditIgnoresFocus: true });
    screen.focus = yam;
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FakeDriver(screen) });
    await surface.openDisplay({ id: "primary", stateDir: "/nowhere" });
    const started = Date.now();
    expect(await surface.giveKeyboard(gedit, { guard: typesIntoGedit, withinMs: 100 })).toEqual({ taken: false, why: "not-taken" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
    expect(screen.focus).toBe(yam);
    screen.close(gedit);
    expect(await surface.giveKeyboard(gedit, { guard: typesIntoGedit, withinMs: 100 })).toEqual({ taken: false, why: "gone" });
    await surface.close();
  });

  it("names no window in the plan, and gives nothing back, where the driver cannot (as on Windows)", async () => {
    const { screen, gedit } = answeredInYam();
    screen.focus = gedit;
    const driver = new FakeDriver(screen);
    (driver as unknown as { giveKeyboard?: unknown }).giveKeyboard = undefined;
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => driver });
    await surface.openDisplay({ id: "primary", stateDir: "/nowhere" });
    expect(((await surface.resolveInput({ events: [{ type: "type", text: "hello" }] })) as { keyboardWindow?: string }).keyboardWindow).toBeUndefined();
    expect(await surface.giveKeyboard(gedit, { guard: typesIntoGedit, withinMs: 100 })).toEqual({ taken: false, why: "unsupported" });
    await surface.close();
  });
});

/*
 * W5-1028: MCP's `computer_type` connects, then types. The connect's request,
 * answered in the cockpit, left the keyboard in its terminal before any
 * session was open, so the window to give it back to is read as the connect
 * is asked: through a driver opened only to look, on the display it names,
 * and closed after.
 */
describe("the window with the keyboard, read before a session opens (W5-1028)", () => {
  it("names the window with the keyboard on the display a connect names, through a driver opened only to look and closed after", async () => {
    const { screen, gedit } = answeredInYam();
    screen.focus = gedit;
    const opened: Array<{ display: string; lookOnly: boolean; driver: FakeDriver }> = [];
    const make = (options: { display: string; lookOnly?: boolean }): FakeDriver => {
      const driver = new FakeDriver(screen);
      opened.push({ display: options.display, lookOnly: options.lookOnly === true, driver });
      return driver;
    };
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":0" }, driver: make });
    expect(await surface.keyboardWindowOn("primary", { stateDir: "/nowhere" })).toBe(gedit);
    expect(await surface.keyboardWindowOn(":99", { stateDir: "/nowhere" })).toBe(gedit);
    expect(opened.map((one) => [one.display, one.lookOnly, one.driver.closed])).toEqual([
      [":0", true, true],
      [":99", true, true],
    ]);
  });

  it("names none where the driver cannot give the keyboard back (as on Windows), or nothing has it", async () => {
    const { screen, gedit } = answeredInYam();
    screen.focus = gedit;
    const cannot = new FakeDriver(screen);
    (cannot as unknown as { giveKeyboard?: unknown }).giveKeyboard = undefined;
    expect(await createDisplaySurface({ platform: "darwin", env: {}, driver: () => cannot }).keyboardWindowOn("primary", { stateDir: "/nowhere" })).toBeUndefined();
    const empty = new FakeScreen();
    expect(await createDisplaySurface({ platform: "darwin", env: {}, driver: () => new FakeDriver(empty) }).keyboardWindowOn("primary", { stateDir: "/nowhere" })).toBeUndefined();
  });
});

/** One top-level definition of the helper, as it is in the program: from its first line to the next top-level one. */
function definition(head: string): string {
  const from = X11_HELPER.indexOf(`\n${head}`);
  if (from < 0) throw new Error(`the helper has no ${head}`);
  const rest = X11_HELPER.slice(from + 1);
  const end = /\n(?=[A-Za-z_#@])/.exec(rest.slice(1));
  return end === null ? rest : rest.slice(0, end.index + 1);
}

const PRELUDE = String.raw`
import ctypes, json, sys, time
from ctypes import c_int, c_ulong, c_void_p, byref
Window = Atom = c_ulong
class XPropertyEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", Window),
                ("atom", Atom), ("time", c_ulong), ("state", c_int)]
class XAnyEvent(ctypes.Union):
    _fields_ = [("type", c_int), ("xproperty", XPropertyEvent), ("pad", ctypes.c_long * 24)]
CASE = json.loads(sys.argv[1])
CALLS = []
dpy, root, A_NET_ACTIVE, A_YAM_TIME, PROPERTY_NOTIFY = None, 1, 301, 302, 28
class X11(object):
    def XCreateWindow(self, *args):
        return 0x77
    def XSelectInput(self, d, window, mask):
        CALLS.append(["XSelectInput", window, mask])
    def XSync(self, d, discard):
        return 0
    def XChangeProperty(self, d, window, prop, kind, fmt, mode, data, n):
        CALLS.append(["XChangeProperty", window, prop, fmt, mode, n])
    def XCheckTypedWindowEvent(self, d, window, kind, ref):
        if CASE.get("time") is None:
            return 0
        event = ref._obj
        event.xproperty.type, event.xproperty.window, event.xproperty.time = kind, window, CASE["time"]
        return 1
    def XRaiseWindow(self, d, window):
        CALLS.append(["XRaiseWindow", window])
    def XSetInputFocus(self, d, window, revert, when):
        CALLS.append(["XSetInputFocus", window, revert, when])
x11 = X11()
class Attrs(object):
    def __init__(self, mapped):
        self.map_state = 2 if mapped else 0
def attributes(window):
    return None if CASE.get("gone") else Attrs(CASE.get("mapped", True))
def top_of(window):
    return window
def window_row(window):
    return {"pid": CASE.get("owner", 200)}
WHY = {"out-of-scope": ("OUT_OF_SCOPE", "That window belongs to an application you were not allowed to arrange windows of.")}
def covers(row, windows, excluded, sensitive):
    return None if row["pid"] in (windows.get("pids") or []) else "out-of-scope"
class Grabbed(object):
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
class Owners(object):
    pass
def wm_client(owners):
    return 5 if CASE.get("wm", True) else None
def to_wm(window, message, values):
    CALLS.append(["to_wm", window, message, list(values)])
`;

function giveKeyboard(scenario: Record<string, unknown>, guard: Record<string, unknown> = { windows: { pids: [200] } }): { result: Record<string, unknown>; calls: unknown[][] } {
  const python = findPython(["/usr/bin/python3", "/opt/homebrew/bin/python3", "/usr/local/bin/python3"]);
  if (python === undefined) throw new Error("no python3 here");
  const program = [PRELUDE, definition('TIME = {"window": None}'), definition("def time_window"), definition("def server_time"), definition("def give_keyboard"), 'print(json.dumps({"result": give_keyboard(CASE["request"]), "calls": CALLS}))'].join("\n");
  const ran = spawnSync(python, ["-I", "-c", program, JSON.stringify({ ...scenario, request: { window: "0x3a00007", guard } })], { encoding: "utf8" });
  if (ran.status !== 0) throw new Error(ran.stderr);
  return JSON.parse(ran.stdout) as { result: Record<string, unknown>; calls: unknown[][] };
}

// The X11 helper is a Linux program, run here by a python3 at a POSIX path: there is none on Windows.
describe.skipIf(process.platform === "win32")("the X11 helper's give-back (W5-1106)", () => {
  it("asks the window manager for _NET_ACTIVE_WINDOW from a tool acting for a person, with the server's time now", () => {
    const { result, calls } = giveKeyboard({ time: 81_234_567 });
    expect(result).toEqual({ ok: true, sent: true });
    // The time is read from the helper's own window: nothing appended to its property, whose PropertyNotify carries it.
    expect(calls).toContainEqual(["XChangeProperty", 0x77, 302, 8, 2, 0]);
    expect(calls).toContainEqual(["to_wm", 0x3a00007, 301, [2, 81_234_567, 0]]);
    expect(calls.some((one) => one[0] === "XSetInputFocus")).toBe(false);
  });

  it("without a window manager, raises the window and gives it the input focus at that time; an unshown one is refused", () => {
    const { result, calls } = giveKeyboard({ time: 5_000, wm: false });
    expect(result).toEqual({ ok: true, sent: true });
    expect(calls).toContainEqual(["XRaiseWindow", 0x3a00007]);
    expect(calls).toContainEqual(["XSetInputFocus", 0x3a00007, 2, 5_000]);
    expect(giveKeyboard({ time: 5_000, wm: false, mapped: false }).result).toMatchObject({ sent: false, code: "NOT_TAKEN" });
  });

  it("sends nothing to a window gone, or to one whose application the guard does not name, and falls back to CurrentTime when the server says no time", () => {
    expect(giveKeyboard({ time: 1, gone: true })).toMatchObject({ result: { sent: false, code: "STALE_REFERENCE" } });
    const other = giveKeyboard({ time: 1, owner: 901 });
    expect(other.result).toMatchObject({ sent: false, code: "OUT_OF_SCOPE" });
    expect(other.calls.some((one) => one[0] === "to_wm")).toBe(false);
    expect(giveKeyboard({}).calls).toContainEqual(["to_wm", 0x3a00007, 301, [2, 0, 0]]);
  });
});

/*
 * g9 (GNOME Xorg, Yam at e47ae9b7): every give-back to gedit said "Yam could
 * not give the keyboard back to gedit" with `why: "gone"`. X gives gedit's keys
 * to GTK's 1x1 focus window inside gedit's own (0x22000f9 in 0x22000f8); the
 * plan kept that id, and the window list, which names gedit's own window
 * alone, did not have it (W5-1132).
 */
/** GTK's focus window: the driver names the window inside gedit's that X gives the keys to, and gedit's own as its application's. */
class FocusWindowDriver extends FakeDriver {
  override async focused() {
    const one = await super.focused();
    return one === undefined ? one : { ...one, id: `${one.id}-focus`, application: one.id };
  }
}

describe("the keyboard given back where X gives the keys to a window inside the application's (W5-1132)", () => {
  it("names gedit's own window in the plan, gives it the keyboard, and reads it back through the focus window", async () => {
    const { screen, gedit, yam } = answeredInYam();
    screen.focus = gedit;
    const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: ":99" }, driver: () => new FocusWindowDriver(screen) });
    await surface.openDisplay({ id: "primary", stateDir: "/nowhere" });
    const plan = (await surface.resolveInput({ events: [{ type: "type", text: "hello" }] })) as { keyboardWindow?: string };
    expect(plan.keyboardWindow).toBe(gedit);
    screen.focus = yam;
    expect(await surface.giveKeyboard(plan.keyboardWindow!, { guard: typesIntoGedit, withinMs: 1_000 })).toMatchObject({ taken: true });
    expect(screen.focus).toBe(gedit);
    await surface.close();
  });

  // The X11 helper is a Linux program, run here by a python3 at a POSIX path: there is none on Windows.
  it.skipIf(process.platform === "win32")("has the X11 helper name the application's window beside the focus window inside it, and nothing more for the application's own", () => {
    const python = findPython(["/usr/bin/python3", "/opt/homebrew/bin/python3", "/usr/local/bin/python3"]);
    if (python === undefined) throw new Error("no python3 here");
    const stand = String.raw`
import json, sys
GEDIT, FOCUS = 0x22000f8, 0x22000f9
class Owners(object):
    pass
def wm_client(owners):
    return 5
def brief(window, owners):
    return {"id": hexid(window)}
def ancestry(window):
    return [GEDIT] if window == GEDIT else [GEDIT, FOCUS]
def reached(chain, wm, owners):
    return chain, GEDIT, False
`;
    const program = [stand, definition("def hexid"), definition("def focused_row"), "print(json.dumps([focused_row(0x22000f9), focused_row(0x22000f8)]))"].join("\n");
    const ran = spawnSync(python, ["-I", "-c", program], { encoding: "utf8" });
    expect(ran.stderr).toBe("");
    expect(JSON.parse(ran.stdout)).toEqual([{ id: "0x22000f9", application: "0x22000f8" }, { id: "0x22000f8" }]);
  });
});
