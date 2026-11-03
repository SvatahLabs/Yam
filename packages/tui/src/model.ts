/**
 * What `yam ui` holds while it is running (T9.4, REQ-TUI-1, LLD §13.7).
 *
 * The cockpit is a *renderer*: it owns which pane has focus, which row the
 * cursor is on, and whether the palette is open — and nothing else. Everything
 * a person reads on it is a `ScreenState` from `@svatah/yam-screens`, loaded by the
 * same `load()` the app calls.
 *
 * That separation is what `--json` is: printing this object's `state` prints
 * the model, and `tools/repo-checks/test/tui-pty.test.ts` compares it with what
 * the model produces on its own. A cockpit that had massaged a number for the
 * terminal would fail that comparison, which is the point of making it.
 */
import {
  endsAnswer,
  applyAccessEvent,
  applyEvent,
  applyHealEvent,
  applySessionEvent,
  screenById,
  type AccessState,
  type HealState,
  type RunState,
  type ScreenId,
  type ScreenParams,
  type ScreenStateBase,
  type ServiceEventLike,
  type SessionState,
  type StatusTone,
} from "@svatah/yam-screens";
import type { ScreenService } from "@svatah/yam-screens";
import { layoutFor, type Layout } from "./layout.js";

/** The four numbered panes of the `TUI` artboard. */
export const PANES = ["tree", "main", "inspector", "audit"] as const;
export type Pane = (typeof PANES)[number];

export interface UiState {
  readonly screen: ScreenId;
  readonly params: ScreenParams;
  readonly state: ScreenStateBase;
  readonly focus: Pane;
  /** The row the cursor is on, per pane. `j`/`k` move it. */
  readonly cursor: Readonly<Record<Pane, number>>;
  /**
   * How far `j` has read into the cursor's line, in rows, where the line is
   * taller than its pane (found fixing W3A-88): a sentence wrapped onto more
   * rows than a pane has, read a row at a time. For the line it was read in;
   * moving the cursor starts the next line at its top.
   */
  readonly lineScroll?: Readonly<Partial<Record<Pane, { readonly line: number; readonly rows: number }>>>;
  readonly paletteOpen: boolean;
  readonly paletteQuery: string;
  /**
   * What is being typed, when something is (TV-07's modes).
   *
   * A cockpit whose keys are single letters cannot also accept a sentence
   * without saying which it is doing. `typing` is that mode: while it holds a
   * string, letters are letters and `esc` gives them back.
   */
  readonly typing?: {
    /**
     * `say` is the sentence line; an action id is that action asking for what it
     * declared it `needs`.
     *
     * The line was say-mode's alone, which is why `surface.connect` refused with
     * "Enter a URL to connect to" and gave nobody anywhere to enter one.
     */
    readonly where:
      | "say"
      | {
          readonly action: string;
          readonly field: string;
          /** What was answered before this field, carried to the next (CA-U05: Grant asks for four). */
          readonly answers?: Readonly<Record<string, string>>;
        };
    readonly label: string;
    readonly text: string;
  };
  /** Which row the palette's selection is on. It moves (TV-08). */
  readonly paletteAt: number;
  /** Action ids, most recently run first: what the palette offers on no query. */
  readonly recents: readonly string[];
  /** What the last action said, shown on the footer until the next one. */
  readonly message?: string;
  /**
   * What kind of thing the message is (TV-06, `REQ-ADE-12`).
   *
   * Every outcome printed in one grey: an action that ran, one that refused, one
   * that is not available here, and a thrown error all looked identical. A
   * cockpit whose keys are single letters cannot afford that — pressing a key
   * that did nothing has to *look* different from pressing one that worked.
   *
   * A tone and a glyph, never colour alone: the glyph is what carries it when
   * the terminal has no colour.
   */
  readonly messageTone?: StatusTone;
  /** The action whose answer `message` is: an event that echoes the change it made keeps it (W5-470, W5-401). */
  readonly answeredBy?: string;
  /** The project and service, for the header. */
  readonly connection: { readonly url: string; readonly project: string };
  /**
   * The terminal's size and the widths that follow from it (T10.4, P9-F4).
   *
   * A renderer's concern and nothing the model knows about, which is why it is
   * here and not in `state` — and why `asJson` leaves it out: `--json` prints
   * the model's state, and a terminal's width is not part of it.
   */
  readonly layout: Layout;
}

/** Load a screen and build the state around it. */
export async function loadUi(
  service: ScreenService,
  screen: ScreenId,
  params: ScreenParams,
  connection: UiState["connection"],
  size: { columns: number; rows: number } = { columns: 100, rows: 30 },
): Promise<UiState> {
  const state = await screenById(screen).load(service, params);
  return {
    screen,
    params,
    state,
    focus: "main",
    cursor: { tree: 0, main: 0, inspector: 0, audit: 0 },
    paletteOpen: false,
    paletteQuery: "",
    paletteAt: 0,
    recents: [],
    connection,
    layout: layoutFor(size.columns, size.rows),
  };
}

/** The terminal was resized: the panes follow it (T10.4). */
export function resize(ui: UiState, columns: number, rows: number): UiState {
  return { ...ui, layout: layoutFor(columns, rows) };
}

/**
 * Fold one event into the screen showing it (TV-09).
 *
 * The model's own reducers — `applyEvent` for a run, `applyRecordEvent` for a
 * capture, `applyHealEvent` for a proposal — because a cockpit that folded an
 * event its own way would be a cockpit showing a state the app cannot reach.
 * An event for a screen that is not open is not an error: it is an event for a
 * screen that is not open.
 */
export function applyToScreen(ui: UiState, event: ServiceEventLike): UiState {
  const next = foldInto(ui, event);
  // The last answer ends when the event changes what it was said over, as in the app (W5-470, W5-401).
  const answer = { ok: ui.messageTone === "pass", ...(ui.answeredBy === undefined ? {} : { from: ui.answeredBy }) };
  if (ui.message === undefined || !endsAnswer(answer, event, ui.state, next.state)) return next;
  return { ...next, message: undefined, messageTone: undefined, answeredBy: undefined };
}

function foldInto(ui: UiState, event: ServiceEventLike): UiState {
  if (ui.screen === "run") return { ...ui, state: applyEvent(ui.state as RunState, event) };
  if (ui.screen === "heal") return { ...ui, state: applyHealEvent(ui.state as HealState, event) };
  if (ui.screen === "session") {
    const session = ui.state as SessionState;
    // The bar said again from the folded record (W5-331), as the app says it.
    const folded: SessionState = applySessionEvent(session, event);
    return { ...ui, state: folded as ScreenStateBase };
  }
  /*
   * Access follows the broker's events, as the chip on the status line does
   * and as the app's Access does (W2U-49). It followed none: a request that
   * arrived while Access was on screen was not listed — the status line read
   * "● 1 request waiting · ^o" beside "0 requests waiting" — and one answered
   * stayed listed, its inspector open and `a` offered.
   */
  if (ui.screen === "access") {
    const state = applyAccessEvent(ui.state as AccessState, event);
    return state === ui.state ? ui : { ...ui, state };
  }
  return ui;
}

/** `1`–`4` and `Tab`: which pane the keys go to (LLD §13.7). */
export function focusPane(ui: UiState, pane: Pane): UiState {
  return { ...ui, focus: pane };
}

export function nextPane(ui: UiState): UiState {
  const at = PANES.indexOf(ui.focus);
  return { ...ui, focus: PANES[(at + 1) % PANES.length]! };
}

/** `j`/`k` and the arrows, clamped to what the focused pane actually has. */
export function moveCursor(ui: UiState, by: number, rows: number, inert: (line: number) => boolean = () => false): UiState {
  /* From the line it is drawn on, past any notice the cursor passes over (W3B-106); where there is none to go to, it stays. */
  let at = Math.max(0, Math.min(rows - 1, ui.cursor[ui.focus]));
  while (at < rows - 1 && inert(at)) at += 1;
  let next = at + by;
  while (next >= 0 && next < rows && inert(next)) next += by;
  if (next < 0 || next >= rows) next = at;
  const { [ui.focus]: _read, ...rest } = ui.lineScroll ?? {};
  return { ...ui, cursor: { ...ui.cursor, [ui.focus]: next }, lineScroll: rest };
}

/**
 * `j` or `k` in a line taller than its pane (found fixing W3A-88): a row
 * further into it or back, while there is one, rather than the next line —
 * `drawn` is what the pane's frame last put on screen, and `line` the keys of
 * the cursor's line's rows.
 */
export function readInLine(ui: UiState, by: 1 | -1, drawn: { readonly rows: ReadonlyArray<{ readonly key: string; readonly of?: string }>; readonly from: number; readonly to: number } | undefined, line: string | undefined): UiState | undefined {
  if (drawn === undefined || line === undefined) return undefined;
  // Its rows, and the rows of the notes under it (W5-273).
  const mine = drawn.rows.flatMap((row, at) => (row.key === line || row.key.startsWith(`${line}~`) || row.of === line ? [at] : []));
  const first = mine[0];
  const last = mine.at(-1);
  if (first === undefined || last === undefined || last - first + 1 <= drawn.to - drawn.from) return undefined;
  const now = ui.lineScroll?.[ui.focus];
  const read = now !== undefined && now.line === ui.cursor[ui.focus] ? now.rows : 0;
  const next = read + by;
  if (next < 0 || next > last - first + 1 - (drawn.to - drawn.from)) return undefined;
  return { ...ui, lineScroll: { ...ui.lineScroll, [ui.focus]: { line: ui.cursor[ui.focus], rows: next } } };
}

/**
 * What `--json` prints, and what the model produces on its own.
 *
 * The screen's state, plus where the cockpit is looking. Nothing computed: a
 * field here that the model does not have would be a field the app cannot show,
 * and REQ-ADE-13 is that every screen's state is available as JSON.
 */
export function asJson(ui: UiState): Record<string, unknown> {
  return {
    screen: ui.screen,
    params: ui.params,
    focus: ui.focus,
    state: ui.state,
  };
}
