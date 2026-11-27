/**
 * The screen model's types (T9.1, LLD §13.7).
 *
 * > A screen is `{ id, title, load(service): State, actions: Action[] }`; an
 * > `Action` is `{ id, label, run(service, args), availableWhen(state), cli? }`
 * > and the same list is what the command palette shows, what the SDK exposes
 * > as `actions`, and what the CLI has a command for; the repository check
 * > asserts the three agree by id.
 *
 * Draft 2.26 took the key tables out (TV-M03). A screen said which key ran which
 * action, in one table both renderers read — and a terminal cannot be sent a
 * `⌘↵`, so one of them was always reading the other's convention. Each renderer
 * keeps its own now: `packages/tui/src/keys.ts` and the app's `shell/keys.ts`.
 *
 * No DOM, no terminal, no `process`: this file and everything under `screens/`
 * is what both renderers agree about, and a type that mentioned an element or a
 * key code would make one of them the definition and the other a copy.
 */
import type { ScreenService } from "./service.js";

/**
 * The twelve screens (LLD §13.7).
 *
 * > Screens: `flows` (list, editor with lint, plan), `runs` (list and evidence),
 * > `run` (one run, live), `heal` (proposals), `bindings`, `agents` (tool
 * > server, invocations, trajectories), `api`, `data`, `import`, `settings`.
 *
 * And `session` (Draft 2.27), which is one screen over one broker session with
 * record, say and do modes. It replaced `surfaces` and `record`, whose ids
 * Draft 2.28 removed outright rather than aliasing: nothing had shipped, and a
 * deprecation path for users who do not exist is code with nobody to serve.
 *
 * The eleven tabs of the old app map onto these; `runs` and `run` are two
 * screens because a list of runs and one run happening are different subjects
 * with different actions, which the mockups draw as two artboards.
 */
export const SCREEN_IDS = [
  "session",
  "flows",
  "runs",
  "run",
  "heal",
  "bindings",
  "agents",
  "api",
  "data",
  "import",
  "access",
  "settings",
] as const;

export type ScreenId = (typeof SCREEN_IDS)[number];

/**
 * Session's three modes (REQ-ADE-14, Draft 2.27).
 *
 * Here rather than in `screens/session.ts`, because `Action` declares which mode
 * it belongs to and `session.ts` imports this file — a type both the screen and
 * the registry need cannot live inside one of them.
 */
/*
 * Do first (owner's UAT, 2026-10-18): Do is where something is connected, and
 * Record and Say both act on what Do connected, so the strip reads in the
 * order a person works and the mode Session opens in is its first.
 */
export const SESSION_MODES = ["do", "record", "say"] as const;

/*
 * The modes a strip offers (owner's UAT, 2026-10-18): Do alone. Record is Do's
 * own Record button now, and Say is hidden until a sentence can be grounded
 * against the open session and shown before it runs (TV-T07c). The record
 * mode stays a view: Bind targets still opens it, and a grounding decision
 * is answered there. Flows' Record records in Do.
 */
export const SHOWN_SESSION_MODES: readonly SessionMode[] = ["do"];
export type SessionMode = (typeof SESSION_MODES)[number];

/**
 * What needs a project on Session, said before a person starts it (W2U-91).
 *
 * Do needs none: it connects, looks and acts. Record writes a flow, Say
 * writes the lines of one, and Save as automation writes a proposal — each
 * into a project. With none open the owner connected a page, went to Record,
 * and was sent to Flows "with a project open", with no way to open one. Each
 * renderer puts its own way to open or make one beside these: the app a
 * button, the cockpit the command. Here, not in `session.ts`, because the
 * registry's refusal says the third and `session.ts` imports the registry.
 */
export const NEEDS_PROJECT = {
  record: "Recording writes a flow into a project, and none is open.",
  say: "A step said in words is written into a project's flow, and none is open.",
  save: "Saving as an automation writes into a project, and none is open.",
} as const;

/**
 * What a screen was asked to show: which flow, which run, which binding.
 *
 * A screen is a function of the service and this, and of nothing else — which
 * is what makes `yam ui --json` able to print "exactly the model's state"
 * (T9.1 Validate) and the app able to render the same thing from the same two
 * arguments.
 */
export interface ScreenParams {
  /** `flows`: the flow file the editor holds, project-relative. */
  readonly file?: string;
  /** `flows`, `run`: the story in focus. */
  readonly story?: string;
  /** `run`, `heal`: the run id. */
  readonly runId?: string;
  /** `bindings`: the element id. */
  readonly bindingId?: string;
  /** `record`: the open session. */
  readonly sessionId?: string;
  /** `record`: whether that session is a capture rather than a binding run (Draft 2.23). */
  readonly capturing?: boolean;
  /**
   * `session`: which of the three modes is showing (REQ-ADE-14, Draft 2.27).
   *
   * A parameter rather than renderer state, so that `--screen session --mode
   * say`, a deep link in the app and a restored cockpit all reach the same
   * place — and so that switching mode is a re-load of one screen rather than a
   * navigation between two.
   */
  readonly mode?: string;
  /** Which row the inspector is describing, when a screen has rows. */
  readonly selected?: string;
  /**
   * `access`: the selected request is the one an approval link named (W4-63).
   * One no longer waiting is said to be, and no other is chosen in its place:
   * the first waiting was, unsaid, and it may ask far more (W4-110).
   */
  readonly linked?: boolean;
  /**
   * `access`: Set up scrolled into view, because the window opened while Set
   * up was underway (0.2.6 fix 2): macOS's Quit & Reopen, after the Screen
   * Recording grant, brought Yam back on Session, away from Try it.
   */
  readonly setup?: boolean;
  /**
   * `access`: the copy of Yam the selected request waits on, for one on
   * another copy (W2U-10, W3A-53). Two copies may give one id, and each is a
   * request of its own: its id alone does not say which is chosen, nor where
   * its answer goes.
   */
  readonly broker?: string;
  /**
   * `surfaces`: the snapshot the selected control (`ref`) was chosen from
   * (SF-10). The broker refuses the reference once the surface has moved on,
   * which is how a control picked before a navigation reads as stale rather
   * than as whatever holds the same id afterwards.
   */
  readonly snapshot?: string;

  /* ── the filters and choices the screens of T10.1 and T10.2 carry ───────── */

  /** `runs`: the behaviour chip. `"all"` or one of `test|workflow|tool`. */
  readonly behavior?: string;
  /** `runs`: the invoker chip. `"all"` or one of `user|ci|agent`. */
  readonly invoker?: string;
  /** `runs`: the status chip. `"all"` or a status word. */
  readonly status?: string;
  /** `record`: which gateway the session would use (REQ-ADE-4, Draft 2.7). */
  readonly gateway?: string;
  /** `record`: which adapter a session opens on. */
  readonly adapter?: string;
  /**
   * `surfaces`: the control the action inspector is about (T15, SF-10).
   *
   * A parameter, because it is what the screen re-loads with: choosing a
   * control re-describes it and rebuilds the action form. The reference is
   * opaque and scoped to its snapshot; the broker validates it before any
   * mutation, so a stale one is refused rather than acted on.
   */
  readonly ref?: string;
  /**
   * `surfaces`: the action the inspector's form is showing (T15, SF-11).
   *
   * A screen parameter and not renderer state: choosing an action rebuilds the
   * form from what the catalogue says that action needs, so it is what the
   * screen re-loads with.
   */
  readonly action?: string;
  /**
   * `session`: whether a picture of the surface is drawn beside its tree (T15).
   *
   * A parameter, because the picture is taken by the load — straight after the
   * snapshot its boxes come from — and so is what the screen re-loads with.
   * `surface.preview` turns it on and off.
   */
  readonly preview?: boolean;
  /**
   * `session`: Do is recording (owner's UAT, 2026-10-18), and how many steps
   * the session had taken when Record was pressed — the recording is the
   * steps after it. A parameter, because what Do's actions do does not change
   * and a reload must not forget that a recording is on.
   */
  readonly recording?: number;
  /**
   * What a call is *for*, when a caller says (REQ-BEH-4, SF-12).
   *
   * Optional everywhere: direct control never requires a prose sentence. When
   * one is given it is recorded as the caller supplied it and compiles into a
   * step.
   */
  readonly intent?: string;
  /** `import`: the prototype's electron-db directory somebody chose. */
  readonly source?: string;
}

/**
 * Every screen's state carries these, so a renderer's chrome is written once.
 *
 * `title` and `subtitle` are the toolbar of the mockups; `status` is the status
 * bar's left-hand side. `sources` is the screen rule made visible (T3.7, §13.6:
 * "every screen renders a service response or a project file and nothing the
 * CLI cannot produce") — every screen says which endpoints it was built from,
 * and `yam ui --json` prints them.
 */
export interface ScreenStateBase {
  readonly screen: ScreenId;
  readonly title: string;
  readonly subtitle: string;
  /**
   * The status bar's context, left-hand side: a name as it is written, or a
   * sentence that begins as one. A command a person may type in it is marked
   * `like this`, and a renderer draws it as a command, never the marks (W2U-17).
   */
  readonly status: string;
  /** The endpoints this state was assembled from, in call order. */
  readonly sources: readonly string[];
  /** What went wrong loading it, when something did. Never a thrown error. */
  readonly error?: string;
}

/** A status word with the colour token beside it (LLD §13.7: never colour alone). */
export type StatusTone = "pass" | "fail" | "skip" | "healed" | "abort" | "info" | "neutral";

/** A pill: a word, and the tone that colours it. The word is never omitted. */
export interface Pill {
  readonly tone: StatusTone;
  readonly label: string;
}

/** What an action was given: the screen's params, plus whatever the row supplied. */
export interface ActionArgs extends ScreenParams {
  readonly [key: string]: unknown;
}

/** What an action answered with. Renderers show `message`; agents read the rest. */
export interface ActionOutcome {
  readonly ok: boolean;
  /** One sentence for a person: "Started run comp." */
  readonly message: string;
  /** The screen to go to afterwards, when the action navigates. */
  readonly goTo?: ScreenId;
  /** Params for that screen: a started run's id, a chosen flow's file. */
  readonly params?: ScreenParams;
  /** Whatever the service answered, unchanged. */
  readonly value?: unknown;
  /**
   * The code a refusal came with, when the broker or the service gave one
   * (`CONNECT_FAILED`, `TIMEOUT`, `PERMISSION_REQUIRED`): what the failure
   * catalogue matches on with the words, so it says what the failure is
   * (W2U-58).
   */
  readonly code?: string;
}

/**
 * One action (LLD §13.7).
 *
 * The same object is in the app's palette, the TUI's palette, the SDK's
 * `actions`, and — through `cli` — the command line.
 * `tools/repo-checks/test/action-parity.test.ts` fails when the three disagree.
 */
export interface Action {
  /** `run.flow`, `heal.run`, `bindings.verify`. Stable; the parity check keys on it. */
  readonly id: string;
  /** What every surface calls it. One label, four places. */
  readonly label: string;
  /**
   * The palette's group, as the mockup draws it: `Actions` then `Go to`.
   */
  readonly group: "Actions" | "Go to";
  /** The screen this action belongs to; the palette shows it in the left column. */
  readonly screen: ScreenId;
  /**
   * The CLI command that does the same thing, as the palette prints it.
   *
   * `undefined` for an action that is navigation only — "Go to run comp" is not
   * a command, and pretending it were would put a row in the CLI's table that
   * no one can type.
   */
  readonly cli?: string;
  /**
   * What a person must supply before this action can do anything.
   *
   * `surface.connect` refused with "Enter a URL to connect to" and the cockpit
   * had nowhere to enter one — the only typing line it owned belonged to say
   * mode — so `c` produced that refusal every time and could never do anything
   * else. The parity checks passed throughout: they assert an action is
   * *reachable*, and a key that reliably refuses is reachable.
   *
   * Declared on the action because both renderers need it and neither may
   * invent it: the app draws a field, the cockpit opens a line, and the CLI
   * already has the flag.
   */
  readonly needs?: readonly ActionInput[];
  /**
   * The Session modes this action belongs to (REQ-ADE-14, TV-15).
   *
   * Absent means every mode. This fact existed only in the cockpit's key table,
   * so the app had no way to read it — and rendered all seventeen of Session's
   * actions on one toolbar whatever the mode. There is no window width at which
   * seventeen fit: nine were shed into the palette at 1900px and fourteen at
   * 1100px, and among the shed were **Stop recording** and **Stop the session**.
   * A person recording could not stop, and had to kill the browser.
   *
   * `availableWhen` already refuses out of mode, but that only *disables* a
   * button — it still takes the room that hides another. Which mode an action
   * belongs to is a property of the action, so it is declared here and both
   * renderers read it.
   */
  readonly modes?: readonly SessionMode[];
  /** Whether this action can run against this state. The palette greys the rest. */
  availableWhen(state: ScreenStateBase): boolean;
  /**
   * Why it cannot, in a sentence a person can act on (computer-control design
   * §16.1, CA-U02): "This view is not a person's…", "An agent can use Yam right
   * now; answer from a terminal…". A greyed control that does not say why is a
   * control a person cannot get past. Absent: the action has no reason to give
   * beyond its screen not having loaded.
   */
  unavailable?(state: ScreenStateBase): string | undefined;
  /**
   * What this action takes from what its screen shows (W5-374), which
   * `argsFor` lays over what it is given.
   *
   * A renderer passes an action the screen's parameters, which are what the
   * screen was loaded with; an event can change what it shows after that. A
   * capture begun at a terminal reaches Record as `capture.started`, folded
   * into the state, and Stop recording — offered because `availableWhen` reads
   * that state — was run with neither the capture's id nor that it was a
   * capture, so it answered "No recording session is open.". Declared on the
   * action, so the app and the cockpit read one rule and neither invents it.
   */
  shown?(state: ScreenStateBase): ActionArgs;
  run(service: ScreenService, args: ActionArgs): Promise<ActionOutcome>;
}

/** One thing an action must be given before it runs. */
export interface ActionInput {
  /** The `args` key it arrives as. */
  readonly name: string;
  /** The prompt: "URL, application name, or endpoint". */
  readonly label: string;
  /** An example, shown dim where the text will go. */
  readonly placeholder?: string;
  /**
   * Other argument names that already answer this, so nothing asks twice.
   *
   * `surface.connect` needs a target and takes it as `url`, `app` or `attach` —
   * the CLI's three flags, and what the app's connect form has always sent. A
   * renderer that only looked for `target` found it missing however full the
   * form was, so pressing Connect opened a prompt and discarded the URL beside
   * it. The form became decorative and the `yam-on-yam` journey, which types
   * into that form, stopped connecting at all.
   */
  readonly satisfiedBy?: readonly string[];
  /**
   * The prompt as what is chosen makes it (W3A-23), where it depends on that:
   * how long to allow a request offers once only for a request a waiting
   * call made. A renderer asks this first, and falls back to `label`.
   */
  readonly labelFor?: (state: ScreenStateBase, args: Readonly<Record<string, unknown>>) => string;
}

/** One screen (LLD §13.7). */
export interface Screen<S extends ScreenStateBase = ScreenStateBase> {
  readonly id: ScreenId;
  readonly title: string;
  load(service: ScreenService, params?: ScreenParams): Promise<S>;
  /** The registry entries this screen offers, resolved rather than copied. */
  readonly actions: readonly Action[];
}
