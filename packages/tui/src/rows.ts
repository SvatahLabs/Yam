/**
 * What each pane shows, for every screen (T10.1, T10.2, REQ-TUI-1, LLD §13.7).
 *
 * The cockpit draws four panes, and twelve screens have to fill them. This file
 * is the whole of "which of the model's rows go where", as *data* — a title and
 * a list of lines, each line a list of cells — so `panes.tsx` is a renderer of
 * one shape rather than a `switch` with twelve arms in four places.
 *
 * Nothing here computes a number, a status word or a label. Every string is the
 * model's; what this decides is which pane it belongs in and how wide its column
 * is, which is a terminal's business and not the app's.
 *
 * `select` is what `Enter` does to a row: the screen parameters to re-load with.
 * Selection is a *screen parameter* in both renderers (§13.7), so opening a row
 * in the cockpit and clicking it in the app reach the same state.
 */
import type { StatusTone } from "@svatah/yam-ui-tokens";
import { columnsOf, unmarked } from "./layout.js";
import { toldApart } from "./told-apart.js";
import {
  CONNECT_KINDS,
  NEEDS_PROJECT,
  relative,
  untilWords,
  UNNAMED_HOLDER,
  visibleScope,
  allowedActs,
  allowedWaitsNotice,
  notRunSentence,
  waitingNote,
  foldGone,
  goneTimes,
  stoppedSentence,
  stopKeysWords,
  failedWhat,
  type SaidAsk,
  adapterWords,
  ago,
  dotted,
  failureLine,
  plural,
  type AgentsState,
  type ApiState,
  type BindingsState,
  type DataState,
  type FlowsState,
  type HealState,
  type ImportState,
  type RecordView,
  type RunState,
  type RunsState,
  type ScreenParams,
  type ScreenStateBase,
  type SettingsState,
  type AccessState,
  type SessionState,
  type SurfaceView,
  capturingSaid,
  shortWho,
} from "@svatah/yam-screens";

/** One column of a line. `grow` takes whatever width is left over. */
export interface Cell {
  readonly text: string;
  /** A status tone colours it, and the *word* is always the text (LLD §13.7). */
  readonly tone?: StatusTone;
  /** Grey: a secondary column. */
  readonly dim?: boolean;
  /** A fixed width in characters; `grow` when it should take the rest. */
  readonly width?: number;
  readonly grow?: boolean;
  /**
   * Where a text too wide for its column is cut (W5-290): `"middle"` keeps its
   * start and its end, for a name, whose end often tells it from another —
   * p2b-agent-screens and p2b-agent-screens-2 were both "p2b-agent-scre…".
   * Such a cell is never broken onto rows. Otherwise it is cut at its end.
   */
  readonly cut?: "middle";
  /** This cell's text in fewer columns, by rank, for a row whose `foldNarrower` tries them (W5-902). */
  readonly narrower?: readonly string[];
}

export interface Line {
  readonly key: string;
  readonly cells: readonly Cell[];
  /** What `Enter` on this row re-loads the screen with. */
  readonly select?: ScreenParams;
  /**
   * A sentence rather than a row of a table: its growing cell is wrapped onto
   * the rows under it instead of cut (W2-25) — for what a person has to read
   * to its end, such as why a view cannot decide and what to do instead.
   * `"arguments"` is a command: wrapped only between its arguments, and one
   * wider than a row carried on behind ↪ (W2U-15).
   */
  readonly wrap?: boolean | "arguments";
  /**
   * A row of a table that is never cut (W3B-96): drawn as one row where all of
   * it fits, and where it does not, its growing cell wrapped and each cell
   * after it on a row of its own under it, indented as a wrapped sentence is.
   * A permission beside how long it lasts was cut at both ends, "use th…
   * until it disconne…", at every width the cockpit's Access pane gets.
   */
  readonly fold?: boolean;
  /**
   * The columns a folding row's growing cell needs to stay one row, where
   * that is more than its own text needs (W5-323): the widest text of its
   * table's, so every row of the table folds or none does. In Agents at
   * 120x40, "p2b-agent-screens   stopped" fit on one row and
   * "p2b-agent-screens-2" folded "stopped" under it, two states in two columns.
   */
  readonly foldBelow?: number;
  /**
   * How far in what folds under a first growing cell goes (default 1, so two
   * columns in). A name drawn after a mark of its own, as Tools' "▸ " (W5-1265),
   * starts two columns in already, and what goes under it goes two past that,
   * or "changes things" under "place_order" reads as another tool.
   */
  readonly foldIndent?: number;
  /**
   * Narrower forms of the row's growing cell, tried in order before it folds,
   * each with the columns its table's widest form of that rank needs (W5-902):
   * so every row of the table takes the same form, as `foldBelow` keeps them
   * folding alike. A cell's forms are its `narrower`.
   */
  readonly foldNarrower?: readonly number[];
  /**
   * A folded line its region need not give every row (W5-291): where it is
   * taller than its pane it is read a row at a time with `j` (W3A-88), as a
   * line of Recent is. Recent is the region under the others; a line of it
   * folded onto four rows at 80x24, counted as rows the region must have,
   * would have sent Recent off the screen.
   */
  readonly readByRow?: true;
  /**
   * A sentence beside a name that goes under the name where its column is
   * narrower than this many columns (W5-292): the growing cell is drawn on
   * the rows under the other cells, two columns in, at the pane's width.
   * Wrapped in the column beside "The keyboard" and its pill at 80x24, what
   * the switch covers was a word or two to a row, six rows of it.
   */
  readonly under?: number;
  /**
   * Which ask of which waiting request this line draws (design §7.1; W2U-47).
   * A frame reports the rows it put on screen, and an allow waits until every
   * row of every ask has been there: the line says what it is, so the cockpit
   * does not work out from the model what a pane happened to draw.
   */
  readonly ask?: { readonly request: string; readonly at: number };
  /**
   * A line that offers an action, by id (W3A-88): drawn as the key this screen
   * binds to it and the registry's word for it, as a zero state's next action
   * is (TV-01, TV-06) — neither is spelled here — and not drawn where no key
   * on the screen runs it.
   */
  readonly offer?: string;
  /**
   * A notice in a list, not a row to choose (W3B-106): the cursor passes over
   * it — `j`, `k` and where it starts — so nothing is drawn as chosen on it
   * and nothing a key does to the chosen row can be asked of it. What a screen
   * helper may still hold was the first row of "What agents may do", the
   * cursor on it, with `r take back the permission` beside it.
   */
  readonly inert?: true;
  /**
   * A note under the line before it, about that line (W5-273): "not paired —
   * this is the name it gives itself" under a permission, "This denial names
   * no program, so it stops nothing" under a rule. Always `inert` too: never
   * chosen, never marked ▌. It is drawn and read with the line it is under,
   * the window keeping both on screen and `j` reading a tall one row by row
   * before the cursor leaves the permission, where it was a row of its own
   * the cursor stopped on, drawn as chosen.
   */
  readonly note?: true;
  /**
   * A note a short pane leaves out before it lets the notice at its list's
   * top go off the top (W5-65): what one agent's request would do, under its
   * row. A person's pause or a held key is what a person reads first (W5-84),
   * and the answer box and the inspector say what the chosen request would
   * do; where the pane has the rows, the note is drawn.
   */
  readonly yields?: true;
  /**
   * A note drawn only where this pane has no room at the terminal's size
   * (W5-712): what the pane would say, said short under the row it is about.
   * At 111 columns the request pane is hidden, and with it why a click asks
   * to type too; where the pane is drawn, it says that itself, once.
   */
  readonly whereHidden?: string;
  /**
   * A heading over the rows under it (W5-293): "WHAT YAM MAY CONTROL",
   * "KNOWN PROGRAMS", Settings' "PROJECT". Always `inert` too: the cursor
   * passes over it and it is never marked ▌, and it is drawn with the row under
   * it, as a notice is. It was a row of the list: the cursor began on it, `j`
   * stopped on it, and Enter on it opened nothing. A zero state said under a
   * pane's notices goes over a heading, never between it and its rows.
   */
  readonly heading?: true;
}

/**
 * Why a batch's request asks for more than it would do, in a few words, for
 * its row where the request pane is hidden (W5-712): "allowing this lets it
 * type anywhere in gedit", for the pane's "Yam asks for the whole app, so
 * allowing this lets it type there too." The pane's sentence whole where its
 * words cannot be told.
 */
export function shortWhy(request: { readonly alsoAsked?: string; readonly said: ReadonlyArray<{ readonly scope: string }> }): string | undefined {
  if (request.alsoAsked === undefined) return undefined;
  const verbs = /lets it (.+) there too\.$/.exec(request.alsoAsked)?.[1];
  // Each character a person could not see drawn as its mark (W2U-35), as the row's asks are.
  const apps = [...new Set(request.said.map((one) => visibleScope(one.scope)).filter((one) => one !== ""))];
  if (verbs === undefined || apps.length === 0) return request.alsoAsked;
  const and = apps.length === 1 ? apps[0]! : `${apps.slice(0, -1).join(", ")} and ${apps.at(-1)!}`;
  return `allowing this lets it ${verbs} anywhere in ${and}`;
}

/** The line the cursor is on: `at`, or the next line after it that is not a notice, or the last one before it that is not (W3B-106). */
export function cursorLine(lines: readonly Line[], at: number): number {
  if (lines[at]?.inert !== true) return at;
  for (let next = at + 1; next < lines.length; next += 1) if (lines[next]?.inert !== true) return next;
  for (let back = at - 1; back >= 0; back -= 1) if (lines[back]?.inert !== true) return back;
  return at;
}

/**
 * A request as the cockpit keeps what it has drawn and read of it: its copy of
 * Yam and its id there (W2U-10; W3A-28) — what a line's `ask.request` names.
 * Two copies can give one id, and by the id alone another copy's request
 * counted as read once one was.
 */
export const requestKey = (request: { readonly id: string; readonly broker?: string }): string => `${request.broker ?? ""}\u0000${request.id}`;

export interface PaneContent {
  readonly title: string;
  /**
   * What the pane holds, in a person's words, for the line that says it is
   * hidden (W5-830): "“You” is hidden at this width" read as if the person
   * were. `are` when the words are plural.
   */
  readonly holds?: { readonly says: string; readonly are: boolean };
  readonly lines: readonly Line[];
  /** One line under the rows: a lint summary, an exit code, a total. */
  readonly footer?: Cell;
  /** When there is nothing: what the screen says instead of drawing a blank. */
  readonly empty: string;
  /**
   * And what to do about it, by action id (TV-06).
   *
   * Ids, not keys and not labels: the key is the cockpit's — `keys.ts` — and the
   * label is the registry's. A zero state that spelled either would be inventing
   * a word a person reads, which is the boundary TV-01 draws.
   */
  readonly nextActions?: readonly string[];
}

export interface PaneModel {
  readonly tree: PaneContent;
  readonly main: PaneContent;
  readonly inspector: PaneContent;
  readonly audit: PaneContent;
}

const text = (one: string, extra: Partial<Cell> = {}): Cell => ({ text: one, ...extra });
const dim = (one: string, extra: Partial<Cell> = {}): Cell => ({ text: one, dim: true, ...extra });
const pill = (one: { tone: StatusTone; label: string }, width = 10): Cell => ({
  text: one.label,
  tone: one.tone,
  width,
});

/** A key–value line, which is what every inspector is made of: its key in a column of `width`, 13 unless a list's names are wider (W5-290). */
const kv = (key: string, value: string, tone?: StatusTone, width = 13): Line => ({
  key,
  cells: [dim(key, { width }), { text: value, grow: true, ...(tone === undefined ? {} : { tone }) }],
});

/**
 * A column of names as wide as its widest name and the space after it, from
 * 14 to 20 columns (W5-290), each name cut in its middle where it is wider
 * still. At 14, cut at its end, p2b-agent-screens and p2b-agent-screens-2
 * both read "p2b-agent-scre…": two agents a person could not tell apart. And
 * a name as wide as its column ran into what follows it, "a configured agent
 * move and click your pointer", read as one phrase.
 */
/** The narrowest column a description is read in beside its name; narrower, it goes under the name (W5-292). */
const SENTENCE = 24;
const nameColumn = (names: readonly string[]): number => Math.min(20, Math.max(14, ...names.map((one) => columnsOf(one) + 1)));
const named = (one: string, width: number): Cell => text(one, { width, cut: "middle" });

/** What makes a line a note under the one before it (W5-273): see `Line.note`. */
const NOTE = { inert: true, note: true } as const;
/** A heading inside a pane: the artboards' small upper-case section labels, never a row to choose (W5-293). */
const heading = (one: string): Line => ({ key: `heading:${one}`, inert: true, heading: true, cells: [dim(one.toUpperCase())] });

/**
 * Who chooses the element a step means, in a person's words (W5-901): the
 * pane listed the service's gateway ids, "human", "anthropic", "▸ fake". An
 * id this copy does not know is said as screens' label says it, before its
 * dash. Screens' labels still lead with the id (R/c82/screens-change.md).
 */
const CHOOSERS: Readonly<Record<string, string>> = {
  human: "You, in the browser",
  // Whole in pane 1 at 80x24 (W5-905): "Claude, Anthropic's model" was cut to "Claude, Anthropic's mod…".
  anthropic: "Claude, a model",
  fake: "A stand-in for tests",
};
const chooser = (gateway: { readonly id: string; readonly label: string }): string => CHOOSERS[gateway.id] ?? (gateway.label.split(" — ")[0] || gateway.id);

/** Record's pane 3, where it is hidden (W5-900): "“Decision” is hidden at this width" with no decision waiting. */
const DECIDES = { says: "What Yam asks you to decide", are: false } as const;

/**
 * What pane 3 holds, for the line that says it is hidden, where its title is
 * a placeholder (W5-900; W5-830's rule): "“Decision” is hidden at this width"
 * with no decision waiting, "“Inspect”" (a verb), "“Response”" before any.
 */
const chosenHolds = (what: string): PaneContent["holds"] => ({ says: `The ${what} you choose`, are: false });
const holding = (holds: PaneContent["holds"] | undefined): { holds?: NonNullable<PaneContent["holds"]> } => (holds === undefined ? {} : { holds });

/** Access's panel 2 with no permission given: what its pane says when it holds nothing else. */
/*
 * In a person's words, and the cockpit's own way to allow one (W5-885): "Run
 * yam access grant to allow one" sent a person at the cockpit to a command,
 * and "beyond what Yam allows by itself" was the broker's sentence. An agent
 * asks; its request opens here with ^o.
 */
const NO_GRANTS = "No agent may do more than Yam allows on its own. When one asks for more, ^o opens its request here.";

/**
 * Access's panel 2 with its zero state (W5-261) when `zero`: after the notices
 * it opens with, a stop, a key that may be held, a person's pause, a copy of
 * Yam not read, and before what else it holds. With no line at all, the
 * pane's own zero state says it, with what it offers.
 */
function underNotices(zero: boolean, lines: readonly Line[]): Line[] {
  if (!zero || lines.length === 0) return [...lines];
  const said: Line = { key: "no-grants", inert: true, cells: [dim(NO_GRANTS, { grow: true })], wrap: true };
  // Over the first row and its heading (W5-293), not between them.
  const at = lines.findIndex((one) => (one.inert !== true || one.heading === true) && one.key !== "unreached");
  return at < 0 ? [...lines, said] : [...lines.slice(0, at), said, ...lines.slice(at)];
}

const none: PaneContent = { title: "—", lines: [], empty: "nothing here · press ? for the keys" };

/* ────────────────────────────────────────────────────────────────────────────
 * The twelve
 * ──────────────────────────────────────────────────────────────────────────── */

export function paneModel(state: ScreenStateBase, now: number = Date.now(), params: ScreenParams = {}): PaneModel {
  /*
   * A screen that did not load is not that screen with nothing in it (EX-05;
   * W2U-59). Its rows are its load's fallbacks, so with the service stopped
   * Session drew "no session open · press c to connect something" and Flows
   * "no flow files · run `yam init` to write one" — and an invalid
   * yam.config.yaml the same empty Flows. The main pane says what failed, in
   * the failure catalogue's words and with the command that fixes it, and the
   * others claim nothing. Access says its own sentence, below.
   */
  if (state.error !== undefined && state.screen !== "access") return didNotLoad(state);
  switch (state.screen) {
    case "flows":
      return flows(state as FlowsState, now);
    case "run":
      return runScreen(state as RunState);
    case "runs":
      return runs(state as RunsState, now);
    case "bindings":
      return bindings(state as BindingsState);

    case "heal":
      return heal(state as HealState, now);
    case "agents":
      return agents(state as AgentsState);
    case "api":
      return api(state as ApiState);
    case "data":
      return data(state as DataState);
    case "session":
      return session(state as SessionState);
    case "import":
      return importing(state as ImportState);
    case "access":
      return access(state as AccessState, params);
    case "settings":
      return settings(state as SettingsState);
    default:
      return { tree: none, main: none, inspector: none, audit: none };
  }
}

function flows(state: FlowsState, now: number): PaneModel {
  return {
    tree: {
      title: "Flows",
      // Not yam init, which refuses in a project that is already one (W2U-18): R records a flow, as Record does in the app.
      empty: "no flow files yet · record one from what you do",
      nextActions: ["capture.start", "flows.compile"],
      lines: state.files.map((file) => ({
        key: file.file,
        cells: [
          text(file.name, { grow: true }),
          pill(file.status),
          ...(ago(file.lastRunAt, now) === undefined ? [] : [dim(ago(file.lastRunAt, now)!)]),
        ],
        select: { file: file.file, selected: undefined },
      })),
    },
    main: {
      title: state.file ?? "Flows",
      empty: "no file open · press ↑↓ to choose one, e to edit it",
      nextActions: ["capture.start"],
      lines: state.lines.map((line) => ({
        key: String(line.line),
        cells: [
          dim(String(line.line).padStart(3), { width: 3 }),
          ...(line.outcome === undefined
            ? [text(" ", { width: 1 })]
            : [{ text: GLYPH[line.outcome.tone], tone: line.outcome.tone, width: 1 }]),
          text(line.text, { grow: true }),
          ...(line.note === undefined ? [] : [dim(line.note, { width: 16 })]),
        ],
        select: { selected: `line:${line.line}` },
      })),
      ...(state.lint.length === 0
        ? {}
        : {
            footer: {
              // In words, not the check's code (W5-1056): `yam lint` gives the code.
              text: `lint: ${state.lint.length} — ${unmarked(state.lint[0]?.message ?? "")}`,
              tone: "abort" as const,
            },
          }),
    },
    inspector: {
      title: state.inspector === undefined ? "Inspect" : `Step ${state.inspector.line}`,
      ...holding(state.inspector === undefined ? chosenHolds("step") : undefined),
      empty: "no step selected · press ↑↓ to choose one",
      lines:
        state.inspector === undefined
          ? []
          : [
              { key: "text", cells: [text(state.inspector.text, { grow: true })] },
              kv("tier", state.inspector.tier === undefined ? "—" : String(state.inspector.tier)),
              kv("target", state.inspector.target ?? "—"),
              kv(
                "binding",
                state.inspector.binding?.status.label ?? "—",
                state.inspector.binding?.status.tone,
              ),
              kv("guard", state.inspector.guard ?? "—"),
              kv("last run", state.inspector.lastRun ?? "—"),
              ...(state.inspector.binding === undefined
                ? []
                : [
                    heading("candidates"),
                    ...state.inspector.binding.candidates.map((one, at) => ({
                      key: `${one.by}-${one.value}-${at}`,
                      cells: [
                        dim(one.by, { width: 8 }),
                        text(one.value, { grow: true }),
                        dim(one.score === undefined ? "" : String(one.score), { width: 5 }),
                      ],
                    })),
                  ]),
            ],
    },
    audit: {
      title: "Lint",
      empty: "nothing to report · press r to run a flow",
      lines: state.lint.map((one, at) => ({
        // Two diagnostics can share a code and a line (a project with two
        // unset secrets reports `W_SECRET_UNSET` twice at line 0), so the index
        // is part of the key rather than a fallback for a missing line.
        key: `${one.code ?? ""}-${one.line ?? ""}-${at}`,
        cells: [
          // Line 0 is the whole file: there is no line to name (W2U-81).
          dim(one.line === undefined || one.line < 1 ? "" : String(one.line), { width: 5 }),
          /*
           * What is wrong in words, not the check's code first (W5-1056): at
           * 80x24 "W_SECRET_UNSET" took 22 columns and the words were cut to
           * "user.password reads ${YAM_SAMPLE_PASSWORD}". `yam lint` gives it.
           */
          {
            // A terminal has no code type: the key the check marks is drawn plain.
            text: unmarked(one.message ?? ""),
            grow: true,
            tone: one.severity === "error" ? ("fail" as const) : ("abort" as const),
          },
        ],
      })),
    },
  };
}

function runScreen(state: RunState): PaneModel {
  return {
    tree: {
      title: "Stories",
      empty: "this run touched no story · press r to run one",
      lines: state.stories.map((story) => ({
        key: story.story,
        cells: [text(story.story, { grow: true }), pill(story.status)],
        select: { story: story.story },
      })),
    },
    main: {
      title: `Run ${state.runId ?? "—"} · ${state.outcome.label}`,
      empty: state.subtitle,
      lines: state.steps.map((step) => ({
        key: step.stepId,
        cells: [
          { text: GLYPH[step.status.tone], tone: step.status.tone, width: 1 },
          dim(String(step.index).padStart(2), { width: 2 }),
          text(step.text, { grow: true }),
          dim(step.detail ?? "", { width: 12 }),
          dim(step.durationMs === undefined ? "" : `${step.durationMs} ms`, { width: 8 }),
        ],
        select: { selected: step.stepId },
      })),
      ...(state.exitCode === undefined
        ? {}
        : {
            footer: {
              text: `flow ${state.outcome.label} · exit ${state.exitCode}`,
              tone: state.outcome.tone,
            },
          }),
    },
    inspector: {
      title: state.inspector?.title ?? "Inspect",
      ...holding(state.inspector === undefined ? chosenHolds("step") : undefined),
      empty: "no step selected · press ↑↓ to choose one",
      lines:
        state.inspector === undefined
          ? []
          : [
              kv(
                "failure",
                state.inspector.failureClass?.label ?? "none",
                state.inspector.failureClass?.tone,
              ),
              kv("session", state.inspector.session ?? "—"),
              kv("window", state.inspector.windowTitle ?? "—"),
              kv("dialog", state.inspector.dialog ?? "none"),
              kv("policy", state.inspector.policy ?? "—"),
              ...(state.inspector.candidatesTried.length === 0
                ? []
                : [
                    heading("candidates tried"),
                    ...state.inspector.candidatesTried.map((one, at) => ({
                      key: `${one.by}-${one.value}-${at}`,
                      cells: [
                        dim(one.by, { width: 8 }),
                        text(one.value, { grow: true }),
                        { text: String(one.matched), tone: "fail" as const, width: 3 },
                      ],
                    })),
                  ]),
              ...(state.inspector.screenshot === undefined
                ? []
                : [kv("screenshot", state.inspector.screenshot)]),
              ...(state.inspector.advice === undefined
                ? []
                : [heading("what to do"), { key: "advice", cells: [text(state.inspector.advice, { grow: true })] }]),
            ],
    },
    audit: {
      title: `Audit${state.live ? " · live" : ""}`,
      empty: "this run wrote no audit lines · press r to run a flow",
      lines: state.audit.map((line) => ({
        key: String(line.seq),
        cells: [
          dim(line.at, { width: 6 }),
          dim(line.kind, { width: 10 }),
          {
            text: line.text,
            grow: true,
            ...(line.tone === "neutral" ? {} : { tone: line.tone }),
          },
        ],
      })),
      footer: dim("yam ui --json streams these same lines to stdout for an agent"),
    },
  };
}

function runs(state: RunsState, now: number): PaneModel {
  const inspector = state.inspector;
  return {
    tree: {
      title: `Filters · ${state.rows.length} of ${state.total}`,
      empty: "no runs yet · run a flow and it lands here",
      nextActions: ["run.flow"],
      lines: [
        heading("behavior"),
        ...state.choices.behavior.map((one) => ({
          key: `behavior:${one}`,
          cells: [
            text(one === state.filters.behavior ? `▸ ${one}` : `  ${one}`, { grow: true }),
          ],
          select: { behavior: one },
        })),
        heading("invoker"),
        ...state.choices.invoker.map((one) => ({
          key: `invoker:${one}`,
          cells: [text(one === state.filters.invoker ? `▸ ${one}` : `  ${one}`, { grow: true })],
          select: { invoker: one },
        })),
        heading("status"),
        ...state.choices.status.map((one) => ({
          key: `status:${one}`,
          cells: [text(one === state.filters.status ? `▸ ${one}` : `  ${one}`, { grow: true })],
          select: { status: one },
        })),
      ],
    },
    main: {
      title: "Runs",
      empty: state.total === 0 ? "yam run writes one" : "no run matches these filters",
      lines: state.rows.map((row) => ({
        key: row.runId,
        cells: [
          text(row.runId, { width: 14 }),
          text(row.subject, { grow: true }),
          dim(row.behavior, { width: 9 }),
          pill(row.status),
          dim(`${row.passed} · ${row.failed} · ${row.skipped}`, { width: 12 }),
          dim(ago(row.at, now)?.replace("run ", "") ?? "", { width: 12 }),
        ],
        select: { runId: row.runId },
      })),
    },
    inspector: {
      title: inspector === undefined ? "Inspect" : `Run ${inspector.runId}`,
      ...holding(inspector === undefined ? chosenHolds("run") : undefined),
      empty: "no run selected · press ↑↓ to choose one",
      lines:
        inspector === undefined
          ? []
          : [
              kv("outcome", inspector.status.label, inspector.status.tone),
              kv("behavior", inspector.behavior),
              kv("invoker", inspector.invoker),
              kv(
                "duration",
                inspector.durationMs === undefined
                  ? "—"
                  : `${(inspector.durationMs / 1000).toFixed(2)} s`,
              ),
              kv("exit", inspector.exitCode === undefined ? "—" : String(inspector.exitCode)),
              kv("plan", inspector.planHash ?? "—"),
              kv("bindings", inspector.bindingsHash ?? "—"),
              ...(inspector.failure === undefined
                ? []
                : [
                    heading("failing step"),
                    { key: "failing", cells: [text(inspector.failure.text, { grow: true })] },
                    kv("class", inspector.failure.failureClass.label, "fail"),
                    { key: "why", cells: [dim(inspector.failure.sentence, { grow: true })] },
                    ...(inspector.failure.screenshot === undefined
                      ? []
                      : [kv("screenshot", inspector.failure.screenshot)]),
                  ]),
              heading("artifacts"),
              ...inspector.artifacts.map((one, at) => ({
                key: `artifact-${at}`,
                cells: [dim(one, { grow: true })],
              })),
            ],
    },
    audit: {
      title: "Runs · newest first",
      empty: "no runs yet · run a flow and it lands here",
      nextActions: ["run.flow"],
      lines: state.rows.slice(0, 12).map((row) => ({
        key: `tail-${row.runId}`,
        cells: [
          dim(ago(row.at, now)?.replace("run ", "") ?? "", { width: 12 }),
          dim(row.runId, { width: 14 }),
          { text: row.subject, grow: true, tone: row.status.tone },
        ],
      })),
    },
  };
}

function bindings(state: BindingsState): PaneModel {
  const inspector = state.inspector;
  return {
    tree: {
      title: `Elements · ${state.unverified} unverified`,
      empty: "no bindings yet · record a flow and they are written for you",
      nextActions: ["record.start", "bindings.verify"],
      lines: state.rows.map((row) => ({
        key: row.elementId,
        cells: [text(row.elementId, { grow: true }), pill(row.verified, 11)],
        select: { bindingId: row.elementId },
      })),
    },
    main: {
      title: "Bindings",
      empty: "none yet · record a flow and they are written for you",
      lines: state.rows.map((row) => ({
        key: `main-${row.elementId}`,
        cells: [
          text(row.elementId, { width: 32 }),
          dim(row.phrase ?? "", { grow: true }),
          dim(row.page ?? "", { width: 14 }),
          dim(row.topCandidate ?? "—", { width: 12 }),
          pill(row.verified, 11),
        ],
        select: { bindingId: row.elementId },
      })),
    },
    inspector: {
      title: inspector?.elementId ?? "Inspect",
      ...holding(inspector === undefined ? chosenHolds("binding") : undefined),
      empty: "no binding selected · press ↑↓ to choose one",
      lines:
        inspector === undefined
          ? []
          : [
              kv("phrases", inspector.phrases.join(" · ") || "—"),
              kv("context", inspector.context ?? "—"),
              kv("platform", inspector.platform ?? "—"),
              kv("state", inspector.verified.label, inspector.verified.tone),
              heading("candidates · resolver order"),
              ...inspector.candidates.map((one, at) => ({
                key: `candidate-${at}`,
                cells: [
                  dim(String(at), { width: 2 }),
                  dim(one.by, { width: 8 }),
                  text(one.value, { grow: true }),
                  dim(one.score === undefined ? "" : String(one.score), { width: 5 }),
                ],
              })),
              heading("fingerprint"),
              ...inspector.fingerprint.map((one) => kv(one.key.toLowerCase(), one.value)),
              heading("provenance"),
              ...inspector.provenance.map((one) => kv(one.key.toLowerCase(), one.value)),
            ],
    },
    audit: {
      title: "Store",
      empty: "no bindings yet · record a flow and they are written for you",
      nextActions: ["record.start", "bindings.verify"],
      lines: state.rows
        /* The tone, not the word: which word means verified is the model's. */
        .filter((one) => one.verified.tone !== "pass")
        .map((row) => ({
          key: `unverified-${row.elementId}`,
          cells: [
            dim(row.verified.label, { width: 12 }),
            { text: row.elementId, grow: true, tone: "abort" as const },
            dim(row.file ?? "", { width: 40 }),
          ],
        })),
      // In words, as the app's subtitle says it (W5-214).
      footer: dim(dotted(plural(state.rows.length, "element"), `${state.unverified} unverified`)),
    },
  };
}

/**
 * What a mode that writes into a project says with none here (W2U-91).
 *
 * A terminal has no Open button. The cockpit is opened on a folder, so the way
 * in is the command that makes that folder a project and the cockpit started
 * again in it — or the cockpit started in a project's folder instead.
 */
const projectWay = (needs: string): string =>
  `${needs} Quit, run yam init here to make one, then yam ui again; or run yam ui in a project's folder.`;

function record(state: RecordView): PaneModel {
  const decision = state.decision;
  /* No project, and nothing already being recorded: nothing here can start (W2U-91). */
  const noProject = !state.projectOpen && !state.capturing && state.sessionId === undefined;
  /*
   * A capture is what Record shows while one records, or once it has (W5-607):
   * the tree listed Bind targets' gateways and flows beside a capture begun
   * over the API, which has neither. It says what records, where, and how far.
   */
  const capture = state.capturing || state.sentences.length > 0 || state.captured !== undefined;
  const count = state.sentences.length;
  if (capture) {
    const what = state.page === undefined ? "Yam is recording what you do" : `Yam is recording what you do on ${state.page}`;
    return {
      tree: {
        title: state.captured === undefined ? "Recording" : "Recorded",
        empty: "",
        lines: [
          ...(state.captured === undefined ? [{ key: "what", cells: [text(what, { grow: true })], wrap: true as const }] : []),
          { key: "steps", cells: [dim(count === 0 ? "No step yet" : count === 1 ? "1 step" : `${String(count)} steps`, { grow: true })] },
        ],
      },
      main: recordMain(state, decision, noProject),
      inspector: { title: "Decision", holds: DECIDES, empty: "nothing to decide · each element is bound as you use it", lines: [] },
      audit: {
        title: "Decisions",
        empty: "a capture asks for none · press s to stop recording",
        lines:
          state.failure === undefined
            ? []
            : [{ key: "failure", cells: [text(`${state.failure.message} ${state.failure.fromFlows ?? state.failure.advice}`, { grow: true, tone: "fail" as const })], wrap: true as const }],
      },
    };
  }
  return {
    tree: {
      /*
       * Named for what it shows (W5-883): who chooses the element each step
       * means — you, or a model — and the project's flows. "Gateway" was the
       * cockpit's word.
       */
      title: "Who chooses each element",
      /* A gateway for a recording that cannot start is a choice that does nothing (W2U-91). */
      // Not the cockpit's word for it (W5-837): "a gateway is chosen once a project is open".
      empty: noProject ? "nothing to choose until a project is open" : "nothing chosen · press ↑↓ to choose one",
      lines: noProject ? [] : [
        ...state.gateways.map((one) => ({
          key: one.id,
          cells: [
            text(one.id === state.gateway ? `▸ ${chooser(one)}` : `  ${chooser(one)}`, {
              grow: true,
              ...(one.available ? {} : { dim: true }),
            }),
          ],
          ...(one.available ? { select: { gateway: one.id } } : {}),
        })),
        heading("flows"),
        ...state.flows.map((one) => ({
          key: one,
          cells: [text(one === state.file ? `▸ ${flowShown(one, state.flows)}` : `  ${flowShown(one, state.flows)}`, { grow: true })],
          select: { file: one },
        })),
      ],
    },
    main: recordMain(state, decision, noProject),
    inspector: {
      title: decision === undefined ? "Decision" : decision.target,
      holds: DECIDES,
      empty:
        state.sessionId === undefined
          ? "no session"
          : "nothing is waiting for a decision",
      lines:
        decision === undefined
          ? []
          : [
              kv("phrase", decision.phrase ?? "—"),
              kv("step", decision.step ?? "—"),
              kv("chose", decision.ref ?? "—"),
              ...(decision.expiresAt === undefined ? [] : [kv("expires", decision.expiresAt)]),
              heading("candidates"),
              ...decision.candidates.map((one, at) => ({
                key: `candidate-${at}`,
                cells: [
                  dim(String(at), { width: 2 }),
                  dim(one.by, { width: 8 }),
                  text(one.value, { grow: true }),
                  dim(one.score === undefined ? "" : String(one.score), { width: 5 }),
                ],
              })),
              heading("fingerprint"),
              ...decision.fingerprint.map((one) => kv(one.key.toLowerCase(), one.value)),
              heading("provenance"),
              ...decision.provenance.map((one) => kv(one.key.toLowerCase(), one.value)),
            ],
    },
    audit: {
      title: "Decisions",
      empty: "no decision has been settled yet · press a to accept one, x to reject it",
      lines: [
        ...state.decisions.map((one, at) => ({
          key: `decided-${at}`,
          cells: [
            pill(one.outcome, 11),
            text(one.target, { grow: true }),
            dim(one.by ?? "", { width: 12 }),
          ],
        })),
        ...(state.failure === undefined
          ? []
          : [
              {
                key: "advice",
                cells: [{ text: state.failure.fromFlows ?? state.failure.advice, grow: true, tone: "abort" as const }],
                // Whole (W5-1079): "…the application is ru…" at 80 columns.
                wrap: true as const,
              },
            ]),
      ],
    },
  };
}

/** Record's main pane: the flow a session writes or binds; a capture's panes share it (W5-607). */
function recordMain(state: RecordView, decision: RecordView["decision"], noProject: boolean): PaneModel["main"] {
  return {
    title: noProject
      ? "Record · needs a project"
      : state.sessionId === undefined
        ? "Record · no session open here"
        : state.capturing
          ? "Recording what you do"
          : state.ended === true && state.captured === undefined && state.failure === undefined
            ? "Binding finished"
            : // What failed, as the header says it (W5-1079): "Ready to record" stood over a bind that failed.
              (failedWhat(state) ?? "Ready to record"),
    /*
     * It said "press c to connect something to watch, then ^s to start
     * capturing" (W2U-91): c connects only in Do, ^s starts nothing on
     * Session, and a recording is started from Flows.
     */
    empty: noProject
      ? projectWay(NEEDS_PROJECT.record)
      : state.sessionId === undefined
        ? // What this Record follows (W5-701): the cockpit's own service; Yam.app's recording is the app's. The title says nothing records here, once (W5-993).
          "a recording begun in the Yam app shows and stops there · m goes back to connect and act, where R records a flow from what you do"
        : state.capturing
          ? `use ${state.page ?? "the page"} in the browser Yam opened; each click and each value you enter becomes a step here`
          : state.ended === true
            ? "the session has ended · m goes back to connect and act, where R records a flow from what you do"
            : "waiting for the first grounding",
    lines: [
      // Why it failed, wrapped whole (W5-1079): a pane's footer is one line, and cut it at 80 columns ("…did not an…").
      ...(state.failure === undefined ? [] : [{ key: "failure", inert: true as const, cells: [text(state.failure.message, { grow: true, tone: "fail" as const })], wrap: true as const }]),
      /*
       * The sentences a capture is writing (Draft 2.23), from the cockpit's
       * own service: a capture begun at a terminal or over its API (W5-701).
       */
      ...(state.sentences.length === 0
        ? []
        : [
            heading(state.captured === undefined ? "the flow so far" : "the flow"),
            ...state.sentences.map((sentence, at) => ({
              key: `sentence-${at}`,
              cells: [dim(String(at + 1), { width: 3 }), text(sentence, { grow: true })],
            })),
          ]),
      ...(state.captured === undefined
        ? []
        : [
            kv("wrote", state.captured.file),
            kv("story", state.captured.story),
            kv("bound", String(state.captured.bound)),
            ...(state.captured.unbound.length === 0
              ? []
              : [kv("not bound", state.captured.unbound.join(", "))]),
          ]),
      ...(decision === undefined
        ? []
        : [
            heading(`grounding ${decision.target}`),
            ...decision.snapshot.map((line, at) => ({
              key: `snap-${at}`,
              cells: [
                {
                  text: line,
                  grow: true,
                  ...(at === decision.chose ? { tone: "info" as const } : { dim: true }),
                },
              ],
            })),
          ]),
      ...state.steps.map((step, at) => ({
        key: `step-${at}`,
        cells: [
          { text: GLYPH[step.status.tone], tone: step.status.tone, width: 1 },
          text(step.text, { grow: true }),
        ],
      })),
    ],
  };
}

function heal(state: HealState, now: number): PaneModel {
  const proposal = state.proposal;
  return {
    tree: {
      title: "Runs with a failure",
      empty: "nothing to heal · press h to heal a run once one has failed",
      lines: state.candidates.map((one) => ({
        key: one.runId,
        cells: [
          text(one.selected ? `▸ ${one.runId}` : `  ${one.runId}`, { grow: true }),
          { text: `${one.failed} failed`, tone: "fail" as const, width: 10 },
          dim(ago(one.at, now)?.replace("run ", "") ?? "", { width: 10 }),
        ],
        select: { runId: one.runId },
      })),
    },
    main: {
      title: state.runId === undefined ? "Heal review" : `Heal ${state.runId}`,
      empty: "press h to heal the selected run",
      lines: state.proposals.map((one) => ({
        key: one.elementId,
        cells: [
          text(one.elementId, { grow: true }),
          dim(one.method, { width: 12 }),
          dim(one.confidence === undefined ? "" : String(one.confidence), { width: 6 }),
          ...(one.verified === undefined ? [] : [pill(one.verified, 14)]),
          {
            text: one.applied ? "applied" : "proposed",
            tone: one.applied ? ("pass" as const) : ("info" as const),
            width: 9,
          },
        ],
        select: { bindingId: one.elementId },
      })),
      ...(state.report === undefined
        ? {}
        : {
            footer: {
              text: state.report.message,
              tone: state.report.unrepaired > 0 ? ("abort" as const) : ("pass" as const),
            },
          }),
    },
    inspector: {
      title: proposal?.elementId ?? "Proposal",
      holds: { says: "The repair Yam proposes", are: false },
      empty: "no proposal yet · press h to heal the selected run",
      lines:
        proposal === undefined
          ? []
          : [
              kv("phrase", proposal.phrase ?? "—"),
              kv("method", proposal.method),
              kv(
                "confidence",
                proposal.confidence === undefined ? "—" : String(proposal.confidence),
              ),
              ...(proposal.verified === undefined
                ? []
                : [kv("verified", proposal.verified.label, proposal.verified.tone)]),
              heading("before"),
              ...proposal.before.map((one, at) => ({
                key: `before-${at}`,
                cells: [
                  { text: "-", tone: "fail" as const, width: 1 },
                  dim(one.by, { width: 8 }),
                  text(one.value, { grow: true }),
                ],
              })),
              heading("after"),
              ...proposal.after.map((one, at) => ({
                key: `after-${at}`,
                cells: [
                  { text: "+", tone: "pass" as const, width: 1 },
                  dim(one.by, { width: 8 }),
                  text(one.value, { grow: true }),
                ],
              })),
              heading("scores"),
              ...proposal.scores.map((one) => kv(one.key, String(one.value))),
            ],
    },
    audit: {
      title: "Proposals",
      empty: "no proposal yet · press h to heal the selected run",
      lines: state.proposals.map((one) => ({
        key: `tail-${one.elementId}`,
        cells: [
          dim(one.method, { width: 12 }),
          { text: one.elementId, grow: true, tone: one.applied ? ("pass" as const) : ("info" as const) },
          dim(one.applied ? "applied" : "waiting", { width: 9 }),
        ],
      })),
    },
  };
}

function agents(state: AgentsState): PaneModel {
  const chosen = state.tools.find((one) => one.selected);
  // Every tool's row folds alike (W5-323): the widest name and its mark.
  const widestTool = Math.max(0, ...state.tools.map((one) => columnsOf(one.name) + 2));
  return {
    tree: {
      // Who is connected is on Access now (D3; CA-U02); this is what they may call.
      title: `Tools · ${state.tools.length}`,
      empty: "no story is offered to agents yet · run yam tool serve --expose to choose them",
      lines: [
        ...state.tools.map((one) => ({
        key: one.name,
        /*
         * A name whole (W5-1265): beside "safe to repeat" in a 29-column pane at
         * 120x40 it was "checkout…", and a name is what a tool is picked by.
         * Where the two do not fit on a row, what running it again does goes
         * under the name.
         */
        fold: true,
        foldBelow: widestTool,
        foldIndent: 3,
        cells: [
          text(one.selected ? `▸ ${one.name}` : `  ${one.name}`, { grow: true }),
          /* In words a person reads (W5-1224): "idempotent" and "side effects" were a programmer's. */
          {
            text: one.idempotent ? "safe to repeat" : "changes things",
            tone: one.idempotent ? ("pass" as const) : ("abort" as const),
            width: 15,
          },
        ],
          select: { selected: one.name },
        })),
      ],
    },
    main: {
      // What agents called, not a tool server's word (W5-1265).
      title: "Calls",
      empty: "no agent has called a tool yet · run yam tool serve to offer them",
      lines: state.invocations.map((one, at) => ({
        key: `invocation-${at}`,
        cells: [
          dim(one.at, { width: 22 }),
          text(one.tool, { width: 24 }),
          dim(one.invoker, { grow: true }),
          dim(one.runId ?? "", { width: 14 }),
          pill(one.status),
        ],
        ...(one.runId === undefined ? {} : { select: { runId: one.runId } }),
      })),
    },
    inspector: {
      title: chosen?.name ?? "Tool",
      ...holding(chosen === undefined ? chosenHolds("tool") : undefined),
      empty: "no tool selected · press ↑↓ to choose one",
      lines:
        chosen === undefined
          ? []
          : [
              kv("story", chosen.story),
              kv("run again", chosen.idempotent ? "safe to repeat" : "changes things each time", chosen.idempotent ? "pass" : "abort"),
              heading("inputs"),
              ...(chosen.inputs.length === 0
                ? [{ key: "no-inputs", cells: [dim("none")] }]
                : chosen.inputs.map((one) => kv(one, "declared"))),
            ],
    },
    audit: {
      title: "Refused",
      empty: "every story offered to agents is safe to repeat",
      lines: state.refused.map((one, at) => ({
        key: `refused-${at}`,
        cells: [
          { text: one.story, tone: "abort" as const, width: 30 },
          dim(one.reason, { grow: true }),
        ],
      })),
      // MCP names how agents reach them, not a label on its own (W5-1224).
      footer: dim("yam tool serve offers them to agents, over MCP"),
    },
  };
}

function api(state: ApiState): PaneModel {
  const request = state.request;
  const response = state.response;
  return {
    tree: {
      title: `Requests · ${state.requests.length}`,
      empty: "no request in api/ · add a file to api/ to name one",
      lines: state.requests.map((one) => ({
        key: one.name,
        cells: [
          dim(one.method, { width: 7 }),
          text(one.selected ? `▸ ${one.name}` : `  ${one.name}`, { grow: true }),
        ],
        select: { selected: one.name },
      })),
    },
    main: {
      title: request === undefined ? "API" : `${request.method} ${request.name}`,
      empty: "no request selected · press ↑↓ to choose one",
      lines:
        request === undefined
          ? []
          : [
              kv("url", request.url),
              heading("headers"),
              ...request.headers.map((one) => kv(one.key, one.value)),
              ...(request.body === undefined
                ? []
                : [
                    heading("body"),
                    ...request.body.split("\n").map((line, at) => ({
                      key: `body-${at}`,
                      cells: [text(line, { grow: true })],
                    })),
                  ]),
            ],
    },
    inspector: {
      title: response === undefined ? "Response" : `${response.status}`,
      // "“200” is hidden" said no more than "“Response”" did (W5-900).
      holds: { says: "The answer to your request", are: false },
      empty: "press Enter to send it",
      lines:
        response === undefined
          ? []
          : [
              kv("status", response.statusPill.label, response.statusPill.tone),
              kv(
                "time",
                response.durationMs === undefined ? "—" : `${response.durationMs} ms`,
              ),
              kv("size", `${response.bytes ?? 0} B`),
              heading("headers"),
              ...response.headers.map((one) => kv(one.key, one.value)),
              heading("paths"),
              ...response.paths.map((one) => ({
                key: `path-${one}`,
                cells: [text(one, { grow: true })],
              })),
            ],
    },
    audit: {
      title: "Body",
      empty: "nothing sent from this screen yet · press Enter to send the request",
      lines:
        response === undefined
          ? []
          : response.body.split("\n").map((line, at) => ({
              key: `line-${at}`,
              cells: [text(line, { grow: true })],
            })),
    },
  };
}

function data(state: DataState): PaneModel {
  const chosen = state.rows.find((one) => one.selected);
  return {
    tree: {
      title: `Keys · ${state.rows.length}`,
      // What a person can do here (W5-296): it said "press ^s to save", and Save cannot run on Data (W5-194), so ^s only said why not.
      empty: "data.yaml is empty · add a value to the file itself, in your editor: nothing is edited here",
      lines: state.rows.map((one) => ({
        key: one.path,
        cells: [text(one.selected ? `▸ ${one.path}` : `  ${one.path}`, { grow: true })],
        select: { selected: one.path },
      })),
    },
    main: {
      title: "data.yaml",
      empty: "no run data · run a flow and what it read lands here",
      lines: state.rows.map((one) => ({
        key: `row-${one.path}`,
        cells: [
          text(one.path, { width: 24 }),
          /*
           * A secret's *name*, never its value (REQ-NFR-6). The service redacts
           * on read and this shows the variable it is read from, which is the
           * only thing about a secret that is safe to draw.
           */
          one.secret
            ? dim(one.reads === undefined ? one.value : `reads \${${one.reads}}`, { grow: true })
            : text(one.value, { grow: true }),
          pill(one.kind, 15),
        ],
        select: { selected: one.path },
      })),
      /*
       * In words, as Data's subtitle says it (W5-214): "1 secret", "3 secrets,
       * 1 unset". None unset is not said, and no secret is no line at all.
       */
      ...(state.secrets === 0
        ? {}
        : { footer: dim(state.unset === 0 ? plural(state.secrets, "secret") : `${plural(state.secrets, "secret")}, ${state.unset} unset`) }),
    },
    inspector: {
      title: chosen?.path ?? "Value",
      ...holding(chosen === undefined ? chosenHolds("key") : undefined),
      empty: "no key selected · press ↑↓ to choose one",
      lines:
        chosen === undefined
          ? []
          : [
              kv("kind", chosen.kind.label, chosen.kind.tone),
              ...(chosen.secret
                ? [
                    kv("reads", chosen.reads === undefined ? "—" : `\${${chosen.reads}}`),
                    {
                      key: "never",
                      cells: [
                        dim(
                          "The value is never shown, never saved, and never reaches a prompt, " +
                            "the audit, a result, a trace or a screenshot.",
                          { grow: true },
                        ),
                      ],
                    },
                  ]
                : [kv("value", chosen.value)]),
            ],
    },
    audit: {
      title: "Secrets",
      empty: "this project declares no secret · add one to data.yaml to use it",
      lines: state.rows
        .filter((one) => one.secret)
        .map((one) => ({
          key: `secret-${one.path}`,
          cells: [
            pill(one.kind, 15),
            text(one.path, { width: 24 }),
            dim(one.reads === undefined ? "" : `\${${one.reads}}`, { grow: true }),
          ],
        })),
    },
  };
}

/**
 * Surfaces: what can be connected, what is open, and the selected control (T15).
 *
 * The cockpit's rendering of the same model the app draws — discovery and the
 * sessions with nothing chosen; the semantic tree, the selected control and the
 * action's form once a session is. The action and its fields come from the
 * catalogue through the model, so the two renderers cannot disagree about what
 * an action needs.
 */
/**
 * Session, by mode (REQ-ADE-14, Draft 2.27).
 *
 * One screen with three subjects. `do` and `record` draw what those screens
 * drew — the merge is of destinations, not of rows — and `say` is the sentences
 * said beside the flow they are writing.
 */
function session(state: SessionState): PaneModel {
  if (state.mode === "record") return record(state.record);
  /* A capture the service has open is said in Do (W5-550): the cockpit drew "Nothing connected yet" under one. */
  if (state.mode === "do") return surfaces(state.surface, state.recording, state.record.capturing ? capturingSaid(state.record) : undefined);

  const say = state.say;
  return {
    tree: {
      title: "Session",
      empty: "nothing connected · press c to connect something",
      lines: state.surface.sessions.map((one) => ({
        key: one.sessionId,
        cells: [text(one.name, { grow: true }), pill(one.pill)],
        select: { selected: one.sessionId },
      })),
    },
    main: {
      /* Say writes the lines of a flow, into a project (W2U-91). */
      title: state.project ? "Say · one sentence at a time" : "Say · needs a project",
      empty: state.project ? "nothing said yet · press i to type a sentence" : projectWay(NEEDS_PROJECT.say),
      lines: say.sentences.map((one, at) => ({
        key: `${at}:${one.text}`,
        cells: [
          pill(one.outcome, 3),
          text(one.text, { grow: true }),
          ...(one.target === undefined ? [] : [dim(one.target, { width: 24 })]),
        ],
      })),
      ...(say.unbound === undefined
        ? {}
        : {
            footer: {
              text: `nothing is bound to "${say.unbound.phrase}" — ${say.unbound.reason}`,
              tone: "abort" as const,
            },
          }),
    },
    inspector: {
      title: "Will be written",
      empty: "nothing yet · press c to connect something",
      lines: [
        kv("flow", say.file ?? "not yet named"),
        kv("lines", String(say.flow.length)),
        kv("bindings", `${say.bindings}${say.unverified > 0 ? `, ${say.unverified} unverified` : ""}`),
        kv("on disk", say.written ? "written" : "nothing yet · press c to connect something", say.written ? "pass" : "neutral"),
      ],
    },
    audit: {
      title: "The flow so far",
      empty: "no lines yet · press i to say what to do",
      lines: say.flow.map((line, at) => ({
        key: `line:${at}`,
        cells: [dim(String(at + 1).padStart(3), { width: 3 }), text(line, { grow: true })],
      })),
    },
  };
}

function surfaces(state: SurfaceView, recording?: number, capture?: string): PaneModel {
  const session = state.session;
  const offer = state.offers.find((one) => one.chosen);
  return {
    tree: {
      title: session === undefined ? "Can connect to" : "What is on it",
      empty:
        session === undefined
          ? // The model's sentence, which says whether nothing is installed or
            // nothing could be asked. The cockpit said the first in both cases,
            // exactly as the desktop did (SF-17).
            state.discoveryEmpty
          : state.httpSurface
            ? "an API has no controls to show · send it a request"
            : // s, which takes it (W3A-60): "S" was bound to nothing.
              "press s to take a fresh snapshot",
      lines:
        session === undefined
          ? // The four kinds, ready or not, in words (CA-X03), as the app draws them.
            CONNECT_KINDS.map((one) => {
              const ready = state.groups.some((group) => group.adapters.some((each) => each.available && one.adapters.includes(each.adapter)));
              /* Unknown is not "not here": with no answer from the broker, nothing is claimed either way. */
              const known = state.discovery === "ready";
              /*
               * The kind's name whole, wrapped beside its state (W3A-87): it was
               * 24 columns and the state 10 in a pane of 34 at the most, so
               * "An app on this computer" was "An app on this…" at every size,
               * and the sentence after them was never drawn at all.
               */
              return {
                key: `kind-${one.id}`,
                cells: [text(one.label, { grow: true }), pill({ tone: ready ? "pass" : "neutral", label: ready ? "ready" : known ? "not here" : "unknown" }, 10)],
                wrap: true,
              };
            })
          : state.tree.map((line) => ({
              key: `node-${line.ref}`,
              cells: [
                text(
                  `${"  ".repeat(Math.min(line.depth, 8))}${line.role}${line.name === undefined ? "" : ` "${line.name}"`}`,
                  { grow: true, ...(line.selected ? { tone: "info" as const } : {}) },
                ),
                dim(line.ref, { width: 6 }),
              ],
              select: { ref: line.ref },
            })),
    },
    main: {
      /* Recording, where the app draws it: beside what is being recorded (owner's UAT, 2026-10-18). */
      title: session === undefined ? (capture === undefined ? "Sessions" : "● Recording what you do") : recording === undefined ? session.name : `● Recording · ${session.name}`,
      /*
       * What this list is, not what the status bar already said (`EX-05`). In
       * as few words as one line of the pane at 80 columns holds (W5-832):
       * "… press c to connect something" left "something" alone on a line.
       */
      empty: "no session open · press c to connect",
      lines: [
        /*
         * The state as wide as its widest word, and "in use by" only where a
         * session is in use (W5-332): under a stop a session says "agents
         * stopped", and a 10-column pill beside 22 blank columns drew
         * "Screen · T… agents st…" in a pane with room for both whole.
         */
        ...state.sessions.map((one) => ({
          key: `session-${one.sessionId}`,
          cells: [
            text(one.selected ? `▸ ${one.name}` : `  ${one.name}`, { grow: true }),
            pill(one.pill, Math.max(10, ...state.sessions.map((each) => columnsOf(each.pill.label)))),
            ...(state.sessions.some((each) => each.controller !== undefined)
              ? [dim(one.controller === undefined ? "" : `in use by ${one.heldByYou ? "you" : (one.controllerSaid ?? one.controller)}`, { width: 22 })]
              : []),
          ],
          select: { selected: one.sessionId, ref: undefined },
        })),
        /*
         * What is wrong with the session, as the sentence and the command that
         * fixes it (EX-05; W2U-56). It was a footer of the broker's own words —
         * "Target is held by … (operation op_…). Wait or request handoff." — and
         * a terminal has no Details to keep them: the command prints them. A
         * sentence, not a footer: a footer is one row, and it cut the command
         * off. After the sessions, so their rows keep their places; Enter does
         * nothing on it.
         */
        ...(capture === undefined
          ? []
          : [{ key: "capture", cells: [text(`${capture} S stops it and writes the flow.`, { grow: true, tone: "info" as const })], wrap: true }]),
        ...(recording === undefined
          ? []
          : [
              {
                key: "recording",
                cells: [text("Recording: each action you take (a) is a step. S stops and writes the flow into flows/.", { grow: true, tone: "info" as const })],
                wrap: true,
              },
            ]),
        ...(state.problem === undefined
          ? []
          : [{ key: "problem", cells: [text(state.problem.line, { grow: true, tone: "abort" as const })], wrap: true }]),
      ],
    },
    inspector: {
      title: state.element === undefined ? "Selected" : (state.element.name ?? state.element.ref),
      /*
       * Named by what it holds where it is hidden (W5-881; W5-830's rule): at
       * 80x24 the line read "“Selected” is hidden at this width" with nothing
       * selected, and a control's own name there reads as if the control were.
       */
      holds: { says: state.element !== undefined ? "The control you chose" : session === undefined ? "The control you choose in a session" : "What this session is and how it connects", are: false },
      empty: session === undefined ? "no session" : "click a control in the tree",
      lines:
        state.element === undefined
          ? session === undefined
            ? []
            : [kv("what", session.name), kv("connected using", adapterWords(session.adapter))]
          : [
              kv("what", state.element.summary),
              kv("reference", state.element.ref),
              ...(state.element.value === undefined ? [] : [kv("value", state.element.value)]),
              heading("action"),
              kv("does", offer?.label ?? "—"),
              ...(offer?.fields ?? []).map((field) => kv(field.label.toLowerCase(), field.required ? "required" : "optional")),
            ],
    },
    audit: {
      title: "Ways to connect",
      /*
       * What is known, as Can connect to above it says it (W3A-60): with the
       * broker not asked, each kind there is "unknown", and this said "none
       * reported", which is the broker's answer when it has none. And the key
       * that checks again, r: s refreshes an open session's tree.
       */
      empty: state.discovery === "ready" ? "none reported · press r to check again" : "unknown · Yam could not ask · press r to check again",
      lines: state.groups.flatMap((group) =>
        group.adapters.map((one) => ({
          key: `cap-${one.adapter}`,
          cells: [text(adapterWords(one.adapter), { grow: true }), pill(one.pill, 18)],
        })),
      ),
    },
  };
}

function importing(state: ImportState): PaneModel {
  const result = state.result;
  return {
    tree: {
      title: "Import",
      empty: "nothing chosen · press ↑↓ to choose a control",
      lines: [
        kv("from", state.source ?? "choose a folder"),
        kv("into", state.root ?? "—"),
      ],
    },
    main: {
      title: "Import prototype database",
      empty:
        state.source === undefined
          ? "choose the prototype's electron-db directory"
          : "nothing has been written",
      lines:
        result === undefined
          ? []
          : result.rows.map((row, at) => ({
              key: `row-${at}`,
              cells: [
                text(row.from, { width: 22 }),
                text(row.becomes, { grow: true }),
                dim(String(row.count), { width: 5 }),
                pill(row.state, 14),
              ],
            })),
      footer: dim("writes only into the project the service was opened on"),
    },
    inspector: {
      title: "Where it may write",
      empty: "—",
      lines: [
        kv("reads", state.source ?? "—"),
        kv("writes", state.root ?? "—"),
        kv("refuses", "anything outside it"),
        heading("the same thing from a terminal"),
        {
          key: "cli",
          cells: [text(`yam migrate ${state.root ?? "<dest>"} --from-prototype <src>`, { grow: true })],
        },
      ],
    },
    audit: {
      title: "migration-review.md",
      empty: "nothing imported yet · run yam import prototype <file> to bring one in",
      lines: (result?.notes ?? []).map((note, at) => ({
        key: `note-${at}`,
        cells: [
          dim(note.where, { width: 24 }),
          {
            text: note.text,
            grow: true,
            ...(note.needsDecision ? { tone: "abort" as const } : {}),
          },
        ],
      })),
    },
  };
}

/*
 * Access (PA-10, computer-control design §16.3; CA-U02, CA-U05): the sections
 * and who is connected, the selected section's rows — requests first, they
 * are what waits — the selection, and recent decisions. A view that is not a
 * person's says so where the decisions would be.
 */

/** "press R" with a space no row breaks at: a pane's edge left "press" on one row and "R." alone under it (W5-202). */
const PRESS_R = "press\u00a0R";

/** A screen whose load failed: the catalogue's line, wrapped, where the screen's rows would be. */
function didNotLoad(state: ScreenStateBase): PaneModel {
  const unknown = (title: string): PaneContent => ({ title, lines: [], empty: "—" });
  return {
    tree: unknown("—"),
    main: {
      title: state.title,
      lines: [{ key: "did-not-load", cells: [text(failureLine({ message: state.error!, source: "load" }), { grow: true, tone: "fail" as const })], wrap: true }],
      empty: "—",
    },
    inspector: unknown("—"),
    audit: unknown("—"),
  };
}

/**
 * The request chosen on Access: by its id and, for one on another copy of
 * Yam, that copy (`broker`, a screen parameter) — as the app chooses it
 * (W3A-53, W3A-84). Two copies may give one id, and by the id alone the
 * first listed was shown and answered whichever was chosen.
 */
export function chosenRequest(state: AccessState, params: ScreenParams): AccessState["requests"][number] | undefined {
  return state.requests.find((one) => one.id === state.selected && one.broker === params.broker) ?? state.requests.find((one) => one.id === state.selected) ?? state.requests[0];
}

function access(heard: AccessState, params: ScreenParams): PaneModel {
  // Two agents of one name, each called by the order it connected in, in every pane (W5-906).
  const state = toldApart(heard);
  /*
   * Access that did not load (W2-26) is not Access with nothing in it: a
   * broker or a service that did not answer says nothing about who is
   * connected or what waits, so no pane draws its zero state. The main pane
   * says the model's sentence — wrapped to the narrowest it gets, 36 columns
   * inside a 60-column terminal — and the others claim nothing.
   */
  if (state.error !== undefined) {
    const unknown = (title: string): PaneContent => ({ title, lines: [], empty: "—" });
    return {
      tree: unknown("Access"),
      main: {
        title: `Access · ${state.subtitle}`,
        lines: [{ key: "unreached", cells: [text(state.error, { grow: true, tone: "fail" as const })], wrap: true as const }],
        empty: "—",
      },
      inspector: unknown("You"),
      audit: unknown("Recent"),
    };
  }
  const request = chosenRequest(state, params);
  const now = Date.now();
  // Each character a person could not see drawn as its mark where it is (W2U-35).
  const ask = (one: SaidAsk): string => (one.scope === "" ? one.verb : `${one.verb} ${visibleScope(one.scope)}`);
  /*
   * What was asked, on a line of Recent about an ask (W5-946): screens' words
   * end at the verb, "asked to", when the record of the ask carries nothing of
   * it (an older broker's record, or one cut to fit), and the line read "Claude
   * Code #2  asked to  waiting". The request listed by the same id says it.
   */
  const summaryOf = (one: AccessState["recent"][number]): string => {
    if (one.request === undefined || one.summary.trim() !== "asked to") return one.summary;
    const asked = state.requests.find((each) => each.id === one.request);
    return asked === undefined || asked.said.length === 0 ? "asked for more access" : `asked to ${asked.said.map(ask).join("; ")}`;
  };
  // What the person allowed once and is not sent yet (W5-740), and what agents may do besides.
  const acts = allowedActs(state, now);
  const actGrants = new Set(acts.flatMap((one) => one.grants));
  const lasting = state.grants.filter((one) => !actGrants.has(one.id));
  /*
   * An unpaired agent's note, once per agent (W5-1048): under its first
   * permission, not under each. At 120x40 claude-code's two rows each said
   * "not paired — this is the name it gives itself".
   */
  const unpairedSaidAt = new Set(
    lasting.filter((one, at) => one.unpaired !== undefined && lasting.findIndex((other) => other.name === one.name && other.unpaired === one.unpaired) === at).map((one) => one.id),
  );
  /*
   * Panel 2 is Waiting while something waits, and while it says what became
   * of an act that waited (W5-831): just after r it was renamed "What agents
   * may do · 0" under the person, over "The act you allowed did not run…".
   */
  const waiting = state.requests.length > 0 || acts.length > 0 || notRunSentence(state, now) !== undefined;
  const risk = (level: string): string => (level === "high" ? "high risk" : level === "medium" ? "some risk" : "low risk");
  const views = [
    ...(state.views.app ? ["Yam's window"] : []),
    ...(state.views.cockpit > 0 ? [state.views.cockpit === 1 ? "a terminal" : `${state.views.cockpit} terminals`] : []),
    ...(state.views.watch > 0 ? [state.views.watch === 1 ? "yam access watch" : `${state.views.watch} watching`] : []),
  ];
  const osWords: Record<string, string> = { granted: "allowed", denied: "not allowed", unknown: "not known", "not-applicable": "not needed here", "prompt-pending": "waiting for you" };
  /* This computer's permissions: their names' column, and what to do about one that is not ready (W3A-87, W3A-88). */
  const osWidth = Math.max(13, ...state.os.map((one) => columnsOf(one.permission)));
  const toDo = (row: AccessState["os"][number]): string | undefined => (row.state === "granted" || row.state === "not-applicable" || row.fix === undefined || row.fix === "" ? undefined : row.fix);
  /* How long each permission lasts, or what holds it, in a column as wide as the widest of them (W3B-96): at 18, "until it disconne…". */
  const lasts = (one: AccessState["grants"][number]): string =>
    // Held until its configuration is confirmed (D10) and none can be named just now (the agents unread): not "its configuration", which a permission it uses without asking says (found re-checking W3B-51).
    one.suspended ? "paused" : one.confirm !== undefined ? "C confirms it" : one.origin === "launch" && one.effect === "ask" ? "once you confirm it" : one.takeBack !== undefined ? "its configuration" : one.untilAt !== undefined ? (untilWords(one.untilAt, now) ?? "for a while") : one.lifetime;
  const lastsWidth = Math.max(0, ...state.grants.map((one) => columnsOf(lasts(one))));
  /*
   * The names' columns (W5-290): who asks or was given a permission; the
   * switches' and the known programs' names, one column under both headings;
   * and who did what in Recent. A note under a row starts in the column of
   * the row's own words, after the name's column (W5-350): a column narrower,
   * as it was at 14, it sat a column left of them.
   */
  const askers = nameColumn([...state.requests.map((one) => one.name), ...state.grants.map((one) => shortWho(one.name))]);
  const controlled = nameColumn([...state.switches.map((one) => one.name), ...state.known.map((one) => one.who)]);
  /*
   * Recent's lines as drawn, newest first (W5-240), in screens' words: a
   * decision the person made is said as theirs there (W5-917), "You refused
   * cursor's request to move and click your pointer in gedit", and an
   * answered request is that one line (W5-992).
   *
   * The agent a line is about, when nobody paired it (W2U-33), is said once
   * (W5-835), on the newest line that has its name in the names' column:
   * "cursor  asked to …; it is not paired — this is the name it gives
   * itself". Where no line has its name there, the newest line about it says
   * it as screens gives it there: "…; cursor is not paired — …".
   */
  type Drawn = { at: string; who: string; said: string; outcome: string; unpaired?: string; about?: string };
  const recentDrawn: Drawn[] = [...state.recent].reverse().map((one) => ({
    at: one.at,
    who: one.agent,
    said: summaryOf(one),
    outcome: one.outcome,
    ...(one.unpaired === undefined ? {} : { unpaired: one.unpaired, about: one.about ?? one.agent }),
  }));
  for (const about of new Set(recentDrawn.flatMap((one) => (one.about === undefined ? [] : [one.about])))) {
    const own = recentDrawn.find((one) => one.about === about && one.who === about);
    const line = own ?? recentDrawn.find((one) => one.about === about)!;
    line.said = `${line.said}; ${own !== undefined && /^not paired\b/.test(line.unpaired!) ? `it is ${line.unpaired!}` : line.unpaired!}`;
  }
  const actors = nameColumn(recentDrawn.map((one) => one.who));
  const outcomes = Math.min(30, Math.max(0, ...recentDrawn.map((one) => columnsOf(one.outcome))));
  /* Agents' status as wide as the widest of them, and under a name that does not fit beside it (W5-290). */
  const statusWidth = Math.max(4, ...state.agents.map((one) => columnsOf(one.pill.label)));
  /* Under every name where one does not fit, so the states stay in one column (W5-323). */
  const nameOf = (one: AccessState["agents"][number]): string => (one.folder === undefined ? one.name : `${one.name} in ${one.folder}`);
  /*
   * Two agents of one name are told apart before this (W5-906, toldApart): by
   * the order they connected in, "Claude Code #1", the same here as in the
   * chip, panel 2, pane 3 and Recent. Here it was "Claude Code, since 23:07"
   * where that fitted (W5-839), "Claude Code 23:07" or "#1" in the list's
   * order where it did not (W5-902).
   */
  const agentName = nameOf;
  /*
   * An agent's gone connections, one line for it with how many times it
   * connected, as the app draws them (W5-1116): claude-code's reconnections on
   * the GNOME guest were nine rows of one name, under "10 agents not connected
   * now" for two. Under the agents connected now, as the app lists them; the
   * count on a note under its name, which the Agents pane has no columns for
   * beside it: "claude-code co…ected 9 times" folded every row of the list.
   */
  const goneAgents = foldGone(state.agents.filter((one) => !one.connected));
  const drawnAgents = [...state.agents.filter((one) => one.connected).map((one) => ({ one, times: "" })), ...goneAgents.map((one) => ({ one, times: goneTimes(one).trim() }))];
  const widestAgent = Math.max(0, ...drawnAgents.map((each) => columnsOf(agentName(each.one))));
  /* In a person's words, as the app says them (CA-X04): names, asks as sentences, times relative to now. */
  return {
    tree: {
      /*
       * A list of agents that could not be read is no count and no "No agent is
       * connected" (W3A-92, W3A-56): the model's sentence says so, as the app's
       * Agents section does. The cockpit drew "Agents · 0 connected" over "No
       * agent is connected", which nobody checked.
       */
      title: state.stop.global ? "Agents · stopped" : state.agentsNote !== undefined ? "Agents · not checked" : `Agents · ${state.agents.filter((one) => one.connected).length} connected`,
      empty: state.agentsNote ?? "No agent is connected. Choose Connect an agent in Yam to set one up, or run yam access agents.",
      /*
       * After a stop, the agents still connected, then how many are not
       * connected now and who, as the app says it (W5-919): every agent the
       * broker listed read "stopped", though three of four had left.
       */
      lines: ((): PaneModel["tree"]["lines"] => {
        const row = (each: (typeof drawnAgents)[number], said: AccessState["agents"][number]["pill"]): PaneModel["tree"]["lines"] => [
          {
            key: `agent:${each.one.id}`,
            fold: true,
            foldBelow: widestAgent,
            cells: [text(agentName(each.one), { grow: true, cut: "middle" }), pill(said, statusWidth)],
          },
          ...(each.times === "" ? [] : [{ key: `agent-times:${each.one.id}`, cells: [{ text: "", width: 2 }, dim(each.times, { grow: true })], wrap: true as const, ...NOTE }]),
        ];
        const connected = drawnAgents.slice(0, drawnAgents.length - goneAgents.length);
        const gone = drawnAgents.slice(connected.length);
        if (!state.stop.global || gone.length === 0) return drawnAgents.flatMap((each) => row(each, each.one.pill));
        return [
          ...connected.flatMap((each) => row(each, each.one.pill)),
          { key: "agents-gone", inert: true as const, cells: [dim(`${String(gone.length)} ${gone.length === 1 ? "agent" : "agents"} not connected now`, { grow: true })] },
          ...gone.flatMap((each) => row(each, { tone: "neutral", label: "gone" })),
        ];
      })(),
    },
    main: {
      // An act allowed once, not sent yet, is waiting too (W5-740): its own rows at the top, and not again among what agents may do.
      /*
       * One number, what it counts said by the rows under it (W5-1187): with a
       * request and an act not sent yet, "Waiting for you · 1 · 1 not sent
       * yet" said two bare numbers. With both, it counts them together; with
       * one kind, screens' note says it as the app does.
       */
      title: waiting
        ? `Waiting for you · ${state.requests.length > 0 && acts.length > 0 ? String(state.requests.length + acts.length) : waitingNote(state, now)}`
        : `What agents may do · ${lasting.length}`,
      empty: NO_GRANTS,
      /*
       * Its zero state under its notices, and over what else it holds (W5-261;
       * TV-01): a notice is a line, so a pane of a person's pause, a key that
       * may be held or the sessions shared never said that no agent may do
       * anything, which the app says under its notices. While a stop is in
       * force panel 2 says one thing, the stop (W5-84).
       */
      lines: underNotices(state.requests.length === 0 && state.grants.length === 0 && !state.stop.global, [
        /*
         * Every agent stopped (design §8; W5-84): what stopped them and how to
         * resume, in the words the watch and the app use, where a person's
         * pause was said under the header's "Agents stopped".
         */
        ...(state.stop.global
          ? [{ key: "stopped", inert: true as const, cells: [text(stoppedSentence(state.stop, { resume: PRESS_R, brief: true, platform: process.platform }), { grow: true, tone: "abort" as const })], wrap: true as const }]
          : []),
        /*
         * GNOME's own shortcut on the stop keys (W5-1071; W5-1061): the app's
         * chord report names it and the command that frees the keys. Said
         * whole, with what still stops, and the command on a line of its own
         * for a person to copy; nothing here changes a GNOME setting.
         */
        ...(stopKeysWords(state.stop.chord).command === undefined
          ? []
          : [
              {
                key: "keys-held",
                inert: true as const,
                cells: [text(`${stopKeysWords(state.stop.chord).held ?? ""}, so those keys may not stop agents; ^x here or Stop on the chip stops agents. To keep the keys for Yam, run:`, { grow: true, tone: "abort" as const })],
                wrap: true as const,
              },
              { key: "keys-held-command", inert: true as const, cells: [text(stopKeysWords(state.stop.chord).command ?? "", { grow: true, tone: "info" as const })], wrap: true as const },
            ]),
        // What a screen helper may have left down, because nothing could let go of it (design §8; CA-K05): first, in the fail tone, a notice the cursor passes over (W3B-106).
        ...(state.stillHeld ?? []).flatMap((held) =>
          [{ key: `held-${held.session}`, inert: true as const, cells: [text(held.words, { grow: true, tone: "fail" as const })], wrap: true as const }],
        ),
        /*
         * A person's hand wins (CC-16; CA-D04): agents wait while someone uses
         * this computer, said as the chip says it; and a screen where that
         * cannot be told apart is "not detectable here", with why.
         */
        // An act the person has just allowed waits out their hand (W5-419; W5-520): said in place of the pause, by the agent; an Allow once on its row (W5-740).
        ...(allowedWaitsNotice(state, now) !== undefined
          ? [{ key: "allowed-waits", inert: true as const, cells: [text(allowedWaitsNotice(state, now) ?? "", { grow: true, tone: "abort" as const })], wrap: true as const }]
          : /* An act the person allowed that did not run (W5-524): the broker's words, once, where Allowed was. */
            notRunSentence(state) !== undefined
            ? [{ key: "not-run", inert: true as const, cells: [text(notRunSentence(state) ?? "", { grow: true, tone: "abort" as const })], wrap: true as const }]
            : /*
               * A pause itself is the chip's to say (W5-424): a row for it at
               * the top of Waiting came and went as the person's hand moved,
               * and the rows under it moved under their pointer.
               */
              []),
        /*
         * An act the person allowed once that is about to be sent (W5-740): the
         * first rows of Waiting, what it will do and why it waits, and r on it
         * takes it back. It was among what agents may do, under the notice.
         */
        ...acts.flatMap((one) => [
          {
            key: `act:${one.key}`,
            fold: true,
            // "once" ends its own words (W5-800): a column apart, it folded onto a line of its own under them at 80 and 120 columns.
            cells: [named(one.name, askers), text(`${one.what.slice(one.name.length).trim()} once`, { grow: true })],
            select: { selected: one.grants[0]! },
          },
          { ...kv("", one.why, "abort", askers), key: `act-why:${one.key}`, wrap: true as const, ...NOTE },
        ]),
        ...(state.presence ?? [])
          .filter((one) => !one.detectable)
          .flatMap((one) =>
            [{ key: `person-${one.session}`, inert: true as const, cells: [text(one.words, { grow: true, tone: "abort" as const })], wrap: true as const }],
          ),
        // A copy of Yam this view could not read, said where its requests would be (W2U-09), never passed over.
        ...(state.unreached === undefined
          ? []
          : [{ key: "unreached", cells: [text(state.unreached.sentence, { grow: true, tone: "abort" as const })], wrap: true as const }]),
        /*
         * A row for each copy's request, though two give one id (W3A-84): keyed
         * by its copy and its id, chosen by both, and one on another copy of
         * Yam says so under it, as the app's row does — what tells two rows of
         * one id apart.
         */
        ...state.requests.flatMap((one) => [
          {
            key: `request:${requestKey(one)}`,
            // Whole, never cut (W5-291): what it asks wrapped, and its risk under it where both do not fit — "move and cli…" was cut at 80 columns.
            fold: true,
            /*
             * Who asks for what (W5-947): "Claude Code #2  type and press keys
             * in TextEdit" said no word that it asks, under "Claude Code #1
             * will move and click…". As the desktop's request row says it.
             */
            cells: [named(one.name, askers), text(one.said.length === 0 ? "" : `asks to ${one.said.map(ask).join("; ")}`, { grow: true }), pill({ tone: one.risk === "high" ? "fail" : one.risk === "medium" ? "abort" : "neutral", label: risk(one.risk) }, 11)],
            select: { selected: one.id, ...(one.broker === undefined ? {} : { broker: one.broker }) },
          },
          ...(one.elsewhere === true ? [{ ...kv("", "on another copy of Yam", undefined, askers), key: `request-elsewhere:${requestKey(one)}`, select: { selected: one.id, ...(one.broker === undefined ? {} : { broker: one.broker }) } }] : []),
          /*
           * What a batch would do, under its row (W5-65): one agent's two
           * batches on one terminal ask the same — "move and click your pointer
           * in xterm; type and press keys in xterm" — and differ in what they
           * would type or click, which is what a person answers and what the
           * answer box and the inspector say. Not the time asked, which reads
           * "just now" for both of two asked moments apart.
           */
          ...(one.would === undefined || one.would.length === 0
            ? []
            : [{ ...kv("", `it would ${one.would.map(visibleScope).join("; ")}`, undefined, askers), key: `request-would:${requestKey(one)}`, wrap: true as const, yields: true as const, ...NOTE }]),
          // What Yam does itself, its own sentence after what the agent would do (W5-1133): never "it would Yam puts …".
          ...(one.yamDoes ?? []).map((line, at) => ({ ...kv("", visibleScope(line), undefined, askers), key: `request-yam-${String(at)}:${requestKey(one)}`, wrap: true as const, yields: true as const, ...NOTE })),
          /*
           * Why a click asks to type as well (W5-428), short, where the request
           * pane that says it has no room (W5-712): at 111x33 the row said what
           * it asks and what it would do, and the why was in a hidden pane.
           */
          ...(shortWhy(one) === undefined
            ? []
            : [{ ...kv("", shortWhy(one) ?? "", undefined, askers), key: `request-why:${requestKey(one)}`, wrap: true as const, whereHidden: "inspector", ...NOTE }]),
        ]),
        // Under a waiting request, and only over rows (W5-158): "WHAT AGENTS MAY DO · 0" stood over nothing.
        ...(!waiting || lasting.length === 0 ? [] : [heading(`what agents may do · ${lasting.length}`)]),
        ...lasting.flatMap((one) => [
          {
            key: `grant:${one.id}`,
            // Whole, never cut (W3B-96): on one row where it fits, how long it lasts under the permission where it does not.
            fold: true,
            cells: [
              // In whole words where the column is narrower than it (W5-1136): "programs y…ot agents" was cut in its middle.
              named(columnsOf(one.name) < askers ? one.name : shortWho(one.name), askers),
              // Held until its configuration is confirmed (D10): what it would allow, beside "C confirms it" — not a refusal, whether or not the configuration can be named just now.
              text(`${one.effect === "allow" || one.confirm !== undefined || (one.origin === "launch" && one.effect === "ask") ? "" : "not "}${ask(one.said)}`, { grow: true }),
              // What a configuration allows says so, as the app's row does (PA-06; W2U-74); `r` on it says where it is changed.
              dim(lasts(one), { width: lastsWidth }),
            ],
            select: { selected: one.id },
          },
          // Given to an agent nobody paired: said under it, as under a request (W2U-33).
          ...(one.unpaired === undefined || !unpairedSaidAt.has(one.id) ? [] : [{ ...kv("", one.unpaired, "abort", askers), key: `grant-unpaired:${one.id}`, wrap: true, ...NOTE }]),
          // A rule whose exe: names no program stops nothing: said under it, as `yam access grants` says it (W5-78; W5-160).
          ...(one.stopsNothing === undefined ? [] : [{ ...kv("", one.stopsNothing, "abort", askers), key: `grant-stops-nothing:${one.id}`, wrap: true, ...NOTE }]),
        ]),
        ...(state.shares.length === 0
          ? []
          : [
              heading("sessions you shared"),
              ...state.shares.flatMap((one, at) => [
                { ...kv("a session", `shared with ${one.name}`), key: `share-${String(at)}`, wrap: true },
                ...(one.unpaired === undefined ? [] : [{ ...kv("", one.unpaired, "abort"), key: `share-unpaired-${String(at)}`, wrap: true, ...NOTE }]),
              ]),
            ]),
        /*
         * What Yam may control, and with whom (D12, W2U-90; design §16.3): each
         * switch, and each known program, chosen with j k and changed with
         * `w` and `p`, which ask what to change it to. A name an agent gives
         * itself, and a shell or an interpreter, is never Allow, and the line
         * under it says why.
         */
        ...(state.switches.length === 0
          ? []
          : [
              heading(`what Yam may control · ${state.switches.some((one) => one.state === "off") ? `${String(state.switches.filter((one) => one.state === "off").length)} off` : "nothing off"}`),
              ...(state.controlsNote === undefined ? [] : [{ key: "controls-unread", cells: [text(state.controlsNote, { grow: true, tone: "fail" as const })], wrap: true as const }]),
              ...state.switches.map((one) => ({
                key: `switch:${one.capability}`,
                cells: [
                  named(one.name, controlled),
                  pill({ tone: one.state === "off" && one.capability !== "live-view" ? "fail" : one.state === "allowed" ? "pass" : "neutral", label: one.label }, 9),
                  dim(one.note === undefined ? one.covers : `${one.covers} ${one.note}`, { grow: true }),
                ],
                // What it covers whole, wrapped under itself: cut, "Read what you cop…" said nothing (EX-03).
                wrap: true,
                // Under its name where the column beside it is too narrow to read (W5-292).
                under: SENTENCE,
                select: { selected: one.capability },
              })),
            ]),
        ...(state.switches.length === 0 && state.known.length === 0
          ? []
          : [
              // As many as are drawn under it (W5-73): "0 listed" sat over the agents connected, which the person had not listed.
              heading(`known programs · ${state.known.length}`),
              ...state.known.flatMap((one) => [
                {
                  key: `known:${one.id ?? one.names.agent ?? one.names.program ?? one.names.name ?? one.who}`,
                  cells: [named(one.who, controlled), pill({ tone: one.effect === "deny" ? "fail" : one.effect === "allow" ? "pass" : "neutral", label: one.label }, 9), dim(`known by ${one.by}`, { grow: true })],
                  wrap: true,
                  under: SENTENCE,
                  select: { selected: one.names.agent ?? one.names.program ?? one.names.name ?? one.who },
                },
                /*
                 * What the settings say, when Yam reads it otherwise; then why it is
                 * never Allow, as what it means for the person (W5-834): "never
                 * Allow: it is only the name it gives itself" read as an order.
                 */
                ...(one.note === undefined ? [] : [{ ...kv("", one.note, "abort", controlled), key: `known-note:${one.who}`, wrap: true, under: SENTENCE, ...NOTE }]),
                ...(one.noAllow === undefined
                  ? []
                  : [{ ...kv("", one.names.program !== undefined ? "Ask or Deny only: it runs any code it is handed; pair the agent to allow it" : "Ask or Deny only: any program can call itself this; pair the agent to allow it", "abort", controlled), key: `known-name:${one.who}`, wrap: true, under: SENTENCE, ...NOTE }]),
              ]),
              { ...kv("", state.unlisted, undefined, controlled), key: "known-unlisted", wrap: true, under: SENTENCE },
              ...(state.knownNote === undefined ? [] : [{ ...kv("", state.knownNote, "abort", controlled), key: "known-note", wrap: true, under: SENTENCE }]),
            ]),
      ]),
    },
    inspector: {
      title: request === undefined ? "You" : `Request from ${request.name}`,
      // Said by what it holds where it is hidden (W5-830), not as "“You” is hidden".
      ...(request === undefined ? { holds: state.os.length === 0 ? { says: "Who answers", are: false } : { says: "Who answers and this computer's permissions", are: true } } : {}),
      empty: "Nothing is waiting for you.",
      lines:
        request === undefined
          ? [
              kv("who answers", state.you.channel === "none" ? "not this view" : state.you.channel === "app" ? "you, in Yam" : "you, in this terminal", state.you.decides ? "pass" : "abort"),
              // Wrapped, not cut: its last words are where a person can decide instead (design §16.1; W2-25).
              ...(state.you.reason === undefined ? [] : [{ key: "why", cells: [dim(state.you.reason, { grow: true })], wrap: true }]),
              // Whole, under its key (W5-291): "Yam's window, yam access…" was cut at 120 columns.
              { ...kv("also shows in", views.length === 0 ? "nowhere else" : views.join(", ")), wrap: true },
              /*
               * This computer's permissions, measured where Yam runs (PA-12,
               * CA-U06), in words, under the app's heading for them, each name
               * whole (W3A-87): in the key column of 13 the others have,
               * "Screen Recording" was "Screen Recor…".
               */
              ...(state.os.length === 0 ? [] : [{ ...heading("this computer's permissions"), wrap: true }]),
              ...state.os.flatMap((row) => [
                {
                  key: `os:${row.permission}`,
                  cells: [
                    dim(row.permission, { width: osWidth }),
                    {
                      text: `${osWords[row.state] ?? row.state}${row.holder === undefined ? "" : row.holder.isYam ? ", for Yam" : row.holder.named === false ? `, for ${UNNAMED_HOLDER}` : `, for ${row.holder.program} (not Yam)`}`,
                      grow: true,
                      tone: (row.state === "granted" ? "pass" : row.state === "denied" ? "fail" : "abort") as StatusTone,
                    },
                  ],
                  wrap: true,
                },
                /*
                 * What to do about it, under it (W3A-88): what to start or
                 * install, as the app says it where a macOS row has its button
                 * (W3A-70). The cockpit has no button, so a macOS row says its
                 * sentence too. Loaded, and drawn nowhere: "Screen helper  not
                 * known", and nothing about installing anything.
                 */
                ...(toDo(row) === undefined ? [] : [{ key: `os-fix:${row.permission}`, cells: [dim("", { width: osWidth }), text(unmarked(toDo(row)!), { grow: true })], wrap: true }]),
              ]),
              // And Check again once it is done, as the app offers it beside them.
              ...(state.os.some((row) => toDo(row) !== undefined) ? [{ key: "os-recheck", cells: [], offer: "access.os-recheck" }] : []),
              // None to show: why, and what to do — the model's sentence, the app's zero state too (W2-27).
              ...(state.os.length > 0 || state.osNote === undefined ? [] : [{ key: "os-none", cells: [dim(state.osNote, { grow: true })], wrap: true as const }]),
            ]
          : [
              /*
               * Where `v` brings a request to be read, and `a` answers it
               * (design §16.3; W2-14): who asks and every ask whole, wrapped
               * under its key, and each ask a row of its own — every one after
               * the first had the same key, and React wrote its warning into
               * the frame of any request asking for three things.
               */
              { ...kv("who", request.folder === undefined ? request.name : `${request.name} in ${request.folder}`), wrap: true },
              // Where it waits, for one on another copy of Yam: where its answers go (W2U-10, W3A-84), as the app's inspector says it.
              ...(request.elsewhere === true ? [{ ...kv("waits on", "another copy of Yam on this computer"), wrap: true as const }] : []),
              // Beside its name, an unpaired asker's: the name is only what it calls itself (W2-13), and whose it is when a paired agent's (W2U-32).
              ...(request.unpaired === undefined ? [] : [{ ...kv("", request.unpaired, "abort"), key: "unpaired", wrap: true, ...NOTE }]),
              ...request.said.map((one, at) => ({ ...kv(at === 0 ? "asks to" : "", ask(one)), key: `wants-${String(at)}`, wrap: "arguments" as const, ask: { request: requestKey(request), at } })),
              // A batch on the screen: what it would do, every line whole, read before Allow like an ask (CA-K05) — broken between its words, as an ask's arguments are (W2U-15, W3A-19).
              ...(request.would ?? []).map((line, at) => ({
                ...kv(at === 0 ? "it would" : "", visibleScope(line)),
                key: `would-${String(at)}`,
                wrap: "arguments" as const,
                ask: { request: requestKey(request), at: request.said.length + at },
              })),
              // What Yam does itself, its own sentence after what the agent would do (W5-1133).
              ...(request.yamDoes ?? []).map((line, at) => ({ ...kv("", visibleScope(line)), key: `yam-does-${String(at)}`, wrap: true as const })),
              // That what it asks for has hidden characters, in words (W2U-35).
              ...(request.hidden === undefined ? [] : [{ ...kv("", request.hidden, "abort"), key: "hidden", wrap: true }]),
              { ...kv("why", `${risk(request.risk)}: ${request.why}`, request.risk === "high" ? "fail" : "abort"), wrap: true },
              // What it asks beyond what it would do, and why (W5-428; D7): a click asks to type there too.
              ...(request.alsoAsked === undefined ? [] : [{ ...kv("", request.alsoAsked), key: "also-asked", wrap: true as const }]),
              // What a sensitive application it would touch allows, under why: Yam's warning, once, never as a line of what it would do (W3B-54).
              ...(request.risks ?? []).map((one, at) => ({ ...kv("", one, "fail"), key: `risk-${String(at)}`, wrap: true as const })),
              ...(request.reason === undefined ? [] : [{ ...kv("in its words", `"${request.reason}"`), wrap: true }]),
              // While its agent is stopped, what an answer does then (design §8; W2U-12).
              ...(request.stopped === undefined ? [] : [{ ...kv("", request.stopped, "abort"), key: "stopped", wrap: true }]),
              kv("goes away", relative(request.expiresAt, now) ?? "soon"),
              ...(state.you.reason === undefined ? [] : [{ key: "why-not", cells: [dim(state.you.reason, { grow: true })], wrap: true }]),
            ],
    },
    audit: {
      title: "Recent",
      /*
       * The command whole on one row (W5-903): no row breaks inside it. At
       * 80x24 it broke as "run yam │ access log", which read as no command.
       * The cockpit has no view of the whole record of its own to name.
       */
      empty: "Nothing has been decided yet. Requests and your answers appear here; for the full record, run\u00a0yam\u00a0access\u00a0log.",
      /*
       * Newest first, and each line whole (W5-240): the pane is three or four
       * rows, and drawn oldest first, what had just happened was below it,
       * where nobody scrolls; cut at its column, "… and was refused" never
       * showed (W5-203). A line with no outcome gives its column to what
       * happened: at 80 columns that was 23 characters a row.
       */
      /*
       * And its outcome whole (W5-291): in a column as wide as the widest
       * outcome, up to 30, and under what happened where the two do not fit
       * side by side. In a column of 22, "press and let go of e…" was cut at
       * every width.
       */
      lines: recentDrawn.map((one, at) => ({
        key: `recent-${at}`,
        cells: [dim(relative(one.at, now) ?? "", { width: 15 }), named(one.who, actors), text(one.said, { grow: true }), ...(one.outcome === "" ? [] : [dim(one.outcome, { width: outcomes })])],
        fold: true,
        readByRow: true,
      })),
    },
  };
}

/*
 * A flow's name under FLOWS (W5-907): without ".flow", which every name there
 * has, where no other listed name would read the same. At 80x24 the column cut
 * that end first, "booking-compensation.fl…", "natural_language_login.f…",
 * and a longer name lost what tells it from the next.
 */
function flowShown(file: string, files: readonly string[]): string {
  const name = file.split("/").pop() ?? file;
  const stem = name.replace(/\.flow$/, "");
  return stem === name || stem === "" || files.some((other) => other !== file && (other.split("/").pop() ?? other).replace(/\.flow$/, "") === stem) ? name : stem;
}

function settings(state: SettingsState): PaneModel {
  const groups = [...new Set(state.rows.map((one) => one.group))];
  const folder = state.rows.find((one) => one.label === "Folder")?.value;
  return {
    tree: {
      title: "Settings",
      empty: "—",
      lines: groups.map((group) => ({ key: group, cells: [text(group, { grow: true })] })),
    },
    main: {
      title: "Settings",
      empty: "no project here · run yam init to start one",
      lines: groups.flatMap((group) => [
        heading(group),
        ...state.rows
          .filter((one) => one.group === group)
          .map((one) => kv(one.label.toLowerCase(), one.value)),
      ]),
    },
    /*
     * Where the values come from, in a person's words: the file and its
     * folder. The service's routes were listed here ("GET /project"), a
     * developer's word (EX-04, CA-X06); `--json` still carries them.
     */
    inspector: {
      title: "Where this comes from",
      empty: "—",
      // Each a sentence, wrapped, never cut (W5-320): "… --json lists …" at 120x40, "lists wha…" at 200x50.
      lines: [
        { key: "file", wrap: true, cells: [text(`yam.config.yaml${folder === undefined || folder === "" ? "" : ` in ${folder}`}`, { grow: true })] },
        { key: "json", wrap: true, cells: [dim("yam ui --screen settings --json lists what the service read", { grow: true })] },
      ],
    },
    audit: {
      title: `Diagnostics · ${state.diagnostics.length}`,
      empty: "this project compiles clean",
      lines: state.diagnostics.map((one, at) => ({
        key: `diagnostic-${at}`,
        cells: [
          pill(one.severity, 8),
          dim(one.code, { width: 22 }),
          // The check marks a key as a document would; a terminal draws it plain, as Flows' Lint pane does (W2U-81).
          text(unmarked(one.message), { grow: true }),
        ],
      })),
    },
  };
}

/** The gutter glyph per tone. The word is always beside it (LLD §13.7). */
export const GLYPH: Readonly<Record<StatusTone, string>> = {
  pass: "✓",
  fail: "✗",
  skip: "–",
  healed: "~",
  abort: "!",
  info: "•",
  neutral: "·",
};

/**
 * Whether a pause is the cockpit's own keys (W5-425): the broker's pause ends
 * the grace after the last input it saw, and when that is no later than a
 * second past the grace after this cockpit's last key, the key was it. The
 * status line said "Paused: someone is using this computer" as the person
 * pressed j in the cockpit.
 */
export function pauseIsOwnKeys(until: number | undefined, ownKeyAt: number | undefined, grace: number = PAUSE_GRACE_MS): boolean {
  return until !== undefined && ownKeyAt !== undefined && until <= ownKeyAt + grace + 1_000;
}
const PAUSE_GRACE_MS = 3_000;
