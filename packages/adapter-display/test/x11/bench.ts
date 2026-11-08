/**
 * A conformance bench on a real X server (CA-K04): the X11 driver, and
 * applications that are separate processes the X server tells apart, each an
 * X client of its own (`oracle-client.py`) logging what its windows receive.
 *
 * - `in` and `out`: two processes, so two owners by the X Resource
 *   extension.
 * - `spoof`: a window of `out`'s process that writes `in`'s pid into
 *   `_NET_WM_PID` and `in`'s class into `WM_CLASS`.
 * - `unattributed`: a client connected over TCP, which the server cannot give
 *   a pid for (`XResQueryClientIds` answers none) — when the server listens on
 *   TCP; otherwise the case that needs it says so and is skipped.
 * - A window with a border (override-redirect, so a window manager leaves its
 *   border alone), a child of another application's window, and a window
 *   with a hole in its bounding shape (SHAPE): what any X client may make.
 * - A person's pointer: the `person` client's own XTEST motion.
 * - What is down on the server: `xinput query-state`, by the server's word.
 *
 * Linux only, with `DISPLAY` naming a server this test may drive: an
 * injecting helper never runs on a display a person uses (working rule 6).
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { BenchCannot, type BenchWindow, type BenchWindowOptions, type DriverBench, type OracleEvent } from "../../src/conformance.js";
import { X11Driver, findPython, type X11DriverOptions } from "../../src/drivers/x11.js";
import type { Box, DisplayPoint, ProcessIdentity } from "../../src/types.js";
import { executableFingerprint } from "@svatah/yam-surface";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ORACLE_CLIENT = join(HERE, "oracle-client.py");

/** What an X client of a test's needs to reach `display`: it, and the server's authority file when it has one (`xvfb-run` does). */
export function xEnv(display: string): NodeJS.ProcessEnv {
  return { DISPLAY: display, PATH: "/usr/bin:/bin", ...(process.env["XAUTHORITY"] === undefined ? {} : { XAUTHORITY: process.env["XAUTHORITY"] }) };
}

/**
 * Whether a window manager runs on `display` (EWMH): the root's
 * `_NET_SUPPORTING_WM_CHECK` names a window that still exists and names
 * itself. A manager that exits can leave the root's property behind, naming a
 * window that is gone (W5-1250), so the property alone is not enough.
 */
export function windowManagerRuns(display: string): boolean {
  const named = (args: string[]): string | undefined => /window id # (0x[0-9a-f]+)/i.exec(spawnSync("xprop", args, { encoding: "utf8", env: xEnv(display) }).stdout ?? "")?.[1];
  const check = named(["-root", "_NET_SUPPORTING_WM_CHECK"]);
  return check !== undefined && named(["-id", check, "_NET_SUPPORTING_WM_CHECK"]) === check;
}

/**
 * Whether another client holds the pointer (an active grab) on `display`, as the helper judges one: a grab of our own
 * that does not take (AlreadyGrabbed, or frozen); one that takes is let go at once.
 */
export function pointerGrabbed(display: string): boolean {
  const program = [
    "import ctypes, sys",
    "x = ctypes.CDLL('libX11.so.6')",
    "x.XOpenDisplay.restype = ctypes.c_void_p; x.XOpenDisplay.argtypes = [ctypes.c_char_p]",
    "x.XDefaultRootWindow.restype = ctypes.c_ulong; x.XDefaultRootWindow.argtypes = [ctypes.c_void_p]",
    "x.XGrabPointer.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_uint, ctypes.c_int, ctypes.c_int, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong]",
    "x.XUngrabPointer.argtypes = [ctypes.c_void_p, ctypes.c_ulong]; x.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]",
    "d = x.XOpenDisplay(None)",
    "got = x.XGrabPointer(d, x.XDefaultRootWindow(d), 0, 0, 1, 1, 0, 0, 0)",
    "x.XUngrabPointer(d, 0); x.XSync(d, 0)",
    "print('held' if got != 0 else 'free')",
  ].join("\n");
  return spawnSync(findPython() ?? "python3", ["-I", "-c", program], { encoding: "utf8", env: xEnv(display) }).stdout.trim() === "held";
}

/** A client: one process, one application. */
export class OracleClient {
  private readonly lines: string[] = [];
  private readonly waiting: Array<(line: string) => void> = [];
  private seq = 0;
  pid = 0;

  private constructor(readonly child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const next = this.waiting.shift();
      if (next !== undefined) next(line);
      else this.lines.push(line);
    });
    child.stderr.on("data", (chunk) => process.stderr.write(`[oracle ${String(child.pid)}] ${String(chunk)}`));
  }

  static async start(display: string): Promise<OracleClient> {
    const python = findPython() ?? "python3";
    const child = spawn(python, ["-I", ORACLE_CLIENT], { env: xEnv(display), stdio: ["pipe", "pipe", "pipe"] });
    const client = new OracleClient(child);
    const ready = JSON.parse(await client.next()) as { ready: boolean; pid: number; error?: string };
    if (!ready.ready) throw new Error(`the oracle client could not reach ${display}: ${ready.error ?? ""}`);
    client.pid = ready.pid;
    return client;
  }

  private next(): Promise<string> {
    const line = this.lines.shift();
    if (line !== undefined) return Promise.resolve(line);
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`oracle ${String(this.child.pid)} did not answer`)), 15_000);
      this.waiting.push((one) => {
        clearTimeout(timer);
        done(one);
      });
    });
  }

  async ask<T = Record<string, unknown>>(command: Record<string, unknown>): Promise<T> {
    const seq = (this.seq += 1);
    this.child.stdin.write(`${JSON.stringify({ ...command, seq })}\n`);
    for (;;) {
      const answer = JSON.parse(await this.next()) as Record<string, unknown>;
      if (answer["seq"] !== seq) continue;
      if (typeof answer["error"] === "string") throw new Error(`oracle ${command["op"] as string}: ${answer["error"]}`);
      return answer as T;
    }
  }

  async end(): Promise<void> {
    this.child.stdin.end();
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        this.child.kill("SIGKILL");
        done();
      }, 2_000);
      this.child.once("exit", () => {
        clearTimeout(timer);
        done();
      });
    });
  }
}

/** A process's start, as /proc says: with the pid, its identity. */
export function startOf(pid: number): string | undefined {
  try {
    const text = readFileSync(`/proc/${String(pid)}/stat`, "utf8");
    return text.slice(text.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
}

function identity(pid: number): ProcessIdentity {
  const start = startOf(pid);
  let executable: string | undefined;
  try {
    executable = readlinkSync(`/proc/${String(pid)}/exe`);
  } catch {
    // Not readable here: a case that needs it says so.
  }
  let name: string | undefined;
  try {
    name = readFileSync(`/proc/${String(pid)}/comm`, "utf8").trim();
  } catch {
    // Gone.
  }
  const fingerprint = executableFingerprint(`/proc/${String(pid)}/exe`);
  // What it descends from, as `pid@start`, itself first, as the helper reads it (CA-K05).
  const ancestors: string[] = [];
  for (let at = pid; at > 0 && ancestors.length < 64; ) {
    try {
      const rest = readFileSync(`/proc/${String(at)}/stat`, "utf8");
      const fields = rest.slice(rest.lastIndexOf(")") + 2).split(" ");
      ancestors.push(`${String(at)}@${fields[19] ?? ""}`);
      at = Number(fields[1]);
    } catch {
      break;
    }
  }
  return {
    pid,
    ...(start === undefined ? {} : { start }),
    ...(executable === undefined ? {} : { executable }),
    ...(name === undefined ? {} : { name }),
    ...(fingerprint === undefined ? {} : { fingerprint }),
    ...(ancestors.length === 0 ? {} : { ancestors }),
  };
}

/**
 * What is down on the server, by its own word (`xinput query-state`), on every
 * slave device: the XTEST keyboard and pointer every injecting client shares,
 * and the server's own. `query-state` cannot open a master device, and said
 * so on stderr — an oracle that read nothing there and answered "nothing is
 * down", whatever was. So a device it cannot read throws.
 */
export function serverPressed(display: string): { keys: string[]; buttons: number[] } {
  const env = { ...process.env, DISPLAY: display };
  const listed = spawnSync("xinput", ["list", "--short"], { encoding: "utf8", env }).stdout ?? "";
  const slaves = [...listed.matchAll(/id=(\d+)\s+\[slave\s+(keyboard|pointer)/g)].map((m) => m[1]!);
  if (slaves.length === 0) throw new Error(`xinput listed no devices on ${display}`);
  const keys = new Set<string>();
  const buttons = new Set<number>();
  for (const id of slaves) {
    const read = spawnSync("xinput", ["query-state", id], { encoding: "utf8", env });
    if (read.status !== 0) throw new Error(`xinput query-state ${id}: ${(read.stderr ?? "").trim()}`);
    for (const m of read.stdout.matchAll(/key\[(\d+)\]=down/g)) keys.add(m[1]!);
    for (const m of read.stdout.matchAll(/button\[(\d+)\]=down/g)) buttons.add(Number(m[1]));
  }
  return { keys: [...keys].sort(), buttons: [...buttons].sort() };
}

/** Whether this machine can run the X11 suite, and if not, why. */
export function x11Here(): { ready: boolean; why?: string; display?: string } {
  if (process.platform !== "linux") return { ready: false, why: `the X11 driver is Linux's; this host is ${process.platform}` };
  /*
   * These cases place windows, move the pointer and press keys on the whole
   * server: on one shared with every other package's tests, as `pnpm -r test`
   * under one `xvfb-run` shares it, another package's browser window lands on
   * theirs. They run on a server of their own, which the runner says it is.
   */
  if (process.env["YAM_X11_SUITE"] !== "1") return { ready: false, why: "the X11 suite runs on an X server of its own: node scripts/display-conformance.mjs" };
  const display = process.env["YAM_X11_DISPLAY"] ?? process.env["DISPLAY"];
  if (display === undefined || display === "") return { ready: false, why: "DISPLAY is not set: there is no X server to drive" };
  if (findPython() === undefined) return { ready: false, why: "there is no python3 in a system location" };
  const probe = spawnSync("xdpyinfo", ["-queryExtensions"], { encoding: "utf8", env: { ...process.env, DISPLAY: display } });
  if (probe.status !== 0) return { ready: false, why: `xdpyinfo could not reach ${display}: ${(probe.stderr ?? "").trim() || "it is not installed"}` };
  if (!/\bXTEST\b/.test(probe.stdout)) return { ready: false, why: `${display} has no XTEST extension` };
  // The cases place windows for a 1280×800 screen, and capture reads 24-bit TrueColor.
  const info = spawnSync("xdpyinfo", [], { encoding: "utf8", env: { ...process.env, DISPLAY: display } }).stdout;
  const size = /dimensions:\s+(\d+)x(\d+)/.exec(info);
  const depth = /depth of root window:\s+(\d+)/.exec(info)?.[1];
  if (size === null || Number(size[1]) < 1280 || Number(size[2]) < 800 || depth !== "24") {
    return { ready: false, why: `${display} is ${size === null ? "of no size xdpyinfo could read" : `${size[1]}×${size[2]}`} at ${depth ?? "?"} bits; the suite needs at least 1280×800 at 24` };
  }
  if (!/\bX-Resource\b/.test(probe.stdout)) return { ready: false, why: `${display} has no X Resource extension` };
  if (spawnSync("sh", ["-c", "ls /usr/lib/*/libXRes.so.1 /usr/lib/libXRes.so.1 2>/dev/null"], { encoding: "utf8" }).stdout.trim() === "") {
    return { ready: false, why: "libXRes.so.1 is not installed (Debian and Ubuntu: libxres1), so no window can be attributed" };
  }
  if (spawnSync("xinput", ["--version"], { encoding: "utf8" }).status !== 0) return { ready: false, why: "xinput is not installed: the oracle reads what is down from it" };
  return { ready: true, display };
}

/** Whether the server listens on TCP, so a client can connect that it cannot give a pid for. */
function tcpDisplay(display: string): string | undefined {
  const number = /^:(\d+)/.exec(display)?.[1];
  if (number === undefined) return undefined;
  const probe = spawnSync("xdpyinfo", ["-display", `127.0.0.1:${number}`], { encoding: "utf8" });
  return probe.status === 0 ? `127.0.0.1:${number}` : undefined;
}

export interface X11BenchOptions {
  readonly display: string;
  readonly driver?: Partial<X11DriverOptions>;
}

/** A bench on `display`: the X11 driver and three oracle clients. */
export async function x11Bench(options: X11BenchOptions): Promise<DriverBench & { readonly state: string; readonly x11: X11Driver; readonly clients: OracleClient[] }> {
  const { display } = options;
  const state = mkdtempSync(join(tmpdir(), "yam-x11-bench-"));
  const driver = new X11Driver({ display, stateDir: state, ...options.driver });
  const inApp = await OracleClient.start(display);
  const outApp = await OracleClient.start(display);
  const person = await OracleClient.start(display);
  const tcp = tcpDisplay(display);
  const remote = tcp === undefined ? undefined : await OracleClient.start(tcp);
  const clients = [inApp, outApp, person, ...(remote === undefined ? [] : [remote])];
  await driver.start();
  const owner = new Map<string, OracleClient>();
  const ofWindow = (window: BenchWindow): OracleClient => owner.get(window.id)!;
  const held: Array<() => Promise<void>> = [];
  const bench = {
    name: "x11",
    driver,
    x11: driver,
    state,
    clients,
    apps: { in: identity(inApp.pid), out: identity(outApp.pid) },
    async open(app: "in" | "out" | "unattributed" | "spoof", box: Box, options: BenchWindowOptions = {}): Promise<BenchWindow> {
      const client = app === "in" ? inApp : app === "unattributed" ? remote : outApp;
      if (client === undefined) throw new BenchCannot("the X server does not listen on TCP, so no client it cannot attribute can be made here");
      const colour = options.colour ?? (app === "in" ? 0x2e8b57 : app === "out" ? 0xb22222 : app === "spoof" ? 0x8b008b : 0x444444);
      // A child's place is its parent's: the box asked for is in display units, from where the parent is.
      const parent = options.inside;
      const at = parent === undefined ? box : { ...box, x: box.x - parent.box.x, y: box.y - parent.box.y };
      const answer = await client.ask<{ id: string; box: [number, number, number, number]; border?: number }>({
        op: "open",
        box: [at.x, at.y, at.width, at.height],
        colour,
        title: app,
        ...(app === "spoof" ? { claims: { pid: inApp.pid, class: `oracle-${String(inApp.pid)}` } } : {}),
        ...(parent === undefined ? {} : { parent: parent.id }),
        ...(options.border === undefined ? {} : { border: options.border, overrideRedirect: true }),
        // An on-screen display's: no input shape at all, and no window manager's frame, whose own input would take the click.
        ...(options.clickThrough === true ? { inputShapeEmpty: true, overrideRedirect: true } : {}),
        ...(options.fixed === true ? { fixed: true } : {}),
        ...(options.hole === undefined ? {} : { shapeHole: [options.hole.x - box.x, options.hole.y - box.y, options.hole.width, options.hole.height] }),
      });
      owner.set(answer.id, client);
      // A window manager may take a top-level window's border away: mutter sets every one to 0, override-redirect ones
      // too (W5-413). A case about a border cannot be arranged there, and says so rather than clicking on nothing.
      if (options.border !== undefined && answer.border !== undefined && answer.border !== options.border.width) {
        await client.ask({ op: "close", id: answer.id });
        throw new BenchCannot(`the window manager here set a new window's ${String(options.border.width)} px border to ${String(answer.border)} px (mutter does that to every top-level window), so no window border of another application's can lie over the in-scope window`);
      }
      const [x, y, width, height] = answer.box;
      // The window manager's frame around it, read by the client itself: the root's child that holds it, when that is not the window.
      const frame = options.decorated === true ? (await client.ask<{ frame: [number, number, number, number] | null }>({ op: "frame", id: answer.id })).frame : null;
      return { id: answer.id, box: { x, y, width, height }, ...(frame === null ? {} : { frame: { x: frame[0], y: frame[1], width: frame[2], height: frame[3] } }) };
    },
    async move(window: BenchWindow, box: Box) {
      await ofWindow(window).ask({ op: "move", id: window.id, box: [box.x, box.y, box.width, box.height] });
    },
    async raise(window: BenchWindow) {
      await ofWindow(window).ask({ op: "raise", id: window.id });
    },
    async close(window: BenchWindow) {
      await ofWindow(window).ask({ op: "close", id: window.id });
    },
    async focus(window: BenchWindow | "pointer-root") {
      if (window === "pointer-root") await inApp.ask({ op: "focus", id: "pointer-root" });
      else await ofWindow(window).ask({ op: "focus", id: window.id });
    },
    async movePointer(point: DisplayPoint) {
      await person.ask({ op: "pointer", x: point.x, y: point.y });
    },
    async focusAfterKeys(from: BenchWindow, count: number, to: BenchWindow) {
      await ofWindow(from).ask({ op: "focusAfterKeys", from: from.id, count, to: to.id });
    },
    async raiseOnPress(from: BenchWindow, to: BenchWindow) {
      await ofWindow(from).ask({ op: "raiseOnPress", from: from.id, to: to.id });
    },
    async grab(kind: "pointer" | "keyboard", by: BenchWindow) {
      const client = ofWindow(by);
      const answer = await client.ask<{ status: number }>({ op: "grab", kind, id: by.id });
      if (answer.status !== 0) throw new Error(`the oracle could not take a ${kind} grab (status ${String(answer.status)})`);
      return async () => {
        await client.ask({ op: "ungrab", kind });
      };
    },
    async holdKey(keysym: string) {
      await person.ask({ op: "holdKey", keysym, down: true });
      const letGo = async (): Promise<void> => {
        await person.ask({ op: "holdKey", keysym, down: false });
      };
      held.push(letGo);
      return letGo;
    },
    async received(window: BenchWindow): Promise<OracleEvent[]> {
      return (await ofWindow(window).ask<{ events: OracleEvent[] }>({ op: "log", id: window.id })).events;
    },
    async where(window: BenchWindow) {
      // The oracle client's own reading of the X server, not the driver's (W4-36).
      const answer = await ofWindow(window).ask<{ box?: [number, number, number, number]; focused?: boolean; gone?: boolean }>({ op: "where", id: window.id });
      if (answer.gone === true || answer.box === undefined) return undefined;
      const [x, y, width, height] = answer.box;
      return { box: { x, y, width, height }, focused: answer.focused === true };
    },
    async clear() {
      for (const client of clients) await client.ask({ op: "clear" });
    },
    async pressed() {
      return serverPressed(display);
    },
    async settle() {
      await new Promise((done) => setTimeout(done, 60));
      for (const client of clients) await client.ask({ op: "ping" });
    },
    async stop() {
      // The way `yam stop` stops: the stop on disk, then SIGUSR2 to the helper, directly.
      const { mkdirSync, writeFileSync } = await import("node:fs");
      mkdirSync(join(state, "access"), { recursive: true, mode: 0o700 });
      writeFileSync(join(state, "access", "stop.json"), `${JSON.stringify({ schemaVersion: 1, global: true, agents: [], by: "the X11 bench", at: new Date().toISOString() })}\n`, { mode: 0o600 });
      if (driver.pid !== undefined) process.kill(driver.pid, "SIGUSR2");
    },
    async disconnect() {
      await driver.close();
    },
    async unproducible() {
      // Every keycode with no symbol given one, so a character the layout lacks has nowhere to go; put back in dispose.
      const map = spawnSync("xmodmap", ["-pke"], { encoding: "utf8", env: { ...process.env, DISPLAY: display } }).stdout ?? "";
      const spare = [...map.matchAll(/^keycode\s+(\d+) =\s*$/gm)].map((m) => m[1]!);
      if (spare.length === 0) return "\u2603";
      const run = (expression: string): void => void spawnSync("xmodmap", ["-e", expression], { env: { ...process.env, DISPLAY: display } });
      for (const keycode of spare) run(`keycode ${keycode} = F35`);
      held.push(async () => {
        for (const keycode of spare) run(`keycode ${keycode} =`);
      });
      return "\u2603";
    },
    async dispose() {
      for (const letGo of held) await letGo().catch(() => undefined);
      await driver.close().catch(() => undefined);
      for (const client of clients) await client.end();
      rmSync(state, { recursive: true, force: true });
    },
  } satisfies DriverBench & { state: string; x11: X11Driver; clients: OracleClient[] };
  return bench;
}
