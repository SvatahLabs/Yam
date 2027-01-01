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
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AdapterCheck, AdapterProbeAnswer } from "@svatah/yam-surface";
import type { HitElement } from "@svatah/yam-surface";
import { linuxApplication } from "@svatah/yam-contract";
import { OUTCOME_CODES, type ClipboardOp, type ClipboardState, type DisplayDriver, type DriverBatch, type DriverOutcome, type Held, type HitTest, type Look, type PhysicalInput, type PhysicalWatch, type PointerButtonName, type Released, type StopChord, type WindowChange, type WindowChanged, type WindowStatus } from "../driver.js";
import type { GuardSet } from "../scope.js";
import type { DisplayPoint, Monitor, ProcessIdentity, RawImage, WindowInfo } from "../types.js";
import { clocked, clockedAsync, helperClocks } from "../clocks.js";
import { Helper, HelperGone } from "./helper-process.js";
import { desktopOverRoot } from "./x11-desktop.js";
import { X11_HELPER } from "./x11-helper.js";
import { helperProgram } from "./x11-program.js";

export { HelperGone } from "./helper-process.js";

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
  /**
   * The stop registry, as `yam stop` reads it (design §8; W3B-69): the
   * helper's own chord writes the stop into every broker state it names and
   * signals their helpers, not only its own, with no broker asked.
   */
  readonly registry?: string;
  readonly python?: readonly string[];
  readonly watchdogMs?: number;
  /** Tests: how long the helper stays connected after letting go on its standard input closing. */
  readonly lingerMs?: number;
  /** Tests: the helper's program, changed to show a rule failing without it. */
  readonly script?: string;
  /**
   * The process of GNOME Shell while its overview is open, as the Shell says
   * on the session bus (YB-35); `gnomeOverviewOwner` unless a test says.
   * Asked only while another program holds the keyboard.
   */
  readonly overviewOwner?: () => Promise<number | undefined>;
  /**
   * Told when what a helper held may still be down (design §8): a release-only
   * replacement that was itself stopped is killed after five seconds without
   * letting go, and the person is told, in words, what may be held.
   */
  readonly onStillHeld?: (held: { readonly keys: readonly string[]; readonly buttons: readonly string[] }) => void;
  /**
   * Tests only: the helper is started with YAM_TEST_PHYSICAL=1, so its
   * injection-free stand-in for a person's hand (`physicalForTest`) exists
   * (CA-D04). Xvfb has no device a person moves, and XTEST is what is not a
   * person. The broker never sets it.
   */
  readonly testPhysical?: boolean;
}

export interface X11Hello {
  readonly ok: boolean;
  readonly pid?: number;
  readonly start?: string;
  readonly xtest?: boolean;
  readonly xtestVersion?: string;
  /** Whether the server has XTEST, and whether libXtst.so.6 loaded: either may be missing (W5-64). */
  readonly xtestServer?: boolean;
  readonly xtestLibrary?: boolean;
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

/** The environment the helper gets: the display, an X authority if there is one, and a plain locale and path. */
function helperEnvironment(display: string | undefined, testPhysical = false): NodeJS.ProcessEnv {
  return {
    ...(display === undefined ? {} : { DISPLAY: display }),
    ...(process.env["XAUTHORITY"] === undefined ? {} : { XAUTHORITY: process.env["XAUTHORITY"] }),
    LANG: "C.UTF-8",
    PATH: "/usr/bin:/bin",
    ...(testPhysical ? { YAM_TEST_PHYSICAL: "1" } : {}),
  };
}

/** A look the helper summed: alike where its size and sum are. */
class HelperLook implements Look {
  constructor(private readonly seen: string) {}

  sameAs(other: Look): boolean {
    return other instanceof HelperLook && other.seen === this.seen;
  }
}

export class X11Driver implements DisplayDriver {
  readonly name = "x11";
  private helper: Helper | undefined;
  private starting: Promise<Helper> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private stopListener: (() => void) | undefined;
  /** Told of a person's hand, at most every 100 ms, as the helper says (CC-16). */
  private physicalListener: ((input: PhysicalInput) => void) | undefined;
  /** A replacement helper letting go of what a hung or dead one held, while it runs. */
  private lettingGo: Promise<unknown> | undefined;
  /** What each replacement let go of, for a test to read. */
  readonly releasedForTheDead: Array<{ keys: number[]; buttons: number[]; at: number }> = [];
  /** The buttons a replacement let go of and whose note it removed, for the next helper to say so of an up of one (W4-115). */
  private letGoBefore: number[] = [];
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
      const child = spawn(python, ["-I", "-c", helperProgram(this.options.script ?? X11_HELPER), JSON.stringify(config)], { env: helperEnvironment(this.display), cwd: "/", stdio: ["ignore", "ignore", "ignore"] });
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
          this.letGoBefore.push(...buttons.filter((button) => !this.letGoBefore.includes(button)));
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
    return this.helper?.hello as X11Hello | undefined;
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
        ...(this.options.registry === undefined ? {} : { registry: this.options.registry }),
        ...(this.options.lingerMs === undefined ? {} : { lingerMs: this.options.lingerMs }),
        ...(this.letGoBefore.length === 0 ? {} : { letGoBefore: this.letGoBefore }),
      };
      const child = spawn(python, ["-I", "-c", helperProgram(this.options.script ?? X11_HELPER), JSON.stringify(config)], {
        env: helperEnvironment(this.display, this.options.testPhysical === true),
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
        if (event["event"] === "physical") {
          // A person's hand (CC-16): its kind and when, never which key; the helper has already stopped any batch.
          const kind = event["kind"];
          // Another program's XTEST input, which X RECORD told from the helper's own (W4-51): named so, never a person.
          const by = event["by"] === "another-program" ? ({ by: "another-program" } as const) : {};
          if (kind === "key" || kind === "button" || kind === "motion" || kind === "scroll") this.physicalListener?.({ kind, at: Number(event["at"]), ...by });
        }
        // Whatever the helper let go of of its own accord — a bound, a stop — nothing is held any more (CA-K11).
        if (event["event"] === "stop-chord" || event["event"] === "stopped" || event["event"] === "let-go") this.holding = undefined;
      };
      const hello = (await helper.waitHello()) as unknown as X11Hello;
      if (hello.ok !== true) {
        child.kill("SIGKILL");
        throw new HelperGone(hello.message ?? "The display helper could not start.");
      }
      this.helper = helper;
      this.letGoBefore = []; // told once: an up of one is this helper's to answer now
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
    const answer = await this.answerOf(request);
    if (answer["ok"] !== true) throw new Error(String(answer["message"] ?? answer["error"] ?? "The display helper refused."));
    return answer;
  }

  /** The helper's answer, refusals included; a helper gone meanwhile is said with what became of what it held (W4-105, W4-120). */
  private async answerOf(request: Record<string, unknown>): Promise<Record<string, unknown>> {
    const helper = await this.ensure();
    try {
      return await helper.send(request);
    } catch (error) {
      throw error instanceof HelperGone ? new HelperGone(await this.goneWhy(helper, error)) : error;
    }
  }

  /**
   * Why a helper is gone, with what became of what it held — let go of, or
   * maybe still down — said once its replacement has tried (W3B-55, L12):
   * by the batch it went with, and by a look between batches, which said
   * nothing of a button an earlier call held (W4-105).
   */
  private async goneWhy(helper: Helper, error: unknown): Promise<string> {
    const letGo = helper.letGo === undefined ? undefined : await helper.letGo;
    if (this.lettingGo !== undefined) await this.lettingGo;
    const why = error instanceof Error ? error.message : String(error);
    return letGo === undefined ? why : `${why} ${letGo ? "What it held was let go of." : "What it held may still be down; the person has been told."}`;
  }

  async readiness(): Promise<AdapterProbeAnswer> {
    return await x11Readiness({ ...(this.display === undefined ? {} : { display: this.display }), ...(this.options.python === undefined ? {} : { python: this.options.python }) });
  }

  async monitors(): Promise<Monitor[]> {
    return (await this.ask({ op: "monitors" }))["monitors"] as Monitor[];
  }

  async windows(): Promise<WindowInfo[]> {
    // The desktop over nothing but the root counts as drawn opaque, in every table the driver gives (YB-54).
    return desktopOverRoot((await this.ask({ op: "windows" }))["windows"] as WindowInfo[]);
  }

  /** Window titles too: for a snapshot a person reads, never for a decision. */
  async windowsWithTitles(): Promise<WindowInfo[]> {
    return desktopOverRoot((await this.ask({ op: "windows", titles: true }))["windows"] as WindowInfo[]);
  }

  /**
   * One look at a monitor (design §12.5): the helper sums the bytes a whole
   * capture's look would, and answers the sum alone. A capture's pixels, about
   * 11 MB of JSON for a 1920×1080 screen, were most of a look's time.
   */
  async look(monitor: string): Promise<Look> {
    const answer = await clockedAsync("look.ask", () => this.ask({ op: "look", monitor }));
    helperClocks("helper.look", answer["clocks"]);
    return new HelperLook(String(answer["seen"]));
  }

  /** One monitor's image, its top-left at the monitor's origin (CA-D07). */
  async capture(monitor?: string): Promise<{ image: RawImage; windows: WindowInfo[] }> {
    const answer = await clockedAsync("capture.ask", () => this.ask({ op: "capture", ...(monitor === undefined ? {} : { monitor }) }), (got) => ({ chars: String(got["rgba"] ?? "").length }));
    helperClocks("helper", answer["clocks"]);
    const data = clocked("capture.decode", () => new Uint8Array(Buffer.from(String(answer["rgba"]), "base64")));
    return { image: { width: Number(answer["width"]), height: Number(answer["height"]), data }, windows: desktopOverRoot(answer["windows"] as WindowInfo[]) };
  }

  async pointer(): Promise<DisplayPoint> {
    const answer = await this.ask({ op: "pointer" });
    return { x: Number(answer["x"]), y: Number(answer["y"]) };
  }

  /** Whether another client holds the pointer, as the helper judges it as it sends a pointer event (W5-1418). */
  async pointerHeld(): Promise<string | undefined> {
    const held = (await this.ask({ op: "pointerHeld" }))["held"];
    return typeof held === "string" ? held : undefined;
  }

  async focused(): Promise<WindowInfo | undefined> {
    const shell = await this.shellHolding();
    return ((await this.ask({ op: "focused", ...(shell === undefined ? {} : { shell }) }))["window"] ?? undefined) as WindowInfo | undefined;
  }

  /**
   * GNOME Shell's process, by pid and start, while its overview holds the
   * keyboard (YB-35; the owner, 2026-11-26, option A): asked only while
   * another program holds it, then of the Shell itself — `OverviewActive` and
   * the owner of the name `org.gnome.Shell` on the session bus, never X's
   * input focus, which mutter leaves on the old window — and only a process
   * that is GNOME Shell by its executable counts. Anything else, a failure
   * included, is nothing: a held keyboard is then refused as before.
   */
  private async shellHolding(): Promise<{ pid: number; start: string } | undefined> {
    try {
      if ((await this.ask({ op: "keyboardHeld" }))["held"] !== true) return undefined;
      const pid = await (this.options.overviewOwner ?? gnomeOverviewOwner)();
      if (pid === undefined || !Number.isSafeInteger(pid) || pid <= 0) return undefined;
      const owner = (await this.ask({ op: "identity", pid }))["owner"] as ProcessIdentity | null | undefined;
      if (owner?.start === undefined || linuxApplication(owner).name !== "GNOME Shell") return undefined;
      return { pid, start: owner.start };
    } catch {
      return undefined;
    }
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

  /**
   * Hear a person's hand (CC-16; CA-D04): XInput 2 raw events whose source is
   * not an XTEST device. The helper itself stops a batch at one and refuses
   * batches for PHYSICAL_GRACE_MS after the last, `CONTROL_BUSY`, and lets go
   * of a button held across calls; this only tells the listener.
   */
  async watchPhysical(onPhysical: (input: PhysicalInput) => void): Promise<PhysicalWatch> {
    this.physicalListener = onPhysical;
    const answer = await this.ask({ op: "watchPhysical" });
    // Whether another program's XTEST input can be told from the helper's own (X RECORD, W4-51), when the helper says.
    const programs =
      answer["programs"] === true
        ? { programs: { watching: true as const } }
        : answer["programs"] === false
          ? { programs: { watching: false as const, reason: typeof answer["programsReason"] === "string" ? answer["programsReason"] : "Yam cannot tell another program's keys and clicks from its own here." } }
          : {};
    if (answer["watching"] === true) return { watching: true, ...programs };
    return { watching: false, reason: typeof answer["reason"] === "string" ? answer["reason"] : "Yam cannot tell a person's hand from its own input here.", ...programs };
  }

  /**
   * Whether Yam's mark on the screen can be kept out of a screenshot here
   * (PA-19, design §16.2; CA-D05): only where a compositor runs, which hides
   * it for the length of each capture. Without one, why not, in words.
   */
  async markHow(): Promise<{ readonly shown: true } | { readonly shown: false; readonly why: string }> {
    const answer = await this.ask({ op: "markHow" });
    if (answer["shown"] === true) return { shown: true };
    return { shown: false, why: typeof answer["why"] === "string" ? answer["why"] : "Yam cannot keep a mark on this screen out of an agent's screenshots, so it shows none." };
  }

  /** Tests only, with `testPhysical`: one physical event of a kind, as the helper's injection-free stand-in acts on it (CA-D04). */
  async physicalForTest(kind: PhysicalInput["kind"]): Promise<void> {
    await this.ask({ op: "physicalForTest", kind });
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
    // The shell's process, while its overview holds the keyboard (YB-35): the helper judges a held keyboard's keys by it.
    const shell = await this.shellHolding();
    if (aborted()) return cancelled();
    const run = helper.reserve();
    const cancel = (): void => void helper.send({ op: "cancel", run }).catch(() => undefined);
    signal?.addEventListener("abort", cancel, { once: true });
    helper.current = 0;
    try {
      const answer = await helper.send({ op: "run", events: batch.events, guard: batch.guard, typingDelayMs: batch.typingDelayMs ?? 8, ...(batch.hold === undefined ? {} : { hold: batch.hold }), ...(batch.person === true ? { person: true } : {}), ...(shell === undefined ? {} : { shell }) }, run);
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
      return gone(await this.goneWhy(helper, error));
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  held(): Held | undefined {
    return this.helper === undefined || this.helper.exited ? undefined : this.holding;
  }

  /** The holder called: the helper's idle bound for the held button starts again (CA-K11, W4-06). */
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

  /**
   * The clipboard's text (CA-D06): CLIPBOARD, never PRIMARY. A write makes
   * the helper the selection's owner, and it answers every paste from its
   * own copy of the text until another program copies something or it ends:
   * X keeps no copy of a selection, so the text lasts as long as the helper
   * holds it (`kept` says so). A read asks the owner for UTF8_STRING, then
   * STRING, for a second at most, and says who holds it, by the X Resource
   * extension, where the server can tell. A write's read-back (`ownOnly`)
   * asks nobody: the helper's own text while the X server says its window
   * owns CLIPBOARD, else `elsewhere` (W4-75).
   */
  async clipboard(op: ClipboardOp): Promise<ClipboardState> {
    const answer = await this.answerOf(op.action === "write" ? { op: "clipboard", action: "write", text: op.text } : { op: "clipboard", action: "read", ...(op.ownOnly === true ? { own: true } : {}) });
    // Another program took the clipboard back before the helper could see itself holding it: not taken, and nobody asked (W4-75).
    if (op.action === "write" && answer["ok"] !== true && answer["error"] === "not-taken") return { elsewhere: true };
    if (answer["ok"] !== true) throw new Error(String(answer["message"] ?? answer["error"] ?? "The display helper refused."));
    return {
      ...(answer["elsewhere"] === true ? { elsewhere: true } : {}),
      ...(typeof answer["text"] === "string" ? { text: answer["text"] } : {}),
      ...(answer["owner"] === undefined || answer["owner"] === null ? {} : { owner: answer["owner"] as ProcessIdentity }),
      ...(typeof answer["kept"] === "string" ? { kept: answer["kept"] } : {}),
    };
  }

  /** A window's bounds and state as the X server and the window manager say now (CA-D06): what a change is read back from. */
  async windowStatus(id: string): Promise<WindowStatus> {
    if (!/^0x[0-9a-f]+$/i.test(id)) return { state: "closed", focused: false };
    const answer = await this.ask({ op: "windowStatus", window: id });
    const state = answer["state"];
    return {
      ...(answer["window"] === undefined || answer["window"] === null ? {} : { window: answer["window"] as WindowInfo }),
      state: state === "minimized" || state === "maximized" || state === "closed" ? state : "normal",
      focused: answer["focused"] === true,
    };
  }

  /**
   * One change to a window (CA-D06), checked against the guard set's
   * `windows` inside the helper's server grab and sent: through the window
   * manager (EWMH) where one runs; with none, a move, a resize (kept to the
   * sizes the window's application allows, its WM_NORMAL_HINTS, as a window
   * manager would: W4-72), the keyboard and a polite close directly, and
   * minimising, maximising and restoring refused in words, as only a window
   * manager does those. A close is only
   * ever the polite one (WM_DELETE_WINDOW): a window that does not take it is
   * refused, never killed.
   */
  async changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
    if (!/^0x[0-9a-f]+$/i.test(id)) return { sent: false, code: "INVALID_ARGUMENT", reason: "That is not a window id. Nothing was sent." };
    const answer = await this.ask({ op: "changeWindow", window: id, change, guard });
    if (answer["sent"] === true) return { sent: true };
    return { sent: false, code: String(answer["code"] ?? OUTCOME_CODES.failed), reason: String(answer["reason"] ?? "The change was not sent.") };
  }

  /** The keyboard given back to one window (W5-1106): `_NET_ACTIVE_WINDOW` with the server's time, in the helper. Read back by the caller. */
  async giveKeyboard(id: string, guard: GuardSet): Promise<WindowChanged> {
    if (!/^0x[0-9a-f]+$/i.test(id)) return { sent: false, code: "INVALID_ARGUMENT", reason: "That is not a window id. Nothing was sent." };
    const answer = await this.ask({ op: "giveKeyboard", window: id, guard });
    if (answer["sent"] === true) return { sent: true };
    return { sent: false, code: String(answer["code"] ?? OUTCOME_CODES.failed), reason: String(answer["reason"] ?? "The keyboard was not given back.") };
  }

  /** The element at a point (design §15; CA-D06): AT-SPI's accessible there, asked through `gdbus` where the bus is. */
  async elementAt(point: DisplayPoint, window: WindowInfo): Promise<{ readonly element?: HitElement; readonly actionable?: HitElement; readonly unavailable?: string }> {
    return await atspiElementAt(point, window);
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
      const child = spawn(python, ["-I", "-c", helperProgram(options.script ?? X11_HELPER), JSON.stringify({ display, state: options.stateDir, releaseLeft: true })], {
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
 * Readiness on Linux X11 (design §13.6): the display reachable, XTEST and the
 * X Resource extension — for each, the server's and the client library (W5-64) — and
 * python3 with ctypes at a fixed path. Asked of the helper itself, started
 * once and closed, so the rows are what the helper would find.
 */
export async function x11Readiness(options: { readonly display?: string; readonly python?: readonly string[]; readonly script?: string } = {}): Promise<AdapterProbeAnswer> {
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
  const driver = new X11Driver({ display, ...(options.python === undefined ? {} : { python: options.python }), ...(options.script === undefined ? {} : { script: options.script }) });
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
      : hello.xtestServer === true && hello.xtestLibrary === false
        ? row("xtest", false, "The XTEST client library (libXtst.so.6) is not installed, so Yam cannot move the pointer or type here.", "Install libXtst (Debian and Ubuntu: libxtst6).")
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

/** Where `gdbus` may be: a program GLib ships, by absolute path, as the AT-SPI adapter reaches the bus. */
export const GDBUS_CANDIDATES = ["/usr/bin/gdbus", "/bin/gdbus"] as const;

/** The longest reading GNOME Shell's overview may take, both questions together (YB-35). */
const OVERVIEW_READ_MS = 800;

/**
 * GNOME Shell's process while its overview is open, by the Shell's own word
 * on the session bus (YB-35): `org.gnome.Shell`'s `OverviewActive` property
 * on `/org/gnome/Shell`, then the process that owns the name, as the bus
 * says it (`GetConnectionUnixProcessID`), never as anything the Shell says of
 * itself. Nothing when the overview is closed, the Shell is not on the bus,
 * `gdbus` is not there, or either question takes too long.
 */
export async function gnomeOverviewOwner(candidates: readonly string[] = GDBUS_CANDIDATES): Promise<number | undefined> {
  const program = findPython(candidates);
  if (program === undefined) return undefined;
  const until = Date.now() + OVERVIEW_READ_MS;
  const active = await gdbus(program, ["call", "--session", "--dest", "org.gnome.Shell", "--object-path", "/org/gnome/Shell", "--method", "org.freedesktop.DBus.Properties.Get", "org.gnome.Shell", "OverviewActive"], until);
  if (active === undefined || !/^\(<true>,?\)$/.test(active.trim())) return undefined;
  const owner = await gdbus(program, ["call", "--session", "--dest", "org.freedesktop.DBus", "--object-path", "/org/freedesktop/DBus", "--method", "org.freedesktop.DBus.GetConnectionUnixProcessID", "org.gnome.Shell"], until);
  const pid = /^\(uint32 (\d+),?\)$/.exec(owner?.trim() ?? "")?.[1];
  return pid === undefined ? undefined : Number(pid);
}

/** The longest one question to the accessibility bus may take, and the whole look at a point. */
const ATSPI_CALL_MS = 1_000;
const ATSPI_TOTAL_MS = 2_500;
/** How long a look at a point may take: each question to the bus, and the whole look. */
export interface AtspiBounds {
  readonly callMs: number;
  readonly totalMs: number;
}
const ATSPI_BOUNDS: AtspiBounds = { callMs: ATSPI_CALL_MS, totalMs: ATSPI_TOTAL_MS };
const ATSPI_NULL = "/org/a11y/atspi/null";
/**
 * How far the walk probes a container that answers GetAccessibleAtPoint with
 * null (W5-493): the children whose extents it asks, per container, and the
 * containers deep it does so. A large tree cannot stall a point.
 */
export const ATSPI_PROBE_CHILDREN = 24;
export const ATSPI_PROBE_DEPTH = 4;

/** What is said where no element can be named, in a person's words. */
export const NO_ATSPI = {
  tool: "There is no gdbus on this computer to ask the accessibility bus, so Yam cannot name the element there.",
  bus: "There is no accessibility bus on this screen (AT-SPI is not running), so Yam cannot name the element there.",
  application: "The application there publishes no accessibility tree, so Yam cannot name the element there.",
  nothing: "The application there names no element at that point.",
  slow: "The accessibility bus did not answer in time, so Yam cannot name the element there.",
} as const;

/** One `gdbus` call: its standard output, or nothing when it failed or took too long. */
function gdbus(program: string, args: readonly string[], until: number, callMs: number = ATSPI_CALL_MS): Promise<string | undefined> {
  const wait = Math.max(1, Math.min(callMs, until - Date.now()));
  return new Promise((done) => {
    const env: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" };
    for (const name of ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "DISPLAY", "AT_SPI_BUS_ADDRESS"]) if (process.env[name] !== undefined) env[name] = process.env[name];
    const child = spawn(program, [...args], { stdio: ["ignore", "pipe", "ignore"], env });
    let out = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done(undefined);
    }, wait);
    child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
    child.on("error", () => {
      clearTimeout(timer);
      done(undefined);
    });
    /*
     * Its answer is whole only once its output has closed: `exit` can come
     * before the last of what it wrote has been read, and a GetAddress read
     * as empty there was "no accessibility bus" (CI run 49210340595, macOS).
     */
    child.on("close", (code) => {
      clearTimeout(timer);
      done(code === 0 ? out : undefined);
    });
  });
}

/** The first string of a GVariant's text form, its escapes undone: `('push button',)` → `push button`. */
export function firstGVariantString(text: string): string | undefined {
  const at = text.search(/['"]/);
  if (at === -1) return undefined;
  const quote = text[at]!;
  let value = "";
  for (let i = at + 1; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length) {
      const next = text[i + 1]!;
      value += next === "n" ? "\n" : next === "t" ? "\t" : next;
      i += 1;
    } else if (ch === quote) return value;
    else value += ch;
  }
  return undefined;
}

/** A reference to an accessible, `(':1.5', objectpath '/org/a11y/…')`, as bus name and path. */
export function gvariantReferences(text: string): Array<{ readonly bus: string; readonly path: string }> {
  return [...text.matchAll(/\(\s*'([^']+)'\s*,\s*(?:objectpath\s+)?'([^']+)'\s*\)/g)].map((m) => ({ bus: m[1]!, path: m[2]! }));
}

/**
 * AT-SPI's accessible at a point (design §15; CA-D06), through `gdbus` as
 * the AT-SPI adapter reaches the bus: the accessibility bus's address from
 * the session bus, the registry's applications, the one whose connection is
 * the window owner's process (by the bus's own word, not a name it gave
 * itself), then `Component.GetAccessibleAtPoint` in screen coordinates from
 * each of its windows down to the deepest. Every step bounded; where any is
 * missing the answer says which, in words, and never throws.
 *
 * The deepest is often not what a click acts on: Chromium's is the text inside
 * a button ("static"). So the answer names, too, the nearest accessible at or
 * above it on the descent's path whose role is one a click or a press acts on
 * (`ATSPI_ACTIONABLE`) — the button — and none where the path has none
 * (W4-71; CC-12).
 */
export async function atspiElementAt(
  point: DisplayPoint,
  window: WindowInfo,
  candidates: readonly string[] = GDBUS_CANDIDATES,
  bounds: AtspiBounds = ATSPI_BOUNDS,
): Promise<{ readonly element?: HitElement; readonly actionable?: HitElement; readonly unavailable?: string }> {
  // The first of the candidates that is there and runs, as for python3: never one PATH would choose.
  const program = findPython(candidates);
  if (program === undefined) return { unavailable: NO_ATSPI.tool };
  const pid = window.owner?.pid;
  if (pid === undefined) return { unavailable: NO_ATSPI.application };
  const until = Date.now() + bounds.totalMs;
  let address = process.env["AT_SPI_BUS_ADDRESS"];
  if (address === undefined || address === "") {
    const answer = await gdbus(program, ["call", "--session", "--dest", "org.a11y.Bus", "--object-path", "/org/a11y/bus", "--method", "org.a11y.Bus.GetAddress"], until, bounds.callMs);
    address = answer === undefined ? undefined : firstGVariantString(answer);
  }
  if (address === undefined || address === "") return { unavailable: NO_ATSPI.bus };
  const on = ["--address", address];
  const children = async (bus: string, path: string): Promise<Array<{ bus: string; path: string }> | undefined> => {
    const answer = await gdbus(program, ["call", ...on, "--dest", bus, "--object-path", path, "--method", "org.a11y.atspi.Accessible.GetChildren"], until, bounds.callMs);
    return answer === undefined ? undefined : gvariantReferences(answer);
  };
  const apps = await children("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root");
  if (apps === undefined) return { unavailable: Date.now() >= until ? NO_ATSPI.slow : NO_ATSPI.bus };
  let app: { bus: string; path: string } | undefined;
  for (const one of apps) {
    if (Date.now() >= until) return { unavailable: NO_ATSPI.slow };
    const answer = await gdbus(program, ["call", ...on, "--dest", "org.freedesktop.DBus", "--object-path", "/org/freedesktop/DBus", "--method", "org.freedesktop.DBus.GetConnectionUnixProcessID", one.bus], until, bounds.callMs);
    // gdbus prints the pid typed, "(uint32 4242,)": the number after the type, never the 32 of its name.
    if (answer !== undefined && Number(/^\(\s*(?:uint32\s+)?(\d+)\s*,?\s*\)\s*$/.exec(answer.trim())?.[1]) === pid) {
      app = one;
      break;
    }
  }
  if (app === undefined) return { unavailable: NO_ATSPI.application };
  const atPoint = async (from: { bus: string; path: string }): Promise<{ bus: string; path: string } | undefined> => {
    const answer = await gdbus(program, ["call", ...on, "--dest", from.bus, "--object-path", from.path, "--method", "org.a11y.atspi.Component.GetAccessibleAtPoint", String(point.x), String(point.y), "0"], until, bounds.callMs);
    const found = answer === undefined ? undefined : gvariantReferences(answer)[0];
    return found === undefined || found.path === ATSPI_NULL ? undefined : found;
  };
  /*
   * A container that answers null over its own children (W5-493: GNOME's
   * page tab list over its tabs): its children, and each one's extents in
   * screen coordinates, the first the point is in. Bounded, in children and
   * in depth (`ATSPI_PROBE_CHILDREN`, `ATSPI_PROBE_DEPTH`), and by the call's
   * own deadline.
   */
  const inChild = async (from: { bus: string; path: string }): Promise<{ bus: string; path: string } | undefined> => {
    for (const child of ((await children(from.bus, from.path)) ?? []).slice(0, ATSPI_PROBE_CHILDREN)) {
      if (Date.now() >= until) return undefined;
      const answer = await gdbus(program, ["call", ...on, "--dest", child.bus, "--object-path", child.path, "--method", "org.a11y.atspi.Component.GetExtents", "0"], until, bounds.callMs);
      const box = answer === undefined ? undefined : /\(\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(answer);
      if (box === undefined || box === null) continue;
      const [x, y, width, height] = [Number(box[1]), Number(box[2]), Number(box[3]), Number(box[4])];
      if (point.x >= x && point.y >= y && point.x < x + width && point.y < y + height) return child;
    }
    return undefined;
  };
  let current: { bus: string; path: string } | undefined;
  for (const top of (await children(app.bus, app.path)) ?? []) {
    current = await atPoint(top);
    if (current !== undefined) break;
  }
  // The descent's path, outermost first: each one after the first is inside the one before it.
  const path: Array<{ bus: string; path: string }> = current === undefined ? [] : [current];
  let probed = 0;
  for (let depth = 0; current !== undefined && depth < 32 && Date.now() < until; depth += 1) {
    let deeper = await atPoint(current);
    if (deeper === undefined && probed < ATSPI_PROBE_DEPTH) {
      probed += 1;
      deeper = await inChild(current);
    }
    if (deeper === undefined || deeper.path === current.path) break;
    current = deeper;
    path.push(deeper);
  }
  if (current === undefined) return { unavailable: Date.now() >= until ? NO_ATSPI.slow : NO_ATSPI.nothing };
  const ask = async (node: { bus: string; path: string }, method: string, args: readonly string[] = []): Promise<string | undefined> => {
    const answer = await gdbus(program, ["call", ...on, "--dest", node.bus, "--object-path", node.path, "--method", method, ...args], until, bounds.callMs);
    return answer === undefined ? undefined : firstGVariantString(answer);
  };
  const named = async (node: { bus: string; path: string }, role: string): Promise<HitElement> => {
    const name = await ask(node, "org.freedesktop.DBus.Properties.Get", ["org.a11y.atspi.Accessible", "Name"]);
    const description = await ask(node, "org.freedesktop.DBus.Properties.Get", ["org.a11y.atspi.Accessible", "Description"]);
    return { role, ...(name === undefined || name === "" ? {} : { name }), ...(description === undefined || description === "" ? {} : { description }) };
  };
  const role = await ask(current, "org.a11y.atspi.Accessible.GetRoleName");
  if (role === undefined || role === "") return { unavailable: NO_ATSPI.nothing };
  const element = await named(current, role);
  if (ATSPI_ACTIONABLE.has(role)) return { element, actionable: element };
  for (const node of path.slice(0, -1).reverse()) {
    if (Date.now() >= until) break;
    const above = await ask(node, "org.a11y.atspi.Accessible.GetRoleName");
    if (above !== undefined && ATSPI_ACTIONABLE.has(above)) return { element, actionable: await named(node, above) };
  }
  return { element };
}

/**
 * AT-SPI's roles a click or a press acts on (W4-71): a button, a box to tick,
 * a menu's item, a link, a field to type in, a control to set. Text, a heading,
 * a cell, a panel or a document are what such a one holds, never one.
 */
export const ATSPI_ACTIONABLE: ReadonlySet<string> = new Set([
  "push button",
  "toggle button",
  "button",
  "check box",
  "radio button",
  "menu item",
  "check menu item",
  "radio menu item",
  "menu",
  "link",
  "combo box",
  "entry",
  "password text",
  "spin button",
  "slider",
  "scroll bar",
  "page tab",
  "tree item",
  "switch",
]);
