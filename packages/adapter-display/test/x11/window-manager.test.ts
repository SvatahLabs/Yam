/**
 * How the X11 suite tells a window manager runs (W5-1250): after openbox
 * exited, the root's `_NET_SUPPORTING_WM_CHECK` was still there, naming a
 * window that was gone, and the cases that need a window manager ran and
 * failed. On an X server of this test's own, kept from resetting by a plain
 * client: a stand-in manager names itself, then exits without taking the
 * root's property away.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { findPython } from "../../src/drivers/x11.js";
import { windowManagerRuns, x11Here, xEnv } from "./bench.js";

const here = x11Here();
const haveXvfb = here.ready && spawnSync("sh", ["-c", "command -v Xvfb"], { encoding: "utf8" }).stdout.trim() !== "";

/** A stand-in window manager: its check window names itself, and the root names it (EWMH); it exits, leaving the root's property, when stdin closes. */
const MANAGER = String.raw`
import ctypes as C, sys
x = C.CDLL("libX11.so.6")
x.XOpenDisplay.restype = C.c_void_p; x.XOpenDisplay.argtypes = [C.c_char_p]
x.XDefaultRootWindow.restype = C.c_ulong; x.XDefaultRootWindow.argtypes = [C.c_void_p]
x.XCreateSimpleWindow.restype = C.c_ulong
x.XCreateSimpleWindow.argtypes = [C.c_void_p, C.c_ulong, C.c_int, C.c_int, C.c_uint, C.c_uint, C.c_uint, C.c_ulong, C.c_ulong]
x.XInternAtom.restype = C.c_ulong; x.XInternAtom.argtypes = [C.c_void_p, C.c_char_p, C.c_int]
x.XChangeProperty.argtypes = [C.c_void_p, C.c_ulong, C.c_ulong, C.c_ulong, C.c_int, C.c_int, C.c_void_p, C.c_int]
x.XSync.argtypes = [C.c_void_p, C.c_int]
d = x.XOpenDisplay(None); root = x.XDefaultRootWindow(d)
check = x.XCreateSimpleWindow(d, root, -10, -10, 1, 1, 0, 0, 0)
supporting, window = x.XInternAtom(d, b"_NET_SUPPORTING_WM_CHECK", 0), x.XInternAtom(d, b"WINDOW", 0)
named = (C.c_ulong * 1)(check)
for on in (check, root):
    x.XChangeProperty(d, on, supporting, window, 32, 0, C.cast(named, C.c_void_p), 1)
x.XSync(d, 0)
print("managing", flush=True)
sys.stdin.read()
`;

const PLAIN = String.raw`
import ctypes, sys
x = ctypes.CDLL("libX11.so.6")
x.XOpenDisplay.restype = ctypes.c_void_p; x.XOpenDisplay.argtypes = [ctypes.c_char_p]
assert x.XOpenDisplay(None)
print("connected", flush=True)
sys.stdin.read()
`;

/** A python client of `program` on `display`, once it prints its first line; `end` closes its stdin and waits for it to exit. */
async function client(display: string, program: string): Promise<{ end: () => Promise<void> }> {
  const child = spawn(findPython() ?? "python3", ["-I", "-c", program], { env: xEnv(display), stdio: ["pipe", "pipe", "inherit"] });
  const ended = new Promise<void>((done) => child.once("exit", () => done()));
  await Promise.race([
    new Promise<void>((done) => createInterface({ input: child.stdout }).once("line", () => done())),
    ended.then(() => Promise.reject(new Error(`the client could not connect to ${display}`))),
  ]);
  return {
    end: async () => {
      child.stdin.end();
      await ended;
    },
  };
}

describe.skipIf(!haveXvfb)(`whether a window manager runs on X11 (W5-1250)${haveXvfb ? "" : ` — skipped: ${here.ready ? "no Xvfb here" : (here.why ?? "")}`}`, () => {
  it("is false once the manager has exited, though the root still names its check window", async () => {
    const number = [95, 96, 97].find((n) => !existsSync(`/tmp/.X${String(n)}-lock`) && !existsSync(`/tmp/.X11-unix/X${String(n)}`));
    if (number === undefined) throw new Error("no free display number from :95 to :97 for a server of this test's own");
    const display = `:${String(number)}`;
    const server = spawn("Xvfb", [display, "-screen", "0", "640x480x24", "-nolisten", "tcp"], { stdio: "ignore" });
    const gone = new Promise<void>((done) => server.once("exit", () => done()));
    try {
      for (let i = 0; i < 100 && spawnSync("xdpyinfo", ["-display", display], { stdio: "ignore" }).status !== 0; i += 1) await new Promise((done) => setTimeout(done, 100));
      const plain = await client(display, PLAIN); // so the server does not reset when the manager leaves
      try {
        expect(windowManagerRuns(display), "nothing manages a new server").toBe(false);
        const manager = await client(display, MANAGER);
        expect(windowManagerRuns(display), "the stand-in names itself").toBe(true);
        await manager.end();
        const root = spawnSync("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { encoding: "utf8", env: xEnv(display) }).stdout;
        expect(root, "the root still names the manager's check window").toMatch(/window id # 0x/);
        expect(windowManagerRuns(display), "the window it names is gone").toBe(false);
      } finally {
        await plain.end();
      }
    } finally {
      server.kill("SIGTERM");
      await gone;
    }
  }, 30_000);
});
