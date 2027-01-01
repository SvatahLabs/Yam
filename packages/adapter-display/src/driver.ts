/**
 * The driver contract (computer-control design §13.1; CA-K03).
 *
 * One interface every platform's driver implements — X11 now, macOS and
 * Windows in wave 4 — so everything above a driver, and the conformance suite
 * every driver must pass, is written once.
 *
 * What changed from §13.1, and why:
 *
 * - `capture(monitor)` answers the window table read under the same grab as
 *   the pixels, beside the image (`FrameSource`): masking needs the table that
 *   matches the pixels exactly, and the listing before the grab is the
 *   caller's, for the comparison that decides a retry (§11.4).
 * - `capture` takes no region: the whole monitor is masked as one, and the
 *   region is cut from the masked image (`takeFrame`), so a region never
 *   decides what is revealed.
 * - `pointer()`: where the pointer is, for the cursor a batch answers and the
 *   `computer_cursor_position` tool.
 * - `grabStop(onStop)` takes no chord: the chord is the contract's
 *   (`STOP_CHORD`), the same for every driver and every person.
 * - `close()`: a driver owns a helper process, and its owner ends it.
 * - `watchPhysical(onPhysical)` takes no signal: it lasts as long as the
 *   driver, which `close` ends, and answers whether a person's input can be
 *   told apart here (CA-D04).
 * - The clipboard, windows and the element at a point (CA-D06) are four
 *   optional methods rather than §13.1's one `clipboard`: `clipboard`,
 *   `windowStatus`, `changeWindow` and `elementAt`. Each change is read back
 *   by the surface through the driver's own reading (`clipboard` read,
 *   `windowStatus`), so "did it take" is decided once, above every driver.
 * - A button held across calls (CA-K11; W3B-07, the owner's answer of
 *   2026-10-17): a batch that asks to (`hold`) leaves a mouse button its
 *   `down` pressed, and its own `up` did not let go of, down for the next
 *   call; `held()` says which, and where it went down. The driver keeps the
 *   bounds itself, so they hold while its owner's loop is blocked: it lets go
 *   after `hold.idleMs` with no request, on a stop, when its owner goes away,
 *   on `release()`, and on any event of a later batch that is refused or that
 *   is not a move, a wait or the `up`. Each lets go as a refused drag does
 *   (design §12.1): back where the button went down, Escape where the keys
 *   would reach an application in scope, and the release there, so no bound
 *   becomes a drop.
 *
 * A batch reaches a driver resolved: every point in display units and on the
 * display, every key a keysym, every chord checked against `input.system`
 * and the clipboard permissions (`resolveBatch`). The driver checks each event
 * again where it injects it, against the guard set it is handed (§12.4) —
 * but a chord the computer keeps for itself goes to the system, not to a
 * window, so no window's scope judges it (YB-29).
 */
import type { InputOutcome } from "@svatah/yam-schema";
import type { AdapterProbeAnswer, HitElement } from "@svatah/yam-surface";
import type { FrameSource } from "./capture.js";
import type { GuardSet } from "./scope.js";
import type { DisplayPoint, ProcessIdentity, RawImage, WindowInfo } from "./types.js";

export type PointerButtonName = "left" | "right" | "middle";

/**
 * What the frame recorded under a point (design §11.3): the application, or
 * nothing. The driver compares it with what is under the point at injection,
 * under its grab, and refuses `STALE_REFERENCE` when they differ (CC-08).
 */
export interface Expectation {
  /** The application: its owner's pid and start. Absent: nothing was there (the root). */
  readonly owner?: { readonly pid: number; readonly start?: string };
  /** Strict mode: the window itself. */
  readonly window?: string;
}

/** One event as a driver runs it: display units, keysyms. */
export type DriverEvent =
  | { readonly type: "move"; readonly at: DisplayPoint; readonly expect?: Expectation }
  | {
      readonly type: "click";
      readonly at?: DisplayPoint;
      readonly button: PointerButtonName;
      readonly count: 1 | 2 | 3;
      /** Modifier keysyms held around the click. */
      readonly modifiers: readonly string[];
      readonly expect?: Expectation;
    }
  | { readonly type: "down" | "up"; readonly at?: DisplayPoint; readonly button: PointerButtonName; readonly expect?: Expectation }
  | {
      readonly type: "drag";
      readonly from: DisplayPoint;
      readonly to: DisplayPoint;
      readonly button: "left";
      readonly modifiers: readonly string[];
      readonly expect?: Expectation;
      readonly expectEnd?: Expectation;
    }
  | {
      readonly type: "scroll";
      readonly at?: DisplayPoint;
      readonly direction: "up" | "down" | "left" | "right";
      readonly amount: number;
      readonly modifiers: readonly string[];
      readonly expect?: Expectation;
    }
  | { readonly type: "type"; readonly text: string }
  /**
   * A sequence of chords, each pressed together and released, `repeat` times.
   * `system`, beside the chords, marks each the computer keeps for itself
   * (`input.system`, with the keys the batch holds down before it): the
   * driver posts those where the operating system acts on them, never to the
   * window that has the keyboard, and does not judge them by that window
   * (YB-29: Command-Space posted to iTerm2's pid, and Spotlight never opened).
   * Absent where none is.
   */
  | { readonly type: "key"; readonly chords: ReadonlyArray<readonly string[]>; readonly repeat: number; readonly system?: readonly boolean[] }
  /** `system`: the key, with the keys held before it, is one the computer keeps for itself, as a `key` chord's (YB-29). */
  | { readonly type: "keyDown" | "keyUp"; readonly keysym: string; readonly system?: true }
  | { readonly type: "hold"; readonly keysyms: readonly string[]; readonly durationMs: number; readonly system?: true }
  | { readonly type: "wait"; readonly durationMs: number };

export interface DriverBatch {
  readonly events: readonly DriverEvent[];
  readonly guard: GuardSet;
  /** Milliseconds between typed characters (design §12.1: 8). */
  readonly typingDelayMs?: number;
  /**
   * Keep a mouse button this batch pressed with `down`, and did not let go
   * of, down when the batch succeeds (CA-K11), until `idleMs` pass with no
   * request reaching the driver, or another bound lets go first. Only one:
   * with more than one button down at its end, none is kept, and each is let
   * go of at its origin (W4-05). Absent: everything is let go as the batch
   * ends (CC-05).
   */
  readonly hold?: { readonly idleMs: number };
  /**
   * The batch is the person's, as the broker says (design §8: a stop stops
   * agents, never the person; W3B-84): the stop file does not refuse it. A
   * stop's signal still stops whatever runs as it lands.
   */
  readonly person?: boolean;
}

/** A mouse button a batch left down for the next call (CA-K11). */
export interface Held {
  readonly button: PointerButtonName;
  /** Where it went down: where every bound lets go of it. */
  readonly origin: DisplayPoint;
}

/** What each event came to: the schema's outcome. */
export type DriverOutcome = InputOutcome;

/** What a release let go of. */
export interface Released {
  readonly keys: readonly string[];
  readonly buttons: readonly string[];
}

/** What is under a display point (design §12.4). */
export interface HitTest {
  readonly window?: WindowInfo;
  /** The point is on a window manager's decorations, not on the application. */
  readonly decoration?: boolean;
  /**
   * The element under the point, where the platform's accessibility found one
   * (design §15: AT-SPI's `getAccessibleAtPoint` on Linux). The X11 driver
   * answers none here: its helper speaks to the X server only. Asking AT-SPI
   * is `elementAt` (CA-D06), which `point` uses, and which a batch asks for
   * each press before it runs (W3B-63's X11 half, `lookUnder`). The fake
   * driver answers the elements a test gives its windows.
   */
  readonly element?: HitElement;
  /** The nearest element at or above `element` that a click or a press acts on (W4-71; CC-12): a button's, where `element` is its label. */
  readonly actionable?: HitElement;
}

/** Whether the stop chord is registered where this driver runs (design §8). */
export interface StopChord {
  readonly registered: boolean;
  /** Why it is not, in a person's words. */
  readonly reason?: string;
}

/**
 * A person's hand on this computer's keyboard or pointer (CC-16; CA-D04): an
 * event the platform reports as physical, not injected — X11's XInput 2 raw
 * events from a device other than XTEST, macOS's events without Yam's stamp.
 * What was pressed is never said, only its kind.
 */
export interface PhysicalInput {
  readonly kind: "key" | "button" | "motion" | "scroll";
  /** When, in ms since the epoch, as the helper saw it. */
  readonly at: number;
  /**
   * Set when it was another program's injected input, not a person's: on X11
   * an XTEST request X RECORD saw from a client that is not a Yam helper
   * (W4-51). It pauses agent input all the same, and is named "another
   * program", never a person.
   */
  readonly by?: "another-program";
}

/**
 * Whether a driver can tell a person's input from injected input here, and
 * why not, in a person's words; and, where the driver says, whether it can
 * tell another program's injected input from its own (X11's X RECORD, W4-51).
 */
export type PhysicalWatch = ({ readonly watching: true } | { readonly watching: false; readonly reason: string }) & {
  readonly programs?: { readonly watching: true } | { readonly watching: false; readonly reason: string };
};

/** How long agent input stays paused after a person's last physical event (design §8, CC-16). */
export const PHYSICAL_GRACE_MS = 3_000;

/** Why an event was refused or failed, as the outcome's `code`. */
export const OUTCOME_CODES = {
  outOfScope: "OUT_OF_SCOPE",
  unattributable: "UNATTRIBUTABLE",
  excluded: "EXCLUDED",
  decoration: "WINDOW_FRAME",
  grabbed: "HELD_BY_ANOTHER_PROGRAM",
  stale: "STALE_REFERENCE",
  noKey: "CANNOT_TYPE",
  modifierHeld: "KEY_HELD",
  stopped: "ACCESS_STOPPED",
  /** A button is held across calls, and this event is not a move, a wait or its release (CA-K11). */
  buttonHeld: "BUTTON_HELD",
  /** An `up` with that button not down: nothing to let go of (CA-K11). */
  notHeld: "NOT_HELD",
  cancelled: "CANCELLED",
  /** A person used this computer's keyboard or pointer during the batch or within the grace period (CC-16). */
  person: "CONTROL_BUSY",
  offDisplay: "OFF_DISPLAY",
  /** A window manager's state (minimised, maximised) asked for where no window manager runs (CA-D06). */
  noWindowManager: "NO_WINDOW_MANAGER",
  /** A change was sent and the window system read back something else (CA-D06). */
  notTaken: "NOT_TAKEN",
  /** macOS: a password field has asked that no other program read the keys (Secure Event Input); nothing more is typed (CA-D02). */
  secureInput: "SECURE_INPUT",
  /** macOS: the window server routed a click to another window than the one checked, which moved under the pointer as it was sent (W4-102). The click was sent: a failure, never "succeeded". */
  routed: "ROUTED_ELSEWHERE",
  /** Windows: the window belongs to a program of a higher integrity level than Yam (run as administrator), or one whose level cannot be read; User Interface Privilege Isolation would drop what was sent silently, so nothing was (CA-D03). */
  elevated: "ELEVATED",
  /** Windows: the input desktop is not the person's (the lock, sign-in or a permission screen, which are Windows' own); nothing is sent there (CA-D03). */
  secureDesktop: "SECURE_DESKTOP",
  failed: "DRIVER_FAILED",
} as const;

/** The clipboard's text, read or replaced (CA-D06). */
export type ClipboardOp =
  /**
   * `ownOnly`: what Yam itself holds, and nothing else — a write's read-back
   * (W4-75). When another program holds the clipboard, the answer says so
   * (`elsewhere`) without asking that program for its text: on X11 no
   * SelectionRequest reaches it.
   */
  | { readonly action: "read"; readonly ownOnly?: boolean }
  | { readonly action: "write"; readonly text: string };

/** What the clipboard holds, or what a write made of it. */
export interface ClipboardState {
  /** The text it holds; absent when it holds none, or nothing that is text. */
  readonly text?: string;
  /**
   * What holds it — the selection's owner on X11 — where the window system
   * says, so text a hard exclusion put there (Yam's own) is not read out.
   */
  readonly owner?: ProcessIdentity;
  /**
   * A password manager marked it as not to be shown (macOS's
   * `org.nspasteboard.ConcealedType`): it is not read out.
   */
  readonly concealed?: boolean;
  /** A write: how long the text stays there, in a person's words. */
  readonly kept?: string;
  /**
   * Another program holds the clipboard, not Yam: what a write did not keep,
   * found without asking that program for anything (W4-75). Said by a write
   * the window system took from Yam at once, and by an `ownOnly` read.
   */
  readonly elsewhere?: boolean;
}

/** One change to a window (CA-D06), in display units. */
export type WindowChange =
  | { readonly action: "focus" | "minimize" | "maximize" | "restore" | "close" }
  | { readonly action: "move"; readonly to: DisplayPoint }
  | { readonly action: "resize"; readonly size: { readonly width: number; readonly height: number } };

/** A window as the window system reports it now: what a change is read back from. */
export interface WindowStatus {
  /** Absent: the window is gone. */
  readonly window?: WindowInfo;
  readonly state: "normal" | "minimized" | "maximized" | "closed";
  readonly focused: boolean;
}

/** What a driver made of a change: sent, or refused before anything was sent, with why. */
export type WindowChanged = { readonly sent: true } | { readonly sent: false; readonly code: string; readonly reason: string };

/** What a look saw, to be compared with another of the same monitor. */
export interface Look {
  sameAs(other: Look): boolean;
}

/** The look at an image in display units: its size, and a sum over every 97th byte. */
export class ImageLook implements Look {
  private sum: string | undefined;
  constructor(private readonly image: () => RawImage) {}

  /** Worked out when it is first asked for, and once. */
  get seen(): string {
    if (this.sum !== undefined) return this.sum;
    const { width, height, data } = this.image();
    let sum = 0;
    for (let at = 0; at < data.length; at += 97) sum = (sum * 31 + data[at]!) >>> 0;
    this.sum = `${String(width)}x${String(height)}:${String(sum)}`;
    return this.sum;
  }

  sameAs(other: Look): boolean {
    return other instanceof ImageLook && other.seen === this.seen;
  }
}

export interface DisplayDriver extends FrameSource {
  readonly name: string;
  /**
   * One look at a monitor, for whether the screen has stopped changing
   * (design §12.5): compared with the look before it, and never shown, kept
   * or resolved against. A driver whose `capture` does more than a look needs
   * — macOS's also takes a picture of each overlay alone, X11's sends every
   * pixel as JSON — has one of its own;
   * without it, a look is a whole `capture`.
   */
  look?(monitor: string): Promise<Look>;
  readiness(): Promise<AdapterProbeAnswer>;
  /**
   * Run a batch: in order, each event checked against the guard where it is
   * injected, stopping at the first failure or refusal; every key and button
   * pressed is released before it answers (CC-05), except, with `hold`, a
   * button its `down` pressed and that is still down when it succeeds
   * (CA-K11). Two calls on one driver run one after the other, never
   * interleaved.
   */
  run(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]>;
  /** What the last batch left down for the next call, while it still is (CA-K11). */
  held(): Held | undefined;
  /** Release everything in the pressed set; a held button after a move, at its origin (design §12.1). */
  release(): Promise<Released>;
  /** The holder called: a held button's idle bound starts again (CA-K11). Reads alone do not (W4-06). */
  touchHeld?(): void;
  focused(): Promise<WindowInfo | undefined>;
  hitTest(point: DisplayPoint): Promise<HitTest>;
  /**
   * Its window table cannot say where a window takes no input — macOS's
   * window server lists none (W5-20) — and its hit test can: a frame's point
   * whose topmost window there is another program's is asked of the hit test
   * when it is planned and again when it is sent (`lookThrough`), and
   * resolves to the window under it that the hit test names, only that one.
   */
  readonly looksThrough?: boolean;
  pointer(): Promise<DisplayPoint>;
  /**
   * Whether another program holds the pointer now, as the driver judges it as
   * it sends a pointer event (W5-1418): the words of its refusal, or undefined
   * when nothing does. After a press or release of its own, it waits first, as
   * the send does, for the application to let go (W3B-65). Asked as a batch is
   * planned, so that the person is not asked about an act the send refuses. A
   * driver that cannot tell leaves it out.
   */
  pointerHeld?(): Promise<string | undefined>;
  grabStop?(onStop: () => void): Promise<StopChord>;
  /**
   * Start reporting a person's physical input (CC-16; CA-D04), until `close`.
   * The helper itself stops a batch at the first physical event, releasing
   * what it pressed, and refuses one within PHYSICAL_GRACE_MS of the last,
   * each with the `person` code; `onPhysical` hears of each, at most every
   * 100 ms. Answers whether it can tell them apart here, and why not.
   */
  watchPhysical?(onPhysical: (input: PhysicalInput) => void): Promise<PhysicalWatch>;
  /** The clipboard's text, read or replaced (CA-D06). A write is read back by the caller. */
  clipboard?(op: ClipboardOp): Promise<ClipboardState>;
  /** A window's bounds and state now, by id, minimised ones included (CA-D06). */
  windowStatus?(id: string): Promise<WindowStatus>;
  /**
   * Send one change to a window (CA-D06), its owner checked against the
   * guard set's `windows` again where it is sent, as an event is (§12.4).
   * Whether it took is read back by the caller through `windowStatus`.
   */
  changeWindow?(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged>;
  /**
   * Give one window the keyboard back (W5-1106; the owner, 2026-11-04: "Give
   * the keyboard back"), after a person answered Yam in its own window, which
   * took it: X11's `_NET_ACTIVE_WINDOW` from a tool acting for a person, with
   * the server's time (without a window manager, the window raised and given
   * the input focus); macOS's AXRaise, its application activated. Its owner is
   * checked against the guard set's `windows`, which names that window's
   * application alone. Nothing is typed. Whether it took is read back by the
   * caller through `focused`. Absent on Windows, deferred by the owner.
   */
  giveKeyboard?(id: string, guard: GuardSet): Promise<WindowChanged>;
  /**
   * The element at a point of a window (design §15; CA-D06), where the
   * platform's accessibility answers: AT-SPI on Linux, AX on macOS.
   * `unavailable` says why there is none to ask, in a person's words.
   * `actionable` is the nearest element at or above `element` that a click
   * or a press acts on — the button a label is in (W4-71; CC-12) — and is
   * absent where there is none; it may be `element` itself.
   */
  elementAt?(point: DisplayPoint, window: WindowInfo): Promise<{ readonly element?: HitElement; readonly actionable?: HitElement; readonly unavailable?: string }>;
  close(): Promise<void>;
}
