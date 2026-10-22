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
 * - `clipboard` and `watchPhysical` are left out: they are P1 (CA-D04,
 *   CA-D06), and nothing in this wave would call them.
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
 * again where it injects it, against the guard set it is handed (§12.4).
 */
import type { InputOutcome } from "@svatah/yam-schema";
import type { AdapterProbeAnswer, HitElement } from "@svatah/yam-surface";
import type { FrameSource } from "./capture.js";
import type { GuardSet } from "./scope.js";
import type { DisplayPoint, WindowInfo } from "./types.js";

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
  /** A sequence of chords, each pressed together and released, `repeat` times. */
  | { readonly type: "key"; readonly chords: ReadonlyArray<readonly string[]>; readonly repeat: number }
  | { readonly type: "keyDown" | "keyUp"; readonly keysym: string }
  | { readonly type: "hold"; readonly keysyms: readonly string[]; readonly durationMs: number }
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
   * answers none in this wave: its helper speaks to the X server only, and
   * asking AT-SPI is not built yet, so every pixel action on X11 promotes to
   * a line for a person to write (CC-21). The fake driver answers the
   * elements a test gives its windows.
   */
  readonly element?: HitElement;
}

/** Whether the stop chord is registered where this driver runs (design §8). */
export interface StopChord {
  readonly registered: boolean;
  /** Why it is not, in a person's words. */
  readonly reason?: string;
}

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
  offDisplay: "OFF_DISPLAY",
  /** macOS: a password field has asked that no other program read the keys (Secure Event Input); nothing more is typed (CA-D02). */
  secureInput: "SECURE_INPUT",
  failed: "DRIVER_FAILED",
} as const;

export interface DisplayDriver extends FrameSource {
  readonly name: string;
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
  pointer(): Promise<DisplayPoint>;
  grabStop?(onStop: () => void): Promise<StopChord>;
  close(): Promise<void>;
}
