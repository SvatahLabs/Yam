import type {
  ActArgs,
  ActResult,
  ApiRequest,
  ApiResponse,
  Candidate,
  Capabilities,
  ClipboardRequest,
  CheckResult,
  CheckSubject,
  ElementDescription,
  Frame,
  FrameRequest,
  InputRequest,
  PointRequest,
  Predicate,
  ReadKind,
  Ref,
  SessionInit,
  SessionState,
  Snapshot,
  SurfaceAction,
  SurfaceKind,
  WindowRequest,
} from "@svatah/yam-schema";
import type { ClipboardAnswer, DisplayGuardSet, DisplayNamed, DisplayOpen, DisplayPresence, InputPlan, InputRun, LiveWindows, PointAnswer, WindowAnswer, WindowPlan } from "./display.js";

/**
 * The agent surface (LLD §2.1, REQ-SURF-1).
 *
 * This is the only way down. Nothing above it knows a locator, a protocol or a
 * platform (REQ-SURF-2, REQ-SURF-5): callers address elements by reference, or by
 * handing a stored `Candidate` to `locate`. Every adapter — Playwright, BiDi,
 * Appium, UIA, AX, AT-SPI, HTTP — implements exactly this interface, and an
 * adapter is "conformant" only when the conformance suite passes against it
 * (REQ-SURF-3).
 */
export interface AgentSurface {
  readonly kind: SurfaceKind;

  /** Which optional features this adapter has (LLD §2.4). */
  capabilities(): Capabilities;

  open(session: SessionInit): Promise<void>;
  close(): Promise<void>;

  /*
   * `signal` (computer-control design §8, CA-F07): a stop cancels an agent's
   * operation at its next cancellation point. An adapter that can stop part
   * way honours it; one that cannot finishes, and the broker records the
   * outcome as unknown. Optional, so an adapter that ignores it is unchanged.
   */

  /** A semantic tree with stable references, normalised across adapters (LLD §2.2). */
  snapshot(opts?: {
    root?: Ref;
    maxNodes?: number;
    interactiveOnly?: boolean;
    signal?: AbortSignal;
  }): Promise<Snapshot>;

  act(action: SurfaceAction, ref?: Ref, args?: ActArgs, ref2?: Ref, options?: { signal?: AbortSignal }): Promise<ActResult>;

  read(kind: ReadKind, ref?: Ref, name?: string, options?: { signal?: AbortSignal }): Promise<unknown>;

  check(predicate: Predicate, subject: CheckSubject, ref?: Ref, options?: { signal?: AbortSignal }): Promise<CheckResult>;

  /** Candidate to references: 0, 1 or many. The resolver requires exactly one (LLD §6.3). */
  locate(candidate: Candidate): Promise<Ref[]>;

  /** Everything candidate synthesis and fingerprinting need from one element. */
  describe(ref: Ref): Promise<ElementDescription>;

  /** `mask` hides the boxes of secret-injecting elements (REQ-NFR-6). */
  screenshot(path: string, mask?: Ref[]): Promise<void>;

  /** The restorable subset of session state; what a checkpoint stores (REQ-AUTO-2). */
  state(): Promise<SessionState>;

  restore(state: SessionState): Promise<void>;

  /** Optional: adapter tracing. Present when `capabilities().trace`. */
  trace?(start: boolean, path?: string): Promise<void>;

  /** Optional: HTTP-capable adapters (REQ-ADP-2, REQ-ADP-3). */
  request?(req: ApiRequest, opts: { withSessionCookies: boolean }): Promise<ApiResponse>;
  /**
   * Draft 2.21 (REQ-REC-12): put an overlay over the application naming the
   * phrase, wait for a person's click, and return the element clicked; undefined
   * when the person pressed Escape. Only adapters with the `pick` capability.
   * `opts.id` is the element id, so a scripted pick (`YAM_PICK`) can answer it.
   */
  pick?(phrase: string, opts?: { id?: string; timeoutMs?: number; signal?: AbortSignal }): Promise<Ref | undefined>;
  /**
   * Draft 2.23 (REQ-REC-13): report what a person does in the session — each
   * click, each value typed, each choice, each navigation — as it happens, with
   * the element acted on as a reference. Resolves when the session closes or the
   * signal aborts. Only adapters with the `observe` capability.
   */
  observe?(handler: (event: ObservedEvent) => void | Promise<void>, opts?: { signal?: AbortSignal }): Promise<void>;
  /**
   * Optional: the cookies this session would send to `url`, by name (REQ-ADP-3).
   *
   * What `Call the "x" API with the session cookies` means: an API call made
   * as the person the browser signed in. Browsers have it; a surface with no
   * cookie jar leaves it out.
   */
  cookies?(url: string): Promise<Record<string, string>>;
  /**
   * Optional: the processes this session started, by pid (computer-control
   * design §3.4, CA-F03).
   *
   * What the broker starts for an agent is that agent's, and so is everything
   * those processes start: a shell an agent opened that runs `yam` is the
   * agent asking, not the person. The environment says so too
   * (`YAM_PRINCIPAL`); this is what still says so when a program clears its
   * environment. A surface that started nothing leaves it out.
   */
  launchedProcesses?(): readonly number[];
  /**
   * Optional: the processes this session drives, by pid (computer-control
   * design §10.2, CA-F04).
   *
   * An application is named the way its platform publishes it, and a name is
   * not who it is: Yam's window can answer to another one. The broker checks
   * these pids against Yam's own before an agent's session is handed back. A
   * surface that drives no application of its own leaves it out.
   */
  targetProcesses?(): Promise<readonly number[]>;
  /**
   * Optional: open a session on a display (computer-control design §10.1,
   * CA-K05). Only the `display` adapter has it. The broker names the display,
   * its own state — where the helper registers, notes what it presses and
   * reads the stop (§8) — and the agent it acts for.
   */
  openDisplay?(options: DisplayOpen): Promise<void>;
  /**
   * Optional: what a display name names, before a session opens on it
   * (W5-174, W5-176): the screen by every name it goes by, or none. Only the
   * `display` adapter has it; it lists the displays only to look, and closes.
   */
  nameDisplay?(name: string, options: { readonly stateDir: string }): Promise<DisplayNamed>;
  /**
   * Optional: what an input batch would do, resolved before anything is sent
   * (design §12.1): the application under each point, the one with the
   * keyboard, what each event needs and what it types. The decision point
   * decides on it and asks once for the batch; nothing is injected here.
   */
  resolveInput?(request: InputRequest): Promise<InputPlan>;
  /**
   * Optional: run an input batch on a display session (computer-control design
   * §12.1). Only the `display` adapter has it, with the `pointer` and
   * `keyboard` capabilities. The broker resolves the batch against the
   * decision point first and hands the guard set it made from the grants
   * with it; the driver checks each event against it where it injects it
   * (§12.4). `screenshotPath`, when the batch asks for a fresh frame (§12.5),
   * is where the broker's store wants it.
   */
  input?(request: InputRequest, options?: { signal?: AbortSignal; guard?: DisplayGuardSet; screenshotPath?: string }): Promise<InputRun>;
  /**
   * Optional: a masked, scaled screenshot of a display with the frame it is in
   * (design §11). The broker chooses `path`, in its own store (§11.5); the
   * image is masked on raw pixels, by the guard set's `view`, before it is
   * written.
   */
  screenshotFrame?(path: string, request: FrameRequest, options?: { signal?: AbortSignal; guard?: DisplayGuardSet }): Promise<Frame>;
  /**
   * Optional: the mouse button a display session's last batch left down for
   * the next call (CA-K11; design §12.1), if one still is.
   */
  heldButton?(): { readonly button: "left" | "middle" | "right" } | undefined;
  /**
   * Optional: the program the operating system holds to its per-program
   * permissions for a display session, and whether it is Yam (design §13.3).
   * Computer control runs only while it is; absent where no such permission
   * exists (X11).
   */
  osHolder?(): { readonly program: string; readonly isYam: boolean } | undefined;
  /**
   * Optional: whether a person's own keyboard and pointer can be told apart
   * on a display session, and whether agent input is paused for them now
   * (CC-16; CA-D04), for the broker's person views to say.
   */
  presence?(): DisplayPresence;
  /** Optional: the one monitor a display session holds, when a connect named it (W5-300); nothing for the whole display. */
  heldMonitor?(): string | undefined;
  /**
   * Optional: the holder of a button held across calls called again, so its
   * idle time starts again (CA-K11). The broker says so for the holder's own
   * calls only: a person or another agent reading the session does not keep
   * the button down (W4-06).
   */
  touchHeld?(): void;
  /**
   * Optional: let go of a button held across calls, where it went down, as a
   * refused drag lets go (design §12.1): before a person is asked, after a
   * refusal, for another principal (CA-K11). Nothing held: nothing is sent.
   */
  letGo?(why: string): Promise<void>;
  /**
   * Optional: the clipboard of a display session (design §14.1; CC-10,
   * CA-D06): read, or written and read back. The guard set says whether
   * `clipboard.read` or `clipboard.write` was allowed; the surface refuses
   * what it does not.
   */
  clipboard?(request: ClipboardRequest, options: { guard: DisplayGuardSet; signal?: AbortSignal }): Promise<ClipboardAnswer>;
  /** Optional: the window a `window` operation would change, and whose it is, before anything changes (CA-D06). */
  resolveWindow?(request: WindowRequest): Promise<WindowPlan>;
  /**
   * Optional: a window focused, moved, resized, minimised, maximised,
   * restored or closed (CC-11, CA-D06), only where the guard set's `windows`
   * covers its application, and read back: refused when it did not take.
   */
  manageWindow?(request: WindowRequest, options: { guard: DisplayGuardSet; signal?: AbortSignal }): Promise<WindowAnswer>;
  /**
   * Optional: what is at a point of a frame (design §15; CA-D06) — the
   * application, the window and the element — only where the guard set's
   * `view` shows that window.
   */
  point?(request: PointRequest, options: { guard: DisplayGuardSet }): Promise<PointAnswer>;
  /** Optional: where the pointer is, in display units (`computer_cursor_position`). */
  cursor?(): Promise<{ readonly x: number; readonly y: number } | undefined>;
  /** Optional: the display a display session drives, as the window system names it (X11: `:99`), for attendance (§5.2). */
  displayName?(): string | undefined;
  /** Optional: every name a display session's display goes by, as its driver last listed them (W5-174): `primary` and the main screen's own id. */
  displayNames?(): readonly string[];
  /**
   * Optional: the windows of a display session, as §10.1 lists them, each one
   * the guard set's `view` does not cover listed only as not shared.
   */
  displaySnapshot?(guard: DisplayGuardSet): Promise<Snapshot>;
  /**
   * Optional: the windows a live clip may show, as the guard set's `view`
   * covers them now, and only those whose owner is known by its executable.
   * Nothing where this display cannot be seen live (every platform but macOS).
   */
  liveWindows?(guard: DisplayGuardSet): Promise<LiveWindows | undefined>;
}

/** One thing a person did in the driven session (Draft 2.23, REQ-REC-13). */
export type ObservedEvent =
  | { readonly kind: "click"; readonly ref: Ref }
  | { readonly kind: "type"; readonly ref: Ref; readonly value: string; readonly secret: boolean }
  | { readonly kind: "select"; readonly ref: Ref; readonly label: string }
  | { readonly kind: "check"; readonly ref: Ref; readonly checked: boolean }
  | { readonly kind: "press"; readonly ref: Ref; readonly key: string }
  /** `typed` when the adapter knows the person went there directly rather than by a click. */
  | { readonly kind: "navigate"; readonly url: string; readonly typed?: boolean }
  | { readonly kind: "closed" };

/** Every method name on `AgentSurface`, required first, then the optional ones. */
export const SURFACE_METHODS = [
  "capabilities",
  "open",
  "close",
  "snapshot",
  "act",
  "read",
  "check",
  "locate",
  "describe",
  "screenshot",
  "state",
  "restore",
  "trace",
  "request",
  "pick",
  "observe",
  "cookies",
] as const;
export type SurfaceMethod = (typeof SURFACE_METHODS)[number];

/** The methods every adapter must implement; `trace`, `request`, `pick`, `observe` and `cookies` are optional. */
export const REQUIRED_SURFACE_METHODS = SURFACE_METHODS.filter(
  (m): m is Exclude<SurfaceMethod, "trace" | "request" | "pick" | "observe" | "cookies"> =>
    m !== "trace" && m !== "request" && m !== "pick" && m !== "observe" && m !== "cookies",
);

/** All capability flags default to false, so an adapter opts in to what it supports. */
export const NO_CAPABILITIES: Capabilities = {
  dialogs: false,
  frames: false,
  windows: false,
  upload: false,
  drag: false,
  trace: false,
  webmcp: false,
  screenshot: false,
  restore: false,
  pick: false,
  observe: false,
  windowChrome: false,
  pointer: false,
  keyboard: false,
  clipboard: false,
  hitTest: false,
};

/**
 * Which capability an action needs, if any (LLD §2.4).
 *
 * The executor checks a plan against the adapter's capabilities at start, not
 * mid-run, so a missing feature is a refusal to begin rather than a failure
 * halfway through a flow.
 */
const ACTION_CAPABILITY: Partial<Record<SurfaceAction, keyof Capabilities>> = {
  dialog: "dialogs",
  switchFrame: "frames",
  switchWindow: "windows",
  closeOtherWindows: "windows",
  /*
   * `Resize the window to <w> by <h>` (pattern 33, T12.7).
   *
   * The `windows` capability, because a surface with no window has nothing to
   * resize: the HTTP adapter declares neither and refuses both at start rather
   * than halfway through a flow.
   */
  resizeWindow: "windows",
  upload: "upload",
  dragTo: "drag",
  screenshot: "screenshot",
};

/** The capability an action requires, or `undefined` when every adapter must support it. */
export function capabilityForAction(action: SurfaceAction): keyof Capabilities | undefined {
  return ACTION_CAPABILITY[action];
}

/**
 * The capabilities a set of actions needs but the adapter lacks. Empty means the
 * plan can start.
 */
export function missingCapabilities(
  actions: readonly SurfaceAction[],
  capabilities: Capabilities,
): Array<keyof Capabilities> {
  const needed = new Set<keyof Capabilities>();
  for (const action of actions) {
    const capability = capabilityForAction(action);
    if (capability !== undefined && !capabilities[capability]) needed.add(capability);
  }
  return [...needed].sort();
}
