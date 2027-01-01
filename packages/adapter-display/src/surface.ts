/**
 * The `display` surface (computer-control design §10–§12; CA-K05).
 *
 * A session on the whole screen: points and keys rather than elements, frames
 * rather than files, and every window shared only as far as a person's grant
 * says. The broker opens it (`openDisplay`), with its own state and the agent
 * it acts for; it never decides anything here. What a batch would touch is
 * planned first (`resolveInput`), so the decision point can decide on it and
 * ask once; the batch then runs with the guard set the broker made from the
 * grants, which the driver checks every event against where it injects it
 * (§12.4). A screenshot is masked by the same set's `view`, on raw pixels,
 * before anything is written (§11.4).
 *
 * On Linux the driver is X11's (CA-K04). macOS and Windows have none yet
 * (wave 4): a session there is refused in a person's words.
 *
 * Nothing here hands an agent another window's process, executable, title or
 * box (§10.1, §11.4): the window table stays in the frame store, and the
 * snapshot lists a window the grants do not cover only as not shared.
 */
import { writeFileSync } from "node:fs";
import { platform as hostPlatform } from "node:os";
import type {
  Capabilities,
  ClipboardRequest,
  ClipboardResult,
  Frame,
  FrameRequest,
  InputRequest,
  PointRequest,
  PointResult,
  SessionInit,
  SessionState,
  Snapshot,
  SurfaceAction,
  WindowRequest,
  WindowResult,
} from "@svatah/yam-schema";
import { dropsIn, movedWhileHeld, withDrops } from "@svatah/yam-schema";
import {
  NO_CAPABILITIES,
  SessionError,
  TimeoutError,
  UnsupportedError,
  type AgentSurface,
  type ClipboardAnswer,
  type DisplayGuardSet,
  type LiveWindows,
  type DisplayNamed,
  type DisplayRefusal,
  type DisplayOpen,
  type DisplayPresence,
  type HitElement,
  type InputPlan,
  type InputRun,
  type PointAnswer,
  type WindowAnswer,
  type WindowPlan,
} from "@svatah/yam-surface";
import { FrameRefused, takeFrame } from "./capture.js";
import { ImageLook, OUTCOME_CODES, PHYSICAL_GRACE_MS, type DisplayDriver, type Look, type PhysicalInput, type PhysicalWatch, type StopChord, type WindowChange, type WindowChanged, type WindowStatus } from "./driver.js";
import { MacDriver } from "./drivers/macos.js";
import { X11Driver } from "./drivers/x11.js";
import { WindowsDriver } from "./drivers/windows.js";
import { DEFAULT_MAX_LONG_EDGE, DEFAULT_MAX_PIXELS, FrameStore, displayConfiguration, monitorCalled, toDisplay, toFrame, windowAt, windowMeant, type FrameRecord } from "./frames.js";
import { EventRate, asFramed, lookThrough, placePoint, planBatch, runInput } from "./resolve.js";
import { NOTHING, covers, revealable, type Refusal } from "./scope.js";
import { clocked, clockedAsync } from "./clocks.js";
import { stopRegistryDir } from "./stop-registry.js";
import type { Box, DisplayPoint, Monitor, ProcessIdentity, WindowInfo } from "./types.js";
import { productName, saidFor } from "./product.js";
import { NOT_ON_THIS_COMPUTER } from "./words.js";

/**
 * What a display session offers: pointing and keys, a screenshot, which
 * window and application are under a point, and the clipboard (CA-D06).
 */
export const DISPLAY_CAPABILITIES: Capabilities = {
  ...NO_CAPABILITIES,
  screenshot: true,
  pointer: true,
  keyboard: true,
  clipboard: true,
  hitTest: true,
};

/** How long a window change may take to show in what the window system reads back (CA-D06): macOS animates full screen. */
export const WINDOW_SETTLE_MS = 2_000;
const WINDOW_POLL_MS = 50;
/** How long a window's box must stay the same after a change of state before it is the answer (W4-73): a window manager's slide (openbox's moves a step every 17 ms, for 150 ms) shows as a change within it. */
const WINDOW_QUIET_MS = 200;

/** Why a window may not be changed or named, in the words an input event's refusal uses (design §12.4). */
const WINDOW_REFUSAL: Readonly<Record<Refusal, [string, string]>> = {
  unattributable: [OUTCOME_CODES.unattributable, "Yam cannot tell which application that window belongs to, so it changed nothing."],
  excluded: [OUTCOME_CODES.excluded, "That window belongs to an application no agent may use. Nothing was changed."],
  "out-of-scope": [OUTCOME_CODES.outOfScope, "That window belongs to an application you were not allowed to arrange windows of. Nothing was changed."],
  translucent: [OUTCOME_CODES.outOfScope, "That window belongs to an application you were not allowed to arrange windows of. Nothing was changed."],
};

/** What a person calls each change, for the sentence that says it did not take. */
const DID_NOT: Readonly<Record<WindowChange["action"], string>> = {
  focus: "come to the front",
  move: "move",
  resize: "change size",
  minimize: "minimise",
  maximize: "maximise",
  restore: "come back to its usual size",
  close: "close",
};

/** The application a window counts as, by the name a person reads: the process's name, or its executable's. */
function applicationName(owner: ProcessIdentity | undefined): string | undefined {
  if (owner === undefined) return undefined;
  return owner.name ?? owner.executable?.slice(owner.executable.lastIndexOf("/") + 1);
}

/** What a display session does instead of an element's action. */
const POINT_AND_TYPE = "A session on the whole screen has no elements to act on: point, click and type with input, and look with a screenshot.";

/**
 * How a session's driver is made: the X11 driver on Linux; a test hands in a
 * fake. `registry` is the stop registry its own chord stops every broker
 * state of (design §8; W3B-69).
 */
export type DriverFactory = (options: DisplayOpen & { readonly display: string; readonly registry?: string }) => DisplayDriver;

export interface DisplaySurfaceOptions {
  readonly platform?: NodeJS.Platform;
  readonly driver?: DriverFactory;
  /** The process's environment, for `DISPLAY`; a test hands in its own. */
  readonly env?: NodeJS.ProcessEnv;
  /** The clock a person's pause is judged by; a test hands in its own. */
  readonly now?: () => number;
  /**
   * The name this surface's own sentences say; "Yam" when absent. A driver
   * says its own: a caller that hands in a `MacDriver` names it there too.
   */
  readonly product?: string;
}

/** Why agent input was refused while a person used this computer (CC-16; CA-D04): said to the agent, to pass on. */
/** How often the window with the keyboard is read back after the keyboard is given back (W5-1106). */
const KEYBOARD_LOOK_MS = 25;

export const PERSON_WORDS = "Someone at this computer is using its keyboard or mouse. Nothing was sent; try again once they have stopped for 3 seconds.";
/** What an agent paused for another program's injected input is told (W4-51): another program, never a person. */
export const PROGRAM_WORDS = "Another program on this computer is sending keys or clicks. Nothing was sent; try again once it has stopped for 3 seconds.";
/** Where a driver has no way to tell a person's input from Yam's (CA-D04): the row then says "not detectable here". */
export const CANNOT_TELL = "This screen cannot tell a person's input from Yam's";

/** How long a screen may take to settle after a batch (design §12.5), and how far apart its two looks are. */
/** A button held across calls is let go after this long with no call (CA-K11; the owner, 2026-10-17). */
export const HELD_IDLE_MS = 10_000;
/** The broker's own clock for it runs this much later than the helper's, which is the one that normally lets go. */
const HELD_BROKER_MARGIN_MS = 1_000;

export const SETTLE_MAX_MS = 1_000;
export const SETTLE_GAP_MS = 100;

const x11Driver: DriverFactory = (options) =>
  new X11Driver({
    display: options.display,
    stateDir: options.stateDir,
    ...(options.principals === undefined ? {} : { principals: options.principals }),
    ...(options.registry === undefined ? {} : { registry: options.registry }),
    ...(options.onStillHeld === undefined ? {} : { onStillHeld: options.onStillHeld }),
  });

const macDriver: DriverFactory = (options) =>
  new MacDriver({
    stateDir: options.stateDir,
    ...(options.principals === undefined ? {} : { principals: options.principals }),
    ...(options.onStillHeld === undefined ? {} : { onStillHeld: options.onStillHeld }),
  });

/** Windows (CA-D03): its helper's chord writes the stop into this broker's state, then into every state the registry names (W5-42). */
const windowsDriver: DriverFactory = (options) =>
  new WindowsDriver({
    stateDir: options.stateDir,
    ...(options.registry === undefined ? {} : { registry: options.registry }),
    ...(options.principals === undefined ? {} : { principals: options.principals }),
    ...(options.onStillHeld === undefined ? {} : { onStillHeld: options.onStillHeld }),
  });

/** An X display's name, as an X server answers to it (W3B-110): `:0`, `:0.0` and `unix:0` are `:0`; another host's keeps its name. */
const X_DISPLAY = /^(?:unix)?:(\d+)(?:\.\d+)?$/;
function xDisplayName(name: string): string {
  const local = X_DISPLAY.exec(name.trim());
  return local ? `:${local[1] ?? ""}` : name.trim();
}
/**
 * What `work` comes to, or undefined as soon as `signal` ends the call
 * (YB-34): a stopped call's answer waits for nothing that is not the batch.
 * The work, begun, is left to end on its own, its failure with it.
 */
async function unlessEnded<T>(signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T | undefined> {
  if (signal === undefined) return await work();
  if (signal.aborted) return undefined;
  let onAbort: (() => void) | undefined;
  const ended = new Promise<undefined>((done) => {
    onAbort = () => done(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  const running = work();
  running.catch(() => undefined);
  try {
    return await Promise.race([running, ended]);
  } finally {
    if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
  }
}

/** Whether a name is an X display's (`:99`, `host:0.0`) rather than a monitor's. */
const namesAnXDisplay = (name: string): boolean => /:\d+(?:\.\d+)?$/.test(name.trim());
/** A name no display here has, in a click's words (W5-176). */
const noDisplayCalled = (name: string): { readonly none: string } => ({ none: `There is no display called ${name} here.` });

type Stale = { readonly code: string; readonly message: string; readonly next: { readonly kind: "screenshot" }; readonly details: Record<string, unknown> };

export class DisplaySurface implements AgentSurface {
  readonly kind = "display" as const;
  private driver: DisplayDriver | undefined;
  private display: string | undefined;
  /** Every name the session's display goes by, as the driver last listed its monitors (W5-174): `primary` and the main screen's own id. */
  private names: readonly string[] = [];
  private readonly frames = new FrameStore();
  private readonly rate = new EventRate();
  /** The broker's bound on a held button, kept as well as the helper's so a helper that stopped answering is let go too (CA-K11). */
  private heldClock: NodeJS.Timeout | undefined;
  /** The pointer moved while the button held from the last call was down (W5-111): its release drops, over any window. */
  private heldMoved = false;
  /** Whether a person's hand can be told apart here, as the driver answered when the session opened (CA-D04). */
  private watch: PhysicalWatch;
  /** The name the sentences say. */
  private readonly product: string;
  /** When a person last used the keyboard or pointer, and when the pause for it ends, which the broker is told of (CC-16). */
  private lastPhysical: number | undefined;
  /** Whose the last of it was: a person's, or another program's injected input (W4-51). */
  private lastBy: "person" | "another-program" = "person";
  private pauseClock: NodeJS.Timeout | undefined;
  private onPresence: ((presence: DisplayPresence) => void) | undefined;
  /** The stop chord as the driver registered it, or why not (design §8; W3B-84 F6): `stopChord()`. */
  private chord: StopChord | undefined;
  /**
   * The one monitor the session holds, by its id, when a connect named it
   * (W5-300; the owner, 2026-11-03: "Connect opens one monitor"): its names,
   * screenshots and points are that monitor's. Nothing for the whole display.
   */
  private monitor: string | undefined;
  /**
   * The platform the session's driver is for, as it opened: which chords its
   * system keeps for itself, for the plan and the send alike (YB-29, 0.2.1).
   */
  private platform: "darwin" | "linux" | "win32" | undefined;

  constructor(private readonly options: DisplaySurfaceOptions = {}) {
    this.product = productName(options.product);
    this.watch = { watching: false, reason: this.said(CANNOT_TELL) };
  }

  /** One of this package's sentences, with nothing put into it yet, said for whoever uses it. */
  private said(sentence: string): string {
    return saidFor(sentence, this.product);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  capabilities(): Capabilities {
    return { ...DISPLAY_CAPABILITIES };
  }

  /** Opened only through the broker, which names the display (`openDisplay`). */
  async open(_session: SessionInit): Promise<void> {
    throw new UnsupportedError("Name a display to connect to the whole screen.");
  }

  async openDisplay(options: DisplayOpen): Promise<void> {
    const platform = this.options.platform ?? hostPlatform();
    if (platform !== "linux" && platform !== "darwin" && platform !== "win32") throw new UnsupportedError(this.said(NOT_ON_THIS_COMPUTER));
    let display: string | undefined;
    if (platform === "darwin" || platform === "win32") {
      // One window server (one desktop on Windows), its displays named by the driver: the main one is "primary".
      display = "primary";
    } else {
      const env = this.options.env ?? process.env;
      display = options.id === "primary" ? env["DISPLAY"] : options.id;
      if (display === undefined || display === "") throw new SessionError(`There is no screen to reach here: no display is set for ${this.product}.`);
    }
    /*
     * Opened only to look (W4-146): one masked screenshot of an application's
     * session, then closed. It sends nothing, so it takes no stop chord,
     * watches no hand and registers nowhere a stop reads.
     */
    const look = options.lookOnly === true;
    // The registry `yam stop` reads, for the helper's own chord to stop every broker it names (W3B-69).
    // Windows' too (W5-42): with two brokers there, the chord stopped only its own.
    const registry = (platform === "linux" || platform === "win32") && !look ? stopRegistryDir(this.options.env ?? process.env, platform) : undefined;
    const { principals: _principals, onStillHeld: _onStillHeld, onPresence: _onPresence, ...looking } = options;
    const driver = (this.options.driver ?? (platform === "darwin" ? macDriver : platform === "win32" ? windowsDriver : x11Driver))({ ...(look ? looking : options), display, ...(registry === undefined ? {} : { registry }) });
    this.platform = platform;
    try {
      // Started now, so a screen that cannot be reached is said as the session opens, not at its first call.
      const monitors = await driver.monitors();
      this.names = this.namesOf(display, monitors);
      if (options.monitor !== undefined) {
        const held = monitorCalled(monitors, options.monitor);
        if (held === undefined) throw new Error(`There is no display called ${options.monitor} here.`);
        this.monitor = held.id;
        this.names = monitorNames(held);
      }
      /*
       * The stop chord, where the driver can register it (§8): it writes the
       * stop itself, with the broker busy or gone. Its answer is kept, and the
       * helper notes it in its record (W3B-84 F6): it was thrown away, so a
       * chord another program held was told to nobody.
       */
      if (!look) this.chord = await driver.grabStop?.(() => undefined);
    } catch (error) {
      await driver.close().catch(() => undefined);
      throw new SessionError(error instanceof Error ? error.message : String(error));
    }
    this.driver = driver;
    this.display = display;
    if (look) return;
    /*
     * A person's hand wins (CC-16; CA-D04): the helper stops a batch at their
     * first event and refuses one in the grace after the last; the surface
     * hears of each, to refuse before asking the helper at all and to let go
     * of a button held across calls. A driver that cannot tell them apart —
     * Xvfb, a guest without Input Monitoring — is not a session that cannot
     * open: it says why, and every view says "not detectable here".
     */
    this.onPresence = options.onPresence;
    this.watch =
      driver.watchPhysical === undefined
        ? { watching: false, reason: this.said(CANNOT_TELL) }
        : await driver.watchPhysical((input) => this.physical(input)).catch((error: unknown) => ({ watching: false as const, reason: error instanceof Error ? error.message : String(error) }));
    this.onPresence?.(this.presence());
  }

  /**
   * A person used the keyboard or pointer (CC-16): agent input pauses until
   * PHYSICAL_GRACE_MS after the last of it, and a button an agent holds across
   * calls is let go now (CA-K11), not at the agent's next call. The views are
   * told as a pause starts and as it ends, not at every event.
   */
  private physical(input: PhysicalInput): void {
    const was = this.presence().pausedUntil !== undefined;
    // The later of the helper's time and this one's: a report sent up to 100 ms late does not shorten the pause.
    this.lastPhysical = Math.max(input.at, this.now(), this.lastPhysical ?? 0);
    const by = input.by ?? "person";
    const changed = by !== this.lastBy;
    this.lastBy = by;
    void this.letGo("person");
    if (!was || changed) this.tellPresence();
    this.armPauseEnd();
  }

  /** The end the views were last told a pause runs to (W5-910), kept so a pause that runs on past it is said again. */
  private toldUntil: number | undefined;

  private tellPresence(): void {
    const now = this.presence();
    this.toldUntil = now.pausedUntil;
    this.onPresence?.(now);
  }

  /**
   * The views are told once, at the pause's end (W5-862): the clock is set by
   * the end `presence()` judges, lastPhysical + PHYSICAL_GRACE_MS, which may be
   * later than now (the helper's stamp is kept when it is ahead), and one that
   * runs out before that end waits out the rest. Set to the grace from now, it
   * ran out a millisecond early on GNOME, and the end was said as a pause, and
   * no end came until the next pause began (L75-1).
   *
   * A pause the hand keeps going past the end the views were told is said
   * again at that end, with the end it has now (W5-910): the start says the
   * first move + PHYSICAL_GRACE_MS, and the app's chip left "Paused" there,
   * 1.4 s after the last move, while agents' clicks still waited (L84-2).
   */
  private armPauseEnd(): void {
    clearTimeout(this.pauseClock);
    const until = (this.lastPhysical ?? this.now()) + PHYSICAL_GRACE_MS;
    const wake = this.toldUntil !== undefined && this.toldUntil < until ? this.toldUntil : until;
    this.pauseClock = setTimeout(() => {
      this.pauseClock = undefined;
      const now = this.presence().pausedUntil;
      if (now === undefined) {
        this.tellPresence();
        return;
      }
      if (this.toldUntil !== undefined && now > this.toldUntil && this.now() >= this.toldUntil) this.tellPresence();
      this.armPauseEnd();
    }, Math.max(1, wake - this.now()));
    this.pauseClock.unref?.();
  }

  /** Whether this session's helper holds the stop chord, and why not when it does not (design §8; W3B-84 F6); nothing where the driver has none. */
  stopChord(): StopChord | undefined {
    return this.chord;
  }

  /** Whether a person's hand can be told apart here, and whether agent input waits for one now (CA-D04). */
  presence(): DisplayPresence {
    const until = this.lastPhysical === undefined ? undefined : this.lastPhysical + PHYSICAL_GRACE_MS;
    const paused = until !== undefined && until > this.now();
    return {
      detectable: this.watch.watching,
      ...(this.watch.watching ? {} : { reason: this.watch.reason }),
      ...(this.lastPhysical === undefined ? {} : { lastAt: this.lastPhysical }),
      ...(paused ? { pausedUntil: until } : {}),
      ...(paused && this.lastBy === "another-program" ? { by: "another-program" as const } : {}),
      ...(this.watch.programs?.watching === false ? { programsReason: this.watch.programs.reason } : {}),
    };
  }

  /** What a refusal for a person says (CC-16): wait for them to let go, until when, in words to pass on. */
  private forPerson(): { readonly next: { readonly kind: "wait-for-release" }; readonly details: Record<string, unknown> } {
    // The helper may refuse for an event the surface has not heard of yet: the grace from now, then.
    const until = this.presence().pausedUntil ?? this.now() + PHYSICAL_GRACE_MS;
    return { next: { kind: "wait-for-release" }, details: { kind: this.lastBy, until: new Date(until).toISOString() } };
  }

  private ready(): DisplayDriver {
    if (this.driver === undefined) throw new SessionError("This screen session is not open.");
    return this.driver;
  }

  /**
   * The holder called: a held button's idle time starts again, here and in
   * the driver (CA-K11). The broker says so for the holder's calls only; a
   * person or another agent reading the session does not keep it down (W4-06).
   */
  touchHeld(): void {
    if (this.heldClock !== undefined) this.armHeld();
    if (this.driver?.held() !== undefined) this.driver.touchHeld?.();
  }

  osHolder(): { readonly program: string; readonly isYam: boolean } | undefined {
    return this.driver instanceof MacDriver ? this.driver.osHolder() : undefined;
  }

  heldButton(): { readonly button: "left" | "middle" | "right" } | undefined {
    const held = this.driver?.held();
    return held === undefined ? undefined : { button: held.button };
  }

  async letGo(_why: string): Promise<void> {
    clearTimeout(this.heldClock);
    this.heldClock = undefined;
    const driver = this.driver;
    // The driver lets go where the button went down, Escape first where keys reach the application (design §12.1).
    if (driver?.held() !== undefined) await driver.release().catch(() => undefined);
  }

  private armHeld(): void {
    clearTimeout(this.heldClock);
    this.heldClock = setTimeout(() => void this.letGo("idle"), HELD_IDLE_MS + HELD_BROKER_MARGIN_MS);
    this.heldClock.unref?.();
  }

  /** The screen the session's checks name (§10.1): the display, or the one monitor it holds (W5-300). */
  displayName(): string | undefined {
    return this.monitor ?? this.display;
  }

  /** The one monitor the session holds, when a connect named it (W5-300); nothing for the whole display. */
  heldMonitor(): string | undefined {
    return this.monitor;
  }

  /** The monitors the session's screenshots and points may use: the one it holds, or every one (W5-300). */
  private ownMonitors(monitors: readonly Monitor[]): Monitor[] {
    return this.monitor === undefined ? [...monitors] : monitors.filter((one) => one.id === this.monitor);
  }

  /** Every name this session's display goes by (W5-174), as its driver last listed them: a grant on any of them is a grant on it. */
  displayNames(): readonly string[] {
    return this.names.length > 0 ? this.names : this.display === undefined ? [] : [this.display];
  }

  /**
   * The names a display goes by, from its monitors (W5-174; design §5.2,
   * §10.1): the window system's own name for it, `primary` when it is the
   * broker's own — `$DISPLAY` on X11, the one window server on macOS and
   * Windows — and the first monitor's own id, the alias the driver lists it
   * by beside "primary": a Mac's CGDirectDisplayID, Windows' device name, the
   * RandR name. Another X display is named by its own name alone.
   */
  private namesOf(display: string, monitors: readonly Monitor[]): readonly string[] {
    const platform = this.options.platform ?? hostPlatform();
    const own = platform === "linux" ? (this.options.env ?? process.env)["DISPLAY"] : "primary";
    const name = platform === "linux" ? xDisplayName(display) : display;
    if (own === undefined || own === "" || name !== (platform === "linux" ? xDisplayName(own) : own)) return [name];
    const alias = monitors[0]?.alias;
    return [...new Set([name, "primary", ...(alias === undefined || alias === "" ? [] : [alias])])];
  }

  /**
   * What a display name names, before a session opens on it (W5-174,
   * W5-176; design §5.2, §10.1), as the broker asks before it decides: the
   * screen, by every name it goes by, and the display a session on it opens —
   * or none, in a click's words.
   *
   * - macOS and Windows: one window server holds every screen, so a session
   *   opens "primary" whichever it names. The main screen is "primary" and its
   *   own id; another screen is its own id alone, and not the primary.
   * - Linux X11: a session opens an X display. The broker's own is "primary",
   *   `$DISPLAY` in any spelling and its first monitor's RandR name; its other
   *   monitors are their own names; another X display (`:99`) is itself when
   *   it can be reached, and none when it cannot.
   *
   * The displays are listed through a driver opened only to look, which is
   * closed after: it takes no stop chord and sends nothing.
   */
  async nameDisplay(name: string, options: { readonly stateDir: string }): Promise<DisplayNamed> {
    const platform = this.options.platform ?? hostPlatform();
    if (platform !== "linux" && platform !== "darwin" && platform !== "win32") throw new UnsupportedError(this.said(NOT_ON_THIS_COMPUTER));
    const wanted = name.trim();
    const env = this.options.env ?? process.env;
    const own = platform === "linux" ? env["DISPLAY"] : "primary";
    if (own === undefined || own === "") throw new SessionError(`There is no screen to reach here: no display is set for ${this.product}.`);
    const session = platform === "linux" ? xDisplayName(own) : "primary";
    if (platform === "linux" && namesAnXDisplay(wanted) && xDisplayName(wanted) !== session) {
      // Another X display: itself, when it can be reached.
      const other = xDisplayName(wanted);
      const listed = await this.lookAt(wanted, options.stateDir).catch(() => undefined);
      return listed === undefined ? noDisplayCalled(wanted) : { display: other, names: this.namesOf(other, listed), session: other };
    }
    const primary = wanted.toLowerCase() === "primary" || (platform === "linux" && namesAnXDisplay(wanted));
    const monitors = await this.lookAt(platform === "linux" ? own : "primary", options.stateDir);
    const names = this.namesOf(session, monitors);
    const first = monitors[0];
    if (primary || (first !== undefined && monitorCalled([first], wanted) === first)) return { display: session, names, session };
    const other = monitorCalled(monitors.slice(1), wanted);
    if (other === undefined) return noDisplayCalled(wanted);
    // One monitor of the display: a session by its id holds it alone (W5-300).
    return { display: other.id, names: monitorNames(other), session, monitor: other.id };
  }

  /**
   * The window with the keyboard on the display a connect names, before a
   * session opens on it (W5-1028): MCP's `computer_type` connects, then
   * types, and the person's answer to the connect in the cockpit or the watch
   * leaves the keyboard in its terminal. The broker reads it as the connect is
   * asked, to give the keyboard back to it by W5-1171's rule. Read as a plan
   * names it (`keyboardWindow`), through a driver opened only to look and
   * closed after; none where the driver cannot give it back (Windows).
   */
  async keyboardWindowOn(name: string, options: { readonly stateDir: string }): Promise<string | undefined> {
    const platform = this.options.platform ?? hostPlatform();
    if (platform !== "linux" && platform !== "darwin" && platform !== "win32") return undefined;
    const wanted = name.trim();
    const own = platform === "linux" ? (this.options.env ?? process.env)["DISPLAY"] : "primary";
    // An X display the connect names is itself; a monitor of the broker's own, or `primary`, is on the broker's display.
    const display = platform === "linux" && namesAnXDisplay(wanted) ? wanted : own;
    if (display === undefined || display === "") return undefined;
    const make = this.options.driver ?? (platform === "darwin" ? macDriver : platform === "win32" ? windowsDriver : x11Driver);
    const driver = make({ id: display, stateDir: options.stateDir, lookOnly: true, display });
    try {
      if (driver.giveKeyboard === undefined) return undefined;
      const focused = await driver.focused();
      // The application's window the list names, where X gives the keys to a window inside it (W5-1132).
      return focused === undefined ? undefined : (focused.application ?? focused.id);
    } finally {
      await driver.close().catch(() => undefined);
    }
  }

  /** The session's monitors, and the names its display goes by kept up with them (W5-174): the main screen can change while it is open. */
  private async monitorsOf(driver: DisplayDriver): Promise<Monitor[]> {
    const monitors = await driver.monitors();
    const held = this.monitor === undefined ? undefined : monitors.find((one) => one.id === this.monitor);
    if (held !== undefined) this.names = monitorNames(held);
    else if (this.display !== undefined && this.monitor === undefined) this.names = this.namesOf(this.display, monitors);
    return monitors;
  }

  /** A display's monitors, through a driver opened only to look and closed after (W5-174). */
  private async lookAt(display: string, stateDir: string): Promise<Monitor[]> {
    const platform = this.options.platform ?? hostPlatform();
    const make = this.options.driver ?? (platform === "darwin" ? macDriver : platform === "win32" ? windowsDriver : x11Driver);
    const driver = make({ id: display, stateDir, lookOnly: true, display });
    try {
      return await driver.monitors();
    } finally {
      await driver.close().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    const driver = this.driver;
    this.driver = undefined;
    clearTimeout(this.heldClock);
    clearTimeout(this.pauseClock);
    this.onPresence = undefined;
    // Its helper's standard input closes: it lets go of everything it holds, and ends (§8).
    await driver?.close();
  }

  /**
   * The windows, as §10.1 lists them: a window the guard set's `view` covers
   * with its application, title and box; every other one as not shared, with
   * nothing that says what it is or where.
   */
  async displaySnapshot(guard: DisplayGuardSet): Promise<Snapshot> {
    const driver = this.ready();
    const monitors = await this.monitorsOf(driver);
    const windows = driver instanceof X11Driver || driver instanceof MacDriver || driver instanceof WindowsDriver ? await driver.windowsWithTitles() : await driver.windows();
    let ref = 0;
    const next = (): string => `s${String(ref++)}`;
    /*
     * A session that holds one monitor lists it alone, and the windows that
     * show on it — one across two monitors shows on both — with their boxes
     * in display space, as its points are (W5-511; §10.1).
     */
    const own = this.ownMonitors(monitors);
    const held = this.monitor === undefined ? undefined : own[0]?.bounds;
    const shows = (b: WindowInfo["bounds"]): boolean => held === undefined || (b.x < held.x + held.width && b.x + b.width > held.x && b.y < held.y + held.height && b.y + b.height > held.y);
    const lines = [`display "${this.monitor === undefined ? "Primary display" : `Display ${this.monitor}`}" [ref=${next()}]`];
    for (const monitor of own) {
      const { x, y, width, height } = monitor.bounds;
      // What a screenshot or a display point names it by (W5-62): its id, and the first one's own name beside "primary".
      const called = `display=${monitor.id}${monitor.alias === undefined ? "" : ` (or ${monitor.alias})`}`;
      lines.push(`  monitor "${monitor.name}" ${String(width)}x${String(height)} origin ${String(x)},${String(y)} ${called} [ref=${next()}]`);
    }
    for (const window of [...windows].reverse()) {
      if (!window.visible || !shows(window.bounds)) continue;
      if (revealable(window, guard) === undefined) {
        const b = window.bounds;
        const title = (window.title ?? "").replace(/[\p{Cc}\p{Cf}"]/gu, "").slice(0, 200);
        const app = window.owner?.name ?? "an application";
        // Its id, which the `window` operation names it by (CA-D06): a window the grants show, and no other.
        lines.push(`    window "${title}" app=${app} box=${String(b.x)},${String(b.y)},${String(b.width)},${String(b.height)}${window.focused === true ? " focused" : ""} id=${window.id} [ref=${next()}]`);
      } else {
        lines.push(`    window (not shared) [ref=${next()}]`);
      }
    }
    const text = lines.join("\n");
    return { ref: "s0", nodes: [], text, tokensEstimate: Math.ceil(text.length / 4), hash: displayConfiguration(monitors) };
  }

  /**
   * The windows a live clip may show: on the one display the session holds, or
   * the primary one, each window the guard set's `view` covers, front-most
   * first. A window whose owner is known only by its pid is left out, though
   * `*` covers it for a screenshot: live view shows only what is positively
   * known to be an allowed application.
   */
  async liveWindows(guard: DisplayGuardSet): Promise<LiveWindows | undefined> {
    const driver = this.ready();
    if ((this.platform ?? process.platform) !== "darwin") return undefined;
    const own = this.ownMonitors(await this.monitorsOf(driver));
    const on = own.find((one) => one.id === "primary") ?? own[0];
    // macOS's main display is "primary" here, with the window system's number for it as its other name.
    const display = Number((on?.id === "primary" ? on.alias : on?.id) ?? Number.NaN);
    if (on === undefined || !Number.isSafeInteger(display) || display < 0) return undefined;
    const held = on.bounds;
    const shows = (b: WindowInfo["bounds"]): boolean => b.x < held.x + held.width && b.x + b.width > held.x && b.y < held.y + held.height && b.y + b.height > held.y;
    const windows: Array<LiveWindows["windows"][number]> = [];
    for (const window of [...(await driver.windows())].reverse()) {
      const id = Number(window.id);
      const owner = window.owner;
      if (!window.visible || !shows(window.bounds) || !Number.isSafeInteger(id) || id <= 0) continue;
      if (owner?.executable === undefined || owner.executable === "" || revealable(window, guard) !== undefined) continue;
      windows.push({ id, owner });
    }
    return { display, windows };
  }

  /** Without a guard set, nothing is shared: the broker hands one to `displaySnapshot`. */
  async snapshot(): Promise<Snapshot> {
    return await this.displaySnapshot(NOTHING);
  }

  /**
   * What a batch would do (design §12.1): the application under each point,
   * the one with the keyboard, what each event needs, and the text it types —
   * for the decision point to decide on and ask about. Nothing is sent.
   */
  async resolveInput(request: InputRequest): Promise<InputPlan & { readonly keyboardWindow?: string }> {
    const driver = this.ready();
    const monitors = await this.monitorsOf(driver);
    const frame = this.frameFor(request.frame, monitors);
    if ("stale" in frame) return { display: this.displayName()!, applications: [], events: [], refused: { index: 0, ...frame.stale } };
    // A session that holds one monitor plans on it alone, and a point off it is refused before anyone is asked (W5-300).
    const own = { monitors: this.ownMonitors(monitors), ...(this.monitor === undefined ? {} : { holds: this.monitor }) };
    // Where the table cannot say a window takes no input, what the platform's own hit test looks through (W5-20).
    const through = await lookThrough(request.events, { ...own, ...(frame.record === undefined ? {} : { frame: frame.record }) }, driver);
    const focused = await driver.focused().catch(() => undefined);
    const plan = await planBatch(request.events, {
      ...own,
      product: this.product,
      ...(this.platform === undefined ? {} : { platform: this.platform }),
      ...(frame.record === undefined ? {} : { frame: frame.record }),
      ...(through === undefined ? {} : { through }),
      ...(focused === undefined ? {} : { focused }),
      under: async (point) => (await driver.hitTest(point).catch(() => ({ window: undefined as WindowInfo | undefined }))).window,
      pointer: async () => await driver.pointer(),
      // Whether another program holds the pointer: a batch the send would refuse for it is refused before anyone is asked (W5-1418).
      ...(driver.pointerHeld === undefined ? {} : { pointerHeld: async () => await driver.pointerHeld!() }),
      // The window table now: a first point into an old frame is refused as stale before anything is asked (W5-492), read as the frame reads it (W5-570).
      table: async () => {
        const now = await driver.windows();
        return driver.shapesFromCapture === true && frame.record !== undefined ? asFramed(now, frame.record.windows, monitors) : now;
      },
      // What is over each point now, where the list cannot say where an overlay paints: a notification's banner on macOS (W5-571).
      ...(driver.shapesFromCapture === true ? { overlays: true } : {}),
      // A button held from the last call: a release over another window than where it went down drops there (W5-10), and over the same one once the pointer moved (W5-111).
      ...(driver.held() === undefined ? {} : { pressedAt: driver.held()!.origin, ...(this.heldMoved ? { pressedMoved: true } : {}) }),
    });
    // Each point with the monitor it is on, by the driver's bounds: what the app's mark covers, never the whole output that holds two (W5-60).
    const monitorAt = (at: DisplayPoint): Monitor | undefined => monitors.find(({ bounds }) => at.x >= bounds.x && at.y >= bounds.y && at.x < bounds.x + bounds.width && at.y < bounds.y + bounds.height);
    const events = plan.events.map((one) => {
      const on = one.at === undefined ? undefined : monitorAt(one.at);
      return on === undefined ? one : { ...one, monitor: { x: on.bounds.x, y: on.bounds.y, width: on.bounds.width, height: on.bounds.height } };
    });
    // And every monitor, so the mark's corner keeps its input pixel and its border off each (W5-67).
    // And the window with the keyboard now, where the driver can give it back to it (W5-1106): X11's and macOS's, not Windows'.
    // The application's window the list names, where X gives the keys to a window inside it (W5-1132: GTK's focus window).
    // Not the Shell's window while its overview holds the keyboard (YB-35): the overview closes; nothing gives it back.
    const back = focused === undefined || focused.shellHolds === true || driver.giveKeyboard === undefined ? {} : { keyboardWindow: focused.application ?? focused.id };
    return { ...plan, events, display: this.displayName()!, monitors: monitors.map(({ bounds }) => ({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height })), ...back };
  }

  /**
   * The keyboard given back to one window (W5-1106; the owner, 2026-11-04:
   * "Give the keyboard back"): the window the agent asked to type into, after
   * the person answered Yam in its own window. A driver act on that window
   * alone — its application is the only one the guard set's `windows` names
   * for it — then read back through the window with the keyboard until it is
   * that window, or `withinMs` ran out. Nothing is typed.
   */
  async giveKeyboard(window: string, options: { readonly guard: DisplayGuardSet; readonly withinMs: number; readonly signal?: AbortSignal }): Promise<{ readonly taken: true; readonly ms: number } | { readonly taken: false; readonly why: "unsupported" | "gone" | "refused" | "not-taken" }> {
    const driver = this.ready();
    if (driver.giveKeyboard === undefined) return { taken: false, why: "unsupported" };
    const owner = (await driver.windows().catch(() => [] as WindowInfo[])).find((one) => one.id === window)?.owner;
    if (owner === undefined) return { taken: false, why: "gone" };
    const sent = await driver.giveKeyboard(window, { ...options.guard, windows: { pids: [owner.pid] } }).catch((): WindowChanged => ({ sent: false, code: OUTCOME_CODES.failed, reason: "The driver failed." }));
    if (!sent.sent) return { taken: false, why: sent.code === OUTCOME_CODES.stale ? "gone" : "refused" };
    const started = Date.now();
    for (;;) {
      const now = await driver.focused().catch(() => undefined);
      if (now !== undefined && (now.application ?? now.id) === window) return { taken: true, ms: Date.now() - started };
      if (Date.now() - started >= options.withinMs || options.signal?.aborted === true) return { taken: false, why: "not-taken" };
      await new Promise((wake) => setTimeout(wake, KEYBOARD_LOOK_MS));
    }
  }

  /**
   * The frame a batch's points are in: the one it named — refused when it is
   * gone, or when the display's arrangement changed since (§11.3) — or the
   * latest, or none, which only display-space points can do without.
   */
  private frameFor(id: string | undefined, monitors: readonly Monitor[]): { readonly record?: FrameRecord } | { readonly stale: Stale } {
    // The latest frame of the one monitor the session holds, or of the primary (W5-300).
    const display = this.monitor ?? monitors[0]?.id ?? "primary";
    this.frames.configurationIs(display, displayConfiguration(monitors));
    const record = id === undefined ? this.frames.latest(display) : this.frames.get(id);
    if (id !== undefined && record === undefined) {
      return {
        stale: {
          code: "STALE_REFERENCE",
          message:
            "That screenshot is no longer known here: it is more than ten minutes old, the display changed, or it was taken in another session. Take a new screenshot and point into it. Nothing was sent.",
          next: { kind: "screenshot" },
          details: { kind: "frame" },
        },
      };
    }
    return record === undefined ? {} : { record };
  }

  /**
   * Run a batch (design §12.1): resolved against its frame and the guard set
   * the broker made, then run in order, each event checked again where it is
   * injected. With `screenshot`, the screen is let settle and a fresh frame
   * comes back with the result (§12.5). `person`: the broker says the batch
   * is the person's, which a stop on disk does not refuse (design §8; W3B-84).
   */
  async input(request: InputRequest, options: { signal?: AbortSignal; guard?: DisplayGuardSet; screenshotPath?: string; person?: boolean } = {}): Promise<InputRun> {
    const driver = this.ready();
    const guard = options.guard ?? NOTHING;
    /*
     * A person used this computer within the grace (CC-16; CA-D04): refused
     * here, before the helper is asked — nothing is sent, and what an agent
     * holds was let go at their first event.
     */
    if (this.presence().pausedUntil !== undefined) {
      await this.letGo("person");
      const { next, details } = this.forPerson();
      return {
        outcomes: request.events.map((event, index) =>
          index === 0 ? { index, type: event.type, status: "refused" as const, code: OUTCOME_CODES.person, reason: this.lastBy === "another-program" ? PROGRAM_WORDS : PERSON_WORDS, next, details } : { index, type: event.type, status: "not-run" as const },
        ),
        verified: false,
      };
    }
    const monitors = await this.monitorsOf(driver);
    const frame = this.frameFor(request.frame, monitors);
    if ("stale" in frame) {
      const { code, message, next, details } = frame.stale;
      // Any refusal lets go of a held button, at its origin, before it is answered (CA-K11; W4-02).
      await this.letGo("refused");
      return {
        outcomes: request.events.map((event, index) =>
          index === 0 ? { index, type: event.type, status: "refused" as const, code, reason: message, next, details } : { index, type: event.type, status: "not-run" as const },
        ),
        verified: false,
      };
    }
    const heldBefore = driver.held() !== undefined;
    const run = await clockedAsync("input.dispatch", () => runInput(driver, request.events, { product: this.product, monitors: this.ownMonitors(monitors), ...(this.platform === undefined ? {} : { platform: this.platform }), ...(this.monitor === undefined ? {} : { holds: this.monitor }), ...(frame.record === undefined ? {} : { frame: frame.record }), guard, rate: this.rate, holdMs: HELD_IDLE_MS, ...(options.person === true ? { person: true } : {}) }, options.signal), (done) => ({ events: request.events.length, outcomes: done.outcomes.length }));
    // The helper's own refusal for a person, mid-batch or in the grace (CC-16): what to do next, and until when, as the surface's says.
    // Not the desktop's own layer over the point (W5-866), which no hand holds: its words say what helps, and no wait for a release.
    const byHand = (one: InputRun["outcomes"][number]): boolean => one.code === OUTCOME_CODES.person && one.details?.["kind"] !== "notification";
    /*
     * A modifier someone else holds is a person's hand on the keyboard
     * (W5-1026): it sent one event as it went down, so the grace can run out
     * while it is held, and the helper refuses to type. What to do next is
     * what a hand says — wait for its release — so the act a person allowed
     * waits it out, and one refused for it can be asked again once they let
     * go. A modifier the agent itself holds is the agent's to let go of.
     */
    const keyHeld = (one: InputRun["outcomes"][number]): boolean => one.code === OUTCOME_CODES.modifierHeld && one.details?.["held"] === "others";
    const forPerson = run.outcomes.some((one) => byHand(one) || keyHeld(one))
      ? {
          ...run,
          outcomes: run.outcomes.map((one) => {
            if (byHand(one)) return { ...this.forPerson(), ...one, reason: one.reason ?? (this.lastBy === "another-program" ? PROGRAM_WORDS : PERSON_WORDS) };
            if (!keyHeld(one)) return one;
            const { next, details } = this.forPerson();
            return { ...one, next, details: { ...one.details, ...details, kind: "person" } };
          }),
        }
      : run;
    /*
     * A drag that was sent is the press, the moves and the release, and no
     * more (W5-710): every driver says `succeeded` once those went, and none
     * can tell whether the window under the end point took the drop — on
     * GNOME, Chromium ended a drag with no drop while it said succeeded
     * (W5-417). One decision, here above the drivers: each event that let go
     * of a drag says `drop: "unknown"`, as a page's does (W5-780).
     */
    const drops = dropsIn(request.events, heldBefore ? this.heldMoved : undefined);
    const ran = drops.size === 0 ? forPerson : { ...forPerson, outcomes: withDrops(forPerson.outcomes, drops) };
    /*
     * A refusal or a failure lets go of a held button at its origin before
     * the surface answers, the driver's own or one it never saw — the rate,
     * a point off the display (CA-K11; W4-02) — and the answer then says
     * nothing is held.
     */
    if (ran.outcomes.some((one) => one.status === "refused" || one.status === "failed")) await this.letGo("refused");
    const held = driver.held();
    // Whether the pointer moved while the button this call leaves held was down, for the plan of the call that lets it go (W5-111).
    this.heldMoved = held !== undefined && movedWhileHeld(request.events, heldBefore ? this.heldMoved : undefined);
    clearTimeout(this.heldClock);
    this.heldClock = undefined;
    if (held !== undefined) this.armHeld();
    const result: InputRun = held === undefined ? ran : { ...ran, held: { button: held.button, letGoAfterMs: HELD_IDLE_MS } };
    if (request.screenshot !== true || options.screenshotPath === undefined) return result;
    /*
     * The screenshot after a batch that ran is not the batch (W5-1305): its
     * failure — under mutter, Yam's mark not hidden in time — threw out of
     * here, and the keys already typed were answered failed, OUTCOME_UNKNOWN,
     * "… Try again.", which would type them twice. The batch is answered with
     * its outcomes and no frame; the agent takes a screenshot to see.
     *
     * Nor is it taken after a batch a stop or a cancellation cut short, nor
     * waited for once the call has ended (YB-34): the settle and the capture
     * took longer than the broker waited for a stopped call's own answer
     * (then 250 ms), so a stop mid-typing was answered "unknown" in place of what
     * the helper said — 51 of 451 characters typed, then the stop. The batch
     * is answered at once with its outcomes, and the capture, already begun,
     * is left to end on its own.
     */
    const cutShort = result.outcomes.some((one) => one.code === OUTCOME_CODES.stopped || one.code === OUTCOME_CODES.cancelled);
    if (cutShort || options.signal?.aborted === true) return result;
    const path = options.screenshotPath;
    let taken: Frame | undefined;
    try {
      taken = await unlessEnded(options.signal, async () => {
        await clockedAsync("settle", () => this.settle(driver));
        return options.signal?.aborted === true ? undefined : await this.frame(path, { maxLongEdge: DEFAULT_MAX_LONG_EDGE, maxPixels: DEFAULT_MAX_PIXELS }, guard);
      });
    } catch {
      return result;
    }
    if (taken === undefined) return result;
    // The cursor in the new frame's space, as the batch's own frame no longer is the latest.
    const pointer = await driver.pointer().catch(() => undefined);
    return { ...result, frame: taken, ...(pointer === undefined ? {} : { cursor: toFrame(taken, pointer) }) };
  }

  /** The screen settles (design §12.5): two looks 100 ms apart that are the same, for at most a second. */
  private async settle(driver: DisplayDriver): Promise<void> {
    const look = async (): Promise<Look> =>
      await clockedAsync("settle.look", async () => {
        if (driver.look !== undefined) return await driver.look("primary");
        const { image } = await driver.capture("primary");
        return new ImageLook(() => image);
      });
    const until = Date.now() + SETTLE_MAX_MS;
    let before = await look();
    while (Date.now() < until) {
      await new Promise((done) => setTimeout(done, SETTLE_GAP_MS));
      const now = await look();
      if (clocked("settle.compare", () => now.sameAs(before))) return;
      before = now;
    }
  }

  private async frame(path: string, request: FrameRequest, guard: DisplayGuardSet): Promise<Frame> {
    const driver = this.ready();
    /*
     * A session that holds one monitor takes that monitor's screenshots
     * (W5-300): by default, and when the call names it; one of another
     * monitor is refused, saying which the session holds.
     */
    if (this.monitor !== undefined) {
      const named = request.display === undefined ? undefined : monitorCalled(await driver.monitors(), request.display);
      if (request.display !== undefined && named?.id !== this.monitor) {
        throw new UnsupportedError(`This session holds the display ${this.monitor} alone, so it takes no screenshot of ${request.display}. Connect to that display for its screenshots. Nothing was captured.`);
      }
      request = { ...request, display: this.monitor };
    }
    try {
      const taken = await takeFrame(driver, request, guard);
      clocked("frame.write", () => writeFileSync(path, taken.png, { mode: 0o600 }));
      this.frames.add(taken.record);
      return taken.record.frame;
    } catch (error) {
      // A screen that kept changing is said so, with how many tries, and nothing was kept (§11.4).
      if (error instanceof FrameRefused) {
        if (error.reason === "changed during capture") throw new TimeoutError(error.message);
        throw new UnsupportedError(error.message);
      }
      throw error;
    }
  }

  /**
   * A masked, scaled screenshot and its frame (design §11): masked on raw
   * pixels by the guard set's `view` before anything is written to `path`,
   * which the broker chose in its own store. It becomes the latest frame.
   */
  async screenshotFrame(path: string, request: FrameRequest, options: { signal?: AbortSignal; guard?: DisplayGuardSet } = {}): Promise<Frame> {
    return await this.frame(path, request, options.guard ?? NOTHING);
  }

  /**
   * The clipboard (design §14.1; CC-10, CA-D06): its text read, or replaced
   * and read back. `clipboard.read` and `clipboard.write` are the guard
   * set's, allowed apart. What a hard exclusion put there — Yam's own — and
   * what a password manager concealed are not read out.
   */
  async clipboard(request: ClipboardRequest, options: { guard: DisplayGuardSet; signal?: AbortSignal }): Promise<ClipboardAnswer> {
    const driver = this.ready();
    if (driver.clipboard === undefined) return { refused: { code: "UNSUPPORTED_OPERATION", message: "The clipboard cannot be reached on this screen. Nothing was read or changed." } };
    const guard = options.guard;
    if (request.action === "read") {
      if (guard.clipboardRead !== true) return { refused: { code: "PERMISSION_REQUIRED", message: "Reading the clipboard was not allowed. Nothing was read.", details: { kind: "grant", permissions: ["clipboard.read"] } } };
      const now = await driver.clipboard({ action: "read" });
      if (now.concealed === true) {
        return { refused: { code: "PERMISSION_REQUIRED", message: this.said("What is on the clipboard was marked by the program that copied it, often a password manager, as not to be shown, so Yam does not read it out."), details: { kind: "excluded" } } };
      }
      if (now.owner !== undefined && covers({ id: "clipboard", owner: now.owner, bounds: { x: 0, y: 0, width: 0, height: 0 }, overrideRedirect: false, opaque: true, visible: false }, { all: true }, guard.excluded) === "excluded") {
        return { refused: { code: "PERMISSION_REQUIRED", message: this.said("What is on the clipboard was put there by a program no agent may use, so Yam does not read it out."), details: { kind: "excluded" } } };
      }
      const result: ClipboardResult = now.text === undefined ? { action: "read", empty: true, length: 0, verified: true } : { action: "read", text: now.text, length: [...now.text].length, verified: true };
      return { result };
    }
    if (guard.clipboardWrite !== true) return { refused: { code: "PERMISSION_REQUIRED", message: "Changing the clipboard was not allowed. Nothing was changed.", details: { kind: "grant", permissions: ["clipboard.write"] } } };
    const wrote = await driver.clipboard({ action: "write", text: request.text });
    /*
     * Read back (CA-D06): the clipboard holds what was written, or the write
     * is said not to have taken. Only Yam's own selection is read back: a
     * plain read asks whoever holds the clipboard for its text, and an agent
     * allowed only to write had Yam's helper send a SelectionRequest to a
     * program that took CLIPBOARD back mid-write (W4-75).
     */
    const back = wrote.elsewhere === true ? wrote : await driver.clipboard({ action: "read", ownOnly: true });
    if (back.elsewhere === true || (back.text !== request.text && !(request.text === "" && back.text === undefined))) {
      return { refused: { status: "failed", code: OUTCOME_CODES.notTaken, message: "The clipboard did not take the text: reading it back gave something else, so another program may have copied at the same moment." } };
    }
    return { result: { action: "write", length: [...request.text].length, verified: true, ...(wrote.kept === undefined ? {} : { kept: wrote.kept }) } };
  }

  /**
   * The window a `window` operation names (CA-D06): by its id, or under a
   * point of the frame — the frame named, or the latest. Every window the
   * driver lists may be named, minimised ones included; whether it may be
   * changed is the decision point's, from its application.
   */
  private async windowNamed(request: WindowRequest): Promise<{ readonly window: WindowInfo; readonly record?: FrameRecord } | { readonly refused: DisplayRefusal }> {
    const driver = this.ready();
    const monitors = await this.monitorsOf(driver);
    const frame = this.frameFor(request.frame, monitors);
    if ("stale" in frame) return { refused: frame.stale };
    if (request.window !== undefined) {
      const status = driver.windowStatus === undefined ? undefined : await driver.windowStatus(request.window);
      const window = status?.window ?? (await driver.windows()).find((one) => one.id === request.window);
      if (window === undefined) return { refused: { code: "STALE_REFERENCE", message: "There is no window with that id now: it closed, or the id is from another screen. Look at the screen again.", next: { kind: "screenshot" } } };
      return { window, ...(frame.record === undefined ? {} : { record: frame.record }) };
    }
    if (request.at === undefined) return { refused: { code: "INVALID_ARGUMENT", message: "Name the window: its id from the display snapshot, or a point on it in a screenshot. Nothing was changed." } };
    const placed = placePoint(request.at, { monitors, ...(frame.record === undefined ? {} : { frame: frame.record }) });
    if ("refused" in placed) return { refused: { ...placed.refused, message: placed.refused.message.replace("Nothing was sent.", "Nothing was changed.") } };
    const table = await driver.windows();
    const there = (await driver.hitTest(placed.at)).window ?? windowAt(table, placed.at);
    if (there === undefined) return { refused: { code: "INVALID_ARGUMENT", message: "There is no window at that point: it is the desktop. Nothing was changed." } };
    // A full-screen window's title-bar strip means the window it is the title bar of: the one a restore restores (W5-74).
    const status = driver.windowStatus?.bind(driver);
    const window = status === undefined ? there : await windowMeant(there, table, monitors, async (one) => (await status(one.id)).state === "maximized");
    return { window, ...(frame.record === undefined ? {} : { record: frame.record }) };
  }

  /** The window a `window` operation would change, and its application, for the decision point (CA-D06). Nothing is changed. */
  async resolveWindow(request: WindowRequest): Promise<WindowPlan> {
    const named = await this.windowNamed(request);
    if ("refused" in named) return { display: this.display!, refused: named.refused };
    const owner = named.window.owner;
    return {
      display: this.display!,
      window: named.window.id,
      ...(owner === undefined
        ? {}
        : {
            application: {
              pid: owner.pid,
              ...(owner.start === undefined ? {} : { start: owner.start }),
              ...(owner.executable === undefined ? {} : { executable: owner.executable }),
              ...(owner.name === undefined ? {} : { name: owner.name }),
              ...(owner.bundle === undefined ? {} : { bundle: owner.bundle }),
              ...(owner.script === undefined ? {} : { script: owner.script }),
              ...(owner.fingerprint === undefined ? {} : { fingerprint: owner.fingerprint }),
              ...(owner.ancestors === undefined ? {} : { ancestors: owner.ancestors }),
            },
          }),
    };
  }

  /**
   * One change to a window (design §14.1; CC-11, CA-D06): only one whose
   * application the guard set's `windows` covers — never Yam's own, an
   * excluded one, or a sensitive one a wildcard reached — checked here and
   * again by the driver where it sends it; then read back from the window
   * system until it shows the change, for at most `WINDOW_SETTLE_MS`, and
   * refused in words when it never does: a fixed-size window does not
   * resize, a window that asks first does not close.
   */
  async manageWindow(request: WindowRequest, options: { guard: DisplayGuardSet; signal?: AbortSignal }): Promise<WindowAnswer> {
    const driver = this.ready();
    if (driver.changeWindow === undefined || driver.windowStatus === undefined) {
      return { refused: { code: "UNSUPPORTED_OPERATION", message: "Windows cannot be arranged on this screen. Nothing was changed." } };
    }
    const named = await this.windowNamed(request);
    if ("refused" in named) return named;
    const { window, record } = named;
    const guard = options.guard;
    const refusal = covers(window, guard.windows ?? {}, guard.excluded, guard.sensitive);
    if (refusal !== undefined) {
      const [code, sentence] = WINDOW_REFUSAL[refusal];
      const message = this.said(sentence);
      return { refused: { code, message, details: { kind: refusal === "excluded" ? "excluded" : "grant", permissions: ["window.manage"] } } };
    }
    const scale = record?.frame.scale ?? 1;
    let change: WindowChange;
    if (request.action === "move") {
      if (request.to === undefined) return { refused: { code: "INVALID_ARGUMENT", message: "A move needs where to: `to`, the window's new top-left. Nothing was changed." } };
      change = { action: "move", to: record === undefined ? request.to : toDisplay(record.frame, request.to) };
    } else if (request.action === "resize") {
      if (request.size === undefined) return { refused: { code: "INVALID_ARGUMENT", message: "A resize needs the size: `size`, its width and height. Nothing was changed." } };
      change = { action: "resize", size: { width: Math.round(request.size.width * scale), height: Math.round(request.size.height * scale) } };
    } else {
      change = { action: request.action };
    }
    const sent = await driver.changeWindow(window.id, change, guard);
    /*
     * A change the platform would not make (macOS: a window that does not let
     * itself be moved, or has no close button) did not take, as one the
     * window ignored: it failed its check (W4-76, the owner's Q16 (a)). A
     * refusal before anything was tried (no window manager, out of scope) is
     * still refused.
     */
    if (!sent.sent) return { refused: { ...(sent.code === OUTCOME_CODES.notTaken ? { status: "failed" as const } : {}), code: sent.code, message: sent.reason } };
    const took = (status: WindowStatus): boolean => {
      const b = status.window?.bounds;
      switch (change.action) {
        case "focus":
          return status.focused;
        case "move":
          return b !== undefined && b.x === change.to.x && b.y === change.to.y;
        case "resize":
          return b !== undefined && b.width === change.size.width && b.height === change.size.height;
        case "minimize":
          return status.state === "minimized";
        case "maximize":
          return status.state === "maximized";
        case "restore":
          return status.state === "normal";
        case "close":
          return status.state === "closed";
      }
    };
    const until = Date.now() + WINDOW_SETTLE_MS;
    let status = await driver.windowStatus(window.id);
    while (!took(status) && Date.now() < until && options.signal?.aborted !== true) {
      await new Promise((done) => setTimeout(done, WINDOW_POLL_MS));
      status = await driver.windowStatus(window.id);
    }
    /*
     * A change whose `took` reads the state alone — the keyboard, a maximise,
     * a restore — reads as taken before the window has reached its box:
     * openbox writes a restored window's state at once and slides its frame
     * back from the icon a moment later, so the answer named a box it had
     * left, or was passing through (W4-73). Its box is read again until it
     * has stayed the same for `WINDOW_QUIET_MS`, and the answer is where the
     * window is. A reading that no longer shows the change taken is not quiet:
     * macOS slides a window out of full screen between Spaces, and for half a
     * second it is on no screen and reads as gone (W5-170).
     */
    if (took(status) && (change.action === "focus" || change.action === "maximize" || change.action === "restore")) {
      let box = status.window?.bounds;
      let since = Date.now();
      while (Date.now() - since < WINDOW_QUIET_MS && Date.now() < until && options.signal?.aborted !== true) {
        await new Promise((done) => setTimeout(done, WINDOW_POLL_MS));
        status = await driver.windowStatus(window.id);
        const next = status.window?.bounds;
        if (!took(status) || next?.x !== box?.x || next?.y !== box?.y || next?.width !== box?.width || next?.height !== box?.height) {
          box = next;
          since = Date.now();
        }
      }
    }
    const inFrame = (box: Box): Box => {
      if (record === undefined) return box;
      const at = toFrame(record.frame, box);
      return { x: at.x, y: at.y, width: Math.round(box.width / scale), height: Math.round(box.height / scale) };
    };
    const now = status.window?.bounds === undefined || status.state === "minimized" || status.state === "closed" ? undefined : inFrame(status.window.bounds);
    if (!took(status)) {
      const seen = status.state === "closed" ? "it is gone" : now === undefined ? `it reads back ${status.state}` : `it reads back at ${String(now.x)},${String(now.y)}, ${String(now.width)}×${String(now.height)}, ${status.state}${status.focused ? ", in front" : ""}`;
      return {
        refused: {
          status: "failed",
          code: OUTCOME_CODES.notTaken,
          message: `The window did not ${DID_NOT[change.action]}: ${seen}. The application or the window manager may not allow it${change.action === "close" ? ", or the window may be asking something first" : ""}.`,
          details: { state: status.state, ...(now === undefined ? {} : { bounds: now }) },
        },
      };
    }
    const application = applicationName(window.owner);
    const result: WindowResult = { action: request.action, window: window.id, ...(application === undefined ? {} : { application }), ...(now === undefined ? {} : { bounds: now }), state: status.state, verified: true };
    return { result };
  }

  /**
   * What is at a point of a frame (design §14.1, §15; CA-D06): the
   * application, its window and the element there, from the platform's
   * accessibility where it answers — only where the guard set's `view`
   * shows that window. Any other answers `shared: false`, naming nothing,
   * as the screenshot masks it.
   */
  async point(request: PointRequest, options: { guard: DisplayGuardSet }): Promise<PointAnswer> {
    const driver = this.ready();
    const monitors = await this.monitorsOf(driver);
    const frame = this.frameFor(request.frame, monitors);
    if ("stale" in frame) return { refused: frame.stale };
    const placed = placePoint(request.at, { monitors, ...(frame.record === undefined ? {} : { frame: frame.record }) });
    if ("refused" in placed) return { refused: { ...placed.refused, message: placed.refused.message.replace(" Nothing was sent.", "") } };
    const hit = await driver.hitTest(placed.at);
    const window = hit.window;
    if (window === undefined) return { result: { shared: false } };
    if (covers(window, options.guard.view, options.guard.excluded, options.guard.sensitive) !== undefined) return { result: { shared: false } };
    const application = applicationName(window.owner);
    const titled = driver instanceof X11Driver || driver instanceof MacDriver || driver instanceof WindowsDriver ? driver.windowsWithTitles() : driver.windows();
    const title = (window.title ?? (await titled.catch(() => [] as WindowInfo[])).find((one) => one.id === window.id)?.title)?.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 200);
    const found: { element?: HitElement; actionable?: HitElement; unavailable?: string } =
      hit.element !== undefined ? { element: hit.element, ...(hit.actionable === undefined ? {} : { actionable: hit.actionable }) } : driver.elementAt === undefined ? { unavailable: "This screen has no accessibility to ask what element is there." } : await driver.elementAt(placed.at, window);
    const result: PointResult = {
      shared: true,
      ...(application === undefined ? {} : { application }),
      window: { id: window.id, ...(title === undefined || title === "" ? {} : { title }) },
      ...(found.element === undefined ? {} : { element: found.element }),
      ...(found.element === undefined || found.actionable === undefined ? {} : { actionable: found.actionable }),
      ...(found.element === undefined && found.unavailable !== undefined ? { noElement: found.unavailable } : {}),
    };
    return { result };
  }

  async cursor(): Promise<{ x: number; y: number } | undefined> {
    return await this.ready().pointer();
  }

  /** Every screenshot of the whole screen carries its frame: the broker asks for one with `screenshotFrame`. */
  async screenshot(_path: string): Promise<void> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async act(_action: SurfaceAction): Promise<never> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async read(): Promise<unknown> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async check(): Promise<never> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async locate(): Promise<never> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async describe(): Promise<never> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }

  async state(): Promise<SessionState> {
    return { kind: "display" };
  }

  async restore(): Promise<void> {
    throw new UnsupportedError(POINT_AND_TYPE);
  }
}

export function createDisplaySurface(options: DisplaySurfaceOptions = {}): DisplaySurface {
  return new DisplaySurface(options);
}

/** The names one monitor goes by (W5-174, W5-300): its own id, and the alias the driver lists it by. */
function monitorNames(monitor: Pick<Monitor, "id" | "alias">): readonly string[] {
  return [...new Set([monitor.id, ...(monitor.alias === undefined || monitor.alias === "" ? [] : [monitor.alias])])];
}
