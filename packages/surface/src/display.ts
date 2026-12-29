import type { ClipboardResult, InputResult, PointResult, WindowResult } from "@svatah/yam-schema";

/**
 * What the broker hands a display session, and what it asks of one
 * (computer-control design §10–§12; CA-K05).
 *
 * The broker may not import an adapter (LLD §1), and the display adapter may
 * not import the broker, so the two meet here, in the surface every adapter
 * implements: the guard set the decision point makes from a principal's
 * grants, and the plan of a batch — what it would touch — that the decision
 * point decides on before anything is sent (§12.1).
 */

/** Which applications a permission covers: every one, or these, by identity. */
export interface AppMatcher {
  /** `*`: every application but the exclusions and the sensitive set. */
  readonly all?: boolean;
  readonly pids?: readonly number[];
  /** Executables by real path (`exe:<path>`). */
  readonly executables?: readonly string[];
  /** Applications by the names the operating system gives them: an executable's file name, a process name; lower case. */
  readonly names?: readonly string[];
  /** What a grant refuses (`deny`), whatever else covers it: by name and by executable. */
  readonly except?: { readonly names?: readonly string[]; readonly executables?: readonly string[] };
}

/**
 * What no grant covers (design §10.2), by identity — what a program is, not
 * where it lies (W3A-10, the owner's answer of 2026-10-13):
 *
 * - `pids`, `executables`: these processes, these executables by real path;
 * - `names`: executables never driven, by file name (Linux's authentication
 *   prompts and screen locks);
 * - `fingerprints`: an executable that is one of Yam's, by its contents
 *   (`executableFingerprint`), wherever it lies — a copy at another path is
 *   Yam;
 * - `trees`: every process descended from one of these (by pid and start),
 *   except those under `treeExcept` — what the app and the broker started
 *   for themselves, and not what the broker started for a session.
 */
export interface Exclusions {
  readonly pids?: readonly number[];
  readonly executables?: readonly string[];
  readonly names?: readonly string[];
  readonly fingerprints?: readonly string[];
  readonly trees?: ReadonlyArray<{ readonly pid: number; readonly start?: string }>;
  readonly treeExcept?: ReadonlyArray<{ readonly pid: number; readonly start?: string }>;
}

/**
 * What the driver checks every event against (design §12.4), sent with each
 * batch and each screenshot. The decision point makes it from the principal's
 * live grants.
 */
export interface DisplayGuardSet {
  /** `screen.view`: what a screenshot reveals. */
  readonly view: AppMatcher;
  /** `input.pointer`: what a pointer event may land on. */
  readonly pointer: AppMatcher;
  /** `input.keyboard`: what a key event or a typed character may reach. */
  readonly keyboard: AppMatcher;
  /** The hard exclusions, by identity: Yam's own processes among them. */
  readonly excluded: Exclusions;
  /** The sensitive set (§10.2): what `all` does not cover; a matcher's names, executables and pids still do. */
  readonly sensitive?: { readonly names?: readonly string[]; readonly executables?: readonly string[] };
  /** `input.system`: the reserved chords may be pressed. */
  readonly system?: boolean;
  /** `clipboard.read`: paste chords, and a middle click (it pastes on X11 and in some Mac applications). */
  readonly clipboardRead?: boolean;
  /** `clipboard.write`: copy and cut chords. */
  readonly clipboardWrite?: boolean;
  /**
   * `window.manage` (CA-D06): whose windows the `window` operation may
   * change. Absent: none. The exclusions and the sensitive set apply as for
   * every other matcher.
   */
  readonly windows?: AppMatcher;
}

/**
 * The windows a live clip may show on a display session (macOS): the display
 * by the number the window system gives it, and each window the guard set's
 * `view` shows on it, the front-most first, with the process that owns it. The
 * broker decides which of them `screen.live` allows; none of this is an answer
 * to an agent.
 */
export interface LiveWindows {
  readonly display: number;
  readonly windows: ReadonlyArray<{ readonly id: number; readonly owner: PlannedApplication }>;
}

/** A process that owns something a batch would touch, as the window system and the OS say who it is. */
export interface PlannedApplication {
  readonly pid: number;
  readonly start?: string;
  /** Its executable's real path. */
  readonly executable?: string;
  /** Its name, as the OS keeps it (`comm`). */
  readonly name?: string;
  /** Its bundle identifier, on macOS. */
  readonly bundle?: string;
  /** On Linux, the script its interpreter runs, for `gjs` (YB-35): how GNOME's desktop is known. */
  readonly script?: string;
  /** Its executable's fingerprint (`executableFingerprint`). */
  readonly fingerprint?: string;
  /** Every process it descends from, as `pid@start`, itself first. */
  readonly ancestors?: readonly string[];
  /**
   * A window of it the batch touches is the desktop itself, by that window's
   * own type (X11's `_NET_WM_WINDOW_TYPE_DESKTOP`): what a person calls it —
   * GNOME's desktop icons are `gjs-console` — for the words alone (W5-412).
   * Never evidence of who it is or what may reach it.
   */
  readonly desktop?: true;
}

/**
 * An element hit-testing found under a point (design §15): its role, name and
 * description, as AT-SPI's `getAccessibleAtPoint`, the page's
 * `elementFromPoint` or their kin give them. Never its box: what promotion
 * makes of it is a sentence and a binding, never a place (CC-13).
 */
export interface HitElement {
  readonly role: string;
  readonly name?: string;
  readonly description?: string;
}

/**
 * The evidence of one input event (design §15; CC-13, CC-21): the frame, the
 * display point, and — for an event that reached an application — the
 * application, its window and the element where hit-testing found one. The
 * broker keeps it in the session's `input.dispatched` event and makes
 * promotion steps from it; it is never returned to the agent. For an event
 * that did not run, only what the agent itself sent: the frame and the
 * point, nothing of a window it may not see (§10.1, §11.4).
 */
export interface InputHit {
  readonly index: number;
  readonly frame?: string;
  /** Display units. */
  readonly point?: { readonly x: number; readonly y: number };
  /** As the outcome names it: the platform's name for the receiving process. */
  readonly application?: string;
  /** The receiving window's id, as the window system names it. */
  readonly window?: string;
  /** For an event in a page: the page's URL when it was sent, where a binding for its element applies. */
  readonly url?: string;
  readonly element?: HitElement;
}

/** What a display session's `input` answers the broker: the result, and the evidence beside it. */
export type InputRun = InputResult & { readonly hits?: readonly InputHit[] };

/**
 * What a batch would do, resolved before anything is sent (design §12.1):
 * the application under each point, the one that has the keyboard for keys,
 * what each event needs beyond pointing and typing, and the text it types. The
 * broker decides on this, asks once for it, and makes the guard set from what
 * it was allowed; the driver checks each event again where it injects it.
 */
export interface InputPlan {
  /** The frame the batch's points are in: the one it named, or the latest. */
  readonly frame?: string;
  /** The display the session drives, as the window system names it (X11: `:99`). */
  readonly display: string;
  /**
   * Every monitor the driver knows, by its bounds in the same units as each
   * event's `monitor`. The broker passes them on with the batch's points, and
   * the app's mark keeps its input pixel and its border off all of them
   * (W5-67): on X11 two can share one output, which Electron counts as one.
   */
  readonly monitors?: ReadonlyArray<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }>;
  readonly applications: readonly PlannedApplication[];
  readonly events: ReadonlyArray<{
    readonly index: number;
    readonly type: string;
    /** For a pointer event: the application under its point, by index into `applications`; `null` when nothing attributable is there. */
    readonly pointer?: number | null;
    /**
     * For a pointer event: where it lands, placed on the display in the
     * window system's own units — the point the helper sends. A drag has two
     * entries, its start and its end. The broker passes it on to the person's
     * views, so the app's mark is on the display being driven (PA-19; W4-69).
     */
    readonly at?: { readonly x: number; readonly y: number };
    /**
     * For a pointer event: the bounds of the monitor its point is on, as the
     * driver knows it, in the same units (X11: a RandR 1.5 monitor, which may
     * be half of one output). The broker passes it on with the point, and the
     * app's mark covers that monitor alone (W5-60).
     */
    readonly monitor?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
    /** For a key event, or a pointer event's modifiers: the application with the keyboard; `null` when none Yam can name. */
    readonly keyboard?: number | null;
    /**
     * For a release — a drag's end, an `up` — over another window than the
     * one its button went down on, in this batch or held from the last call,
     * or over that one after the pointer moved (W5-111): it drops what was
     * dragged there. A terminal types what is dropped on it, its own
     * selection too, so a drop there needs what typing there needs (W5-10).
     */
    readonly drop?: true;
    /**
     * For a pointer event: a window of another program above the applications
     * is at its point now, as the platform's own hit test finds it (W5-571,
     * W5-565) — on macOS one above layer 0, such as a notification's banner in
     * Notification Center's window over the whole display. `application` is
     * its program and `beneath` the application under it there, by index into
     * `applications` (`null` when none Yam can name). Asked only of a driver
     * whose window list has no shapes (macOS); for the decision point's words
     * and its wait for a notification to go, never a reason to send anything.
     */
    readonly over?: { readonly application: number; readonly beneath: number | null };
    /** What it needs beyond pointing and typing. */
    readonly needs: ReadonlyArray<"input.system" | "clipboard.read" | "clipboard.write">;
    /** What it types: `type`'s text, `key`'s keys. */
    readonly text?: string;
    readonly keys?: string;
  }>;
  /** A batch refused before anything else is asked: no screenshot to point into, a point off the display, an unknown key. */
  readonly refused?: {
    readonly index: number;
    readonly code: string;
    readonly message: string;
    readonly next?: { readonly kind: "screenshot" };
    readonly details?: Readonly<Record<string, unknown>>;
  };
}

/** What a display session is opened with, by the broker (design §6, §8). */
export interface DisplayOpen {
  /** `primary`, or an X display name such as `:99`. */
  readonly id: string;
  /**
   * One monitor of it, by its id, when the connect named that monitor
   * (W5-300): the session's names, screenshots and points are that
   * monitor's alone. Absent, the session is the whole display, as before.
   */
  readonly monitor?: string;
  /** The broker's state: where the helper registers, notes what it presses, and reads the stop. */
  readonly stateDir: string;
  /** The names a stop of the agent the session acts for may give it — its connection, configuration and paired record — so a stop of that agent alone stops it. */
  readonly principals?: readonly string[];
  /** Told when what a helper held may still be down, because nothing could let go of it (§8). */
  readonly onStillHeld?: (held: { readonly keys: readonly string[]; readonly buttons: readonly string[] }) => void;
  /** Told when whether a person's hand can be told apart is known, and when a pause for one starts and ends (CC-16; CA-D04). */
  readonly onPresence?: (presence: DisplayPresence) => void;
  /**
   * Opened only to look (W4-146): for one masked screenshot of an
   * application's session, then closed. It takes no stop chord, watches no
   * person's hand and registers nowhere a stop reads: it sends nothing.
   */
  readonly lookOnly?: boolean;
}

/**
 * What a display name names, as the display adapter answers before a session
 * opens on it (W5-174, W5-176; computer-control design §5.2, §10.1): the screen,
 * by every name it goes by, and the display a session on it opens — or none.
 * `primary` and the main screen's own id (a Mac's CGDirectDisplayID, Windows'
 * `\\.\DISPLAY1`, the first RandR monitor's name, `$DISPLAY` in any spelling)
 * are one screen; a second screen is named by its own id alone.
 */
export type DisplayNamed =
  | {
      /** The screen, as checks name it: the window system's name for the broker's own (`:0` on X11, `primary` where one window server holds every screen), or another screen's own id. */
      readonly display: string;
      /** Every name the screen goes by, `display` first: a grant on any of them is a grant on it. */
      readonly names: readonly string[];
      /** The display a session on it opens, as the window system names it: what its hold is keyed by. */
      readonly session: string;
      /**
       * A monitor of that display, when the name is one monitor's and not the
       * whole display's (W5-300; the owner, 2026-11-03: "Connect opens one
       * monitor"): a session opened by it holds that monitor alone.
       */
      readonly monitor?: string;
    }
  | {
      /** A name no display here has, in a click's words: "There is no display called 999999 here." */
      readonly none: string;
    };

/**
 * A person at the computer (CC-16; CA-D04): whether their keyboard and
 * pointer can be told from Yam's here — and why not, in a person's words,
 * where they cannot (Xvfb; a guest without Input Monitoring) — and, while
 * agent input is paused for them, until when. Times in ms since the epoch.
 */
export interface DisplayPresence {
  readonly detectable: boolean;
  readonly reason?: string;
  /** When the person last used the keyboard or pointer, as far as this session heard. */
  readonly lastAt?: number;
  /** Set while agent input is refused for them: PHYSICAL_GRACE_MS after their last event. */
  readonly pausedUntil?: number;
  /**
   * Set while the pause is for another program's injected input, not a
   * person's (X11's X RECORD, W4-51): the views say "another program", never
   * a person.
   */
  readonly by?: "another-program";
  /** Where another program's injected input cannot be told from Yam's here, why, in a person's words (W4-51). */
  readonly programsReason?: string;
}

/**
 * A refusal or a failure of a display operation that is not a batch
 * (CA-D06): the contract's code, the words for the person or the agent, and
 * what would change the answer. `status` is `refused` unless something was
 * tried and did not take.
 */
export interface DisplayRefusal {
  readonly status?: "refused" | "failed";
  readonly code: string;
  readonly message: string;
  readonly next?: { readonly kind: "screenshot" };
  readonly details?: Record<string, unknown>;
}

/** What a display operation answers the broker: its result, or why not. */
export type DisplayAnswer<T> = { readonly result: T } | { readonly refused: DisplayRefusal };

/**
 * The window a `window` operation would change, resolved before anything is
 * changed (CA-D06): its application, for the decision point to decide
 * `window.manage` on and ask about, as a batch's applications are.
 */
export interface WindowPlan {
  readonly display: string;
  readonly window?: string;
  readonly application?: PlannedApplication;
  readonly refused?: DisplayRefusal;
}

export type ClipboardAnswer = DisplayAnswer<ClipboardResult>;
export type WindowAnswer = DisplayAnswer<WindowResult>;
export type PointAnswer = DisplayAnswer<PointResult>;
