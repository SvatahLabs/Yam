/**
 * The Windows driver (computer-control design §13.4; CA-D03): a long-lived
 * Windows PowerShell 5.1 helper (`windows-helper.ts`) hosting C# that
 * P/Invokes user32, kernel32, advapi32, gdi32 and dwmapi. It speaks the same
 * JSON lines as the X11 and macOS helpers (`helper-process.ts`), so this class
 * is MacDriver's twin: the helper guards every event where it is sent, the
 * watchdog ends one that falls silent, and a release-only replacement lets go
 * of what it held, from its own note (design §8; W3A-30).
 *
 * The helper is `powershell.exe` by absolute path under `SystemRoot` — never
 * `pwsh`, never a PATH lookup — with an environment of the system's own
 * folders only. Its program comes on its standard input, the broker's own
 * pipe, after a short `-EncodedCommand` bootstrap (spikes/windows-helper.md).
 *
 * Display units are physical pixels of the virtual screen: the helper is
 * per-monitor DPI aware (v2), so a capture needs no rescaling and a monitor's
 * scale factor is 1.
 */
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, win32 } from "node:path";
import type { AdapterCheck, AdapterProbeAnswer, HitElement } from "@svatah/yam-surface";
import {
  OUTCOME_CODES,
  type ClipboardOp,
  type ClipboardState,
  type DisplayDriver,
  type DriverBatch,
  type DriverOutcome,
  type Held,
  type HitTest,
  type PhysicalInput,
  type PhysicalWatch,
  type PointerButtonName,
  type Released,
  type StopChord,
  type WindowChange,
  type WindowChanged,
  type WindowStatus,
} from "../driver.js";
import type { GuardSet } from "../scope.js";
import type { Box, DisplayPoint, Monitor, RawImage, WindowInfo } from "../types.js";
import { Helper, HelperGone, type HelperHello } from "./helper-process.js";
import { CONSTRAINED_LANGUAGE, WINDOWS_HELPER, windowsBootstrap, windowsProgramLine } from "./windows-helper.js";

/** How long a helper may say nothing while a call waits before it is killed (design §8). */
export const WINDOWS_WATCHDOG_MS = 2_000;

/** Where a broker keeps the Windows helpers' notes of what they pressed (W3A-30), beside X11's and macOS's. */
export const WINDOWS_PRESSED = "windows-pressed";

/** Windows PowerShell 5.1 under the system folder: the one interpreter the helper runs on (design §13.4: not `pwsh`). */
export const POWERSHELL_UNDER_SYSTEM_ROOT = ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"] as const;

/** The integrity levels' RIDs (`SECURITY_MANDATORY_*_RID`). */
export const INTEGRITY = { untrusted: 0x0000, low: 0x1000, medium: 0x2000, mediumPlus: 0x2100, high: 0x3000, system: 0x4000 } as const;

/** The arguments the helper starts with: no profile, no prompt, the bootstrap encoded. */
export function powershellArguments(config: Record<string, unknown>): string[] {
  return ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", windowsBootstrap(config)];
}

/**
 * `powershell.exe` by absolute path under `SystemRoot` (`windir` where it is
 * not set), or nothing where neither is a drive's folder: a relative path, a
 * share or a `..` would let the environment choose what runs the guard.
 */
export function windowsPowerShell(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const root = env["SystemRoot"] ?? env["SYSTEMROOT"] ?? env["windir"] ?? env["WINDIR"];
  if (root === undefined || !/^[A-Za-z]:\\[^\\/:*?"<>|]+(?:\\[^\\/:*?"<>|]+)*\\?$/.test(root)) return undefined;
  if (root.split("\\").some((part) => part === "." || part === "..")) return undefined;
  return win32.join(root, ...POWERSHELL_UNDER_SYSTEM_ROOT);
}

/**
 * The environment the helper gets: the system's folders and a place for
 * `Add-Type`'s compiler to write, nothing of the caller's — but
 * `YAM_TEST_PHYSICAL=1`, which a test sets (CA-D04), as on macOS.
 */
export function windowsHelperEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const kept: NodeJS.ProcessEnv = {};
  for (const name of ["SystemRoot", "windir", "TEMP", "TMP"]) {
    const value = env[name] ?? env[name.toUpperCase()];
    if (value !== undefined) kept[name] = value;
  }
  if (env["YAM_TEST_PHYSICAL"] === "1") kept["YAM_TEST_PHYSICAL"] = "1";
  return kept;
}

/** How the driver starts a process: node's `spawn`, or a test's stand-in for `powershell.exe`. */
export type WindowsSpawn = (
  command: string,
  args: readonly string[],
  options: { readonly env: NodeJS.ProcessEnv; readonly cwd: string; readonly windowsHide: true; readonly stdio: ["pipe", "pipe" | "ignore", "pipe" | "ignore"] },
) => ChildProcess;

export interface WindowsDriverOptions {
  /** The broker state the helper registers in and reads the stop from (design §8). */
  readonly stateDir?: string;
  /**
   * The stop registry, as `yam stop` reads it (design §8; W3B-69, W5-42): the
   * helper's own chord writes the stop into every broker state it names that
   * still runs, not only its own. Absent: its own alone.
   */
  readonly registry?: string;
  readonly principal?: string;
  readonly principals?: readonly string[];
  readonly watchdogMs?: number;
  /** Tests: how long the helper waits after letting go on its standard input closing. */
  readonly lingerMs?: number;
  /** Tests: the helper's program, changed to show a rule failing without it. */
  readonly script?: string;
  /** Tests: another `powershell.exe` than the one under `SystemRoot`, to show a missing one refused. */
  readonly powershell?: string;
  /** The environment `SystemRoot` is read from; the process's when absent. */
  readonly env?: NodeJS.ProcessEnv;
  /** Tests: a stand-in for starting `powershell.exe`, which this Mac has not got. */
  readonly spawn?: WindowsSpawn;
  /** Tests: whether a path exists, for a stand-in that is not on disk. */
  readonly exists?: (path: string) => boolean;
  readonly onStillHeld?: (held: { readonly keys: readonly string[]; readonly buttons: readonly string[] }) => void;
}

/** What the Windows helper says as it starts (design §13.6). */
export interface WindowsHello extends HelperHello {
  readonly os?: string;
  readonly is64?: boolean;
  /** The helper's integrity level, a RID (`INTEGRITY`); -1 when its token could not be read. */
  readonly integrity?: number;
  /** Its Windows session, and the session at this computer's console (`WTSGetActiveConsoleSessionId`). */
  readonly session?: { readonly id: number; readonly console: number; readonly remote: boolean };
  /** The input desktop's name: `Default` where a person's applications are; null where it cannot be opened (the secure desktop). */
  readonly desktop?: string | null;
  /** `per-monitor-v2`, `thread-per-monitor-v2`, or `none`. */
  readonly dpi?: string;
  /** PowerShell's language mode: `FullLanguage`, or `constrained` in a refusal. */
  readonly language?: string;
  readonly startMs?: number;
  readonly screen?: Box;
}

const PHYSICAL_KINDS: ReadonlySet<string> = new Set(["key", "button", "motion", "scroll"]);

/** Said where Windows PowerShell is not where Windows keeps it. */
export const NO_POWERSHELL = "Yam runs its screen helper with Windows PowerShell 5.1, which is part of Windows, and found it nowhere in this computer's system folder.";

/** A capture's pixels, BGRA top-down from `BitBlt`, as RGBA, every pixel opaque (the desktop has no transparency). */
export function bgraToRgba(bgra: Buffer, width: number, height: number): RawImage {
  if (bgra.length !== width * height * 4) throw new Error(`The screen helper sent ${String(bgra.length)} bytes for a ${String(width)} × ${String(height)} screenshot.`);
  const data = new Uint8Array(bgra.length);
  for (let at = 0; at < bgra.length; at += 4) {
    data[at] = bgra[at + 2]!;
    data[at + 1] = bgra[at + 1]!;
    data[at + 2] = bgra[at]!;
    data[at + 3] = 255;
  }
  return { width, height, data };
}

export class WindowsDriver implements DisplayDriver {
  readonly name = "windows";
  private helper: Helper | undefined;
  private starting: Promise<Helper> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private lettingGo: Promise<unknown> | undefined;
  readonly releasedForTheDead: Array<{ keys: number[]; buttons: number[]; at: number }> = [];
  private holding: Held | undefined;
  private onPhysical: ((input: PhysicalInput) => void) | undefined;
  private watchAsked = false;
  /** The clipboard's sequence number after Yam's last write, which its read-back is at (W4-75). */
  private wroteAt: number | undefined;
  /** How long a release-only replacement has before it is killed (design §8: five seconds); a test shortens it. */
  releaseOnlyMs = 5_000;

  constructor(private readonly options: WindowsDriverOptions = {}) {}

  get pid(): number | undefined {
    return this.helper?.pid;
  }

  get hello(): WindowsHello | undefined {
    return this.helper?.hello as WindowsHello | undefined;
  }

  get events(): ReadonlyArray<Record<string, unknown>> {
    return this.helper?.events ?? [];
  }

  /** The `powershell.exe` this driver runs, or nothing where there is none to run. */
  get powershell(): string | undefined {
    return this.options.powershell ?? windowsPowerShell(this.options.env ?? process.env);
  }

  private spawnHelper(config: Record<string, unknown>, keepOutput: boolean): ChildProcess {
    const command = this.powershell;
    if (command === undefined) throw new HelperGone(NO_POWERSHELL);
    const child = (this.options.spawn ?? (spawn as unknown as WindowsSpawn))(command, powershellArguments(config), {
      env: windowsHelperEnvironment(this.options.env ?? process.env),
      // The folder PowerShell is in: a working directory no agent can write to.
      cwd: /^[A-Za-z]:\\/.test(command) ? win32.dirname(command) : dirname(command),
      windowsHide: true,
      stdio: keepOutput ? ["pipe", "pipe", "pipe"] : ["pipe", "ignore", "ignore"],
    });
    child.stdin?.on("error", () => undefined);
    // The program, before any request: the bootstrap reads it from this pipe's first line.
    child.stdin?.write(windowsProgramLine(this.options.script ?? WINDOWS_HELPER));
    return child;
  }

  /** A helper started only to let go of what a hung or dead one held (design §8), from the mirror and the dead one's origins. */
  private releaseFor(gone: Helper): Promise<boolean> {
    const mirror = gone.mirror;
    const keys = [...mirror].filter((one) => one.startsWith("k")).map((one) => Number(one.slice(1)));
    const buttons = [...mirror].filter((one) => one.startsWith("b")).map((one) => Number(one.slice(1)));
    const named = (prefix: string): string[] => [...mirror].filter((one) => one.startsWith(prefix)).map((one) => gone.names.get(one) ?? one);
    const note = this.options.stateDir === undefined || gone.pid === undefined ? undefined : join(this.options.stateDir, WINDOWS_PRESSED, `${String(gone.pid)}.json`);
    const drags = buttons.flatMap((button) => {
      const at = gone.origins.get(`b${String(button)}`);
      return at === undefined ? [] : [{ button, origin: [at[0], at[1]] }];
    });
    const config = { releaseOnly: { keys, buttons, drags }, ...(note === undefined ? {} : { note }), ...(this.options.stateDir === undefined ? {} : { state: this.options.stateDir }) };
    return new Promise<boolean>((done) => {
      const stillHeld = (): void => {
        this.options.onStillHeld?.({ keys: named("k"), buttons: named("b") });
        done(false);
      };
      let child: ChildProcess;
      try {
        child = this.spawnHelper(config, false);
        child.stdin?.end();
      } catch {
        stillHeld();
        return;
      }
      let killed = false;
      const timer = setTimeout(() => {
        killed = true;
        child.kill("SIGKILL");
      }, this.releaseOnlyMs);
      child.once("exit", (code) => {
        clearTimeout(timer);
        if (killed || code !== 0) stillHeld();
        else {
          this.releasedForTheDead.push({ keys, buttons, at: Date.now() });
          done(true);
        }
      });
      child.once("error", () => {
        clearTimeout(timer);
        stillHeld();
      });
    });
  }

  async start(): Promise<WindowsHello> {
    const helper = await this.ensure();
    return helper.hello as WindowsHello;
  }

  private async ensure(): Promise<Helper> {
    if (this.helper !== undefined && !this.helper.exited) return this.helper;
    if (this.lettingGo !== undefined) await this.lettingGo;
    return await this.startHelper();
  }

  private startHelper(): Promise<Helper> {
    if (this.helper !== undefined && !this.helper.exited) return Promise.resolve(this.helper);
    if (this.starting !== undefined) return this.starting;
    this.starting = (async () => {
      const command = this.powershell;
      if (command === undefined || !(this.options.exists ?? existsSync)(command)) throw new HelperGone(command === undefined ? NO_POWERSHELL : `There is no ${command} to run the screen helper with.`);
      const config = {
        ...(this.options.stateDir === undefined ? {} : { state: this.options.stateDir }),
        ...(this.options.registry === undefined ? {} : { registry: this.options.registry }),
        ...(this.options.principal === undefined ? {} : { principal: this.options.principal }),
        ...(this.options.principals === undefined ? {} : { principals: this.options.principals }),
        ...(this.options.lingerMs === undefined ? {} : { lingerMs: this.options.lingerMs }),
      };
      const child = this.spawnHelper(config, true) as ChildProcessWithoutNullStreams;
      const failedToStart = new Promise<never>((_resolve, reject) => child.once("error", (error) => reject(new HelperGone(`Windows did not start its PowerShell for the screen helper: ${error.message}`))));
      failedToStart.catch(() => undefined);
      const helper = new Helper(child, this.options.watchdogMs ?? WINDOWS_WATCHDOG_MS, (gone) => {
        if (this.helper === gone) this.helper = undefined;
        this.holding = undefined;
        if (gone.mirror.size > 0) this.lettingGo = gone.letGo = this.releaseFor(gone);
      });
      helper.onEvent = (event) => {
        if (event["event"] === "stopped" || event["event"] === "let-go") this.holding = undefined;
        if (event["event"] === "physical") {
          const kept = helper.events.lastIndexOf(event);
          if (kept >= 0) helper.events.splice(kept, 1);
          const kind = String(event["kind"]);
          if (PHYSICAL_KINDS.has(kind) && typeof event["at"] === "number") {
            this.onPhysical?.({ kind: kind as PhysicalInput["kind"], at: event["at"], ...(event["by"] === "another-program" ? { by: "another-program" as const } : {}) });
          }
        }
      };
      const hello = (await Promise.race([helper.waitHello(), failedToStart])) as unknown as WindowsHello;
      if (hello.ok !== true) {
        child.kill("SIGKILL");
        throw new HelperGone(hello.message ?? "The screen helper could not start.");
      }
      this.helper = helper;
      if (this.watchAsked) helper.send({ op: "watchPhysical" }).catch(() => undefined);
      return helper;
    })();
    const started = this.starting;
    started.then(
      () => (this.starting = undefined),
      () => (this.starting = undefined),
    );
    return started;
  }

  private async ask(request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const helper = await this.ensure();
    let answer: Record<string, unknown>;
    try {
      answer = await helper.send(request);
    } catch (error) {
      throw error instanceof HelperGone ? new HelperGone(await this.goneWhy(helper, error)) : error;
    }
    if (answer["ok"] !== true) throw new Error(String(answer["message"] ?? answer["error"] ?? "The screen helper refused."));
    return answer;
  }

  private async goneWhy(helper: Helper, error: unknown): Promise<string> {
    const letGo = helper.letGo === undefined ? undefined : await helper.letGo;
    if (this.lettingGo !== undefined) await this.lettingGo;
    const why = error instanceof Error ? error.message : String(error);
    return letGo === undefined ? why : `${why} ${letGo ? "What it held was let go of." : "What it held may still be down; the person has been told."}`;
  }

  async readiness(): Promise<AdapterProbeAnswer> {
    return await windowsReadiness(this.options);
  }

  async monitors(): Promise<Monitor[]> {
    const rows = (await this.ask({ op: "monitors" }))["monitors"] as Array<Monitor & { readonly dpi?: number }>;
    // The primary's own szDevice, its alias beside "primary" (W5-165), is kept: a display is looked up by either.
    return rows.map((one) => ({ id: one.id, ...(one.alias === undefined ? {} : { alias: one.alias }), name: one.name, bounds: one.bounds, scaleFactor: 1, ...(one.depth === undefined ? {} : { depth: one.depth }) }));
  }

  async windows(): Promise<WindowInfo[]> {
    return (await this.ask({ op: "windows" }))["windows"] as WindowInfo[];
  }

  async windowsWithTitles(): Promise<WindowInfo[]> {
    return (await this.ask({ op: "windows", titles: true }))["windows"] as WindowInfo[];
  }

  /** One monitor in physical pixels, its top-left at the monitor's origin (CA-D07), and the window table read around it. */
  async capture(monitor = "primary"): Promise<{ image: RawImage; windows: WindowInfo[] }> {
    const answer = await this.ask({ op: "capture", monitor });
    const bounds = answer["bounds"] as Box;
    const image = bgraToRgba(Buffer.from(String(answer["bgra"]), "base64"), bounds.width, bounds.height);
    return { image, windows: answer["windows"] as WindowInfo[] };
  }

  async pointer(): Promise<DisplayPoint> {
    const answer = await this.ask({ op: "pointer" });
    return { x: Number(answer["x"]), y: Number(answer["y"]) };
  }

  async focused(): Promise<WindowInfo | undefined> {
    return ((await this.ask({ op: "focused" }))["window"] ?? undefined) as WindowInfo | undefined;
  }

  /** The top-level window at a point. A title bar is the window's own on Windows (its non-client area), never a manager's. */
  async hitTest(point: DisplayPoint): Promise<HitTest> {
    const answer = await this.ask({ op: "hitTest", x: point.x, y: point.y });
    return { ...(answer["window"] ? { window: answer["window"] as WindowInfo } : {}), decoration: false };
  }

  /**
   * Hear of a person's hand (CC-16; CA-D04): low-level hooks, which see every
   * key and button; an event with Yam's stamp is Yam's, one marked injected
   * without it another program's (W4-51).
   */
  async watchPhysical(onPhysical: (input: PhysicalInput) => void): Promise<PhysicalWatch> {
    this.onPhysical = onPhysical;
    const answer = await this.ask({ op: "watchPhysical" });
    this.watchAsked = true;
    if (answer["watching"] === true) return { watching: true };
    return { watching: false, reason: typeof answer["reason"] === "string" ? answer["reason"] : "The screen helper cannot tell a person's hand from Yam's here." };
  }

  /** Ctrl+Alt+Shift+Esc by `RegisterHotKey` on the helper's own thread, which writes the stop itself (design §8). */
  async grabStop(): Promise<StopChord> {
    const answer = await this.ask({ op: "grabStop" });
    return { registered: answer["registered"] === true, ...(typeof answer["reason"] === "string" ? { reason: answer["reason"] } : {}) };
  }

  /**
   * The clipboard's text (CA-D06): none where a password manager marked it
   * excluded from monitoring; the program that put it there named. A
   * read-back is at the sequence number Yam's write answered (W4-75).
   */
  async clipboard(op: ClipboardOp): Promise<ClipboardState> {
    const own = op.action === "read" && op.ownOnly === true ? { own: this.wroteAt ?? -1 } : {};
    const answer = await this.ask(op.action === "write" ? { op: "clipboard", action: "write", text: op.text } : { op: "clipboard", action: "read", ...own });
    if (op.action === "write") this.wroteAt = typeof answer["changeCount"] === "number" ? answer["changeCount"] : undefined;
    return {
      ...(answer["elsewhere"] === true ? { elsewhere: true } : {}),
      ...(typeof answer["text"] === "string" ? { text: answer["text"] } : {}),
      ...(answer["concealed"] === true ? { concealed: true } : {}),
      ...(answer["owner"] !== undefined ? { owner: answer["owner"] as NonNullable<ClipboardState["owner"]> } : {}),
      ...(typeof answer["kept"] === "string" ? { kept: answer["kept"] } : {}),
    };
  }

  async windowStatus(id: string): Promise<WindowStatus> {
    const answer = await this.ask({ op: "windowStatus", window: id });
    return { ...(answer["window"] ? { window: answer["window"] as WindowInfo } : {}), state: answer["state"] as WindowStatus["state"], focused: answer["focused"] === true };
  }

  /** One change, its owner checked against `windows` in the helper (CA-D06). Not read back here. */
  async changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
    const answer = await this.ask({ op: "changeWindow", window: id, change, guard });
    if (answer["sent"] === true) return { sent: true };
    return { sent: false, code: String(answer["code"] ?? OUTCOME_CODES.notTaken), reason: String(answer["reason"] ?? "Windows did not take the change. Nothing was changed.") };
  }

  /**
   * The element at a point (design §15; CA-D06, W5-44): UI Automation's, named
   * only when it belongs to the window's own application, and the nearest
   * control at or above it that a click acts on (W4-71).
   */
  async elementAt(point: DisplayPoint, window: WindowInfo): Promise<{ readonly element?: HitElement; readonly actionable?: HitElement; readonly unavailable?: string }> {
    if (window.owner === undefined) return { unavailable: "Yam cannot tell which application that window belongs to, so it names nothing there." };
    const answer = await this.ask({ op: "elementAt", x: point.x, y: point.y, pid: window.owner.pid });
    const element = uiaHitElement(answer["element"]);
    if (element !== undefined) {
      const actionable = uiaHitElement(answer["actionable"]);
      return { element, ...(actionable === undefined ? {} : { actionable }) };
    }
    return { unavailable: typeof answer["unavailable"] === "string" ? answer["unavailable"] : "UI Automation did not say what is at that point." };
  }

  run(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    const turn = this.queue.then(() => this.runNow(batch, signal));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private async runNow(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    let reached = 0;
    const gone = (reason: string): DriverOutcome[] =>
      batch.events.map((event, index) =>
        index < reached
          ? { index, type: event.type, status: "succeeded" }
          : index === reached
            ? { index, type: event.type, status: "failed", code: OUTCOME_CODES.failed, reason }
            : { index, type: event.type, status: "not-run" },
      );
    const aborted = (): boolean => signal?.aborted === true;
    const cancelled = (): DriverOutcome[] =>
      batch.events.map((event, index) => (index === 0 ? { index, type: event.type, status: "failed", code: OUTCOME_CODES.cancelled, reason: "Cancelled. Nothing more was sent." } : { index, type: event.type, status: "not-run" }));
    if (aborted()) return cancelled();
    let helper: Helper;
    try {
      helper = await this.ensure();
    } catch (error) {
      return gone(error instanceof Error ? error.message : String(error));
    }
    if (aborted()) return cancelled();
    const run = helper.reserve();
    const cancel = (): void => void helper.send({ op: "cancel", run }).catch(() => undefined);
    signal?.addEventListener("abort", cancel, { once: true });
    helper.current = 0;
    try {
      const answer = await helper.send({ op: "run", events: batch.events, guard: batch.guard, typingDelayMs: batch.typingDelayMs ?? 8, ...(batch.hold === undefined ? {} : { hold: batch.hold }), ...(batch.person === true ? { person: true } : {}) }, run);
      if (answer["ok"] !== true) return gone(String(answer["message"] ?? "The screen helper refused the batch."));
      const held = Array.isArray(answer["held"]) ? (answer["held"] as Array<{ button: PointerButtonName; origin: { x: number; y: number } }>)[0] : undefined;
      this.holding = held === undefined || helper.exited ? undefined : { button: held.button, origin: { x: held.origin.x, y: held.origin.y } };
      return answer["outcomes"] as DriverOutcome[];
    } catch (error) {
      reached = helper.current;
      return gone(await this.goneWhy(helper, error));
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  held(): Held | undefined {
    return this.helper === undefined || this.helper.exited ? undefined : this.holding;
  }

  touchHeld(): void {
    if (this.helper === undefined || this.helper.exited || this.holding === undefined) return;
    this.helper.control("touch").catch(() => undefined);
  }

  async release(): Promise<Released> {
    this.holding = undefined;
    if (this.helper === undefined || this.helper.exited) return { keys: [], buttons: [] };
    const answer = await this.helper.control("release");
    return (answer["released"] as Released | undefined) ?? { keys: [], buttons: [] };
  }

  async close(): Promise<void> {
    const helper = this.helper;
    if (helper === undefined || helper.exited) return;
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        helper.child.kill("SIGKILL");
        done();
      }, 2_000 + (this.options.lingerMs ?? 0));
      helper.child.once("exit", () => {
        clearTimeout(timer);
        done();
      });
      helper.child.stdin.end();
    });
  }

  kill(signal: NodeJS.Signals = "SIGKILL"): void {
    this.helper?.child.kill(signal);
  }
}

const row = (name: string, ok: boolean, detail: string, fix?: string, state?: string): AdapterCheck => ({ name, ok, detail, ...(fix === undefined ? {} : { fix }), ...(state === undefined ? {} : { state }) });

/** The integrity level in a person's words. */
function integrityWords(rid: number): string {
  if (rid >= INTEGRITY.system) return "as Windows itself (system)";
  if (rid >= INTEGRITY.high) return "as administrator";
  if (rid >= INTEGRITY.medium) return "as you";
  if (rid >= INTEGRITY.low) return "in a sandbox (low integrity)";
  return "untrusted";
}

/**
 * Windows' readiness rows (design §13.6): the helper and its language mode,
 * the integrity level and what is above it, the session (console or remote,
 * never a service's), the input desktop, and DPI awareness. Asked of the
 * helper itself, so the doctor, Access and `yam access os` read one answer.
 */
export async function windowsReadiness(options: WindowsDriverOptions = {}): Promise<AdapterProbeAnswer> {
  const { stateDir: _stateDir, principal: _principal, principals: _principals, lingerMs: _lingerMs, ...asking } = options;
  const driver = new WindowsDriver(asking);
  let hello: WindowsHello | undefined;
  let failure: string | undefined;
  try {
    hello = await driver.start();
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    await driver.close().catch(() => undefined);
  }
  if (hello === undefined) {
    const constrained = failure === CONSTRAINED_LANGUAGE;
    const checks = [
      constrained
        ? row("powershell", false, CONSTRAINED_LANGUAGE, "Constrained Language Mode is set by your organisation's AppLocker or Device Guard policy; ask whoever manages this computer.", "constrained")
        : row("powershell", false, failure ?? "The screen helper did not start.", "Yam runs its screen helper with Windows PowerShell 5.1 in the Windows folder (not PowerShell 7); repair Windows if it is missing."),
    ];
    return { present: false, reason: checks[0]!.detail, checks };
  }
  const rid = typeof hello.integrity === "number" ? hello.integrity : -1;
  const session = hello.session;
  const checks: AdapterCheck[] = [
    row("powershell", true, "Yam's screen helper runs in Windows PowerShell 5.1"),
    rid < 0
      ? row("integrity", false, "Windows did not say what Yam runs as, so Yam cannot tell which windows are above it, and refuses computer control here.", "Start Yam again from your own desktop.")
      : rid >= INTEGRITY.high
        ? row(
            "integrity",
            false,
            `Yam is running ${integrityWords(rid)}, so an agent could reach programs that run as administrator too.`,
            "Start Yam without Run as administrator.",
            "elevated",
          )
        : rid < INTEGRITY.medium
          ? row("integrity", false, `Yam is running ${integrityWords(rid)}, so Windows would drop what it sends to your applications.`, "Start Yam from your own desktop, not from a sandbox.", "low")
          : row("integrity", true, "Yam runs as you: windows of programs run as administrator are above it, and Yam refuses them rather than send what Windows would drop", undefined, "as you"),
    session === undefined
      ? row("session", false, "The screen helper did not say which Windows session it is in.", "Start Yam again from your own desktop.")
      : session.id === 0
        ? row("session", false, "Yam is running in Windows' service session, which has no screen anyone sees.", "Start Yam from your signed-in desktop, not as a service.", "service")
        : session.remote
          ? row("session", true, `Yam runs in a Remote Desktop session (session ${String(session.id)})`, undefined, "remote")
          : session.id === session.console
            ? row("session", true, `Yam runs in the desktop signed in at this computer (session ${String(session.id)})`, undefined, "console")
            : row("session", false, `Yam's session (${String(session.id)}) is not the one at this computer's screen (${String(session.console)}): nobody can see what it would do.`, "Sign in to that session at this computer, or reconnect to it, and start Yam there.", "disconnected"),
    hello.desktop === "Default"
      ? row("desktop", true, "The desktop is unlocked")
      : row("desktop", false, "Windows is showing its lock, sign-in or permission screen. Yam never types or clicks there.", "A person answers it; Yam continues once the desktop is back.", "locked"),
    hello.dpi === "per-monitor-v2"
      ? row("dpi", true, "Yam reads every display in its real pixels, at any scale")
      : hello.dpi === "thread-per-monitor-v2"
        ? row("dpi", true, "Yam reads every display in its real pixels, at any scale (set for its thread)", undefined, "thread")
        : row("dpi", false, "Windows did not let Yam read the screen in real pixels, so a click could land away from the point asked for at a scale above 100 %.", "Windows 10 version 1703 or later is needed.", "unaware"),
  ];
  const missing = checks.find((one) => !one.ok);
  return missing === undefined ? { present: true, checks } : { present: false, reason: missing.detail, checks };
}

/** An element as the helper names it: UI Automation's control type without `ControlType.`, its name and its help text. */
function uiaHitElement(value: unknown): HitElement | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const one = value as { role?: unknown; name?: unknown; description?: unknown };
  if (typeof one.role !== "string" || one.role === "") return undefined;
  return {
    role: one.role,
    ...(typeof one.name === "string" && one.name !== "" ? { name: one.name } : {}),
    ...(typeof one.description === "string" && one.description !== "" ? { description: one.description } : {}),
  };
}
