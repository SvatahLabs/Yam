/**
 * The clipboard, windows and the element at a point on a real X server
 * (CA-D06; CC-10, CC-11), through the X11 driver alone. The surface above it
 * reads every change back and refuses what did not take; these cases show
 * that what the driver reads back is the server's word, and that what it
 * sends is what the design says:
 *
 * - The clipboard: a write makes Yam's helper the CLIPBOARD selection's
 *   owner, and another program (xclip or xsel, the oracle here, which imports
 *   nothing of Yam's) pastes exactly the text written; when another program
 *   copies, the helper lets go and reads that program's text, naming it as
 *   the X Resource extension does.
 * - Windows, with no window manager: a move and a resize done directly and
 *   read back exactly, a resize kept to the sizes the window's application
 *   allows (WM_NORMAL_HINTS), as a window manager keeps it (W4-72);
 *   minimising, maximising and restoring refused in words
 *   (`NO_WINDOW_MANAGER`), as only a window manager does those; a close only
 *   ever the polite one (WM_DELETE_WINDOW), refused for a window that does not
 *   take it. With one (openbox, `--wm openbox`): each through EWMH and read
 *   back from EWMH's own state; a restore and a maximise answered with the box
 *   the window settles at, not one it passes through (W4-73).
 * - The guard: a window whose application `windows` does not cover is
 *   refused `OUT_OF_SCOPE`, an excluded one `EXCLUDED`, and nothing moves.
 * - The element at a point: where there is no accessibility bus, or the
 *   application publishes no tree, it says so in words.
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import type { WindowStatus } from "../../src/driver.js";
import { ATSPI_PROBE_CHILDREN, NO_ATSPI, atspiElementAt, type AtspiBounds, findPython, firstGVariantString, gvariantReferences, type X11Driver } from "../../src/drivers/x11.js";
import { createDisplaySurface } from "../../src/index.js";
import type { GuardSet } from "../../src/scope.js";
import { windowManagerRuns, x11Bench, x11Here, xEnv } from "./bench.js";

const here = x11Here();
const display = here.display ?? ":99";
const skipped = here.ready ? "" : ` — skipped: ${here.why ?? ""}`;

/** Whether a window manager runs on the display (EWMH): its check window, not only the root's property, which one that exited can leave (W5-1250). */
function windowManager(): boolean {
  if (!here.ready) return false;
  return windowManagerRuns(display);
}
const managed = windowManager();

/** The clipboard tool this machine has, as the oracle: xclip, else xsel. */
function clipboardTool(): "xclip" | "xsel" | undefined {
  for (const tool of ["xclip", "xsel"] as const) if (spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).status === 0) return tool;
  return undefined;
}
const tool = here.ready ? clipboardTool() : undefined;

/** What another program pastes from CLIPBOARD, by the oracle tool. */
function pasted(): string {
  const args = tool === "xclip" ? ["-selection", "clipboard", "-o"] : ["--clipboard", "--output"];
  const read = spawnSync(tool!, args, { encoding: "utf8", env: { ...xEnv(display), LANG: "C.UTF-8" }, timeout: 5_000 });
  if (read.status !== 0) throw new Error(`${tool!} could not paste: ${read.stderr}`);
  return read.stdout;
}

const started: ChildProcessWithoutNullStreams[] = [];
afterEach(() => {
  // Only what this file started, by its own handle.
  for (const child of started.splice(0)) child.kill("SIGKILL");
});

/** Another program copies `text`, and keeps it on the clipboard while it runs (in the foreground). */
async function copyElsewhere(text: string): Promise<ChildProcessWithoutNullStreams> {
  const args = tool === "xclip" ? ["-selection", "clipboard", "-i", "-quiet"] : ["--clipboard", "--input", "--nodetach"];
  const child = spawn(tool!, args, { env: { ...xEnv(display), LANG: "C.UTF-8" }, stdio: ["pipe", "pipe", "pipe"] });
  started.push(child);
  child.stdin.end(text);
  // It owns the selection once another program can paste its text.
  for (let i = 0; i < 50; i += 1) {
    await new Promise((done) => setTimeout(done, 100));
    try {
      if (pasted() === text) return child;
    } catch {
      // Not yet.
    }
  }
  throw new Error(`${tool!} did not take the clipboard`);
}

/**
 * A window of a process of its own that takes WM_DELETE_WINDOW, as a polite
 * application does: it ends when asked. Its pid and window id, as it says.
 */
const POLITE = String.raw`
import ctypes as C, json, os, sys, time
x = C.CDLL("libX11.so.6")
x.XOpenDisplay.restype = C.c_void_p; x.XOpenDisplay.argtypes = [C.c_char_p]
x.XDefaultRootWindow.restype = C.c_ulong; x.XDefaultRootWindow.argtypes = [C.c_void_p]
x.XCreateSimpleWindow.restype = C.c_ulong
x.XCreateSimpleWindow.argtypes = [C.c_void_p, C.c_ulong, C.c_int, C.c_int, C.c_uint, C.c_uint, C.c_uint, C.c_ulong, C.c_ulong]
x.XInternAtom.restype = C.c_ulong; x.XInternAtom.argtypes = [C.c_void_p, C.c_char_p, C.c_int]
x.XSetWMProtocols.argtypes = [C.c_void_p, C.c_ulong, C.POINTER(C.c_ulong), C.c_int]
x.XMapRaised.argtypes = [C.c_void_p, C.c_ulong]; x.XSync.argtypes = [C.c_void_p, C.c_int]
x.XDestroyWindow.argtypes = [C.c_void_p, C.c_ulong]; x.XNextEvent.argtypes = [C.c_void_p, C.c_void_p]
class Message(C.Structure):
    _fields_ = [("type", C.c_int), ("serial", C.c_ulong), ("send_event", C.c_int), ("display", C.c_void_p), ("window", C.c_ulong),
                ("message_type", C.c_ulong), ("format", C.c_int), ("l", C.c_long * 5)]
class Event(C.Union):
    _fields_ = [("type", C.c_int), ("xclient", Message), ("pad", C.c_long * 24)]
d = x.XOpenDisplay(None); root = x.XDefaultRootWindow(d)
bx, by, bw, bh = [int(v) for v in sys.argv[1:5]]
w = x.XCreateSimpleWindow(d, root, bx, by, bw, bh, 0, 0, 0x336699)
delete = (C.c_ulong * 1)(x.XInternAtom(d, b"WM_DELETE_WINDOW", 0))
x.XSetWMProtocols(d, w, delete, 1)
x.XMapRaised(d, w); x.XSync(d, 0); time.sleep(0.2)
print(json.dumps({"pid": os.getpid(), "id": "0x%x" % w}), flush=True)
e = Event()
while True:
    x.XNextEvent(d, C.byref(e))
    if e.type == 33 and (e.xclient.l[0] & 0xFFFFFFFF) == delete[0]:
        x.XDestroyWindow(d, w); x.XSync(d, 0)
        print(json.dumps({"closed": True}), flush=True)
        sys.exit(0)
`;

/**
 * Another program that holds CLIPBOARD and takes it back the moment it loses
 * it, a little later each time (W4-75): the oracle of who asked it for its text. It logs, as JSON lines,
 * each SelectionRequest it receives (the target and the requesting window) and
 * each time it took the clipboard back; it hands nobody its text (it answers
 * every request with no property, as a program that will not convert does).
 * It imports nothing of Yam's.
 */
const FIGHTER = String.raw`
import ctypes as C, json, os, sys, time
x = C.CDLL("libX11.so.6")
x.XOpenDisplay.restype = C.c_void_p; x.XOpenDisplay.argtypes = [C.c_char_p]
x.XDefaultRootWindow.restype = C.c_ulong; x.XDefaultRootWindow.argtypes = [C.c_void_p]
x.XCreateSimpleWindow.restype = C.c_ulong
x.XCreateSimpleWindow.argtypes = [C.c_void_p, C.c_ulong, C.c_int, C.c_int, C.c_uint, C.c_uint, C.c_uint, C.c_ulong, C.c_ulong]
x.XInternAtom.restype = C.c_ulong; x.XInternAtom.argtypes = [C.c_void_p, C.c_char_p, C.c_int]
x.XGetAtomName.restype = C.c_char_p; x.XGetAtomName.argtypes = [C.c_void_p, C.c_ulong]
x.XSetSelectionOwner.argtypes = [C.c_void_p, C.c_ulong, C.c_ulong, C.c_ulong]
x.XGetSelectionOwner.restype = C.c_ulong; x.XGetSelectionOwner.argtypes = [C.c_void_p, C.c_ulong]
x.XSync.argtypes = [C.c_void_p, C.c_int]; x.XFlush.argtypes = [C.c_void_p]; x.XNextEvent.argtypes = [C.c_void_p, C.c_void_p]
x.XSendEvent.argtypes = [C.c_void_p, C.c_ulong, C.c_int, C.c_long, C.c_void_p]
class Request(C.Structure):
    _fields_ = [("type", C.c_int), ("serial", C.c_ulong), ("send_event", C.c_int), ("display", C.c_void_p), ("owner", C.c_ulong),
                ("requestor", C.c_ulong), ("selection", C.c_ulong), ("target", C.c_ulong), ("property", C.c_ulong), ("time", C.c_ulong)]
class Clear(C.Structure):
    _fields_ = [("type", C.c_int), ("serial", C.c_ulong), ("send_event", C.c_int), ("display", C.c_void_p), ("window", C.c_ulong),
                ("selection", C.c_ulong), ("time", C.c_ulong)]
class Notify(C.Structure):
    _fields_ = [("type", C.c_int), ("serial", C.c_ulong), ("send_event", C.c_int), ("display", C.c_void_p), ("requestor", C.c_ulong),
                ("selection", C.c_ulong), ("target", C.c_ulong), ("property", C.c_ulong), ("time", C.c_ulong)]
class Event(C.Union):
    _fields_ = [("type", C.c_int), ("xselectionrequest", Request), ("xselectionclear", Clear), ("pad", C.c_long * 24)]
d = x.XOpenDisplay(None); root = x.XDefaultRootWindow(d)
w = x.XCreateSimpleWindow(d, root, 0, 0, 1, 1, 0, 0, 0)
clip = x.XInternAtom(d, b"CLIPBOARD", 0)
def say(o): print(json.dumps(o), flush=True)
x.XSetSelectionOwner(d, clip, w, 0); x.XSync(d, 0)
say({"pid": os.getpid(), "window": "0x%x" % w, "owns": x.XGetSelectionOwner(d, clip) == w})
e = Event(); retakes = 0
while True:
    x.XNextEvent(d, C.byref(e))
    if e.type == 29 and e.xselectionclear.selection == clip:
        # A little later each time (0 to 9 ms), so some retakes land after a write's own check and before its read-back.
        retakes += 1; time.sleep((retakes - 1) % 10 / 1000.0)
        x.XSetSelectionOwner(d, clip, w, 0); x.XFlush(d)
        say({"ev": "retook"})
    elif e.type == 30:
        r = e.xselectionrequest
        say({"ev": "selreq", "target": (x.XGetAtomName(d, r.target) or b"").decode(), "requestor": "0x%x" % r.requestor})
        n = Notify(31, 0, 1, d, r.requestor, r.selection, r.target, 0, r.time)
        x.XSendEvent(d, r.requestor, 0, 0, C.byref(n)); x.XFlush(d)
`;

async function clipboardFighter(): Promise<{ pid: number; said: () => Array<{ ev?: string; target?: string; requestor?: string }> }> {
  const child = spawn(findPython() ?? "python3", ["-I", "-c", FIGHTER], { env: xEnv(display), stdio: ["pipe", "pipe", "pipe"] });
  started.push(child);
  const lines: string[] = [];
  createInterface({ input: child.stdout }).on("line", (one) => lines.push(one));
  for (let i = 0; i < 100 && lines.length === 0; i += 1) await new Promise((done) => setTimeout(done, 50));
  const first = JSON.parse(lines[0] ?? "{}") as { pid?: number; owns?: boolean };
  if (first.owns !== true) throw new Error(`the other program did not take the clipboard: ${lines.join(" ")}`);
  return { pid: first.pid!, said: () => lines.slice(1).map((one) => JSON.parse(one) as { ev?: string }) };
}

/** Who owns CLIPBOARD now, by the X server's word: its window as 0x…, or "none". */
const CLIPBOARD_OWNER = String.raw`
import ctypes as C
x = C.CDLL("libX11.so.6")
x.XOpenDisplay.restype = C.c_void_p; x.XOpenDisplay.argtypes = [C.c_char_p]
x.XInternAtom.restype = C.c_ulong; x.XInternAtom.argtypes = [C.c_void_p, C.c_char_p, C.c_int]
x.XGetSelectionOwner.restype = C.c_ulong; x.XGetSelectionOwner.argtypes = [C.c_void_p, C.c_ulong]
d = x.XOpenDisplay(None); w = x.XGetSelectionOwner(d, x.XInternAtom(d, b"CLIPBOARD", 0))
print("0x%x" % w if w else "none")
`;

/**
 * The pid of the client that owns each window, by the X server's word (X Resource extension), or null where it
 * names none. Written apart from the helper's own attribution, so the oracle does not take Yam's word for it.
 */
const PIDS = String.raw`
import ctypes as C, json, sys
x = C.CDLL("libX11.so.6"); r = C.CDLL("libXRes.so.1")
x.XOpenDisplay.restype = C.c_void_p; x.XOpenDisplay.argtypes = [C.c_char_p]
class Spec(C.Structure):
    _fields_ = [("client", C.c_ulong), ("mask", C.c_uint)]
class Value(C.Structure):
    _fields_ = [("spec", Spec), ("length", C.c_long), ("value", C.c_void_p)]
r.XResQueryClientIds.argtypes = [C.c_void_p, C.c_long, C.POINTER(Spec), C.POINTER(C.c_long), C.POINTER(C.POINTER(Value))]
r.XResGetClientPid.restype = C.c_int; r.XResGetClientPid.argtypes = [C.POINTER(Value)]
d = x.XOpenDisplay(None); out = {}
for one in sys.argv[1:]:
    spec = Spec(int(one, 16), 2); n = C.c_long(); values = C.POINTER(Value)()
    out[one] = None
    if r.XResQueryClientIds(C.c_void_p(d), 1, C.byref(spec), C.byref(n), C.byref(values)) == 0:
        for i in range(n.value):
            pid = r.XResGetClientPid(C.byref(values[i]))
            if pid > 0: out[one] = pid
print(json.dumps(out))
`;
function clientPids(windows: readonly string[]): Record<string, number | null> {
  if (windows.length === 0) return {};
  const read = spawnSync(findPython() ?? "python3", ["-I", "-c", PIDS, ...windows], { encoding: "utf8", env: xEnv(display), timeout: 5_000 });
  return JSON.parse(read.stdout || "{}") as Record<string, number | null>;
}

/**
 * The programs a desktop keeps the clipboard with, by the name the kernel gives each process (/proc/<pid>/comm, 15
 * characters at most): GNOME's mutter, standalone or inside gnome-shell, and the clipboard managers desktops ship.
 */
const KEEPERS = ["gnome-shell", "mutter", "gpaste-daemon", "klipper", "plasmashell", "xfce4-clipman", "clipit", "parcellite", "copyq", "diodon", "glipper", "greenclip"];

/** Every process now, by /proc: its parent, its start (clock ticks after boot) and its name. */
function processTable(): Map<number, { ppid: number; start: number; comm: string }> {
  const table = new Map<number, { ppid: number; start: number; comm: string }>();
  for (const name of readdirSync("/proc").filter((one) => /^\d+$/.test(one))) {
    try {
      const text = readFileSync(`/proc/${name}/stat`, "utf8");
      const rest = text.slice(text.lastIndexOf(")") + 2).split(" ");
      table.set(Number(name), { ppid: Number(rest[1]), start: Number(rest[19]), comm: text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")) });
    } catch {
      // Gone meanwhile.
    }
  }
  return table;
}

/** A process and the processes it started, and theirs, from a table. */
function family(root: number, table: ReturnType<typeof processTable>): Set<number> {
  const out = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, one] of table) {
      if (out.has(pid) || !out.has(one.ppid)) continue;
      out.add(pid);
      grew = true;
    }
  }
  return out;
}

/** A process and its parents, up to the first, from a table: "comm(pid) < comm(pid) < …". */
function lineage(pid: number, table: ReturnType<typeof processTable>): number[] {
  const out: number[] = [];
  for (let at: number | undefined = pid; at !== undefined && at > 0 && !out.includes(at); at = table.get(at)?.ppid) out.push(at);
  return out;
}

/** What a process is, by its command line, for a message. */
function commandOf(pid: number | null): string {
  if (pid === null) return "no client the server names";
  return spawnSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim().slice(0, 80) || `pid ${String(pid)}, gone`;
}

async function politeWindow(box: [number, number, number, number]): Promise<{ pid: number; id: string }> {
  const child = spawn(findPython() ?? "python3", ["-I", "-c", POLITE, ...box.map(String)], { env: xEnv(display), stdio: ["pipe", "pipe", "pipe"] });
  started.push(child);
  const line = await new Promise<string>((done, fail) => {
    const timer = setTimeout(() => fail(new Error("the polite window did not open")), 10_000);
    createInterface({ input: child.stdout }).once("line", (one) => {
      clearTimeout(timer);
      done(one);
    });
  });
  return JSON.parse(line) as { pid: number; id: string };
}

/** Read back until `took` says it did, for a second at most, as the surface does: the last reading either way. */
async function readBack(driver: X11Driver, id: string, took: (status: WindowStatus) => boolean): Promise<WindowStatus> {
  let status = await driver.windowStatus(id);
  for (let i = 0; i < 20 && !took(status); i += 1) {
    await new Promise((done) => setTimeout(done, 50));
    status = await driver.windowStatus(id);
  }
  return status;
}

const guardFor = (windows: GuardSet["windows"], excluded: GuardSet["excluded"] = {}): GuardSet => ({ view: {}, pointer: {}, keyboard: {}, excluded, ...(windows === undefined ? {} : { windows }) });

/** Where a window is, by the oracle: the X server's own word through xwininfo, which imports nothing of Yam's. */
function xwininfo(id: string): { x: number; y: number; width: number; height: number } {
  const out = spawnSync("xwininfo", ["-id", id], { encoding: "utf8", env: xEnv(display) }).stdout ?? "";
  const read = (label: string): number => Number(new RegExp(`${label}:\\s+(-?\\d+)`).exec(out)?.[1] ?? Number.NaN);
  return { x: read("Absolute upper-left X"), y: read("Absolute upper-left Y"), width: read("Width"), height: read("Height") };
}

/** The display surface over the bench's own driver, as the broker has it: the read-back, and the answer, are the surface's. */
async function surfaceOver(driver: X11Driver): Promise<{ surface: ReturnType<typeof createDisplaySurface>; state: string }> {
  const surface = createDisplaySurface({ platform: "linux", env: { DISPLAY: display }, driver: () => driver });
  const state = mkdtempSync(join(tmpdir(), "yam-x11-window-"));
  await surface.openDisplay({ id: "primary", stateDir: state });
  return { surface, state };
}

describe("reading AT-SPI's answers (CA-D06)", { timeout: 30_000 }, () => {
  /*
   * The stand-in gdbus is a shell script run once a question, and how long a
   * busy runner takes to start one is the runner's, not Yam's: held to the
   * product's 1 s a question and 2.5 s a look, these tests measured the runner.
   * They give the look bounds of their own, so only the answers decide.
   */
  const LOOSE: AtspiBounds = { callMs: 20_000, totalMs: 20_000 };
  it("takes the first string of a GVariant, its escapes undone", () => {
    expect(firstGVariantString("('push button',)")).toBe("push button");
    expect(firstGVariantString(`(<"it's here">,)`)).toBe("it's here");
    expect(firstGVariantString("(<'a \\'quoted\\' name'>,)")).toBe("a 'quoted' name");
    expect(firstGVariantString("(uint32 12,)")).toBeUndefined();
  });

  it("takes references to accessibles, with or without the objectpath word", () => {
    expect(gvariantReferences("([(':1.5', objectpath '/org/a11y/atspi/accessible/root'), (':1.9', '/org/a11y/atspi/accessible/2')],)")).toEqual([
      { bus: ":1.5", path: "/org/a11y/atspi/accessible/root" },
      { bus: ":1.9", path: "/org/a11y/atspi/accessible/2" },
    ]);
  });

  it("says in words that there is no gdbus to ask, and never throws", async () => {
    const window = { id: "0x1", bounds: { x: 0, y: 0, width: 10, height: 10 }, overrideRedirect: false, opaque: true, visible: true, owner: { pid: 1 } };
    expect(await atspiElementAt({ x: 1, y: 1 }, window, ["/nonexistent/gdbus"])).toEqual({ unavailable: NO_ATSPI.tool });
  });

  // The stand-in gdbus is a shell script, which Windows does not run.
  it.skipIf(process.platform === "win32")("finds the application by the pid gdbus prints as a typed uint32, not by the digits of the type's name", async () => {
    // Real gdbus answers GetConnectionUnixProcessID with "(uint32 4242,)": the first digits in it are the 32 of uint32.
    const dir = mkdtempSync(join(tmpdir(), "yam-atspi-"));
    try {
      const fake = join(dir, "gdbus");
      writeFileSync(fake, [
        "#!/bin/sh",
        'case "$*" in',
        "  *org.a11y.Bus.GetAddress*) echo \"('unix:path=/nonexistent',)\" ;;",
        "  *GetConnectionUnixProcessID*) echo '(uint32 4242,)' ;;",
        "  *--dest\\ org.a11y.atspi.Registry*GetChildren*) echo \"([(':1.8', objectpath '/org/a11y/atspi/accessible/root')],)\" ;;",
        "  *GetChildren*) echo \"([(':1.8', objectpath '/w1')],)\" ;;",
        "  *--object-path\\ /w1\\ *GetAccessibleAtPoint*) echo \"((':1.8', objectpath '/b1'),)\" ;;",
        "  *GetAccessibleAtPoint*) echo \"((':1.8', objectpath '/org/a11y/atspi/null'),)\" ;;",
        "  *GetRoleName*) echo \"('push button',)\" ;;",
        "  *Name) echo \"(<'Send report'>,)\" ;;",
        "  *Description) echo \"(<''>,)\" ;;",
        "  *) exit 1 ;;",
        "esac",
        "",
      ].join("\n"));
      chmodSync(fake, 0o755);
      const window = { id: "0x1", bounds: { x: 0, y: 0, width: 400, height: 300 }, overrideRedirect: false, opaque: true, visible: true, owner: { pid: 4242 } };
      // A button is itself what a click acts on: it is its own actionable (W4-71).
      expect(await atspiElementAt({ x: 100, y: 80 }, window, [fake], LOOSE)).toEqual({ element: { role: "push button", name: "Send report" }, actionable: { role: "push button", name: "Send report" } });
      // Another application's pid is not this one, and nothing about the button is said.
      expect(await atspiElementAt({ x: 100, y: 80 }, { ...window, owner: { pid: 32 } }, [fake], LOOSE)).toEqual({ unavailable: NO_ATSPI.application });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /*
   * CI run 49210340595 (macOS): the test above read "no accessibility bus".
   * gdbus's answer was taken when it exited, and `exit` can come before the
   * last of its output has been read, so GetAddress read as empty. Here each
   * answer is written by a process of the stand-in's own once the stand-in
   * has exited, so an answer taken at exit is always empty.
   */
  // The stand-in gdbus is a shell script, which Windows does not run.
  it.skipIf(process.platform === "win32")("reads gdbus's whole answer, even what it writes after its exit has been seen", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-atspi-"));
    try {
      const fake = join(dir, "gdbus");
      writeFileSync(fake, [
        "#!/bin/sh",
        "answer() {",
        'case "$*" in',
        "  *org.a11y.Bus.GetAddress*) echo \"('unix:path=/nonexistent',)\" ;;",
        "  *GetConnectionUnixProcessID*) echo '(uint32 4242,)' ;;",
        "  *--dest\\ org.a11y.atspi.Registry*GetChildren*) echo \"([(':1.8', objectpath '/org/a11y/atspi/accessible/root')],)\" ;;",
        "  *GetChildren*) echo \"([(':1.8', objectpath '/w1')],)\" ;;",
        "  *--object-path\\ /w1\\ *GetAccessibleAtPoint*) echo \"((':1.8', objectpath '/b1'),)\" ;;",
        "  *GetAccessibleAtPoint*) echo \"((':1.8', objectpath '/org/a11y/atspi/null'),)\" ;;",
        "  *GetRoleName*) echo \"('push button',)\" ;;",
        "  *Name) echo \"(<'Send report'>,)\" ;;",
        "  *Description) echo \"(<''>,)\" ;;",
        "esac",
        "}",
        // Once this shell is gone and its owner has seen it go, a process it left behind writes the answer.
        "parent=$$",
        '( while kill -0 "$parent" 2>/dev/null; do sleep 0.01; done; answer "$@" ) &',
        "exit 0",
        "",
      ].join("\n"));
      chmodSync(fake, 0o755);
      const window = { id: "0x1", bounds: { x: 0, y: 0, width: 400, height: 300 }, overrideRedirect: false, opaque: true, visible: true, owner: { pid: 4242 } };
      expect(await atspiElementAt({ x: 100, y: 80 }, window, [fake], LOOSE)).toEqual({ element: { role: "push button", name: "Send report" }, actionable: { role: "push button", name: "Send report" } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /*
   * W4-71: Chromium's deepest accessible on a button is the text inside it
   * ("static"). The point answers it and the nearest accessible at or above it
   * that can be acted on, by the path the descent took; a label with no such
   * ancestor answers the label alone.
   */
  // The stand-in gdbus is a shell script, which Windows does not run.
  it.skipIf(process.platform === "win32")("answers the label inside a button and the button, and a label with no actionable ancestor alone (W4-71)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-atspi-"));
    try {
      const fake = join(dir, "gdbus");
      writeFileSync(fake, [
        "#!/bin/sh",
        'case "$*" in',
        "  *org.a11y.Bus.GetAddress*) echo \"('unix:path=/nonexistent',)\" ;;",
        "  *GetConnectionUnixProcessID*) echo '(uint32 4242,)' ;;",
        "  *--dest\\ org.a11y.atspi.Registry*GetChildren*) echo \"([(':1.8', objectpath '/org/a11y/atspi/accessible/root')],)\" ;;",
        "  *GetChildren*) echo \"([(':1.8', objectpath '/w1')],)\" ;;",
        // At (100, 80): the window, its document, the button, its label. At (100, 200): a heading's text in the document.
        "  *--object-path\\ /w1\\ *GetAccessibleAtPoint*) echo \"((':1.8', objectpath '/d1'),)\" ;;",
        "  *--object-path\\ /d1\\ *GetAccessibleAtPoint\\ 100\\ 80*) echo \"((':1.8', objectpath '/b1'),)\" ;;",
        "  *--object-path\\ /d1\\ *GetAccessibleAtPoint\\ 100\\ 200*) echo \"((':1.8', objectpath '/h1'),)\" ;;",
        "  *--object-path\\ /b1\\ *GetAccessibleAtPoint*) echo \"((':1.8', objectpath '/l1'),)\" ;;",
        "  *--object-path\\ /h1\\ *GetAccessibleAtPoint*) echo \"((':1.8', objectpath '/t1'),)\" ;;",
        "  *GetAccessibleAtPoint*) echo \"((':1.8', objectpath '/org/a11y/atspi/null'),)\" ;;",
        "  *--object-path\\ /d1\\ *GetRoleName*) echo \"('document web',)\" ;;",
        "  *--object-path\\ /b1\\ *GetRoleName*) echo \"('push button',)\" ;;",
        "  *--object-path\\ /h1\\ *GetRoleName*) echo \"('heading',)\" ;;",
        "  *GetRoleName*) echo \"('static',)\" ;;",
        "  *--object-path\\ /h1\\ *Name|*--object-path\\ /t1\\ *Name) echo \"(<'Monthly figures'>,)\" ;;",
        "  *Name) echo \"(<'Send report'>,)\" ;;",
        "  *Description) echo \"(<''>,)\" ;;",
        "  *) exit 1 ;;",
        "esac",
        "",
      ].join("\n"));
      chmodSync(fake, 0o755);
      const window = { id: "0x1", bounds: { x: 0, y: 0, width: 400, height: 300 }, overrideRedirect: false, opaque: true, visible: true, owner: { pid: 4242 } };
      expect(await atspiElementAt({ x: 100, y: 80 }, window, [fake], LOOSE)).toEqual({
        element: { role: "static", name: "Send report" },
        actionable: { role: "push button", name: "Send report" },
      });
      expect(await atspiElementAt({ x: 100, y: 200 }, window, [fake], LOOSE)).toEqual({ element: { role: "static", name: "Monthly figures" } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /*
   * W5-493: GNOME's page tab list answers GetAccessibleAtPoint with null over
   * its own tabs, so the walk ended at "page tab list" and a click on a tab
   * named the list. A container that answers null is asked for its children
   * and each one's extents, and the walk goes on into the one the point is in;
   * the probe is bounded, in children and in depth, so a large tree cannot
   * stall a point.
   */
  // The stand-in gdbus is a shell script, which Windows does not run.
  it.skipIf(process.platform === "win32")("walks past a container that answers null into the child the point is in, and bounds the probe (W5-493)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-atspi-"));
    try {
      const fake = join(dir, "gdbus");
      const log = join(dir, "probes.log");
      const many = Array.from({ length: 300 }, (_, at) => `(':1.8', objectpath '/m${String(at)}')`).join(", ");
      writeFileSync(fake, [
        "#!/bin/sh",
        `echo "$*" >> '${log}'`,
        'case "$*" in',
        "  *org.a11y.Bus.GetAddress*) echo \"('unix:path=/nonexistent',)\" ;;",
        "  *GetConnectionUnixProcessID*) echo '(uint32 4242,)' ;;",
        "  *--dest\\ org.a11y.atspi.Registry*GetChildren*) echo \"([(':1.8', objectpath '/org/a11y/atspi/accessible/root')],)\" ;;",
        // The window holds the page tab list at (100, 80), and at (100, 200) a list of 300 that answers null too, none of them there.
        "  *--object-path\\ /w1\\ *GetAccessibleAtPoint\\ 100\\ 80*) echo \"((':1.8', objectpath '/tl'),)\" ;;",
        "  *--object-path\\ /w1\\ *GetAccessibleAtPoint\\ 100\\ 200*) echo \"((':1.8', objectpath '/big'),)\" ;;",
        "  *--object-path\\ /tl\\ *GetChildren*) echo \"([(':1.8', objectpath '/t1'), (':1.8', objectpath '/t2'), (':1.8', objectpath '/t3')],)\" ;;",
        `  *--object-path\\ /big\\ *GetChildren*) echo "([${many}],)" ;;`,
        "  *--object-path\\ /t1\\ *GetExtents*) echo '((0, 60, 80, 30),)' ;;",
        "  *--object-path\\ /t2\\ *GetExtents*) echo '((80, 60, 80, 30),)' ;;",
        "  *--object-path\\ /t3\\ *GetExtents*) echo '((160, 60, 80, 30),)' ;;",
        "  *GetExtents*) echo '((500, 500, 10, 10),)' ;;",
        "  *--object-path\\ /w1\\ *GetChildren*|*--object-path\\ /t2\\ *GetChildren*|*--object-path\\ /m*GetChildren*) echo '([],)' ;;",
        "  *GetChildren*) echo \"([(':1.8', objectpath '/w1')],)\" ;;",
        "  *GetAccessibleAtPoint*) echo \"((':1.8', objectpath '/org/a11y/atspi/null'),)\" ;;",
        "  *--object-path\\ /tl\\ *GetRoleName*) echo \"('page tab list',)\" ;;",
        "  *--object-path\\ /big\\ *GetRoleName*) echo \"('list',)\" ;;",
        "  *GetRoleName*) echo \"('page tab',)\" ;;",
        "  *--object-path\\ /t2\\ *Name) echo \"(<'Inbox'>,)\" ;;",
        "  *Name) echo \"(<'Tabs'>,)\" ;;",
        "  *Description) echo \"(<''>,)\" ;;",
        "  *) exit 1 ;;",
        "esac",
        "",
      ].join("\n"));
      chmodSync(fake, 0o755);
      const window = { id: "0x1", bounds: { x: 0, y: 0, width: 400, height: 300 }, overrideRedirect: false, opaque: true, visible: true, owner: { pid: 4242 } };
      // The tab the point is in, not the list: a tab is what a click acts on.
      expect(await atspiElementAt({ x: 100, y: 80 }, window, [fake], LOOSE)).toEqual({ element: { role: "page tab", name: "Inbox" }, actionable: { role: "page tab", name: "Inbox" } });
      // A container of 300 children, none at the point: the probe stops at its bound, and the walk ends at the container.
      writeFileSync(log, "");
      expect(await atspiElementAt({ x: 100, y: 200 }, window, [fake], LOOSE)).toEqual({ element: { role: "list", name: "Tabs" } });
      const probes = readFileSync(log, "utf8").split("\n").filter((line) => line.includes("GetExtents")).length;
      expect(probes).toBeGreaterThan(0);
      expect(probes).toBeLessThanOrEqual(ATSPI_PROBE_CHILDREN);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!here.ready)(`the clipboard on X11 (CA-D06)${skipped}`, () => {
  it.skipIf(tool === undefined)(`is held by Yam's helper after a write, and another program pastes exactly what was written${tool === undefined ? " — skipped: neither xclip nor xsel is installed to paste with" : ""}`, async () => {
    const bench = await x11Bench({ display });
    try {
      const text = `Yam wrote this ✓ — ünïcode ${String(Date.now())}`;
      const wrote = await bench.x11.clipboard({ action: "write", text });
      expect(wrote.kept).toMatch(/another program copies/);
      expect(pasted()).toBe(text);
      // Its own read answers from what it holds, and names the helper as the holder.
      const read = await bench.x11.clipboard({ action: "read" });
      expect(read.text).toBe(text);
      expect(read.owner?.pid).toBe(bench.x11.pid);
      // Still there a while later: the helper keeps answering pastes from its event pump.
      await new Promise((done) => setTimeout(done, 500));
      expect(pasted()).toBe(text);
    } finally {
      await bench.dispose();
    }
  });

  it.skipIf(tool === undefined)(`lets go when another program copies, and reads that program's text, naming it${tool === undefined ? " — skipped: neither xclip nor xsel is installed" : ""}`, async () => {
    const bench = await x11Bench({ display });
    try {
      await bench.x11.clipboard({ action: "write", text: "first, from Yam" });
      const other = await copyElsewhere("then, from another program");
      const read = await bench.x11.clipboard({ action: "read" });
      expect(read.text).toBe("then, from another program");
      // The holder is the other program, by the X server's word (XRes), not the helper any more.
      expect(read.owner?.pid).toBe(other.pid);
      expect(read.owner?.pid).not.toBe(bench.x11.pid);
    } finally {
      await bench.dispose();
    }
  });

  /*
   * W4-75: the surface read a write back with a plain read, which asks the
   * selection's owner for its text: when another program took CLIPBOARD back
   * mid-write, Yam's helper sent it a SelectionRequest (UTF8_STRING) for an
   * agent allowed only to write (cx11b, cc10.mjs). The oracle is that
   * program's own log of the requests it received, never Yam's answer.
   */
  it("reads a write back from its own selection only: a program that takes CLIPBOARD back mid-write is never asked for its text, and the write is NOT_TAKEN (W4-75)", async () => {
    const bench = await x11Bench({ display });
    /*
     * Every other write's read-back waits until the other program has taken CLIPBOARD back (W5-1403): a retake after
     * the write's own check and before its read-back, on any machine. Left to the race alone, under load (32 busy
     * shells, no WM) the other program woke too late for any of 10 writes, 2 runs of 3, and the case proved nothing of
     * a retake mid-write. The rest still race it as it comes.
     */
    let readBackAfter: (() => Promise<void>) | undefined;
    const driver = new Proxy(bench.x11, {
      get(target, key) {
        if (key === "clipboard") {
          return async (op: Parameters<X11Driver["clipboard"]>[0]) => {
            const answer = await target.clipboard(op);
            if (op.action === "write") await readBackAfter?.();
            return answer;
          };
        }
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
    const { surface, state } = await surfaceOver(driver);
    try {
      const other = await clipboardFighter();
      const guard = { ...guardFor(undefined), clipboardWrite: true };
      const answers: unknown[] = [];
      // Each write makes the other program take it back; some take it after the write's own check, before its read-back.
      const retook = (): number => other.said().filter((one) => one.ev === "retook").length;
      const retaken = async (count: number): Promise<void> => {
        for (let wait = 0; wait < 300 && retook() < count; wait += 1) await new Promise((done) => setTimeout(done, 10));
      };
      for (let i = 0; i < 10; i += 1) {
        readBackAfter = i % 2 === 0 ? () => retaken(i + 1) : undefined;
        answers.push(await surface.clipboard({ action: "write", text: `Yam's ${String(i)}` }, { guard }).catch((error: unknown) => ({ threw: String(error) })));
        // The next write once the other program holds it again.
        for (let wait = 0; wait < 100 && retook() < i + 1; wait += 1) await new Promise((done) => setTimeout(done, 10));
      }
      await new Promise((done) => setTimeout(done, 300));
      const said = other.said();
      expect(said.filter((one) => one.ev === "retook").length, "times the other program took the clipboard back").toBe(10);
      /*
       * None of the SelectionRequests the other program received is the helper's. A desktop's clipboard manager asks
       * each new CLIPBOARD owner for its text, to keep a copy when the owner goes (GNOME Shell does: 55 requests in
       * one run, W5-413); those are the desktop's, by the X server's word on whose window asked, not Yam's. On a
       * server with none (Xvfb) there are no requests at all.
       */
      const requests = said.filter((one) => one.ev === "selreq");
      const askers = clientPids([...new Set(requests.map((one) => one.requestor!))]);
      const helpers = requests.filter((one) => askers[one.requestor!] === bench.x11.pid || askers[one.requestor!] === null);
      expect(helpers, `the SelectionRequests the other program received from the helper (pid ${String(bench.x11.pid)}) or a client the server does not name; all came from ${JSON.stringify(Object.fromEntries(Object.entries(askers).map(([window, pid]) => [window, commandOf(pid)])))}`).toEqual([]);
      // Every answer is a refusal NOT_TAKEN or a write that took — never a throw, even when the helper's own check saw it taken at once.
      for (const one of answers) expect(one).toSatisfy((a: { refused?: { code?: string }; result?: { verified?: boolean } }) => a.refused?.code === "NOT_TAKEN" || a.result?.verified === true);
      expect(answers.some((one) => (one as { refused?: { code?: string } }).refused?.code === "NOT_TAKEN"), JSON.stringify(answers)).toBe(true);
      // Each write whose read-back came after the retake: NOT_TAKEN, read back from Yam's own selection, the other program not asked.
      for (let i = 0; i < 10; i += 2) expect((answers[i] as { refused?: { code?: string } }).refused?.code, `write ${String(i)}, read back after the retake: ${JSON.stringify(answers[i])}`).toBe("NOT_TAKEN");
    } finally {
      await bench.dispose();
      rmSync(state, { recursive: true, force: true });
    }
  }, 20_000);

  /*
   * What the design promises (KEPT, W5-1412): while the session is open the helper holds the text; once it ends, a
   * desktop that keeps the clipboard, as GNOME's mutter does, keeps a copy. The X server holds none of its own. So who
   * holds CLIPBOARD once the helper has ended is read from the server: nobody, and nothing pastes what it wrote; or a
   * desktop's own keeper, never the helper, with a window manager running, said by name. Under mutter the case failed
   * 3 of 3 while it asserted that nothing pastes: mutter had pasted its copy. The keeper is a desktop's own by name,
   * started before the helper, and none of Yam's processes (W5-1513): any program but the helper passed before.
   */
  it.skipIf(tool === undefined)(`keeps no copy in the X server: once the helper ends, nobody holds what it wrote, or a desktop's own keeper does (W5-1412)${tool === undefined ? " — skipped: neither xclip nor xsel is installed" : ""}`, async () => {
    const bench = await x11Bench({ display });
    try {
      const wrote = await bench.x11.clipboard({ action: "write", text: "gone with the helper" });
      expect(wrote.kept, "what the write says of where the text is kept").toMatch(/a desktop that keeps the clipboard, as GNOME does, keeps a copy/);
      const helper = bench.x11.pid;
      // Yam's processes while the helper runs: this one, which drives it, and every process either started, and theirs.
      const before = processTable();
      const yams = new Set([...family(process.pid, before), ...family(helper!, before)]);
      const helperStart = before.get(helper!)?.start;
      expect(helperStart, "the helper's start, by /proc").toBeTypeOf("number");
      await bench.x11.close();
      const gone = (): boolean => {
        try {
          process.kill(helper!, 0);
          return false;
        } catch {
          return true;
        }
      };
      for (let wait = 0; wait < 100 && !gone(); wait += 1) await new Promise((done) => setTimeout(done, 20));
      expect(gone(), "the helper has ended").toBe(true);
      // A desktop's keeper takes CLIPBOARD once its owner's window goes: up to 2 s for it, read every 100 ms. mutter
      // took it in 3 runs of 3 of rg's, and in 1 of 5 of e1's: it does not always make a copy, so either way is allowed.
      const ownerNow = (): string => spawnSync(findPython() ?? "python3", ["-I", "-c", CLIPBOARD_OWNER], { encoding: "utf8", env: xEnv(display), timeout: 5_000 }).stdout.trim();
      let owner = ownerNow();
      for (let wait = 0; wait < 20 && owner === "none"; wait += 1) {
        await new Promise((done) => setTimeout(done, 100));
        owner = ownerNow();
      }
      // Who holds it, read before anything pastes: a holder that pastes once and ends would be gone by then.
      const pid = owner === "none" ? null : (clientPids([owner])[owner] ?? null);
      const now = processTable();
      const args = tool === "xclip" ? ["-selection", "clipboard", "-o"] : ["--clipboard", "--output"];
      const read = spawnSync(tool!, args, { encoding: "utf8", env: xEnv(display), timeout: 5_000 });
      if (owner === "none") {
        // Nobody holds CLIPBOARD now, so nothing is pasted.
        process.stderr.write(`[W5-1412] CLIPBOARD after the helper ended: held by nobody for 2 s, and nothing pastes it\n`);
        expect(read.stdout).not.toBe("gone with the helper");
        return;
      }
      // A copy is only a desktop's own keeper's (W5-1513): a program the server names, never the helper, any process it
      // started (a child it left holding a copy is reparented once it ends, so the start says it too: a desktop's keeper
      // ran before the helper did) or any other of Yam's; and a keeper by name, with a window manager running.
      const line = pid === null ? [] : lineage(pid, now);
      const said = line.map((one) => `${now.get(one)?.comm ?? "?"}(${String(one)})`).join(" < ");
      const name = pid === null ? undefined : now.get(pid)?.comm;
      process.stderr.write(`[W5-1412] CLIPBOARD after the helper ended: held by ${name ?? "no process"} (${commandOf(pid)}, window ${owner}; ${said}), which pastes ${JSON.stringify(read.stdout.slice(0, 40))}\n`);
      expect(pid, `held by a program the X server names (window ${owner})`).not.toBeNull();
      expect(pid, "never the helper that ended").not.toBe(helper);
      expect(line.filter((one) => yams.has(one)), `held by none of Yam's processes, nor one they started: ${said}`).toEqual([]);
      expect((now.get(pid!)?.start ?? Infinity) < helperStart!, `held by a program that ran before the helper did, as a desktop's keeper does: ${said}`).toBe(true);
      expect(KEEPERS, `held by a desktop's own keeper (${KEEPERS.join(", ")}), not ${name ?? "?"}: ${said}`).toContain(name);
      expect(windowManagerRuns(display), `a copy is a desktop's: ${name ?? "?"} holds it with no window manager running`).toBe(true);
    } finally {
      await bench.dispose();
    }
  });
});

describe.skipIf(!here.ready || managed)(`windows with no window manager (CA-D06)${here.ready ? (managed ? " — skipped: a window manager runs here; run with --wm none" : "") : skipped}`, () => {
  it("reads a window's bounds and state from the X server", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 120, y: 110, width: 300, height: 200 });
      const status = await bench.x11.windowStatus(mine.id);
      expect(status.state).toBe("normal");
      expect(status.window?.bounds).toEqual(mine.box);
      expect(status.window?.owner?.pid).toBe(bench.apps.in.pid);
      expect(await bench.x11.windowStatus("0x7fffffff")).toEqual({ state: "closed", focused: false });
    } finally {
      await bench.dispose();
    }
  });

  it("moves, resizes and gives the keyboard to a window directly, each read back exactly", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 300, height: 200 });
      const guard = guardFor({ pids: [bench.apps.in.pid] });
      expect(await bench.x11.changeWindow(mine.id, { action: "move", to: { x: 340, y: 260 } }, guard)).toEqual({ sent: true });
      let status = await readBack(bench.x11, mine.id, (one) => one.window?.bounds.x === 340);
      expect(status.window?.bounds).toEqual({ x: 340, y: 260, width: 300, height: 200 });
      expect(await bench.x11.changeWindow(mine.id, { action: "resize", size: { width: 420, height: 180 } }, guard)).toEqual({ sent: true });
      status = await readBack(bench.x11, mine.id, (one) => one.window?.bounds.width === 420);
      expect(status.window?.bounds).toEqual({ x: 340, y: 260, width: 420, height: 180 });
      expect(await bench.x11.changeWindow(mine.id, { action: "focus" }, guard)).toEqual({ sent: true });
      status = await readBack(bench.x11, mine.id, (one) => one.focused);
      expect(status.focused).toBe(true);
    } finally {
      await bench.dispose();
    }
  });

  it("refuses minimising, maximising and restoring in words, as only a window manager does those, and nothing changes", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 300, height: 200 });
      const guard = guardFor({ pids: [bench.apps.in.pid] });
      for (const action of ["minimize", "maximize", "restore"] as const) {
        const changed = await bench.x11.changeWindow(mine.id, { action }, guard);
        expect(changed).toMatchObject({ sent: false, code: "NO_WINDOW_MANAGER" });
        expect((changed as { reason: string }).reason).toMatch(/no window manager on this screen/);
      }
      const status = await bench.x11.windowStatus(mine.id);
      expect(status.state).toBe("normal");
      expect(status.window?.bounds).toEqual(mine.box);
    } finally {
      await bench.dispose();
    }
  });

  it("closes a window that takes WM_DELETE_WINDOW, politely, and reads it gone", async () => {
    const bench = await x11Bench({ display });
    try {
      const polite = await politeWindow([200, 200, 240, 160]);
      const guard = guardFor({ pids: [polite.pid] });
      expect(await bench.x11.changeWindow(polite.id, { action: "close" }, guard)).toEqual({ sent: true });
      const status = await readBack(bench.x11, polite.id, (one) => one.state === "closed");
      expect(status.state).toBe("closed");
    } finally {
      await bench.dispose();
    }
  });

  it("refuses to close a window that does not take WM_DELETE_WINDOW, rather than force its program off the screen", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 300, height: 200 });
      const changed = await bench.x11.changeWindow(mine.id, { action: "close" }, guardFor({ pids: [bench.apps.in.pid] }));
      expect(changed).toMatchObject({ sent: false, code: "CANNOT_CLOSE" });
      await new Promise((done) => setTimeout(done, 300));
      expect((await bench.x11.windowStatus(mine.id)).state).toBe("normal");
    } finally {
      await bench.dispose();
    }
  });
});

describe.skipIf(!here.ready)(`a window whose application fixes its size, with or without a window manager (CA-D06, W4-72)${skipped}`, () => {
  it("keeps it its size, as a window manager would, and the surface fails the resize with what it read back (W4-76)", async () => {
    const bench = await x11Bench({ display });
    const { surface, state } = await surfaceOver(bench.x11);
    try {
      const fixed = await bench.open("in", { x: 500, y: 100, width: 300, height: 200 }, { fixed: true, decorated: managed });
      const answer = await surface.manageWindow({ action: "resize", window: fixed.id, size: { width: 400, height: 300 } }, { guard: guardFor({ pids: [bench.apps.in.pid] }) });
      // The oracle first: the X server says the window is the size its application fixed.
      expect(xwininfo(fixed.id)).toEqual(fixed.box);
      expect(answer).toMatchObject({ refused: { status: "failed", code: "NOT_TAKEN", details: { state: "normal", bounds: fixed.box } } });
    } finally {
      await bench.dispose();
      rmSync(state, { recursive: true, force: true });
    }
  }, 15_000);
});

describe.skipIf(!here.ready)(`the guard on windows (CA-D06)${skipped}`, () => {
  it("refuses another application's window OUT_OF_SCOPE, an excluded one EXCLUDED, and none at all without window.manage; nothing moves", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 300, height: 200 });
      const theirs = await bench.open("out", { x: 500, y: 100, width: 300, height: 200 });
      const move = { action: "move" as const, to: { x: 700, y: 500 } };
      expect(await bench.x11.changeWindow(theirs.id, move, guardFor({ pids: [bench.apps.in.pid] }))).toMatchObject({ sent: false, code: "OUT_OF_SCOPE" });
      expect(await bench.x11.changeWindow(mine.id, move, guardFor({ all: true }, { pids: [bench.apps.in.pid] }))).toMatchObject({ sent: false, code: "EXCLUDED" });
      // No `windows` in the guard set: nothing is covered.
      expect(await bench.x11.changeWindow(mine.id, move, guardFor(undefined))).toMatchObject({ sent: false, code: "OUT_OF_SCOPE" });
      await new Promise((done) => setTimeout(done, 300));
      expect((await bench.x11.windowStatus(theirs.id)).window?.bounds).toEqual(theirs.box);
      expect((await bench.x11.windowStatus(mine.id)).window?.bounds).toEqual(mine.box);
    } finally {
      await bench.dispose();
    }
  });

  /*
   * Its bench (four X clients and a helper) and the lookup's own bound (2.5 s of gdbus) outlast vitest's 5 s under load
   * (W5-1403: 32 busy shells, no WM, timed out at 5 s). The lookup's own bound is what is checked, with room for load.
   */
  it("says in words why no element is named at a point where the application publishes no accessibility tree", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 300, height: 200 });
      const window = (await bench.x11.windowStatus(mine.id)).window!;
      const asked = Date.now();
      const found = await bench.x11.elementAt({ x: 200, y: 200 }, window);
      expect(found.element).toBeUndefined();
      expect(Object.values(NO_ATSPI)).toContain(found.unavailable);
      expect(Date.now() - asked, "within the lookup's own 2.5 s, with room for load").toBeLessThan(6_000);
    } finally {
      await bench.dispose();
    }
  }, 30_000);
});

describe.skipIf(!here.ready || !managed)(`windows through a window manager (CA-D06, EWMH)${here.ready ? (managed ? "" : " — skipped: no window manager runs here; run with --wm openbox") : skipped}`, () => {
  it("moves and resizes through _NET_MOVERESIZE_WINDOW, the application's window landing exactly where asked", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 300, height: 200 }, { decorated: true });
      const guard = guardFor({ pids: [bench.apps.in.pid] });
      expect(await bench.x11.changeWindow(mine.id, { action: "move", to: { x: 360, y: 280 } }, guard)).toEqual({ sent: true });
      let status = await readBack(bench.x11, mine.id, (one) => one.window?.bounds.x === 360 && one.window.bounds.y === 280);
      expect(status.window?.bounds).toMatchObject({ x: 360, y: 280 });
      expect(await bench.x11.changeWindow(mine.id, { action: "resize", size: { width: 400, height: 220 } }, guard)).toEqual({ sent: true });
      status = await readBack(bench.x11, mine.id, (one) => one.window?.bounds.width === 400 && one.window.bounds.height === 220);
      expect(status.window?.bounds).toMatchObject({ width: 400, height: 220 });
    } finally {
      await bench.dispose();
    }
  });

  it("minimises, restores, maximises and gives the keyboard through the window manager, each read back from EWMH", async () => {
    const bench = await x11Bench({ display });
    try {
      const mine = await bench.open("in", { x: 100, y: 100, width: 300, height: 200 }, { decorated: true });
      const guard = guardFor({ pids: [bench.apps.in.pid] });
      expect(await bench.x11.changeWindow(mine.id, { action: "minimize" }, guard)).toEqual({ sent: true });
      expect((await readBack(bench.x11, mine.id, (one) => one.state === "minimized")).state).toBe("minimized");
      expect(await bench.x11.changeWindow(mine.id, { action: "restore" }, guard)).toEqual({ sent: true });
      expect((await readBack(bench.x11, mine.id, (one) => one.state === "normal")).state).toBe("normal");
      expect(await bench.x11.changeWindow(mine.id, { action: "maximize" }, guard)).toEqual({ sent: true });
      expect((await readBack(bench.x11, mine.id, (one) => one.state === "maximized")).state).toBe("maximized");
      expect(await bench.x11.changeWindow(mine.id, { action: "restore" }, guard)).toEqual({ sent: true });
      expect((await readBack(bench.x11, mine.id, (one) => one.state === "normal")).state).toBe("normal");
      expect(await bench.x11.changeWindow(mine.id, { action: "focus" }, guard)).toEqual({ sent: true });
      expect((await readBack(bench.x11, mine.id, (one) => one.focused)).focused).toBe(true);
    } finally {
      await bench.dispose();
    }
  });

  it("answers a restore, and a maximise, with where the window is once it has settled, as the X server reads it (W4-73)", async () => {
    const bench = await x11Bench({ display });
    const { surface, state } = await surfaceOver(bench.x11);
    try {
      const mine = await bench.open("in", { x: 150, y: 120, width: 350, height: 250 }, { decorated: true });
      const guard = guardFor({ pids: [bench.apps.in.pid] });
      for (let round = 0; round < 3; round += 1) {
        expect(await surface.manageWindow({ action: "minimize", window: mine.id }, { guard })).toMatchObject({ result: { state: "minimized" } });
        const restored = await surface.manageWindow({ action: "restore", window: mine.id }, { guard });
        expect(restored).toMatchObject({ result: { state: "normal", verified: true } });
        expect("result" in restored ? restored.result.bounds : undefined).toEqual(xwininfo(mine.id));
      }
      const maximised = await surface.manageWindow({ action: "maximize", window: mine.id }, { guard });
      expect(maximised).toMatchObject({ result: { state: "maximized", verified: true } });
      expect("result" in maximised ? maximised.result.bounds : undefined).toEqual(xwininfo(mine.id));
      const back = await surface.manageWindow({ action: "restore", window: mine.id }, { guard });
      expect("result" in back ? back.result.bounds : undefined).toEqual(xwininfo(mine.id));
    } finally {
      await bench.dispose();
      rmSync(state, { recursive: true, force: true });
    }
  }, 30_000);

  it("closes through _NET_CLOSE_WINDOW only a window that takes WM_DELETE_WINDOW, so the manager never kills a program", async () => {
    const bench = await x11Bench({ display });
    try {
      const polite = await politeWindow([200, 200, 240, 160]);
      expect(await bench.x11.changeWindow(polite.id, { action: "close" }, guardFor({ pids: [polite.pid] }))).toEqual({ sent: true });
      expect((await readBack(bench.x11, polite.id, (one) => one.state === "closed")).state).toBe("closed");
      const mine = await bench.open("in", { x: 100, y: 100, width: 300, height: 200 }, { decorated: true });
      expect(await bench.x11.changeWindow(mine.id, { action: "close" }, guardFor({ pids: [bench.apps.in.pid] }))).toMatchObject({ sent: false, code: "CANNOT_CLOSE" });
    } finally {
      await bench.dispose();
    }
  });
});
