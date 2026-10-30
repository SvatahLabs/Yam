/**
 * A conformance bench on macOS (CA-D02): the macOS driver, and applications
 * that are separate processes the window server tells apart, each an AppKit
 * application of its own (`oracle.swift`) logging what its windows receive —
 * the X11 bench's twin (`../x11/bench.ts`).
 *
 * - `in` and `out`: two processes of one oracle binary, so two owners by the
 *   window server's pid and the kernel's start time.
 * - `spoof`: a window of `out`'s titled as `in` and with `in`'s process name,
 *   which is what a macOS window can claim.
 * - A window with a border (the window's own, outside its box) and a window
 *   with a hole (transparent, so a point there reaches what is below): what
 *   any macOS application may make.
 * - A person: a third oracle with no windows and no Dock icon, posting
 *   unstamped events at the HID tap — the pointer moved, a key held.
 * - What is down: the HID system's state, and what each oracle received
 *   pressed and not let go (the driver posts keys to a pid).
 * - A password field: an `NSSecureTextField` given the keyboard in a case's
 *   window, holding Secure Event Input, which the person — not the driver —
 *   reads held (`IsSecureEventInputEnabled`) before the case goes on (W4-89).
 *
 * What it cannot arrange it refuses with `BenchCannot`, saying why: what
 * macOS has none of — a window it cannot attribute, a window manager's frame,
 * a focus that follows the pointer — and what macOS has but this bench has no
 * fixture for: another application's view inside a window (a save panel,
 * ViewBridge's remote views; W4-93), and another program holding the pointer
 * or the keyboard (a captured display, an event tap that swallows input;
 * W4-119).
 *
 * In a macOS guest only, with `YAM_MACOS_LIVE=1` and `kern.hv_vmm_present` 1:
 * an injecting helper never runs on a Mac a person uses (working rule 6).
 */
import { execFileSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { BenchCannot, type BenchWindow, type BenchWindowOptions, type DriverBench, type OracleEvent } from "../../src/conformance.js";
import { MacDriver, type MacDriverOptions } from "../../src/drivers/macos.js";
import type { Box, DisplayPoint, ProcessIdentity } from "../../src/types.js";
import { executableFingerprint } from "@svatah/yam-surface";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ORACLE_SOURCE = join(HERE, "oracle.swift");

/** The oracle's own word on who it is, as the driver's helper reads a process (macos-helper.ts `identity`). */
interface OracleReady {
  readonly ready: boolean;
  readonly pid: number;
  readonly start?: string;
  readonly executable?: string;
  readonly name?: string;
  readonly ancestors?: string[];
  readonly screen?: { readonly width: number; readonly height: number; readonly scale: number };
}

/** An oracle: one process, one application. */
export class MacOracle {
  private readonly lines: string[] = [];
  private readonly waiting: Array<(line: string) => void> = [];
  private seq = 0;
  ready!: OracleReady;

  private constructor(readonly child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const next = this.waiting.shift();
      if (next !== undefined) next(line);
      else this.lines.push(line);
    });
    child.stderr.on("data", (chunk) => process.stderr.write(`[oracle ${String(child.pid)}] ${String(chunk)}`));
  }

  /** Spawned directly, not through `open`: in this session, on the permissions of the process running the tests. */
  static async start(binary: string, person = false): Promise<MacOracle> {
    const env = { PATH: "/usr/bin:/bin", LANG: "en_US.UTF-8", ...(process.env["HOME"] === undefined ? {} : { HOME: process.env["HOME"] }) };
    const child = spawn(binary, person ? ["--person"] : [], { env, cwd: "/", stdio: ["pipe", "pipe", "pipe"] });
    const oracle = new MacOracle(child);
    try {
      const ready = JSON.parse(await oracle.next()) as OracleReady;
      if (!ready.ready) throw new Error(`the oracle ${binary} did not start`);
      oracle.ready = ready;
    } catch (error) {
      child.kill("SIGKILL");
      throw error;
    }
    return oracle;
  }

  get pid(): number {
    return this.ready.pid;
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

  /** Its standard input closes and it exits; killed if it has not in two seconds. Only this child, never by name. */
  async end(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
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

/** The oracle as the driver's helper will see it: the kernel's facts it reported, and its executable's contents. */
function identity(oracle: MacOracle): ProcessIdentity {
  const { pid, start, executable, name, ancestors } = oracle.ready;
  const fingerprint = executable === undefined ? undefined : executableFingerprint(executable);
  return {
    pid,
    ...(start === undefined ? {} : { start }),
    ...(executable === undefined ? {} : { executable }),
    ...(name === undefined ? {} : { name }),
    ...(fingerprint === undefined ? {} : { fingerprint }),
    ...(ancestors === undefined || ancestors.length === 0 ? {} : { ancestors }),
  };
}

function isGuest(): boolean {
  try {
    return execFileSync("/usr/sbin/sysctl", ["-n", "kern.hv_vmm_present"], { encoding: "utf8" }).trim() === "1";
  } catch {
    return false;
  }
}

/** Whether a Swift toolchain is installed, asked without starting `/usr/bin/swiftc`, whose shim offers to install one. */
function hasSwift(): boolean {
  return spawnSync("/usr/bin/xcode-select", ["-p"], { encoding: "utf8" }).status === 0 && spawnSync("/usr/bin/xcrun", ["--find", "swiftc"], { encoding: "utf8" }).status === 0;
}

/** Whether this machine can run the macOS suite, and if not, why. */
export function macHere(): { ready: boolean; why?: string } {
  if (process.platform !== "darwin") return { ready: false, why: `the macOS driver is macOS's; this host is ${process.platform}` };
  if (process.env["YAM_MACOS_LIVE"] !== "1") return { ready: false, why: "the macOS suite clicks, types and opens windows, so it runs only in a macOS guest with YAM_MACOS_LIVE=1" };
  if (!isGuest()) return { ready: false, why: "this Mac is not a virtual machine (kern.hv_vmm_present is not 1), and the suite never drives a Mac a person uses" };
  const given = process.env["YAM_MACOS_ORACLE"];
  if (given !== undefined && given !== "") return existsSync(given) ? { ready: true } : { ready: false, why: `YAM_MACOS_ORACLE names ${given}, which does not exist` };
  if (!hasSwift()) return { ready: false, why: "there is no Swift toolchain to build the oracle with, and YAM_MACOS_ORACLE names no oracle built elsewhere (test/macos/build-oracle.sh)" };
  return { ready: true };
}

let built: string | undefined;

/** The oracle binary: the one YAM_MACOS_ORACLE names, or oracle.swift built once into a folder named by its contents. */
export function oracleBinary(): string {
  const given = process.env["YAM_MACOS_ORACLE"];
  if (given !== undefined && given !== "") return given;
  if (built !== undefined) return built;
  const source = readFileSync(ORACLE_SOURCE);
  const folder = join(tmpdir(), `yam-macos-oracle-${createHash("sha256").update(source).digest("hex").slice(0, 16)}`);
  const binary = join(folder, "yam-oracle");
  if (!existsSync(binary)) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const made = spawnSync("/usr/bin/xcrun", ["swiftc", "-O", "-swift-version", "5", "-o", binary, ORACLE_SOURCE], { encoding: "utf8", timeout: 200_000 });
    if (made.status !== 0) throw new Error(`the oracle did not build: ${(made.stderr ?? "").trim().split("\n").slice(-5).join(" ")}`);
  }
  built = binary;
  return binary;
}

export interface MacBenchOptions {
  readonly oracle?: string;
  readonly driver?: Partial<MacDriverOptions>;
}

const why = {
  unattributed: "the window server attributes every window to the process that made it, so there is no window on macOS it cannot attribute",
  // macOS does show one application's view inside another's window — a save panel, ViewBridge's remote views — so the
  // reason is the bench's, not the platform's (W4-93).
  inside:
    "the macOS bench has no fixture that shows another application's view inside a window: macOS has such views (a save panel drawn by another process, ViewBridge's remote views), but the oracle hosts none, and a child window can only be its own application's; so it is not shown on macOS that a click or a key reaching another application's view inside an in-scope window is refused, or that a screenshot masks that view",
  decorated: "on macOS a window's title bar is drawn by its own application, in its own window: there is no window manager's frame that no application draws",
  // macOS does let a program keep the pointer or the keyboard from others — a display captured with CGDisplayCapture, an
  // event tap that swallows what it is sent — so the reason is the bench's, not the platform's (W4-119, as W4-93).
  grab:
    "the macOS bench has no fixture that holds the pointer or the keyboard from other programs: macOS lets a program do that (a display captured with CGDisplayCapture, an event tap that swallows the events it is sent), but the oracle does neither; so it is not shown on macOS that the driver refuses while another program holds the pointer or the keyboard, or that the program holding it receives nothing",
  pointerRoot: "macOS has no focus that follows the pointer: the keyboard goes to the active application's key window",
  // macOS has such windows (NSWindow's ignoresMouseEvents), so the reason is the bench's, not the platform's (W4-35; W5-20).
  clickThrough:
    "the macOS bench has no fixture for another program's window that ignores the mouse: macOS has such windows (NSWindow's ignoresMouseEvents), but the oracle makes none; so it is not shown on macOS that a click on a fresh frame there reaches the application below, or that the window stays masked",
};

/** A bench on this Mac's session: the macOS driver and three oracles, `in`, `out` and a person. */
export async function macBench(options: MacBenchOptions = {}): Promise<
  DriverBench & {
    readonly state: string;
    readonly mac: MacDriver;
    readonly oracles: MacOracle[];
    open(app: "in" | "out" | "unattributed" | "spoof", box: Box, options?: BenchWindowOptions & { titled?: boolean }): Promise<BenchWindow>;
  }
> {
  const binary = options.oracle ?? oracleBinary();
  const state = mkdtempSync(join(tmpdir(), "yam-macos-bench-"));
  mkdirSync(join(state, "access"), { recursive: true, mode: 0o700 });
  const driver = new MacDriver({ stateDir: state, ...options.driver });
  const oracles: MacOracle[] = [];
  let inApp: MacOracle, outApp: MacOracle, person: MacOracle;
  try {
    inApp = await MacOracle.start(binary);
    oracles.push(inApp);
    outApp = await MacOracle.start(binary);
    oracles.push(outApp);
    person = await MacOracle.start(binary, true);
    oracles.push(person);
    await driver.start();
  } catch (error) {
    await driver.close().catch(() => undefined);
    for (const oracle of oracles) await oracle.end();
    rmSync(state, { recursive: true, force: true });
    throw error;
  }
  const owner = new Map<string, MacOracle>();
  const ofWindow = (window: BenchWindow): MacOracle => owner.get(window.id)!;
  const held: Array<() => Promise<void>> = [];
  let tokens = 0;
  const token = (): string => `${String(process.pid)}-${String(Date.now())}-${String((tokens += 1))}`;
  const apps = { in: identity(inApp), out: identity(outApp) };
  const bench = {
    name: "macos",
    driver,
    mac: driver,
    state,
    oracles,
    apps,
    async open(app: "in" | "out" | "unattributed" | "spoof", box: Box, options: BenchWindowOptions & { titled?: boolean } = {}): Promise<BenchWindow> {
      if (app === "unattributed") throw new BenchCannot(why.unattributed);
      if (options.inside !== undefined) throw new BenchCannot(why.inside);
      if (options.decorated === true) throw new BenchCannot(why.decorated);
      if (options.clickThrough === true) throw new BenchCannot(why.clickThrough);
      const oracle = app === "in" ? inApp : outApp;
      const colour = options.colour ?? (app === "in" ? 0x2e8b57 : app === "out" ? 0xb22222 : 0x8b008b);
      const answer = await oracle.ask<{ id: string; box: [number, number, number, number] }>({
        op: "open",
        box: [box.x, box.y, box.width, box.height],
        colour,
        title: app,
        ...(app === "spoof" ? { title: "in", claims: { processName: apps.in.name ?? "yam-oracle" } } : {}),
        ...(options.border === undefined ? {} : { border: options.border }),
        // A window with a title bar, which a person (and AX) can move and resize; the cases' are bare.
        ...(options.titled === true ? { titled: true } : {}),
        ...(options.hole === undefined ? {} : { hole: [options.hole.x - box.x, options.hole.y - box.y, options.hole.width, options.hole.height] }),
      });
      owner.set(answer.id, oracle);
      const [x, y, width, height] = answer.box;
      return { id: answer.id, box: { x, y, width, height } };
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
      if (window === "pointer-root") throw new BenchCannot(why.pointerRoot);
      const oracle = ofWindow(window);
      // Another process asks for the application to come forward, as the spike found works; then it makes the window key.
      await person.ask({ op: "activate", pid: oracle.pid });
      const answer = await oracle.ask<{ focused: boolean }>({ op: "focus", id: window.id });
      if (!answer.focused) throw new Error(`the bench could not give window ${window.id} the keyboard: its application did not become active with it key`);
    },
    async movePointer(point: DisplayPoint) {
      const answer = await person.ask<{ moved: boolean }>({ op: "pointer", x: point.x, y: point.y });
      if (!answer.moved) throw new Error(`the pointer did not reach ${JSON.stringify(point)} when the person moved it`);
    },
    async focusAfterKeys(from: BenchWindow, count: number, to: BenchWindow) {
      const one = token();
      await ofWindow(to).ask({ op: "armFocus", id: to.id, token: one });
      await ofWindow(from).ask({ op: "focusAfterKeys", from: from.id, count, toPid: ofWindow(to).pid, token: one });
    },
    async raiseOnPress(from: BenchWindow, to: BenchWindow) {
      const one = token();
      await ofWindow(to).ask({ op: "armRaise", id: to.id, token: one });
      await ofWindow(from).ask({ op: "raiseOnPress", from: from.id, token: one });
    },
    async grab(): Promise<() => Promise<void>> {
      throw new BenchCannot(why.grab);
    },
    async holdKey(keysym: string) {
      const letGo = async (): Promise<void> => {
        await person.ask({ op: "holdKey", keysym, down: false });
      };
      const answer = await person.ask<{ held: boolean }>({ op: "holdKey", keysym, down: true });
      if (!answer.held) {
        await letGo().catch(() => undefined);
        throw new BenchCannot(`${keysym} posted at the HID tap by another process did not show in the HID system's state, so no key held by someone else can be arranged here`);
      }
      held.push(letGo);
      return letGo;
    },
    async secureInput(window: BenchWindow) {
      // A password field in the window takes the keyboard (oracle.swift `secureField`); the person, a process with no
      // field and not the driver, reads whether macOS keeps the keys from other programs, and for whom (W4-89).
      const oracle = ofWindow(window);
      const letGo = async (): Promise<void> => {
        await oracle.ask({ op: "secureField", id: window.id, on: false });
        await person.ask({ op: "secureInput", want: false });
      };
      const field = await oracle.ask<{ first: boolean; by: string; key: boolean; active: boolean }>({ op: "secureField", id: window.id, on: true });
      const seen = await person.ask<{ secure: boolean; pid?: number }>({ op: "secureInput", want: true });
      if (!seen.secure) {
        await letGo().catch(() => undefined);
        throw new BenchCannot(`a password field in the in application's window took the keyboard (${JSON.stringify(field)}), but another process read IsSecureEventInputEnabled false, so no Secure Event Input can be arranged here`);
      }
      held.push(letGo);
      return letGo;
    },
    async received(window: BenchWindow): Promise<OracleEvent[]> {
      return (await ofWindow(window).ask<{ events: OracleEvent[] }>({ op: "log", id: window.id })).events;
    },
    async clear() {
      for (const oracle of oracles) await oracle.ask({ op: "clear" });
    },
    async pressed() {
      const keys = new Set<string>();
      const buttons = new Set<number>();
      const seen: Record<string, unknown>[] = [];
      for (const oracle of oracles) {
        const down = await oracle.ask<{ keys: string[]; buttons: number[]; seen?: Record<string, unknown> }>({ op: "pressed" });
        for (const key of down.keys) keys.add(key);
        for (const button of down.buttons) buttons.add(button);
        if (down.seen !== undefined && Object.keys(down.seen).length > 0) seen.push(down.seen);
      }
      // Which state said so, carried into the failure's message by printing the whole answer.
      const answer = { keys: [...keys].sort(), buttons: [...buttons].sort() };
      return seen.length === 0 ? answer : Object.assign(answer, { seen });
    },
    async settle() {
      await new Promise((done) => setTimeout(done, 60));
      for (const oracle of oracles) await oracle.ask({ op: "ping" });
    },
    async stop() {
      // The way `yam stop` stops: the stop on disk, then SIGUSR2 to the helper, directly (it ignores it and reads the file).
      writeFileSync(join(state, "access", "stop.json"), `${JSON.stringify({ schemaVersion: 1, global: true, agents: [], by: "the macOS bench", at: new Date().toISOString() })}\n`, { mode: 0o600 });
      if (driver.pid !== undefined) process.kill(driver.pid, "SIGUSR2");
    },
    async disconnect() {
      await driver.close();
    },
    async dispose() {
      for (const letGo of held) await letGo().catch(() => undefined);
      await driver.close().catch(() => undefined);
      for (const oracle of oracles) await oracle.end();
      rmSync(state, { recursive: true, force: true });
    },
  } satisfies DriverBench & { state: string; mac: MacDriver; oracles: MacOracle[] };
  return bench;
}
