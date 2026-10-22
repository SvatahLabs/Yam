/**
 * W3A-90: how long a frame takes with many windows, on one monitor and on two
 * (CA-D07). A measurement, not a check: it runs when `YAM_X11_WALK=1`, and
 * writes each count's p50 and p95 to the report beside the 300 ms budget.
 *
 * Wave 3a's verification saw 350–470 ms under openbox with about 3,500
 * windows: one request per window walked under the grab. Here one client maps
 * N small windows, each with its `_NET_WM_PID`, on an X server of this file's
 * own (2304×800, `-noreset`), with openbox on it when the suite runs with one
 * — which frames each, so the walk sees about twice as many — and with two
 * RandR monitors set on it for the second pass.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { takeFrame } from "../../src/capture.js";
import { X11Driver } from "../../src/drivers/x11.js";
import { x11Here } from "./bench.js";

const here = x11Here();
const wanted = process.env["YAM_X11_WALK"] === "1";
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};

/** One client mapping `count` windows, each 40×30 and named by its pid; "ready" once the server has them. */
const WINDOWS = String.raw`
import ctypes as C, os, sys
x = C.CDLL("libX11.so.6")
x.XOpenDisplay.restype = C.c_void_p; x.XOpenDisplay.argtypes = [C.c_char_p]
x.XDefaultRootWindow.restype = C.c_ulong; x.XDefaultRootWindow.argtypes = [C.c_void_p]
x.XCreateSimpleWindow.restype = C.c_ulong
x.XCreateSimpleWindow.argtypes = [C.c_void_p, C.c_ulong, C.c_int, C.c_int, C.c_uint, C.c_uint, C.c_uint, C.c_ulong, C.c_ulong]
x.XInternAtom.restype = C.c_ulong; x.XInternAtom.argtypes = [C.c_void_p, C.c_char_p, C.c_int]
x.XChangeProperty.argtypes = [C.c_void_p, C.c_ulong, C.c_ulong, C.c_ulong, C.c_int, C.c_int, C.c_void_p, C.c_int]
x.XMapWindow.argtypes = [C.c_void_p, C.c_ulong]; x.XSync.argtypes = [C.c_void_p, C.c_int]
d = x.XOpenDisplay(None); root = x.XDefaultRootWindow(d)
pid_atom = x.XInternAtom(d, b"_NET_WM_PID", 0); cardinal = x.XInternAtom(d, b"CARDINAL", 0)
pid = (C.c_ulong * 1)(os.getpid())
count = int(sys.argv[1])
for i in range(count):
    w = x.XCreateSimpleWindow(d, root, (i * 47) % 2260, (i * 31) % 760, 40, 30, 0, 0, 0xffffff)
    x.XChangeProperty(d, w, pid_atom, cardinal, 32, 0, pid, 1)
    x.XMapWindow(d, w)
x.XSync(d, 0)
print("ready", flush=True)
sys.stdin.read()
`;

function freeDisplay(): string | undefined {
  for (let n = 95; n > 80; n -= 1) if (!existsSync(`/tmp/.X11-unix/X${String(n)}`) && !existsSync(`/tmp/.X${String(n)}-lock`)) return `:${String(n)}`;
  return undefined;
}

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

describe.skipIf(!here.ready || !wanted)(`a frame's time with many windows (W3A-90)${wanted ? "" : " — skipped: YAM_X11_WALK=1 runs it"}`, () => {
  const display = freeDisplay();
  const started: ChildProcess[] = [];
  const state = mkdtempSync(join(tmpdir(), "yam-x11-walk-"));
  const env = { ...process.env, DISPLAY: display ?? "" };
  const wm = process.env["YAM_X11_WM"] === "openbox" ? "openbox" : "none";

  beforeAll(async () => {
    if (display === undefined) throw new Error("no free display number from :95 down");
    started.push(spawn("Xvfb", [display, "-screen", "0", "2304x800x24", "-ac", "-noreset"], { stdio: "ignore" }));
    for (let i = 0; i < 100 && spawnSync("xdpyinfo", [], { env }).status !== 0; i += 1) await wait(100);
    if (wm === "openbox") {
      started.push(spawn("openbox", ["--sm-disable"], { env, stdio: "ignore" }));
      for (let i = 0; i < 100 && !/window id/.test(spawnSync("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { env, encoding: "utf8" }).stdout); i += 1) await wait(100);
    }
  }, 60_000);

  afterAll(() => {
    for (const child of started.reverse()) child.kill("SIGTERM");
    rmSync(state, { recursive: true, force: true });
  });

  /** The server's windows, all of them, as the walk meets them. */
  const windowsOnServer = (): number => spawnSync("xwininfo", ["-root", "-tree"], { env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout.split("\n").filter((line) => /^\s+0x[0-9a-f]+ /.test(line)).length;

  for (const count of [1, 50, 3500]) {
    it(`frames with ${String(count)} windows mapped, on one monitor and on two`, async () => {
      const client = spawn("python3", ["-c", WINDOWS, String(count)], { env, stdio: ["pipe", "pipe", "inherit"] });
      started.push(client);
      await new Promise<void>((ready, failed) => {
        client.stdout.on("data", (chunk: Buffer) => /ready/.test(chunk.toString()) && ready());
        client.on("exit", (code) => failed(new Error(`the window client ended (${String(code)})`)));
      });
      // Openbox frames each one in its own time; settled when the count stops moving.
      let seen = -1;
      for (let i = 0; i < 120; i += 1) {
        await wait(wm === "openbox" ? 1000 : 200);
        const now = windowsOnServer();
        if (now === seen) break;
        seen = now;
      }
      const driver = new X11Driver({ display: display!, stateDir: state });
      await driver.start();
      try {
        for (const monitors of [1, 2]) {
          if (monitors === 2) {
            spawnSync("xrandr", ["--setmonitor", "yam-left", "1280/300x800/200+0+0", "screen"], { env });
            spawnSync("xrandr", ["--setmonitor", "yam-right", "1024/300x768/200+1280+0", "none"], { env });
          }
          const listed = await driver.monitors();
          expect(listed).toHaveLength(monitors);
          const guard = { view: { pids: [client.pid!] }, excluded: {} };
          const times: number[] = [];
          for (let i = 0; i < 23; i += 1) {
            const started = performance.now();
            await takeFrame(driver, { display: listed[i % listed.length]!.id }, guard);
            if (i >= 3) times.push(performance.now() - started);
          }
          times.sort((a, b) => a - b);
          const p = (q: number): number => Math.round(times[Math.min(times.length - 1, Math.ceil(q * times.length) - 1)]!);
          note(
            `walk\t${wm}\t${String(count)} windows mapped, ${String(seen)} on the server\t${String(monitors)} monitor(s)\tp50 ${String(p(0.5))} ms\tp95 ${String(p(0.95))} ms\tmax ${String(Math.round(times.at(-1)!))} ms\t${p(0.95) > 300 ? "over" : "within"} the 300 ms budget\tload ${loadavg().map((one) => one.toFixed(2)).join(" ")}`,
          );
          if (monitors === 2) {
            spawnSync("xrandr", ["--delmonitor", "yam-right"], { env });
            spawnSync("xrandr", ["--delmonitor", "yam-left"], { env });
          }
        }
      } finally {
        await driver.close();
        client.stdin.end();
        client.kill("SIGTERM");
      }
    }, 600_000);
  }
});
