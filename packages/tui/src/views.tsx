/**
 * What each screen's regions are, and how a tree of them is drawn (TV-T07).
 *
 * A screen is a *tree* now, not four fixed panes. Session wants a target list
 * beside a snapshot and a form; a run wants a wide step list over a live tail;
 * the nine screens nobody has migrated yet want the four numbered panes they
 * have always had, and get them from the same solver.
 *
 * Two things live here and nothing else: which tree a screen is, and how a tree
 * becomes Ink. What each region *contains* is `rows.ts`'s, unchanged.
 */
import { Box as InkBox, Text } from "ink";
import { isSplit, place, solve, type Box, type Placed, type Region } from "./regions.js";
import { paneModel, type PaneContent, type PaneModel } from "./rows.js";
import { drawnWhere, Frame, rowsOf, type FrameDrawn } from "./widgets.js";
import { actionById, type ScreenId, type ScreenParams, type ScreenStateBase } from "@svatah/yam-screens";
import { keysFor } from "./keys.js";
import { CHROME, ink } from "./theme.js";
import { columnsOf, wrap } from "./layout.js";

/** A screen's regions: the tree, what is in each, and the order `Tab` walks. */
export interface View {
  /** Which screen it is, so a zero state can name the key that changes it. */
  readonly screen: ScreenId;
  readonly tree: Region;
  readonly panes: Readonly<Record<string, PaneContent>>;
  /** The regions a person can focus, in `Tab` order. Numbered `1`… in the frame. */
  readonly focusOrder: readonly string[];
}

/**
 * The four numbered panes, as a tree (T9.4's artboard).
 *
 * The layout the cockpit has always drawn, expressed in the thing that can now
 * fill a terminal. The inspector still collapses at 120 columns — that rule was
 * right — but it is a property of the region now rather than a branch in the
 * renderer.
 */
export function classicTree(): Region {
  return {
    split: "rows",
    children: [
      {
        split: "columns",
        children: [
          { id: "tree", weight: 1, min: 20, max: 34 },
          { id: "main", weight: 2, min: 24 },
          { id: "inspector", weight: 1, min: 32, max: 46, collapseBelow: 120 },
        ],
      },
      { id: "audit", weight: 0, min: 6, max: 12 },
    ],
  };
}

/**
 * Session: the target list, the subject, and what will be written (REQ-ADE-14).
 *
 * The subject is the mode's — a snapshot in `do`, the sentences in `say`, the
 * capture in `record` — and it takes the room, because it is what a person is
 * looking at. The session log is the tail underneath, which every mode writes to.
 */
export function sessionTree(): Region {
  return {
    split: "rows",
    children: [
      {
        split: "columns",
        children: [
          { id: "tree", weight: 1, min: 24, max: 34 },
          { id: "main", weight: 3, min: 30 },
          { id: "inspector", weight: 1, min: 30, max: 40, collapseBelow: 110 },
        ],
      },
      { id: "audit", weight: 0, min: 6, max: 14 },
    ],
  };
}

/** A run: a wide step list over the events arriving under it. */
export function runTree(): Region {
  return {
    split: "rows",
    children: [
      {
        split: "columns",
        children: [
          { id: "tree", weight: 1, min: 22, max: 32, collapseBelow: 100 },
          { id: "main", weight: 3, min: 34 },
          { id: "inspector", weight: 1, min: 28, max: 38, collapseBelow: 130 },
        ],
      },
      { id: "audit", weight: 1, min: 8 },
    ],
  };
}

/** Flows: the files, the text, what the cursor is on, and the lint. */
export function flowsTree(): Region {
  return {
    split: "rows",
    children: [
      {
        split: "columns",
        children: [
          { id: "tree", weight: 1, min: 22, max: 32 },
          { id: "main", weight: 3, min: 36 },
          { id: "inspector", weight: 1, min: 30, max: 42, collapseBelow: 120 },
        ],
      },
      { id: "audit", weight: 0, min: 5, max: 10 },
    ],
  };
}

const TREES: Partial<Record<ScreenId, () => Region>> = {
  session: sessionTree,
  run: runTree,
  flows: flowsTree,
};

/** The regions a screen is laid out in. */
export const treeFor = (screen: ScreenId): Region => (TREES[screen] ?? classicTree)();

/** The width below which a region leaves its row and is opened below the others, when it ever does (`collapseBelow`). */
export function leavesBelow(tree: Region, id: string): number | undefined {
  if (!isSplit(tree)) return tree.id === id ? tree.collapseBelow : undefined;
  for (const child of tree.children) {
    const found = leavesBelow(child, id);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The regions this screen is, and what is in them. */
/** The request a line of Access's list belongs to: its row and the notes under it share the request's key. */
const requestOfLine = (key: string | undefined): string | undefined => /^request(?:-[a-z]+)?:(.*)$/s.exec(key ?? "")?.[1];

/**
 * Where the cursor of Access's list goes when what waits changes (W5-1156).
 *
 * The cursor is a row number. At 80x24 on GNOME (g7's a2) the answer box was
 * open on the second of claude-code's two requests, Access had chosen it
 * (W5-65), and `o` allowed it once: it left the list, the cursor stayed at its
 * number, now a permission under the first request, and the window drew the
 * permission whole and cut the first request's card above it, its name and
 * what it asks out of view. The cursor on a request stays on that request
 * while it waits; where it was answered, it goes to the request listed after
 * it, or else the one before, and is drawn from its first row, the asker's
 * name. On any other line, or where no request waits, it is left as it was.
 */
export function cursorAfter(before: ScreenStateBase, after: ScreenStateBase, cursor: number, params: ScreenParams = {}): number {
  if (before === after || before.screen !== "access" || after.screen !== "access") return cursor;
  const was = viewFor(before, undefined, params).panes.main?.lines ?? [];
  const on = requestOfLine(was[cursor]?.key);
  if (on === undefined) return cursor;
  const now = viewFor(after, undefined, params).panes.main?.lines ?? [];
  const rowOf = (request: string): number => now.findIndex((line) => line.key === `request:${request}`);
  if (rowOf(on) >= 0) {
    const same = now.findIndex((line) => line.key === was[cursor]!.key);
    return same >= 0 ? same : rowOf(on);
  }
  const listed = [...new Set(was.flatMap((line) => (line.key.startsWith("request:") ? [line.key.slice("request:".length)] : [])))];
  const at = listed.indexOf(on);
  const next = [...listed.slice(at + 1), ...listed.slice(0, Math.max(0, at)).reverse()].find((one) => rowOf(one) >= 0);
  return next === undefined ? cursor : rowOf(next);
}

export function viewFor(state: ScreenStateBase, now?: number, params: ScreenParams = {}): View {
  const model: PaneModel = paneModel(state, now, params);
  const tree = treeFor(state.screen);
  /*
   * A line that offers an action is drawn as the key this screen binds to it
   * and the registry's word for it (W3A-88), as a zero state's next action is
   * (TV-01): the pane model names the action, and spells neither.
   */
  const offered = (content: PaneContent): PaneContent => ({
    ...content,
    lines: content.lines.flatMap((line) => {
      if (line.offer === undefined) return [line];
      const bound = keysFor(state.screen).find((one) => one.action === line.offer);
      const action = actionById(line.offer);
      return bound === undefined || action === undefined ? [] : [{ key: line.key, cells: [{ text: bound.key, tone: "info" as const }, { text: action.label, grow: true }], wrap: true }];
    }),
  });
  const panes = Object.fromEntries(Object.entries(model).map(([id, content]) => [id, offered(content as PaneContent)]));
  return {
    screen: state.screen,
    tree,
    panes,
    focusOrder: ["tree", "main", "inspector", "audit"],
  };
}

/**
 * What a zero state offers, as the frame draws it: each next action that a
 * key on this screen runs, with the registry's word for it (TV-01, TV-06).
 * `rows.ts` names an action id and nothing else, so a zero state cannot spell
 * either.
 */
export function offersOf(content: PaneContent, screen: ScreenId): Array<{ key: string; label: string }> {
  return (content.nextActions ?? [])
    .map((id) => {
      const bound = keysFor(screen).find((one) => one.action === id);
      const action = actionById(id);
      return bound === undefined || action === undefined ? undefined : { key: bound.key, label: action.label };
    })
    .filter((one): one is { key: string; label: string } => one !== undefined);
}

export interface RegionsProps {
  readonly view: View;
  /** Whether something drawn under the panes holds the keys — the request box — so the number keys open no pane (W5-843). */
  readonly keysHeld?: boolean;
  readonly columns: number;
  readonly rows: number;
  readonly focus: string;
  readonly cursor: Readonly<Record<string, number>>;
  /** How far `j` has read into a line taller than its pane, by region (found fixing W3A-88). */
  readonly lineScroll?: Readonly<Partial<Record<string, { readonly line: number; readonly rows: number }>>>;
  /** Which screen this is, so a zero state can name the key that changes it. */
  readonly screen: ScreenId;
  /**
   * Where the regions ended up, so a click can be given to one (TV-10).
   *
   * Reported rather than recomputed: the boxes a person clicked on are the boxes
   * that were drawn, and solving them twice is how a click lands one row off
   * after somebody changes a minimum.
   */
  readonly onBoxes?: (boxes: ReadonlyMap<string, Box>) => void;
  /**
   * What each region's frame put on screen, by region (W2U-47): a request is
   * allowed only once every row of every ask has been in front of a person,
   * and the frame is what knows which rows those were.
   */
  readonly onDrawn?: (region: string, drawn: FrameDrawn) => void;
}

/** Where a screen's regions go in a body of this size: the arithmetic `Regions` draws. */
export interface RegionsLayout {
  /** The regions that left the row, at this width. */
  readonly collapsed: readonly string[];
  /** The focused region is one of them, and is drawn full width under the rest. */
  readonly showsCollapsed: boolean;
  readonly openHeight: number;
  /** The one row that says which regions left, when the focused one is not among them. */
  readonly noticeRows: number;
  /** What is left for the tree, the tree as fitted to what is in it, and the boxes it was solved into. */
  readonly bodyRows: number;
  readonly tree: Region;
  readonly boxes: ReadonlyMap<string, Box>;
}

/** Fewer rows than this for a screen's regions, and the screen is short (W2U-53). */
const SHORT_ROWS = 14;

/**
 * The rows a region needs to show what is in it (W2U-51, W2U-53): two
 * borders and its title, and then a row of its list — or every row of its
 * zero state, the sentence wrapped as the frame wraps it and each action it
 * offers — and its footer's row, when it has one. A row that is never cut
 * (`fold`) wants every row it is folded onto, at the width the frame lays it
 * out at with the scrollbar beside it (W3B-96): at 60×16 Access's list had
 * four rows, and a permission folded onto five was read without how long it
 * lasts however it was scrolled.
 */
export function rowsWanted(content: PaneContent, width: number, screen: ScreenId): number {
  const footer = content.footer === undefined ? 0 : 1;
  // Not a line read a row at a time (W5-291): Recent's lines fold, and Recent would leave the screen for its tallest.
  if (content.lines.length > 0) return 3 + Math.max(1, ...content.lines.filter((line) => line.fold === true && line.readByRow !== true).map((line) => rowsOf(line, Math.max(1, width - 4)).length)) + footer;
  return 3 + wrap(content.empty, Math.max(1, width - 4)).length + offersOf(content, screen).length + footer;
}

/**
 * The tree, its tail fitted to what is in it (W2U-53): the region under the
 * others, which takes no share of the rows left over, given the rows its zero
 * state needs when it has nothing — more than its least, if that is what the
 * sentence needs, and on a short screen no more than the sentence needs.
 *
 * A zero state says what is not here and what changes it (TV-06), and cut, the
 * part that went was the end — the next action (W2-25). At the cockpit's
 * least, 60×16, Access drew "Choose Connect an agent in Yam to set o…" and
 * "Run yam access grant …" above a "Recent" pane holding its six rows for a
 * two-line sentence; Bindings at 60 columns cut its store's "…they are written
 * fo…" at any height.
 */
function fitted(tree: Region, view: View, columns: number, short: boolean): Region {
  if (!isSplit(tree) || tree.split !== "rows") return tree;
  return {
    ...tree,
    children: tree.children.map((child) => {
      if (isSplit(child) || (child.weight ?? 1) !== 0) return child;
      const content = view.panes[child.id];
      if (content === undefined || content.lines.length > 0) return child;
      const need = rowsWanted(content, columns, view.screen);
      const least = child.min ?? 1;
      if (need > least) return { ...child, min: Math.min(need, child.max ?? need) };
      if (short && need < least) return { ...child, min: need, max: need };
      return child;
    }),
  };
}

/**
 * Where a screen's regions go in a body of this size. `tailMayLeave`: whether
 * the region under the others may leave when it cannot keep its rows and give
 * the regions above theirs (W3A-59) — not when the question is whether the
 * screen can be drawn behind a request, which W2-41 and W2U-51 answer with the
 * screen whole or with a line that says it is behind.
 */
/** The view as it is drawn where these panes have no room: what is said for them only there (W5-712). */
function drawnView(view: View, hidden: readonly string[]): View {
  return { ...view, panes: Object.fromEntries(Object.entries(view.panes).map(([id, content]) => [id, drawnWhere(content, hidden).content])) };
}

export function regionsLayout(given: View, columns: number, rows: number, focus: string, tailMayLeave = true, keysHeld = false): RegionsLayout {
  /* What left the row, at this width, before anything is drawn. */
  const { collapsed } = solve(given.tree, columns, rows);
  /* Measured as drawn: a note for a pane with no room is a row only where it has none (W5-712). */
  const view = drawnView(given, collapsed);
  const showsCollapsed = collapsed.includes(focus);
  /*
   * A collapsed region is drawn where there is room, and the rows it takes come
   * out of the row it left — so the frame is still exactly the terminal (TV-04).
   */
  const at = (openHeight: number): RegionsLayout => {
    /*
     * On a short screen the regions come before the notice of which left the
     * row (W2U-53): at 60 columns the notice was cut itself, "…press its number
     * to open …", and its row was the one a zero state above it needed. The
     * footer still says that 1-4 focuses a pane.
     */
    const short = rows - openHeight < SHORT_ROWS;
    /*
     * Not while the request box holds the keys (W5-843), and its row is given
     * back to the panes (W5-882): kept empty over the box at 111x33, it was a
     * row spent on nothing.
     */
    const noticeRows = collapsed.length > 0 && !showsCollapsed && !short && !keysHeld ? 1 : 0;
    const bodyRows = Math.max(3, rows - openHeight - noticeRows);
    const laidOut = (lean: boolean): { tree: Region; boxes: ReadonlyMap<string, Box> } => {
      const tree = fitted(view.tree, view, columns, lean);
      return { tree, boxes: solve(tree, columns, bodyRows).boxes };
    };
    /*
     * A region above that cannot show what it holds takes the rows the tail's
     * zero state does not need, as on a short screen (W3A-54). At 60×17 and
     * 63×17 the body is not a short one, so the notice took its row and Recent
     * kept six for a sentence of five: Access cut "…or run yam access agents."
     * to "…or run yam ac…".
     */
    let laid = short || everyShows(view, laidOut(false).boxes) ? laidOut(short) : laidOut(true);
    /*
     * And a tail with rows of its own gives the regions above the rows they need,
     * down to what it needs itself (W3A-62). Run's audit takes a share of the
     * rows left over, as its steps do, and at 16 and 17 rows the steps were a box
     * of three: its footer the one row inside, under no title, over an audit of
     * ten.
     */
    const given = yielded(laid.tree, view, laid.boxes);
    if (given !== undefined) laid = { tree: given, boxes: solve(given, columns, bodyRows).boxes };
    else if (tailMayLeave && !everyShows(view, laid.boxes)) {
      /*
       * And a tail that cannot give them those rows and keep its own leaves, as
       * a region too narrow leaves its row (W3A-59); its number brings it back.
       * Never the region a person is in. With Access's inspector opened below at
       * 16 rows, Agents and What agents may do were drawn as their top borders
       * alone, over a Recent of six rows.
       */
      const kept = withoutTail(laid.tree, focus);
      if (kept !== undefined) laid = { tree: kept, boxes: solve(kept, columns, bodyRows).boxes };
    }
    return { collapsed, showsCollapsed, openHeight, noticeRows, bodyRows, ...laid };
  };
  if (!showsCollapsed) return at(0);
  /*
   * A third of the rows; and as many as its tallest line takes, where the
   * regions above still show what is in them (found fixing W3A-88). At 60×16
   * it was four rows, its title and one more, so of a sentence wrapped onto
   * five only a row at a time could be read.
   */
  const third = Math.max(4, Math.floor(rows / 3));
  for (let height = Math.min(tallestLine(view.panes[focus], columns) + 3, rows - 4); height > third; height -= 1) {
    const laid = at(height);
    if (everyShows(view, laid.boxes)) return laid;
  }
  return at(third);
}

/** The rows the tallest of a pane's lines takes, drawn the full width of the terminal with the cursor's column and a bar. */
function tallestLine(content: PaneContent | undefined, columns: number): number {
  const width = Math.max(1, columns - 4 - 2);
  return Math.max(0, ...(content?.lines ?? []).map((line) => rowsOf(line, width).length));
}

/** The tree without its tail, the region under the others — unless that is the one in focus, or there is nothing above it. */
function withoutTail(tree: Region, focus: string): Region | undefined {
  if (!isSplit(tree) || tree.split !== "rows" || tree.children.length < 2) return undefined;
  const tail = tree.children.at(-1);
  if (tail === undefined || isSplit(tail) || tail.id === focus) return undefined;
  return { ...tree, children: tree.children.slice(0, -1) };
}

/**
 * The tree with its tail — the region under the others — at the height that
 * leaves the regions above the rows they need (`rowsWanted`), when it can give
 * them and keep its own; `undefined` when nothing above is short of rows, or
 * the tail cannot give them.
 */
function yielded(tree: Region, view: View, boxes: ReadonlyMap<string, Box>): Region | undefined {
  if (!isSplit(tree) || tree.split !== "rows") return undefined;
  const tail = tree.children.at(-1);
  if (tail === undefined || isSplit(tail)) return undefined;
  const has = boxes.get(tail.id);
  const content = view.panes[tail.id];
  if (has === undefined || content === undefined) return undefined;
  const short = Math.max(
    0,
    ...[...boxes].filter(([id]) => id !== tail.id).map(([id, box]) => {
      const above = view.panes[id];
      return above === undefined ? 0 : rowsWanted(above, box.width, view.screen) - box.height;
    }),
  );
  const keep = has.height - short;
  if (short === 0 || keep < rowsWanted(content, has.width, view.screen)) return undefined;
  return { ...tree, children: [...tree.children.slice(0, -1), { ...tail, min: keep, max: keep }] };
}

/** Whether every one of these boxes has the rows its region needs to show what is in it (`rowsWanted`). */
function everyShows(view: View, boxes: ReadonlyMap<string, Box>): boolean {
  return [...boxes].every(([id, box]) => {
    const content = view.panes[id];
    return content === undefined || box.height >= rowsWanted(content, box.width, view.screen);
  });
}

/**
 * Whether every region of a screen would be drawn with a row of what is in it
 * (W2-41, W2U-51): two borders, its title, and at least one row under that —
 * and its footer's row, when it has one.
 *
 * Something drawn over the screen — the request overlay — takes its rows from
 * the body, and the regions are drawn in what is left. W2-41 drew the screen
 * behind a request as one line below 8 body rows, a number, and a taller
 * terminal left 8 to 12: the solver gave the top regions two of them, and they
 * were drawn as their borders alone, at 80×26, 100×30, 119×30, and at 80×30 on
 * Access with its inspector opened below. So the question is asked of the
 * layout that would be drawn, at any size, rather than of a number of rows.
 */
export function regionsShowContent(view: View, columns: number, rows: number, focus: string): boolean {
  // Asked only behind the request box, which holds the keys (W5-882).
  const layout = regionsLayout(view, columns, rows, focus, false, true);
  const drawn = drawnView(view, layout.collapsed);
  // The tree's own floor of three rows can take more than there is.
  if (layout.bodyRows + layout.openHeight + layout.noticeRows > rows) return false;
  // A zero state is shown whole or not at all (W2U-53): cut, it lost its next action.
  const roomFor = (id: string, width: number, height: number): boolean => {
    const content = drawn.panes[id];
    return content === undefined || height >= rowsWanted(content, width, view.screen);
  };
  if (layout.showsCollapsed && !roomFor(focus, columns, layout.openHeight)) return false;
  return [...layout.boxes].every(([id, box]) => roomFor(id, box.width, box.height));
}

/**
 * The line that says which panes have no room at this width, and how to open
 * them (T10.4, P9-F4), in at most `room` columns.
 *
 * By the number and title the pane is drawn with, whole, the first way that
 * fits (W3A-87): it said "inspector collapsed at 60 cols · press its number to
 * open it below" — the cockpit's id for the pane, which no pane is titled, a
 * number it did not give, and 67 columns, so at 60 to 66 it was cut. A title
 * that does not fit gives way to "here" first, and then to the pane's number
 * alone, never cut.
 */
export function noRoomNotice(panes: ReadonlyArray<{ readonly number: number; readonly title: string; readonly holds?: { readonly says: string; readonly are: boolean } | undefined }>, room: number): string {
  const numbered = panes.filter((one) => one.number > 0);
  if (numbered.length === 0) return "";
  const both = (words: readonly string[]): string => (words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words.at(-1)!}`);
  const keys = numbered.map((one) => String(one.number));
  /*
   * In a person's words (W5-427): what is hidden, and the one key that shows
   * it. "Pane 3, Request from …, has no room at this width · press 3 to open
   * it below" was the cockpit's jargon. A title is quoted, so a pane called
   * You is not read as a person (W5-321); a pane with no title, and titles
   * that do not fit, are said as parts of the screen, never cut (W3A-87).
   */
  const show = keys.length === 1 ? `press ${keys[0]!} to show it` : `press ${keys.slice(0, -1).join(", ")} or ${keys.at(-1)!} to show one`;
  const is = numbered.length === 1 ? "is" : "are";
  const count = ["One", "Two", "Three", "Four", "Five"][numbered.length - 1] ?? String(numbered.length);
  const parts = `${count} part${numbered.length === 1 ? "" : "s"} of the screen`;
  const quoted = both(numbered.map((one) => `“${one.title}”`));
  const titled = numbered.every((one) => one.title !== "");
  /*
   * One pane, by what it holds where the pane says so (W5-830): "“You” is
   * hidden at this width" read as if the person were, and said nothing of who
   * answers or this computer's permissions, which pane 3 holds.
   */
  const holds = numbered.length === 1 ? numbered[0]!.holds : undefined;
  const held = holds === undefined ? [] : [`${holds.says} ${holds.are ? "are" : "is"} hidden at this width · press ${keys[0]!} to show ${holds.are ? "them" : "it"}`, `${holds.says} ${holds.are ? "are" : "is"} hidden · press ${keys[0]!} to show ${holds.are ? "them" : "it"}`];
  const candidates = [
    ...held,
    ...(titled ? [`${quoted} ${is} hidden at this width · ${show}`, `${quoted} ${is} hidden · ${show}`] : []),
    `${parts} ${is} hidden at this width · ${show}`,
    `${parts} ${is} hidden · ${show}`,
    `${show.charAt(0).toUpperCase()}${show.slice(1, show.lastIndexOf(" to show"))} to show what is hidden`,
  ];
  return candidates.find((one) => columnsOf(one) <= room) ?? candidates.at(-1)!;
}

/**
 * Draw a solved tree.
 *
 * The boxes are solved first — that is the arithmetic, and it is tested without
 * a terminal — and then the same tree is walked to place them. Ink is told a
 * width and a height for every box and asked to grow nothing, which is what the
 * TV-T00 spike established it will do exactly.
 */
export function Regions(props: RegionsProps): React.JSX.Element {
  const { collapsed, showsCollapsed, openHeight, noticeRows, bodyRows, tree, boxes: drawnBoxes } = regionsLayout(props.view, props.columns, props.rows, props.focus, true, props.keysHeld === true);
  const placed = place(tree, props.columns, bodyRows);
  props.onBoxes?.(drawnBoxes);
  /** The rows read into the cursor's line, while the cursor is still on the line they were read in. */
  const readInto = (region: string): number => {
    const read = props.lineScroll?.[region];
    return read !== undefined && read.line === (props.cursor[region] ?? 0) ? read.rows : 0;
  };

  const drawRegion = (node: Placed, key: string): React.JSX.Element | null => {
    const { region, box } = node;
    if (isSplit(region)) {
      const children = node.children
        .map((child, at) => drawRegion(child, `${key}.${at}`))
        .filter((one): one is React.JSX.Element => one !== null);
      if (children.length === 0) return null;
      return (
        <InkBox
          key={key}
          flexDirection={region.split === "columns" ? "row" : "column"}
          width={box.width}
          height={box.height}
          flexGrow={0}
          flexShrink={0}
          overflow="hidden"
        >
          {children}
        </InkBox>
      );
    }
    const content = props.view.panes[region.id];
    if (content === undefined) return null;
    const number = props.view.focusOrder.indexOf(region.id);
    /* The key is the cockpit's and the word is the registry's (TV-01). */
    const next = offersOf(content, props.screen);
    return (
      <Frame
        key={region.id}
        box={box}
        {...(next.length === 0 ? {} : { next })}
        {...(number >= 0 ? { number: number + 1 } : {})}
        title={content.title}
        focused={props.focus === region.id}
        content={content}
        cursor={props.cursor[region.id] ?? 0}
        scroll={readInto(region.id)}
        hidden={collapsed}
        onDrawn={(drawn) => props.onDrawn?.(region.id, drawn)}
      />
    );
  };

  return (
    <InkBox flexDirection="column" width={props.columns} flexShrink={0}>
      {drawRegion(placed, "r")}
      {/*
        Why there are three regions and not four, in words (T10.4, P9-F4). Not in
        the status bar: at a hundred columns the sentence would push the project
        and the screen off the end, which is the defect this is about one row up.
      */}
      {/*
        Not while the request box holds the keys (W5-843): over the box, at
        111x33, it said "“Request from Claude Code” is hidden · press 3",
        which the box showed, and 3 did nothing there. Its row is the panes'
        then (W5-882).
      */}
      {noticeRows === 1 ? (
        <Text {...ink(CHROME.dim)} wrap="truncate-end">
          {` ${noRoomNotice(
            collapsed.map((id) => ({ number: props.view.focusOrder.indexOf(id) + 1, title: props.view.panes[id]?.title ?? "", holds: props.view.panes[id]?.holds })),
            props.columns - 1,
          )}`}
        </Text>
      ) : null}
      {showsCollapsed ? (
        <Frame
          box={{ x: 0, y: 0, width: props.columns, height: openHeight }}
          number={props.view.focusOrder.indexOf(props.focus) + 1}
          title={props.view.panes[props.focus]?.title ?? props.focus}
          focused
          content={props.view.panes[props.focus] ?? { title: "", lines: [], empty: "" }}
          cursor={props.cursor[props.focus] ?? 0}
          scroll={readInto(props.focus)}
          hidden={collapsed}
          onDrawn={(drawn) => props.onDrawn?.(props.focus, drawn)}
        />
      ) : null}
    </InkBox>
  );
}
