/**
 * The widgets (TV-T05, TV-04, TV-06).
 *
 * One rule, and everything else follows from it: **a widget given a height draws
 * exactly that many lines.** The old cockpit's panes were as tall as their
 * contents, so an empty project drew ten rows and left thirty of black, and a
 * pane with more rows than the terminal pushed the pane below it off the bottom.
 * A widget here is handed a `Box` by `solve()` and fills it — padding when it
 * has too little, windowing when it has too much, and saying so either way.
 *
 * The rows themselves are `rows.ts`'s `PaneContent`, unchanged: what a screen
 * shows is still the view's business and the cells still go through `budget()`.
 */
import { Box as InkBox, Text } from "ink";
import { budget, columnsOf, cutInMiddle, sliceColumns, wrap, wrapArguments } from "./layout.js";
import type { Box } from "./regions.js";
import { cursorLine, type Cell, type Line, type PaneContent } from "./rows.js";
import type { RailEntry } from "./rail.js";
import { colourOf } from "./panes.js";
import { CHROME, ink, inkBg } from "./theme.js";

/**
 * `"a string"` cut to `width` columns, padded to it, so a line is exactly as
 * wide as it claims — in the columns a terminal gives it, two for a wide
 * character (W3A-50), not in UTF-16 units.
 */
export const fit = (text: string, width: number): string => {
  if (width <= 0) return "";
  const wide = columnsOf(text);
  if (wide <= width) return `${text}${" ".repeat(width - wide)}`;
  const kept = sliceColumns(text, Math.max(0, width - 1));
  return `${kept}…${" ".repeat(Math.max(0, width - 1 - columnsOf(kept)))}`;
};

/** The columns one line's cells take inside `width`: each drawn cell, and a space between two. */
function cellsWidth(line: readonly Cell[], width: number): number {
  const drawn = budget(line, width).filter((size) => size > 0);
  return drawn.reduce((sum, size) => sum + size, Math.max(0, drawn.length - 1));
}

/** One line's cells, laid out inside `width`. Nothing may draw past it. */
function cells(line: readonly Cell[], width: number): React.JSX.Element[] {
  const sizes = budget(line, width);
  let drawn = false;
  return line.map((cell, at) => {
    const size = sizes[at] ?? 0;
    if (size === 0) return <Text key={at} />;
    // A name keeps both its ends (W5-290); anything else is cut at its end.
    const body = fit(cell.cut === "middle" ? cutInMiddle(cell.text, size) : cell.text, size);
    const separator = drawn;
    drawn = true;
    return (
      <Text
        key={at}
        {...(cell.tone !== undefined
          ? { color: colourOf(cell.tone) }
          : cell.dim === true
            ? { color: "gray" }
            : {})}
      >
        {separator ? ` ${body}` : body}
      </Text>
    );
  });
}

/**
 * One line as the rows it is drawn on (W2-25).
 *
 * A line is one row, cut to fit, unless it is a sentence (`wrap`): then its
 * growing cell is wrapped to the width the budget gives it, and the rows under
 * the first leave the other cells' columns blank — a hanging indent, so a
 * `key value` line still reads as one. Each row keeps the first row's widths,
 * so the budget lays every one of them out the same way.
 */
export function rowsOf(line: Line, width: number): readonly Line[] {
  if (line.fold === true && line.cells.length > 0) return folded(line, width);
  if ((line.wrap !== true && line.wrap !== "arguments") || line.cells.length === 0) return [line];
  const sizes = budget(line.cells, width);
  const grows = line.cells.map((cell) => cell.grow === true).lastIndexOf(true);
  const at = grows < 0 ? line.cells.length - 1 : grows;
  if (line.under !== undefined && at > 0 && (sizes[at] ?? 0) < line.under) return underneath(line, at, width);
  // A name is cut in its middle, never broken onto rows (W5-290).
  if (line.cells[at]!.cut === "middle") return [line];
  // A command breaks only between its arguments (W2U-15); a sentence between its words.
  const parts = (line.wrap === "arguments" ? wrapArguments : wrap)(line.cells[at]!.text, Math.max(1, sizes[at] ?? 1));
  if (parts.length <= 1) return [line];
  return parts.map((part, row) => ({
    key: row === 0 ? line.key : `${line.key}~${String(row)}`,
    /*
     * The first row's growing cell still grows (W3A-87): laid out a column
     * narrower than the row it is drawn on, a line whose growing cell came
     * before a fixed one drew that one a column left of the unwrapped rows
     * above and below it — "An app on this  unknown" under "A page   unknown".
     */
    cells: line.cells.map((cell, index) => ({ ...cell, text: index === at ? part : row === 0 ? cell.text : "", width: sizes[index] ?? 0, grow: row === 0 && index === at && cell.grow === true })),
    ...(row === 0 && line.select !== undefined ? { select: line.select } : {}),
    // Every row of an ask is part of it: read whole is every one of them on screen (W2U-47).
    ...(line.ask === undefined ? {} : { ask: line.ask }),
  }));
}

/**
 * A sentence too narrow to read beside its name, put under it (W5-292): the
 * name and the cells before the sentence on a row of their own, then the
 * sentence wrapped at the pane's width, two columns in, as what folds under a
 * name in Agents is (W5-290). A note with nothing before its sentence goes
 * there too, so it stays with the sentence above it. Every table of these lays
 * out the same way at a width, since the column the sentence had is the same
 * on every row of it.
 */
function underneath(line: Line, at: number, width: number): readonly Line[] {
  const { under: _under, ...plain } = line;
  const head: Line = { ...plain, cells: line.cells.map((cell, index) => (index === at ? { ...cell, text: "" } : cell)), wrap: false };
  const { width: _width, ...sentence } = line.cells[at]!;
  const rows = rowsOf({ key: `${line.key}~under`, cells: [{ text: "", width: 1 }, { ...sentence, grow: true }], wrap: true, ...(line.ask === undefined ? {} : { ask: line.ask }) }, width);
  // A note under a name has nothing before its sentence: it goes under the name, with no blank row of its own.
  return line.cells.slice(0, at).every((cell) => cell.text === "") ? rows.map((row, index) => (index === 0 && line.select !== undefined ? { ...row, select: line.select } : row)) : [head, ...rows];
}

/**
 * A row of a table that is never cut (W3B-96): one row where every cell fits
 * whole, and otherwise its growing cell wrapped, with each cell after it
 * wrapped on rows of its own under it, in the growing cell's column — so a
 * permission and how long it lasts are both read whole at every width. A name
 * cut in its middle (W5-290) is as whole as it gets in its column, and does
 * not fold the row; where the growing cell is the first, as an agent's name
 * is in Agents, what goes under it is two columns in, so "connected" under
 * "p2b-agent-screens-2" is not read as another agent's name.
 */
function folded(line: Line, width: number): readonly Line[] {
  const { fold: _fold, ...plain } = line;
  const sizes = budget(line.cells, width);
  const grows = line.cells.map((cell) => cell.grow === true).lastIndexOf(true);
  const at = grows < 0 ? line.cells.length - 1 : grows;
  // As wide as its table's widest needs, or every row of it does not fold alike (W5-323).
  const roomy = (sizes[at] ?? 0) >= (line.foldBelow ?? 0);
  if (roomy && line.cells.every((cell, index) => (cell.cut === "middle" && index !== at) || columnsOf(cell.text) <= (sizes[index] ?? 0))) return [plain];
  // Its narrower forms, each as its table's rows take it, before it folds (W5-902).
  for (const [rank, below] of (line.foldNarrower ?? []).entries()) {
    const { foldNarrower: _forms, ...rest } = line;
    const narrower: Line = { ...rest, foldBelow: below, cells: line.cells.map((cell) => (cell.narrower === undefined ? cell : { ...cell, text: cell.narrower[Math.min(rank, cell.narrower.length - 1)]! })) };
    const one = folded(narrower, width);
    if (one.length === 1) return one;
  }
  const before = at === 0 ? [{ text: "", width: line.foldIndent ?? 1 }] : line.cells.slice(0, at).map((cell) => ({ ...cell, text: "" }));
  const head = rowsOf({ ...plain, cells: line.cells.slice(0, at + 1), wrap: true }, width);
  const under = line.cells
    .slice(at + 1)
    .filter((cell) => cell.text !== "")
    .flatMap((cell, index) => {
      const { width: _width, ...rest } = cell;
      return rowsOf({ key: `${line.key}~under${String(index)}`, cells: [...before, { ...rest, grow: true }], wrap: true, ...(line.ask === undefined ? {} : { ask: line.ask }) }, width);
    });
  return [...head, ...under];
}

/**
 * What a frame put on screen (W2U-47): every row its lines were laid out on,
 * at the width they were laid out at — a line wraps onto other rows at another
 * — and which of those rows are drawn now. Reported by the frame that drew
 * them, as the boxes are for the mouse: what counts is what was in front of a
 * person, not what a renderer expects a pane to hold.
 */
export interface FrameDrawn {
  readonly width: number;
  /** `of`: the key of the line a note's row is under (W5-273), read as part of that line. */
  readonly rows: ReadonlyArray<{ readonly key: string; readonly ask?: Line["ask"]; readonly of?: string; readonly line: number }>;
  /** The rows on screen now are `rows.slice(from, to)`. */
  readonly from: number;
  readonly to: number;
}

/**
 * Which slice of a list to draw so the cursor is on screen.
 *
 * One implementation for every widget that scrolls, because a pane that scrolled
 * differently would be a pane where `j` did something else.
 */
export function window(cursor: number, total: number, height: number): number {
  if (total <= height) return 0;
  return Math.max(0, Math.min(cursor - Math.floor(height / 2), total - height));
}

/** Where the view is, in a list too long to draw: `▓` over `░`, one column wide. */
export function scrollbar(start: number, shown: number, total: number, height: number): string[] {
  if (total <= shown || height <= 0) return Array.from({ length: height }, () => " ");
  const thumb = Math.max(1, Math.round((shown / total) * height));
  const top = Math.min(height - thumb, Math.round((start / total) * height));
  return Array.from({ length: height }, (_, at) => (at >= top && at < top + thumb ? "▓" : "░"));
}

/**
 * The lines a pane draws at this size (W5-712): a note said for a pane that has
 * no room is left out where that pane is drawn, and the cursor stays on its
 * own line among the rest.
 */
export function drawnWhere(content: PaneContent, hidden: readonly string[], cursor = 0): { content: PaneContent; at: number } {
  const left = (line: Line): boolean => line.whereHidden !== undefined && !hidden.includes(line.whereHidden);
  if (!content.lines.some(left)) return { content, at: cursor };
  return { content: { ...content, lines: content.lines.filter((line) => !left(line)) }, at: cursor - content.lines.slice(0, cursor).filter(left).length };
}

/**
 * The lines a pane draws, less the notes that yield (W5-65), where leaving
 * them out is what keeps the notice at the list's top in view with the
 * cursor's line whole. One agent's two requests each say under their row what
 * they would do; under a person's pause in a 100x30 pane, the pause, the two
 * requests and their notes were nine rows for seven, and the pause went off
 * the top (W5-84): what a person must read first. The cursor's own note goes
 * last. Where even without them the notice cannot stay, nothing is left out:
 * the list scrolls past the notice as it did, notes and all.
 */
function yielded(content: PaneContent, cursor: number, width: number, height: number): { content: PaneContent; at: number } {
  const lines = content.lines;
  const notice = lines[0]?.inert === true && lines[0].note !== true;
  if (!notice || !lines.some((line) => line.yields === true)) return { content, at: cursor };
  /* The lines kept, the cursor's place among them, and whether the list's top through the cursor's line and its notes fits. */
  const keep = (drop: (line: Line, at: number) => boolean): { lines: readonly Line[]; at: number; fits: boolean } => {
    const kept = lines.filter((line, at) => !drop(line, at));
    const at = cursor - lines.slice(0, cursor).filter((line, index) => drop(line, index)).length;
    let end = at;
    while (end + 1 < kept.length && kept[end + 1]!.note === true) end += 1;
    const used = kept.slice(0, end + 1).reduce((sum, line) => sum + rowsOf(line, width).length, 0);
    return { lines: kept, at, fits: used <= height };
  };
  const all = keep(() => false);
  if (all.fits) return { content, at: cursor };
  /* The notes under the cursor's line are the ones right after it. */
  let mine = cursor;
  while (mine + 1 < lines.length && lines[mine + 1]!.note === true) mine += 1;
  for (const drop of [(line: Line, at: number) => line.yields === true && (at <= cursor || at > mine), (line: Line) => line.yields === true]) {
    const tried = keep(drop);
    if (tried.fits) return { content: { ...content, lines: tried.lines }, at: tried.at };
  }
  return { content, at: cursor };
}

export interface FrameProps {
  readonly box: Box;
  /** What a zero state offers, already resolved to a key and a word. */
  readonly next?: ReadonlyArray<{ key: string; label: string }>;
  readonly number?: number;
  readonly title: string;
  readonly focused: boolean;
  readonly content: PaneContent;
  readonly cursor: number;
  /** Draw the cursor row highlighted; false while another region has focus. */
  readonly showCursor?: boolean;
  /** Rows read into the cursor's line, where it is taller than the list (found fixing W3A-88). */
  readonly scroll?: number;
  /** The panes with no room at this size, whose notes this one says (W5-712). */
  readonly hidden?: readonly string[];
  /** Told what this frame drew, each time it draws (W2U-47). */
  readonly onDrawn?: (drawn: FrameDrawn) => void;
}

/**
 * A bordered region that fills its box exactly.
 *
 * The border takes two columns and two rows, and a gutter each side two more
 * columns — the left one the cursor's mark (W5-322), drawn by hand; a
 * footer takes one row when there is one. Everything else is the list, padded
 * with blank lines to the bottom of the box — which is the whole of TV-04, and
 * the reason `height` is a number here rather than something Ink decides.
 */
export function Frame(props: FrameProps): React.JSX.Element {
  const { box } = props;
  const inner = Math.max(1, box.width - 4);
  const footerRows = props.content.footer === undefined ? 0 : 1;
  const rows = Math.max(1, box.height - 2 - footerRows);
  // The notes a short pane leaves out to keep its notice in view (W5-65), and the line the cursor is on among what is left.
  // What is said for a pane with no room, only where it has none (W5-712).
  const here = drawnWhere(props.content, props.hidden ?? [], cursorLine(props.content.lines, props.cursor));
  const { content, at: kept } = yielded(here.content, here.at, inner - 2, Math.max(1, rows - 1));
  // Drawn on the line it is on, never on a notice it passes over (W3B-106).
  const cursor = cursorLine(content.lines, kept);

  /*
   * The rows the lines are drawn on: one each, and a sentence on as many as
   * it needs (W2-25). A sentence is laid out a column narrower than the pane,
   * and two when the scrollbar takes one too: the column the cursor's bar
   * took before it moved into the gutter (W5-322), kept so that no sentence
   * is wrapped anew and its end never meets the bar. The cursor is a line's, and
   * every row of its line is drawn as the cursor's.
   */
  const laidOut = (width: number): Array<{ row: Line; line: number }> =>
    content.lines.flatMap((line, at) => rowsOf(line, width).map((row) => ({ row, line: at })));
  /*
   * The title takes the first of `rows`, and the list the rest. The window was
   * counted in all of them and one fewer drawn, so at the end of a list the
   * last row — the cursor's — was never on screen, and a list one row too
   * long drew no bar and lost its last row (found fixing W3A-88).
   */
  const listRows = Math.max(1, rows - 1);
  const narrow = laidOut(inner - 1);
  const visual = narrow.length > listRows ? laidOut(inner - 2) : narrow;
  const total = visual.length;
  const cursorRow = visual.findIndex((one) => one.line === cursor);
  /* The line each line is read with: its own, or for a note the line it is under (W5-273). */
  const owner: number[] = [];
  content.lines.forEach((line, at) => owner.push(line.note === true && at > 0 ? owner[at - 1]! : at));
  /*
   * The cursor's line whole, where it fits (found fixing W3A-88): centred on
   * its first row, a sentence wrapped onto more rows than half the window was
   * drawn with its end below the frame, and `j` went on to the next line.
   */
  const cursorEnd = visual.findLastIndex((one) => owner[one.line] === cursor);
  const centred = window(cursorRow < 0 ? cursor : cursorRow, total, listRows);
  /*
   * And a line taller than the list read a row at a time, from its top: `j`
   * reads on through it before the cursor leaves it, `k` back.
   */
  const placed =
    cursorRow < 0
      ? centred
      : cursorEnd - cursorRow >= listRows
        ? Math.min(cursorRow + Math.max(0, props.scroll ?? 0), cursorEnd - listRows + 1)
        : cursorEnd >= centred + listRows
          ? cursorEnd - listRows + 1
          : centred;
  /*
   * A notice the cursor passes over, right above the cursor's line, is drawn
   * from its first row wherever it fits with that line (W5-84): centred on
   * the request under it, Access's panel 2 began mid-sentence — "computer.
   * Agents' clicks and keys…", its "Paused: someone is using this" above
   * the frame.
   */
  let notice = cursorRow;
  // A notice of the list's own, not a note under the line before (W5-273).
  while (notice > 0 && content.lines[visual[notice - 1]!.line]?.inert === true && content.lines[visual[notice - 1]!.line]?.note !== true) notice -= 1;
  const noticed = cursorRow >= 0 && notice < cursorRow && placed > notice && cursorEnd - notice < listRows ? notice : placed;
  /*
   * Nor does the window begin inside any line it can draw from its first row
   * with the cursor's (W5-65): with the cursor moved to the second of two
   * requests, the one an answer box opened on, centring began panel 2 at
   * "left alone.", the last row of the pause above them.
   */
  let begins = noticed;
  while (cursorRow >= 0 && begins > 0 && visual[begins - 1]!.line === visual[noticed]!.line) begins -= 1;
  const fitted = cursorEnd - begins < listRows ? begins : noticed;
  /*
   * A waiting request stays in view while a row under it is chosen (W5-429):
   * centred on a permission under three requests, the window put the first
   * request, the one the inspector shows and d answers, off the top of
   * Waiting at 120x40, where every request fits with the permission. Under a
   * request, the window scrolls only as far as the cursor's line needs, and
   * begins at a line's first row.
   */
  const underRequest = cursorRow > 0 && visual.slice(0, cursorRow).some((one) => content.lines[one.line]?.key.startsWith("request:") === true);
  let least = Math.max(0, cursorEnd - listRows + 1);
  while (least > 0 && least < cursorRow && owner[visual[least]!.line] === owner[visual[least - 1]!.line]) least += 1;
  const start = underRequest && least < fitted ? least : fitted;
  /*
   * A sentence the window's edge cuts is drawn whole or not at all (W5-1089):
   * at 120x40 Access's Known programs note ended "Ask or Deny only: any
   * program can call / itself this; pair the agent to allow" over the
   * border, and a person read half an instruction. The rows of a line other
   * than the cursor's that the edge would cut are left blank; the scrollbar
   * says there is more, and `j` brings it in whole. The cursor's own line is
   * read a row at a time where it is taller than the list (above).
   */
  const end = Math.min(total, start + listRows);
  const blank = new Set<number>();
  const notCursors = (at: number): boolean => owner[visual[at]!.line] !== cursor;
  if (end < total && end > start && visual[end]!.line === visual[end - 1]!.line && notCursors(end - 1)) {
    for (let at = end - 1; at >= start && visual[at]!.line === visual[end]!.line; at -= 1) blank.add(at);
  }
  if (start > 0 && start < end && visual[start]!.line === visual[start - 1]!.line && notCursors(start)) {
    for (let at = start; at < end && visual[at]!.line === visual[start - 1]!.line; at += 1) blank.add(at);
  }
  const drawnRows = visual
    .slice(start, start + listRows)
    .map((one, at) => (blank.has(start + at) ? { ...one, row: { ...one.row, cells: one.row.cells.map((cell) => ({ ...cell, text: "" })) } } : one));
  /*
   * A request's card read a row at a time keeps its first row, the asker's
   * name, at the top of the pane (W5-1137; PA rule W5-933): at 80x24 with two
   * requests waiting, Down read on through a card taller than the pane and
   * dropped the name while the foot still offered "a allow". The rows under it
   * go on scrolling, so `j` still reaches the card's last row.
   */
  const pinned = cursorRow >= 0 && start > cursorRow && listRows > 1 && content.lines[cursor]?.key.startsWith("request:") === true;
  const shown = pinned ? [visual[cursorRow]!, ...drawnRows.slice(1)] : drawnRows;
  const bar = scrollbar(start, listRows, total, listRows);
  const gutter = total > listRows;
  const body = Math.max(1, inner - (gutter ? 1 : 0));
  /* What is on screen is what is drawn below. */
  props.onDrawn?.({
    width: visual === narrow ? inner - 1 : inner - 2,
    rows: visual.map(({ row, line }) => ({
      key: row.key,
      ...(row.ask === undefined ? {} : { ask: row.ask }),
      ...(owner[line] === line ? {} : { of: content.lines[owner[line]!]!.key }),
      // The pane's line it is read with, among all its lines (W5-480): what a click on this row chooses.
      line: props.content.lines.indexOf(content.lines[owner[line]!]!),
    })),
    from: total === 0 ? 0 : start,
    to: total === 0 ? 0 : Math.min(total, start + listRows),
  });

  const drawn: React.JSX.Element[] = [];
  if (total === 0) {
    /*
     * A zero state says what is not here *and what changes it* (TV-06). An empty
     * box that says "no bindings yet" and stops is the dead end SF-17 removes
     * from the app; the cockpit is held to the same rule.
     *
     * Wrapped, not cut (design §16.1; W2-25): what changes it is the end of the
     * sentence, and cut to one row it was the part a person never saw — "No
     * agent is connected. Choo…" at every size, in a tree pane of 34 columns at
     * the most. Only a box too short for the whole sentence ends it with `…`.
     */
    const offers = props.next ?? [];
    const room = Math.max(1, rows - 1 - offers.length);
    const said = wrap(content.empty, inner);
    const lines = said.length <= room ? said : [...said.slice(0, room - 1), said.slice(room - 1).join(" ")];
    lines.forEach((one, at) =>
      drawn.push(
        <Text key={at === 0 ? "empty" : `empty-${String(at)}`} {...ink(CHROME.dim)}>
          {` ${fit(one, inner)}`}
        </Text>,
      ),
    );
    for (const one of offers) {
      drawn.push(
        <Text key={`next-${one.key}`}>
          {" "}
          <Text
            {...inkBg(CHROME.accent)}
            {...ink(CHROME.accentInk)}
          >{` ${one.key} `}</Text>
          <Text {...(CHROME.fg2 === undefined ? {} : { color: CHROME.fg2 })}>
            {fit(`  ${one.label}`, Math.max(0, inner - one.key.length - 2))}
          </Text>
        </Text>,
      );
    }
  } else {
    shown.forEach(({ row, line }, at) => {
      /*
       * Never a notice (W3B-106), even where the pane holds nothing else and
       * the cursor has nowhere to go (W5-260): "What agents may do · 0" drew
       * a key that may be held down as the chosen row, ▌ on each of its rows.
       */
      const current = props.showCursor !== false && props.focused && line === cursor && content.lines[line]?.inert !== true;
      /*
       * The mark is in the gutter every row has, the column between the
       * border and the text (W5-322): it took a column of the chosen row, so
       * "▌The screen           Off" sat a column right of "The pointer
       * Allowed" under it. The artboards' `.cur` bar is down the left edge of
       * the row's box, in its padding, and its text stays where it is.
       */
      const width = body;
      /*
       * The bar at the pane's edge, whatever is in the row (W3A-87): a row as
       * wide as its text — a heading, a list whose columns do not fill the
       * pane — drew it right after the text, "PROJECT▓", as if it were part
       * of the word.
       */
      const pad = gutter ? Math.max(0, width - cellsWidth(row.cells, width)) : 0;
      drawn.push(
        <Text key={row.key}>
          <Text {...(current ? { backgroundColor: "#231d3a", bold: true } : {})}>
            {current ? "▌" : " "}
            {cells(row.cells, width)}
          </Text>
          {pad > 0 ? " ".repeat(pad) : ""}
          {gutter ? <Text {...ink(CHROME.dim)}>{bar[at] ?? " "}</Text> : null}
        </Text>,
      );
    });
  }
  /* Pad to the bottom: this is the line that stops the black rectangle. */
  for (let at = drawn.length; at < rows; at += 1) {
    drawn.push(<Text key={`pad-${at}`}>{" ".repeat(inner + 2)}</Text>);
  }

  return (
    <InkBox
      flexDirection="column"
      borderStyle={props.focused ? "bold" : "single"}
      {...(CHROME.accent === undefined
        ? {}
        : { borderColor: props.focused ? CHROME.accent : CHROME.line })}
      paddingX={0}
      width={box.width}
      height={box.height}
      flexGrow={0}
      flexShrink={0}
      overflow="hidden"
    >
      <Text {...ink(CHROME.dim)}>
        {" "}
        {props.number === undefined ? null : (
          <Text {...ink(CHROME.accent)}>{props.number} </Text>
        )}
        {fit(props.title, inner - (props.number === undefined ? 0 : 2)).trimEnd()}
      </Text>
      {drawn.slice(0, Math.max(0, rows - 1))}
      {content.footer === undefined ? null : (
        <Text
          {...(content.footer.tone === undefined
            ? { color: "gray" }
            : { color: colourOf(content.footer.tone) })}
        >
          {` ${fit(content.footer.text, inner)}`}
        </Text>
      )}
    </InkBox>
  );
}

/**
 * `text` in at most `room` columns, "…" last — cut at a word's end when one
 * is in its second half — and never under four columns and the "…" (W2U-52).
 * Columns as a terminal counts them, and whole characters (W3A-50): a wide
 * one is two, and an emoji is never cut in half.
 */
export function shortened(text: string, room: number): string {
  const keep = Math.max(4, room - 1);
  if (keep + 1 >= columnsOf(text)) return text;
  let kept = sliceColumns(text, keep);
  const space = kept.lastIndexOf(" ");
  if (space >= 0 && columnsOf(kept.slice(0, space)) >= Math.ceil(keep / 2)) kept = kept.slice(0, space);
  return `${kept.trimEnd()}…`;
}

/** Words a title does not end on: "Agents and" names nothing. */
const JOINING = new Set(["a", "an", "and", "for", "in", "of", "on", "or", "the", "to", "with"]);

/** `title` in at most `room` columns by its first words — never one cut, never ending on a joining word — or `undefined` when its first is too long. */
function wholeWords(title: string, room: number): string | undefined {
  const words = title.split(" ");
  while (words.length > 0 && (columnsOf(words.join(" ")) > room || JOINING.has((words.at(-1) ?? "").toLowerCase()))) words.pop();
  return words.length === 0 ? undefined : words.join(" ");
}

/**
 * One line: what this is, where, and what it is doing.
 *
 * The right-hand side is never what gets cut. It carries the size the frame was
 * drawn at, and T10.4 wants a capture to say that whatever else is on the line —
 * the old header put the size after the name for the same reason, and then let a
 * long project path push it off the end anyway. So the right is measured first
 * and the left takes what is left over.
 */
export function StatusBar(props: {
  readonly width: number;
  readonly left: readonly string[];
  /**
   * Whether the left's last part is kept as the title is, the right giving
   * way for it first (W5-1208; AX-04): "no project open" in the project's
   * place. At 80x24 with two agents connected and two sessions open it was
   * the first thing given up, and the header read "yam Session ● 2 agents
   * connected · ^x stop 2 sessions open live 80×24", nothing saying that
   * no project was open.
   */
  readonly keepLeft?: boolean;
  readonly right: readonly string[];
  /**
   * Right-hand items that may go, first to last, when the line does not fit
   * (W2-43): at 80 columns with the chip shown the right was wider than the
   * terminal, and what fell off its end was the size. The size and the chip are
   * never in this list.
   */
  readonly drop?: readonly string[];
  /** The item of `drop` that gives way only after the chip has said itself in fewer words (W5-801): a stream in trouble. */
  readonly before?: string;
  /**
   * Words inside one right-hand item that may be shortened, first to last,
   * when dropping was not enough (W2U-52): the agent's own name in the chip,
   * then what it is using. Never the key and its word, never the size.
   */
  readonly shorten?: {
    readonly item: string;
    readonly parts: readonly string[];
    /**
     * The same item in fewer words, each whole, first to last (W4-61): tried
     * when nothing above made the line fit, and the last is cut before its key
     * rather than lose it. At 80 columns the held chip's instruction was cut
     * mid-word and `^x stop` and the size fell off the line's end.
     */
    readonly instead?: readonly string[];
  };
}): React.JSX.Element {
  const name = props.left[0] ?? "";
  let items = [...props.right];
  /*
   * The screen's title is kept whole too: room for it is part of fitting
   * (CA-X04). Everything here is in the columns a terminal gives it (W3A-50):
   * counted in UTF-16 units, an agent named in Chinese or Japanese made the
   * line wider than the terminal, and what Ink cut off its end was the size,
   * and at 80 columns "^x stop".
   */
  const title = columnsOf((props.keepLeft === true ? props.left.slice(1) : props.left.slice(1, 2)).join("  "));
  /*
   * A space each side, one after the name, and `gap` between the halves: two
   * where something is given up for them, one where the chip's words that
   * name its agent are kept whole (W5-945), as the line is drawn and `fits`
   * counts it below. Two there dropped "in TextEdit" from "Claude Code #1 in
   * TextEdit: waits for your hands" at 80 columns, the line a column short.
   */
  const over = (gap = 2): number => columnsOf(items.join("  ")) + columnsOf(name) + title + 3 + gap - props.width;
  /* The chip as it is said now: in fewer words, where a stream in trouble needs their room (W5-801). */
  let chipNow = props.shorten?.item;
  const putChip = (words: string): void => {
    items = items.map((one) => (one === chipNow ? words : one));
    chipNow = words;
  };
  for (const one of props.drop ?? []) {
    if (over() <= 0) break;
    /*
     * A stream in trouble is kept over the chip's longest words (W5-801): at
     * 80 columns "Paused while you use the keyboard or mouse" pushed
     * "offline · ^r" off the line, as it pushed "live" (W5-660), so nothing
     * said that what the cockpit showed was no longer current. The chip says
     * itself in its own fewer words first; where even those leave no room,
     * its longest come back and the item gives way, as before.
     */
    if (one === props.before && chipNow !== undefined) {
      const longest = chipNow;
      for (const words of props.shorten?.instead ?? []) {
        if (over() <= 0) break;
        putChip(words);
      }
      if (over() <= 0) break;
      putChip(longest);
    }
    const at = items.indexOf(one);
    if (at !== -1) items = [...items.slice(0, at), ...items.slice(at + 1)];
  }
  /*
   * Still too long, and the chip names an agent: its fewer words that still
   * name it are tried whole first, beside the whole title (W5-880; W5-660's
   * rule). At 80 columns, with an act waiting, the line read "yam Acce… ●
   * Clau… goes ahead in Text… once your hands are off · ^x stop": the name a
   * person decides Stop on was cut while "Claude Code in TextEdit: waits for
   * your hands" fit whole. The project and "live" give way to it; a name too
   * long for every such form is cut, as below.
   */
  // The first part is whom the chip names: the agent, or what is used where it names no agent.
  const named = (props.shorten?.parts ?? []).find((one) => one !== "");
  if (over(1) > 0 && chipNow !== undefined && named !== undefined) {
    const said = chipNow;
    for (const words of props.shorten?.instead ?? []) {
      if (!words.includes(named) || columnsOf(words) >= columnsOf(said)) continue;
      putChip(words);
      if (over(1) <= 0) break;
    }
    if (over(1) > 0) putChip(said);
  }
  /*
   * Still too long: the chip's own words give way, before the title (W2U-52).
   * An agent names itself, up to 80 characters, and "Visual Studio Code
   * Insiders Agent Extension is using Microsoft Excel · ^x stop" at 80
   * columns pushed the title, the word "stop" and the size off the line, and
   * at 60 ran onto the rail's row; even "Claude Code is using TextEdit" at 60
   * cut the title to "Sess…". So the agent's name is shortened first, then
   * what it is using — each with "…", at a word's end where one is near,
   * never under four letters — and only then is the title cut.
   */
  const shortenedFor = (title: number): string[] => {
    let fitted = [...items];
    const over = (): number => columnsOf(fitted.join("  ")) + columnsOf(name) + title + 4 - props.width;
    const chipAt = chipNow === undefined ? -1 : fitted.indexOf(chipNow);
    // Each part is looked for after the one before it: an agent may be named after what it uses.
    let from = 0;
    for (const part of chipAt === -1 ? [] : (props.shorten?.parts ?? [])) {
      if (over() <= 0) break;
      const chip = fitted[chipAt] ?? "";
      const start = part === "" ? -1 : chip.indexOf(part, from);
      if (start === -1) continue;
      const short = shortened(part, columnsOf(part) - over());
      fitted = [...fitted.slice(0, chipAt), `${chip.slice(0, start)}${short}${chip.slice(start + part.length)}`, ...fitted.slice(chipAt + 1)];
      from = start + short.length;
    }
    return fitted;
  };
  /*
   * The left gives up whole parts, last first — the project before the screen's
   * title — rather than cutting one mid-word (CA-X04): "yam-fixt…" named
   * nothing. A title too long on its own gives up whole words from its end, the
   * same way (W3A-62): at 60 columns beside a chip, Import's was "Import
   * prototype data…", and with every agent stopped "Heal re…" and "Agents …".
   * The rail under the line names the screen whole. A first word too long for
   * the room is given up too, never cut (W5-1157): at 111x33 beside "claude-code's
   * 2 requests wait · Paused: another program is sending keys or clicks", whose
   * words say what an agent is doing and are kept, the title read "yam Ac…".
   * The line says "yam" alone.
   */
  const leftFor = (right: string): string => {
    /* One space each side, two between the halves, and one after the name. */
    const room = Math.max(0, props.width - columnsOf(right) - columnsOf(name) - 4);
    let parts = props.left.slice(1);
    while (parts.length > 1 && columnsOf(parts.join("  ")) > room) parts = parts.slice(0, -1);
    const rest = parts.join("  ");
    return columnsOf(rest) <= room ? rest : (wholeWords(rest, room) ?? "");
  };
  let right = shortenedFor(title).join("  ");
  let shown = leftFor(right);
  // A title given up to its first words leaves room the chip's words gave up for the whole of it: they take it back.
  if (props.shorten !== undefined && columnsOf(shown) < title) {
    right = shortenedFor(columnsOf(shown)).join("  ");
    shown = leftFor(right);
  }
  // Still wider than the terminal with no title at all: the item says itself in fewer words, whole (W4-61).
  const fits = (): boolean => columnsOf(name) + (shown === "" ? 0 : columnsOf(shown) + 1) + columnsOf(right) + 3 <= props.width;
  let current = chipNow;
  const instead = props.shorten?.instead ?? [];
  const put = (words: string): void => {
    items = items.map((one) => (one === current ? words : one));
    current = words;
    right = items.join("  ");
    shown = leftFor(right);
  };
  for (const one of instead) {
    if (fits() || current === undefined) break;
    put(one);
  }
  /*
   * A left that is kept (W5-1208) is kept over the chip's longer words too
   * (W5-1320): at 80x24 with no project open and a pause showing, the chip's
   * fewer words were tried only until the line fit with "no project open"
   * given up, and the header said nothing of it. The chip's fewer words are
   * tried in turn until the whole left fits; where none does, it says itself
   * as it did.
   */
  const whole = props.left.slice(1).join("  ");
  if (props.keepLeft === true && current !== undefined && shown !== whole) {
    const was = current;
    for (const one of instead.slice(instead.indexOf(current) + 1)) {
      put(one);
      if (shown === whole && fits()) break;
    }
    if (shown !== whole || !fits()) put(was);
  }
  if (!fits() && current !== undefined && instead.length > 0) {
    // The last of them still too long: its words are cut, never the key after its last " · ".
    const key = current.lastIndexOf(" · ");
    const room = props.width - columnsOf(name) - 3 - (columnsOf(right) - columnsOf(current));
    put(key === -1 ? shortened(current, room) : `${shortened(current.slice(0, key), room - columnsOf(current.slice(key)))}${current.slice(key)}`);
  }
  const gap = Math.max(1, props.width - columnsOf(name) - (shown === "" ? 0 : columnsOf(shown) + 1) - columnsOf(right) - 2);
  return (
    /* One row, whatever is in it: a line Ink wrapped ran onto the rail's row and left its last digit there (W2U-52). */
    <Text
      wrap="truncate-end"
      {...inkBg(CHROME.barBg)}
      {...ink(CHROME.barFg)}
    >
      {" "}
      <Text {...ink(CHROME.accent)}>{name}</Text>
      {shown === "" ? "" : ` ${shown}`}
      {" ".repeat(gap)}
      {right}{" "}
    </Text>
  );
}

/**
 * A zero state that names its next action (TV-06).
 *
 * Never an empty box: every one of these says what is not here, why that is
 * fine, and which key changes it. `SF-17` requires this of the app; the cockpit
 * is held to it by `test/widgets.test.ts` and by the golden frames.
 */
export function Empty(props: {
  readonly box: Box;
  readonly headline: string;
  readonly sentences: readonly string[];
  readonly actions: ReadonlyArray<{ key: string; label: string; hint?: string }>;
}): React.JSX.Element {
  const inner = Math.max(1, props.box.width - 4);
  const lines: React.JSX.Element[] = [
    <Text key="h" bold>
      {fit(props.headline, inner)}
    </Text>,
    <Text key="h-gap"> </Text>,
    ...props.sentences.map((one, at) => (
      <Text key={`s${at}`} {...ink(CHROME.dim)}>
        {fit(one, inner)}
      </Text>
    )),
    <Text key="s-gap"> </Text>,
    ...props.actions.map((one) => (
      <Text key={one.key}>
        <Text
          {...inkBg(CHROME.accent)}
          {...ink(CHROME.accentInk)}
        >
          {` ${one.key} `}
        </Text>
        <Text {...(CHROME.fg2 === undefined ? {} : { color: CHROME.fg2 })}>{`  ${one.label}`}</Text>
        {one.hint === undefined ? null : (
          <Text {...ink(CHROME.dim)}>{`  ${one.hint}`}</Text>
        )}
      </Text>
    )),
  ];
  return (
    <InkBox flexDirection="column" width={props.box.width} height={props.box.height} paddingX={2}>
      {lines}
    </InkBox>
  );
}

/**
 * The rail, on one row (TV-14).
 *
 * The current screen is the accent and bold; the rest are dim. Bold as well as
 * coloured, because `chrome()` returns nothing at all in monochrome and "where
 * am I" may not depend on colour (`REQ-ADE-12`).
 */
export function RailStrip(props: {
  readonly width: number;
  readonly entries: readonly RailEntry[];
  readonly more: { left: boolean; right: boolean; lead?: string; jump?: string };
}): React.JSX.Element {
  return (
    <Text>
      {/* Its letters come after `g` (W5-1421): said first, dim, before the scroll mark, a space either side of it. */}
      {props.more.jump === undefined ? "" : <Text {...ink(CHROME.dim)}>{` ${props.more.jump}`}</Text>}
      {/* The mark and a space (W5-839): "‹p API" read as one word. railRow keeps two columns for it. */}
      {props.more.left ? (
        <Text {...ink(CHROME.dim)}>{props.more.jump === undefined ? "‹ " : " ‹ "}</Text>
      ) : (
        " "
      )}
      {props.entries.map((one) => (
        <Text key={one.screen}>
          {one.lead === undefined ? null : <Text {...ink(CHROME.dim)}>{`${one.lead} `}</Text>}
          <Text
            bold={one.current}
            {...(one.current
              ? CHROME.brand === undefined
                ? {}
                : { color: CHROME.brand }
              : CHROME.dim === undefined
                ? {}
                : { color: CHROME.dim })}
          >
            {one.key}
          </Text>
          <Text
            bold={one.current}
            {...(one.current
              ? CHROME.brand === undefined
                ? {}
                : { color: CHROME.brand }
              : CHROME.dim === undefined
                ? {}
                : { color: CHROME.dim })}
          >
            {` ${one.label}  `}
          </Text>
        </Text>
      ))}
      {props.more.lead === undefined ? "" : <Text {...ink(CHROME.dim)}>{`${props.more.lead} `}</Text>}
      {props.more.right ? <Text {...ink(CHROME.dim)}>›</Text> : ""}
    </Text>
  );
}
