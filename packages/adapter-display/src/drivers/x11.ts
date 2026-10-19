/**
 * The Linux X11 driver (computer-control design §13.2; CA-K04): the owner of
 * one helper process (`x11-helper.ts`) and the only thing that talks to it.
 *
 * - **How the helper starts.** By absolute path, from a fixed list of system
 *   locations, in Python's isolated mode (`-I`: no `PYTHONPATH`, no user site
 *   directory, no current directory on the path), with an environment of its
 *   own — the display and nothing else a caller set. A `python3` earlier on
 *   `PATH`, or a `sitecustomize.py` on `PYTHONPATH`, changes nothing (CC-15).
 *   No interpreter at any of those paths is a readiness row, not a search.
 * - **One batch at a time.** Calls queue in arrival order and never
 *   interleave (design §12.1). `release()` and a cancellation go to the helper
 *   at once, past the queue: it reads them between events.
 * - **Never stuck** (design §8). The helper beats every 250 ms while it works,
 *   and tells its owner every press before it injects it and every release
 *   after, so the owner holds a mirror of what is down. One that says nothing
 *   for two seconds while a call waits is killed, and a replacement started
 *   only to let go releases the mirror — as §8 has it for every platform —
 *   because an X server keeps a dead client's XTEST presses down while any
 *   other client is connected, and on a desktop one always is: it lets go
 *   only when it resets, as its last client leaves (W3A-01, W3A-29). A helper
 *   whose owner goes away lets go itself, before it disconnects.
 *
 * The broker is its owner (CA-K05): a display session makes one, hands it
 * the guard set its grants make with every batch, and closes it when the
 * session closes or its agent goes.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { AdapterCheck, AdapterProbeAnswer } from "@svatah/yam-surface";
import { OUTCOME_CODES, type DisplayDriver, type DriverBatch, type DriverOutcome, type Held, type HitTest, type PointerButtonName, type Released, type StopChord } from "../driver.js";
import type { DisplayPoint, Monitor, RawImage, WindowInfo } from "../types.js";
import { X11_HELPER } from "./x11-helper.js";

/** Where a system's python3 lives. Nothing else is tried: not `PATH`, not the user's. */
export const PYTHON_CANDIDATES = ["/usr/bin/python3", "/usr/local/bin/python3", "/bin/python3"] as const;

/** How long a helper may say nothing while a call waits before it is killed (design §8). */
export const WATCHDOG_MS = 2_000;

/** The readiness row's sentence for no display, and every call's answer then: nothing is started. */
const NO_DISPLAY = "There is no display to reach here: DISPLAY is not set.";

export function findPython(candidates: readonly string[] = PYTHON_CANDIDATES): string | undefined {
  for (const path of candidates) {
    if (!path.startsWith("/") || !existsSync(path)) continue;
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {
      // Not executable here; the next.
    }
  }
  return undefined;
}

export interface X11DriverOptions {
  /** The X display, `:99`; the process's `DISPLAY` when absent. */
  readonly display?: string;
  /** The broker state the helper registers in and reads the stop from (design §8). */
  readonly stateDir?: string;
  /** The agent the helper acts for, so a stop of that agent alone stops it. */
  readonly principal?: string;
  /** Every name a stop of that agent may give it: its connection, its configuration, its paired record. */
  readonly principals?: readonly string[];
  readonly python?: readonly string[];
  readonly watchdogMs?: number;
  /** Tests: how long the helper stays connected after letting go on its standard input closing. */
  readonly lingerMs?: number;
  /** Tests: the helper's program, changed to show a rule failing without it. */
  readonly script?: string;
  /**
   * Told when what a helper held may still be down (design §8): a release-only
   * replacement that was itself stopped is killed after five seconds without
   * letting go, and the person is told, in words, what may be held.
   */
  readonly onStillHeld?: (held: { readonly keys: readonly string[]; readonly buttons: readonly string[] }) => void;
}

export interface X11Hello {
  readonly ok: boolean;
  readonly pid?: number;
  readonly start?: string;
  readonly xtest?: boolean;
  readonly xtestVersion?: string;
  readonly xresServer?: boolean;
  readonly xresLibrary?: boolean;
  readonly xres?: boolean;
  /** The server's SHAPE extension, and whether the helper can read shapes with it (libXext): without that, every window is masked. */
  readonly shapeServer?: boolean;
  readonly shape?: boolean;
  readonly python?: string;
  readonly isolated?: boolean;
  readonly executable?: string;
  readonly screen?: { readonly width: number; readonly height: number; readonly depth: number };
  readonly error?: string;
  readonly message?: string;
}

/** The helper stopped answering, or ended, with a call waiting. */
export class HelperGone extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HelperGone";
  }
}

interface Pending {
  readonly resolve: (answer: Record<string, unknown>) => void;
  readonly reject: (error: Error) => void;
}

class Helper {
  readonly pending = new Map<number, Pending>();
  /** What the helper has said it pressed and not yet released: "k<keycode>", "b<button>" (design §8). */
  readonly mirror = new Set<string>();
  /** What each of those is called, as the helper named it: "Shift_L", "button 1". */
  readonly names = new Map<string, string>();
  /** Where each button in the mirror went down, "b1" → [x, y]: where whoever lets go for it does (W3B-68's residual). */
  readonly origins = new Map<string, readonly [number, number]>();
  /** The event of the running batch the helper last said it started. */
  current = 0;
  /** Once it is gone holding something: whether the replacement let go of it (design §8), when that is known. */
  letGo: Promise<boolean> | undefined;
  private next = 1;
  lastHeard = Date.now();
  hello: X11Hello | undefined;
  exited = false;
  readonly events: Array<Record<string, unknown>> = [];
  onEvent: ((event: Record<string, unknown>) => void) | undefined;
  private readonly watch: NodeJS.Timeout;

  constructor(
    readonly child: ChildProcessWithoutNullStreams,
    private readonly watchdogMs: number,
    private readonly onGone: (helper: Helper) => void,
  ) {
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => this.heard(line));
    child.stderr.on("data", () => {
      this.lastHeard = Date.now();
    });
    child.on("exit", () => this.gone("The display helper ended."));
    child.stdin.on("error", () => undefined);
    const judge = (): void => {
      if (this.exited || this.pending.size === 0 || Date.now() - this.lastHeard <= this.watchdogMs) return;
      // Hung: ended, and a replacement lets go of what it held (design §8; W3A-01).
      child.kill("SIGKILL");
      // What became of what it held is said once the replacement has tried (W3B-55, L12).
      this.gone(`The display helper said nothing for ${String(this.watchdogMs)} ms and was ended.`);
    };
    let lastTick = Date.now();
    this.watch = setInterval(() => {
      const now = Date.now();
      const away = now - lastTick > 500;
      lastTick = now;
      /*
       * The owner itself was not running — a broker blocked in a synchronous
       * call — so what the helper said meanwhile waits unread in the pipe,
       * behind this timer. Judged now, a healthy helper was killed the moment
       * its owner came back (found by the stop chord's blocked-owner case).
       * So after such a gap the silence is judged once the pipe has been
       * read: `setImmediate` runs after the event loop's poll phase. The
       * owner's absence buys nothing more — forgiven outright, an owner that
       * stalled 600 ms every second kept a stopped helper's keys down for
       * good (W3A-31).
       */
      if (away) setImmediate(judge);
      else judge();
    }, 100);
    this.watch.unref?.();
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  private heard(line: string): void {
    this.lastHeard = Date.now();
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (message["hello"] === true) {
      this.hello = message as unknown as X11Hello;
      this.pending.get(0)?.resolve(message);
      this.pending.delete(0);
      return;
    }
    if (message["beat"] !== undefined) return;
    if (typeof message["e"] === "number") {
      this.current = message["e"];
      return;
    }
    if (typeof message["p"] === "string") {
      this.mirror.add(message["p"]);
      if (typeof message["n"] === "string") this.names.set(message["p"], message["n"]);
      return;
    }
    if (typeof message["d"] === "string" && Array.isArray(message["o"])) {
      const [x, y] = message["o"] as number[];
      if (typeof x === "number" && typeof y === "number") this.origins.set(message["d"], [x, y]);
      return;
    }
    if (typeof message["r"] === "string") {
      if (message["r"] === "*") {
        this.mirror.clear();
        this.names.clear();
        this.origins.clear();
      } else {
        this.mirror.delete(message["r"]);
        this.names.delete(message["r"]);
        this.origins.delete(message["r"]);
      }
      return;
    }
    if (message["event"] !== undefined) {
      this.events.push(message);
      this.onEvent?.(message);
      return;
    }
    const id = typeof message["id"] === "number" ? message["id"] : undefined;
    const waiting = id === undefined ? undefined : this.pending.get(id);
    if (waiting !== undefined && id !== undefined) {
      this.pending.delete(id);
      waiting.resolve(message);
    }
  }

  private gone(reason: string): void {
    if (this.exited) return;
    this.exited = true;
    clearInterval(this.watch);
    for (const [, waiting] of this.pending) waiting.reject(new HelperGone(reason));
    this.pending.clear();
    this.onGone(this);
  }

  waitHello(): Promise<Record<string, unknown>> {
    if (this.hello !== undefined) return Promise.resolve(this.hello as unknown as Record<string, unknown>);
    return new Promise((resolve, reject) => this.pending.set(0, { resolve, reject }));
  }

  /** The id the next request will carry, kept for one: a batch's cancellation names its run by it (W3A-86). */
  reserve(): number {
    return this.next++;
  }

  send(request: Record<string, unknown>, id: number = this.next++): Promise<Record<string, unknown>> {
    if (this.exited) return Promise.reject(new HelperGone("The display helper has ended."));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.lastHeard = Date.now();
      this.child.stdin.write(`${JSON.stringify({ ...request, id })}\n`);
    });
  }

  /** A line that is answered at once, between events of a running batch. */
  control(op: "release"): Promise<Record<string, unknown>> {
    return this.send({ op });
  }
}

/** The environment the helper gets: the display, an X authority if there is one, and a plain locale and path. */
function helperEnvironment(display: string | undefined): NodeJS.ProcessEnv {
  return {
    ...(display === undefined ? {} : { DISPLAY: display }),
    ...(process.env["XAUTHORITY"] === undefined ? {} : { XAUTHORITY: process.env["XAUTHORITY"] }),
    LANG: "C.UTF-8",
    PATH: "/usr/bin:/bin",
  };
}

export class X11Driver implements DisplayDriver {
  readonly name = "x11";
  private helper: Helper | undefined;
  private starting: Promise<Helper> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private stopListener: (() => void) | undefined;
  /** A replacement helper letting go of what a hung or dead one held, while it runs. */
  private lettingGo: Promise<unknown> | undefined;
  /** What each replacement let go of, for a test to read. */
  readonly releasedForTheDead: Array<{ keys: number[]; buttons: number[]; at: number }> = [];
  /** What the last batch left down for the next call, as the helper said (CA-K11). */
  private holding: Held | undefined;

  constructor(private readonly options: X11DriverOptions = {}) {}

  /**
   * Start a helper only to release what another held (design §8): an X
   * server keeps a dead client's XTEST presses while any other client is
   * connected (W3A-01, W3A-29), so killing a hung helper is not enough.
   */
  private releaseFor(python: string, gone: Helper): Promise<boolean> {
    const mirror = gone.mirror;
    const keys = [...mirror].filter((one) => one.startsWith("k")).map((one) => Number(one.slice(1)));
    const buttons = [...mirror].filter((one) => one.startsWith("b")).map((one) => Number(one.slice(1)));
    const named = (prefix: string): string[] => [...mirror].filter((one) => one.startsWith(prefix)).map((one) => gone.names.get(one) ?? one);
    // The dead helper's own note of the same presses (W3A-30), which the replacement removes once it has let go.
    const note = this.options.stateDir === undefined || gone.pid === undefined ? undefined : join(this.options.stateDir, "x11-pressed", `${String(gone.pid)}.json`);
    // A dragged button goes back to where it went down first, so letting go is no drop (W3B-68's residual; CA-K11).
    const origins = Object.fromEntries(buttons.flatMap((button) => {
      const at = gone.origins.get(`b${String(button)}`);
      return at === undefined ? [] : [[String(button), [at[0], at[1]]]];
    }));
    const config = { ...(this.display === undefined ? {} : { display: this.display }), releaseOnly: { keys, buttons, origins }, ...(note === undefined ? {} : { note }) };
    return new Promise<boolean>((done) => {
      const child = spawn(python, ["-I", "-c", this.options.script ?? X11_HELPER, JSON.stringify(config)], { env: helperEnvironment(this.display), cwd: "/", stdio: ["ignore", "ignore", "ignore"] });
      let killed = false;
      const timer = setTimeout(() => {
        killed = true;
        child.kill("SIGKILL");
      }, this.releaseOnlyMs);
      child.once("exit", (code) => {
        clearTimeout(timer);
        if (killed || code !== 0) {
          // It did not let go: the person is told what may still be held (design §8).
          this.options.onStillHeld?.({ keys: named("k"), buttons: named("b") });
          done(false);
        } else {
          this.releasedForTheDead.push({ keys, buttons, at: Date.now() });
          done(true);
        }
      });
      child.once("error", () => {
        clearTimeout(timer);
        this.options.onStillHeld?.({ keys: named("k"), buttons: named("b") });
        done(false);
      });
    });
  }

  /** How long a release-only replacement has before it is killed (design §8: five seconds); a test shortens it. */
  releaseOnlyMs = 5_000;

  /** The display this driver drives. */
  get display(): string | undefined {
    return this.options.display ?? process.env["DISPLAY"];
  }

  /** The helper's pid, when one is running. */
  get pid(): number | undefined {
    return this.helper?.pid;
  }

  /** What the helper said about the display when it started. */
  get hello(): X11Hello | undefined {
    return this.helper?.hello;
  }

  /** Lines the helper sent of its own accord: the stop chord, a stop by signal, a release on closing. */
  get events(): ReadonlyArray<Record<string, unknown>> {
    return this.helper?.events ?? [];
  }

  async start(): Promise<X11Hello> {
    const helper = await this.ensure();
    return helper.hello!;
  }

  private async ensure(): Promise<Helper> {
    if (this.helper !== undefined && !this.helper.exited) return this.helper;
    // Never start a new batch while what a dead helper held is still being let go of.
    if (this.lettingGo !== undefined) await this.lettingGo;
    return await this.startHelper();
  }

  private startHelper(): Promise<Helper> {
    if (this.helper !== undefined && !this.helper.exited) return Promise.resolve(this.helper);
    if (this.starting !== undefined) return this.starting;
    this.starting = (async () => {
      /*
       * With no display named, nothing starts: the readiness says so, and so
       * does every call (W3A-42). A display named but not answering (`:55`)
       * is the helper's to find: it starts, cannot connect, says so — "There
       * is no X display to reach" — and ends before it registers or sends
       * anything.
       */
      if (this.display === undefined || this.display === "") throw new HelperGone(NO_DISPLAY);
      const python = findPython(this.options.python);
      if (python === undefined) throw new HelperGone("There is no python3 in a system location (/usr/bin, /usr/local/bin, /bin) to run the display helper with.");
      const config = {
        ...(this.display === undefined ? {} : { display: this.display }),
        ...(this.options.stateDir === undefined ? {} : { state: this.options.stateDir }),
        ...(this.options.principal === undefined ? {} : { principal: this.options.principal }),
        ...(this.options.principals === undefined ? {} : { principals: this.options.principals }),
        ...(this.options.lingerMs === undefined ? {} : { lingerMs: this.options.lingerMs }),
      };
      const child = spawn(python, ["-I", "-c", this.options.script ?? X11_HELPER, JSON.stringify(config)], {
        env: helperEnvironment(this.display),
        cwd: "/",
        stdio: ["pipe", "pipe", "pipe"],
      });
      const helper = new Helper(child, this.options.watchdogMs ?? WATCHDOG_MS, (gone) => {
        if (this.helper === gone) this.helper = undefined;
        this.holding = undefined;
        // A helper that hung or died holding something: a replacement lets go of it (design §8; W3A-01).
        if (gone.mirror.size > 0) this.lettingGo = gone.letGo = this.releaseFor(python, gone);
      });
      helper.onEvent = (event) => {
        if (event["event"] === "stop-chord") this.stopListener?.();
        // Whatever the helper let go of of its own accord — a bound, a stop — nothing is held any more (CA-K11).
        if (event["event"] === "stop-chord" || event["event"] === "stopped" || event["event"] === "let-go") this.holding = undefined;
      };
      const hello = (await helper.waitHello()) as unknown as X11Hello;
      if (hello.ok !== true) {
        child.kill("SIGKILL");
        throw new HelperGone(hello.message ?? "The display helper could not start.");
      }
      this.helper = helper;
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
    const answer = await helper.send(request);
    if (answer["ok"] !== true) throw new Error(String(answer["message"] ?? answer["error"] ?? "The display helper refused."));
    return answer;
  }

  async readiness(): Promise<AdapterProbeAnswer> {
    return await x11Readiness({ ...(this.display === undefined ? {} : { display: this.display }), ...(this.options.python === undefined ? {} : { python: this.options.python }) });
  }

  async monitors(): Promise<Monitor[]> {
    return (await this.ask({ op: "monitors" }))["monitors"] as Monitor[];
  }

  async windows(): Promise<WindowInfo[]> {
    return (await this.ask({ op: "windows" }))["windows"] as WindowInfo[];
  }

  /** Window titles too: for a snapshot a person reads, never for a decision. */
  async windowsWithTitles(): Promise<WindowInfo[]> {
    return (await this.ask({ op: "windows", titles: true }))["windows"] as WindowInfo[];
  }

  async capture(): Promise<{ image: RawImage; windows: WindowInfo[] }> {
    const answer = await this.ask({ op: "capture" });
    const data = new Uint8Array(Buffer.from(String(answer["rgba"]), "base64"));
    return { image: { width: Number(answer["width"]), height: Number(answer["height"]), data }, windows: answer["windows"] as WindowInfo[] };
  }

  async pointer(): Promise<DisplayPoint> {
    const answer = await this.ask({ op: "pointer" });
    return { x: Number(answer["x"]), y: Number(answer["y"]) };
  }

  async focused(): Promise<WindowInfo | undefined> {
    return ((await this.ask({ op: "focused" }))["window"] ?? undefined) as WindowInfo | undefined;
  }

  async hitTest(point: DisplayPoint): Promise<HitTest> {
    const answer = await this.ask({ op: "hitTest", x: point.x, y: point.y });
    return { ...(answer["window"] ? { window: answer["window"] as WindowInfo } : {}), decoration: answer["decoration"] === true };
  }

  async grabStop(onStop: () => void): Promise<StopChord> {
    this.stopListener = onStop;
    const answer = await this.ask({ op: "grabStop" });
    return { registered: answer["registered"] === true, ...(typeof answer["reason"] === "string" ? { reason: answer["reason"] } : {}) };
  }

  run(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    const turn = this.queue.then(() => this.runNow(batch, signal));
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private async runNow(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    // How far a batch got when its helper was lost: what it had finished, the event it was in, and nothing after.
    let reached = 0;
    const gone = (reason: string): DriverOutcome[] =>
      batch.events.map((event, index) =>
        index < reached
          ? { index, type: event.type, status: "succeeded" }
          : index === reached
            ? { index, type: event.type, status: "failed", code: "DRIVER_FAILED", reason }
            : { index, type: event.type, status: "not-run" },
      );
    /*
     * A batch cancelled before it is sent — its signal aborted before run(),
     * or in the same tick — is refused whole, as a cancellation answers, and
     * nothing is sent. Sent with a cancellation ahead of it, it ran whole: a
     * helper clears its cancellation when a batch starts (W3A-32).
     */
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
    // Aborted while its helper started.
    if (aborted()) return cancelled();
    /*
     * The cancellation names its run, and the helper keeps it until that run
     * ends: one that arrives while the helper is still busy with the line
     * before (a capture) had been cleared by the very batch it cancelled,
     * which then ran whole (W3A-86).
     */
    const run = helper.reserve();
    const cancel = (): void => void helper.send({ op: "cancel", run }).catch(() => undefined);
    signal?.addEventListener("abort", cancel, { once: true });
    helper.current = 0;
    try {
      const answer = await helper.send({ op: "run", events: batch.events, guard: batch.guard, typingDelayMs: batch.typingDelayMs ?? 8, ...(batch.hold === undefined ? {} : { hold: batch.hold }) }, run);
      if (answer["ok"] !== true) return gone(String(answer["message"] ?? "The display helper refused the batch."));
      /*
       * A batch that runs settles what is held: the helper says, as it
       * answers, what it left down (CA-K11). Until then what was held stays
       * held, so a button carried into this batch still keeps others out
       * while it runs (W4-01); the helper's own events clear it sooner.
       */
      const held = Array.isArray(answer["held"]) ? (answer["held"] as Array<{ button: PointerButtonName; origin: { x: number; y: number } }>)[0] : undefined;
      this.holding = held === undefined || helper.exited ? undefined : { button: held.button, origin: { x: held.origin.x, y: held.origin.y } };
      return answer["outcomes"] as DriverOutcome[];
    } catch (error) {
      reached = helper.current;
      // Answer only once what the helper held has been let go of, or could not be, and say which (W3B-55, L12).
      const letGo = helper.letGo === undefined ? undefined : await helper.letGo;
      if (this.lettingGo !== undefined) await this.lettingGo;
      const why = error instanceof Error ? error.message : String(error);
      return gone(letGo === undefined ? why : `${why} ${letGo ? "What it held was let go of." : "What it held may still be down; the person has been told."}`);
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  held(): Held | undefined {
    return this.helper === undefined || this.helper.exited ? undefined : this.holding;
  }

  async release(): Promise<Released> {
    this.holding = undefined;
    if (this.helper === undefined || this.helper.exited) return { keys: [], buttons: [] };
    const answer = await this.helper.control("release");
    return (answer["released"] as Released | undefined) ?? { keys: [], buttons: [] };
  }

  /** Close the helper's standard input: it lets go of everything and ends. */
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

  /** Tests: end the helper at once, as a crash would. */
  kill(signal: NodeJS.Signals = "SIGKILL"): void {
    this.helper?.child.kill(signal);
  }
}

/** A pressed-set note a helper left (W3A-30). */
interface PressedNote {
  readonly path: string;
  readonly pid: number;
  readonly start?: string;
  readonly display?: string;
  readonly keys: readonly number[];
  readonly buttons: readonly number[];
  readonly names: readonly string[];
}

/** The notes of what helpers pressed, in a broker's state: plain files only, never a pipe a stop could hang on (W2U-38). */
function pressedNotes(stateDir: string): PressedNote[] {
  const folder = join(stateDir, "x11-pressed");
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return [];
  }
  const notes: PressedNote[] = [];
  for (const name of names.filter((one) => one.endsWith(".json"))) {
    const path = join(folder, name);
    try {
      if (!lstatSync(path).isFile()) continue;
      const note = JSON.parse(readFileSync(path, "utf8")) as Partial<PressedNote>;
      if (typeof note.pid !== "number") continue;
      notes.push({
        path,
        pid: note.pid,
        ...(typeof note.start === "string" ? { start: note.start } : {}),
        ...(typeof note.display === "string" ? { display: note.display } : {}),
        keys: Array.isArray(note.keys) ? note.keys : [],
        buttons: Array.isArray(note.buttons) ? note.buttons : [],
        names: Array.isArray(note.names) ? note.names : [],
      });
    } catch {
      // Unreadable: a later reading may manage.
    }
  }
  return notes;
}

/** A process's start and state from /proc, or nothing when it is gone. */
function procStat(pid: number): { readonly start: string; readonly state: string } | undefined {
  try {
    const text = readFileSync(`/proc/${String(pid)}/stat`, "utf8");
    const rest = text.slice(text.lastIndexOf(")") + 2).split(" ");
    return { state: rest[0] ?? "", start: rest[19] ?? "" };
  } catch {
    return undefined;
  }
}

/**
 * Let go of what helpers that died with their owner noted pressed on a display
 * (W3A-30): a helper started only for that, as a new client of the X server
 * may release any key or button. Run by the broker as it starts and by `yam
 * stop`; the next helper does the same as it starts. Answers what was let go
 * of, by name.
 */
export async function releaseLeftPressed(options: { readonly stateDir: string; readonly display?: string; readonly python?: readonly string[]; readonly script?: string }): Promise<Array<{ pid: number; names: string[] }>> {
  if (process.platform !== "linux") return [];
  const notes = pressedNotes(options.stateDir);
  const displays = new Set(notes.map((one) => one.display).filter((one): one is string => one !== undefined && (options.display === undefined || one === options.display)));
  const python = findPython(options.python);
  if (python === undefined || displays.size === 0) return [];
  const released: Array<{ pid: number; names: string[] }> = [];
  for (const display of displays) {
    const answer = await new Promise<string>((done) => {
      const child = spawn(python, ["-I", "-c", options.script ?? X11_HELPER, JSON.stringify({ display, state: options.stateDir, releaseLeft: true })], {
        env: helperEnvironment(display),
        cwd: "/",
        stdio: ["ignore", "pipe", "ignore"],
      });
      let out = "";
      child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
      child.once("exit", () => {
        clearTimeout(timer);
        done(out);
      });
      child.once("error", () => {
        clearTimeout(timer);
        done("");
      });
    });
    try {
      const hello = JSON.parse(answer.split("\n")[0] ?? "{}") as { releasedLeft?: Array<{ pid: number; names?: string[] }> };
      for (const one of hello.releasedLeft ?? []) released.push({ pid: one.pid, names: one.names ?? [] });
    } catch {
      // Nothing said: nothing let go of that it could name.
    }
  }
  return released;
}

/**
 * What `yam stop` does for a helper the broker cannot reach (design §8;
 * W3A-30, W3A-31): every trigger has signalled the helpers already, and a
 * helper that heard lets go and removes its note. One that still holds
 * something after `graceMs` — hung, or stopped with SIGSTOP, which no signal
 * but SIGKILL reaches — is ended, by its pid and start, and what it noted is
 * let go of. This runs in the stopping process, so it needs nothing of a
 * broker whose own loop may be blocked.
 */
export async function endHelpersStillHolding(stateDir: string, options: { readonly graceMs?: number; readonly python?: readonly string[]; readonly script?: string } = {}): Promise<{ ended: number[]; released: Array<{ pid: number; names: string[] }> }> {
  if (process.platform !== "linux") return { ended: [], released: [] };
  const holding = pressedNotes(stateDir).filter((one) => one.keys.length > 0 || one.buttons.length > 0);
  if (holding.length === 0) return { ended: [], released: [] };
  const stopped = (note: PressedNote): boolean => procStat(note.pid)?.state === "T";
  // A helper stopped with SIGSTOP cannot let go, and is not waited for.
  if (!holding.every(stopped)) await new Promise((done) => setTimeout(done, options.graceMs ?? 500));
  const ended: number[] = [];
  for (const note of pressedNotes(stateDir)) {
    if (note.keys.length === 0 && note.buttons.length === 0) continue;
    const now = procStat(note.pid);
    // Gone, or a zombie nobody has reaped (W3A-30): nothing to end; its note is let go of below.
    if (now === undefined || now.start !== note.start || now.state === "Z") continue;
    try {
      process.kill(note.pid, "SIGKILL");
      ended.push(note.pid);
    } catch {
      // Gone meanwhile.
    }
  }
  if (ended.length > 0) await new Promise((done) => setTimeout(done, 50));
  return { ended, released: await releaseLeftPressed({ stateDir, ...(options.python === undefined ? {} : { python: options.python }), ...(options.script === undefined ? {} : { script: options.script }) }) };
}

/** One row of the X11 readiness (design §13.6). */
const row = (name: string, ok: boolean, detail: string, fix?: string, state?: string): AdapterCheck => ({ name, ok, detail, ...(fix === undefined ? {} : { fix }), ...(state === undefined ? {} : { state }) });

/**
 * Readiness on Linux X11 (design §13.6): the display reachable, XTEST, the X
 * Resource extension — the server's and the client library both — and
 * python3 with ctypes at a fixed path. Asked of the helper itself, started
 * once and closed, so the rows are what the helper would find.
 */
export async function x11Readiness(options: { readonly display?: string; readonly python?: readonly string[] } = {}): Promise<AdapterProbeAnswer> {
  const python = findPython(options.python);
  const display = options.display ?? process.env["DISPLAY"];
  // Read in this order: the screen, pointing and typing, telling apps apart, and the helper that does it.
  const checks: AdapterCheck[] = [];
  const helperRow =
    python === undefined
      ? row("python", false, "No python3 in /usr/bin, /usr/local/bin or /bin.", "Install Python 3 from your system's packages (Debian and Ubuntu: python3). Yam runs its screen helper with the system's own, never one found on PATH.")
      : row("python", true, `${python}, run in isolated mode`);
  /*
   * Available when every row is: the screen answers, it can be pointed at and
   * typed on, it can tell which application owns a window, and there is a
   * helper to do it with. Otherwise the first row that is not says why.
   */
  const done = (): AdapterProbeAnswer => {
    const all = [...checks, helperRow];
    const missing = all.find((one) => !one.ok);
    return missing === undefined ? { present: true, checks: all } : { present: false, reason: missing.detail, checks: all };
  };
  if (display === undefined || display === "") {
    checks.push(row("x-server", false, NO_DISPLAY, "Run Yam inside an X11 desktop session, or point DISPLAY at an X server."));
    checks.push(row("xtest", false, "Not checked: there is no display.", undefined, "unknown"));
    checks.push(row("x-resource", false, "Not checked: there is no display.", undefined, "unknown"));
    return done();
  }
  if (python === undefined) {
    checks.push(row("x-server", false, `Not checked: there is no python3 to ask ${display} with.`, undefined, "unknown"));
    checks.push(row("xtest", false, "Not checked: there is no python3.", undefined, "unknown"));
    checks.push(row("x-resource", false, "Not checked: there is no python3.", undefined, "unknown"));
    return done();
  }
  const driver = new X11Driver({ display, ...(options.python === undefined ? {} : { python: options.python }) });
  let hello: X11Hello | undefined;
  let failure: string | undefined;
  try {
    hello = await driver.start();
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    await driver.close().catch(() => undefined);
  }
  if (hello === undefined) {
    checks.push(row("x-server", false, failure ?? `${display} did not answer.`, "Start the X server, or point DISPLAY at one that is running."));
    checks.push(row("xtest", false, "Not checked: the display did not answer.", undefined, "unknown"));
    checks.push(row("x-resource", false, "Not checked: the display did not answer.", undefined, "unknown"));
    return done();
  }
  checks.push(row("x-server", true, `${display}, ${String(hello.screen?.width)}×${String(hello.screen?.height)} at ${String(hello.screen?.depth)} bits`));
  checks.push(
    hello.xtest === true
      ? row("xtest", true, `the XTEST extension ${hello.xtestVersion ?? ""}`.trim())
      : row("xtest", false, "This X server has no XTEST extension, so Yam cannot move the pointer or type here.", "Start the X server with XTEST (Xvfb and Xorg have it unless it is turned off with -extension XTEST)."),
  );
  checks.push(
    hello.xres === true
      ? row("x-resource", true, "the X Resource extension and libXRes")
      : hello.xresServer !== true
        ? row("x-resource", false, "This X server has no X Resource extension, so Yam cannot tell which app owns a window: every window is refused and hidden.", "Use an X server with the X Resource extension (Xorg and Xvfb have it).")
        : row("x-resource", false, "The X Resource client library (libXRes.so.1) is not installed, so Yam cannot tell which app owns a window: every window is refused and hidden.", "Install libXRes (Debian and Ubuntu: libxres1)."),
  );
  return done();
}
