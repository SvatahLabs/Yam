/**
 * How the cockpit fits itself to the terminal it is in (T10.4, P9-F4,
 * Draft 2.12 §13.7).
 *
 * > The cockpit sizes its panes to the terminal and collapses the inspector
 * > below 120 columns rather than clipping it; a capture records the size it was
 * > taken at.
 *
 * Phase 9 gave the tree 34 columns and the inspector 40 and let the main pane
 * grow. Those numbers add up to 74 before the main pane has drawn a character,
 * so on any terminal narrower than about 130 columns the inspector was pushed
 * past the right edge and the capture in the progress record shows it cut in
 * half. A pane that is on screen but unreadable is worse than a pane that says
 * it is not there.
 *
 * So the widths are computed from the terminal's, and below 120 columns the
 * inspector is **collapsed**: three panes — tree, main, audit — all of them
 * whole. It is still reachable, by focusing pane `3`, where it is drawn full
 * width under the main pane instead of squeezed beside it; and
 * `yam ui --json` carries the inspector's contents whatever the width,
 * because that is the model's and not the terminal's.
 *
 * No Ink here and no `process`: this is arithmetic, so
 * `packages/tui/test/layout.test.ts` can check every width without a terminal.
 */
import stringWidth from "string-width";
import { namesBreak } from "@svatah/yam-screens";
import { FOOTER_KEYS, FOOTER_ROUNDS, footerKeysAt } from "./keys.js";

/**
 * How many columns a terminal gives `text` (W3A-50): two for an East Asian
 * wide character and an emoji, none for a mark that joins the character
 * before it. Ink's own measure, so what the cockpit fits is what Ink lays out.
 *
 * Every width here was `.length`, which counts UTF-16 units. An agent named
 * "通义灵码 (MCP)" is fourteen columns and ten units, so the status line was
 * four columns over and Ink cut its end — the size at 60 columns, and with a
 * long Japanese name "^x stop" itself at 80 — and a row drawn with the name
 * was wider than its pane, so Ink wrapped it and the pane's title went off
 * its top.
 */
export const columnsOf = (text: string): number => stringWidth(text);

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The first character of `text` as a person reads one: a letter with its marks, an emoji with its joiners. */
const firstOf = (text: string): string => GRAPHEMES.segment(text)[Symbol.iterator]().next().value?.segment ?? "";

/** The start of `text` that fits in `width` columns, in whole characters: a wide one that would straddle the edge is left out. */
export function sliceColumns(text: string, width: number): string {
  let kept = "";
  let used = 0;
  for (const { segment } of GRAPHEMES.segment(text)) {
    const wide = stringWidth(segment);
    if (used + wide > width) break;
    kept += segment;
    used += wide;
  }
  return kept;
}

/**
 * `text` in `width` columns with its middle left out (W5-290): its start and
 * its end either side of "…", in whole characters. For a name, whose end is
 * often what tells it from another: cut at its end, p2b-agent-screens and
 * p2b-agent-screens-2 were both "p2b-agent-scre…"; now "p2b-age…creens" and
 * "p2b-age…eens-2". The start gets the odd column.
 */
export function cutInMiddle(text: string, width: number): string {
  if (columnsOf(text) <= width) return text;
  if (width <= 1) return width === 1 ? "…" : "";
  const head = sliceColumns(text, Math.ceil((width - 1) / 2));
  const room = width - 1 - columnsOf(head);
  const characters = [...GRAPHEMES.segment(text)].map((one) => one.segment);
  let tail = "";
  for (let at = characters.length - 1; at >= 0 && columnsOf(characters[at]! + tail) <= room; at -= 1) tail = characters[at]! + tail;
  return `${head}…${tail}`;
}

/**
 * The width at which the inspector still has room to be read (Draft 2.12 §13.7).
 *
 * Below it the three columns would each be under forty characters, which is
 * narrower than a single candidate row (`testid  booking.book-now-button`).
 */
export const INSPECTOR_MIN_COLUMNS = 120;

/** The smallest terminal the cockpit will pretend to fit into. */
const MIN_COLUMNS = 60;
const MIN_ROWS = 16;

export interface Layout {
  /** The terminal, as the cockpit measured it. Drawn in the header. */
  readonly columns: number;
  readonly rows: number;
  /** Pane 1, the tree. */
  readonly tree: number;
  /** Pane 2, the main pane. */
  readonly main: number;
  /** Pane 3 beside the others; `undefined` when it is collapsed. */
  readonly inspector?: number;
  /**
   * True when the terminal is under `INSPECTOR_MIN_COLUMNS` and the inspector
   * is not drawn as a column. Focusing pane 3 opens it full width instead.
   */
  readonly inspectorCollapsed: boolean;
  /** How many rows a top pane may draw before the terminal runs out. */
  readonly listRows: number;
  /** How many audit lines pane 4 may draw. */
  readonly auditRows: number;
}

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

/**
 * The panes' sizes for a terminal of this size.
 *
 * Widths first: the tree takes a quarter, between 20 and 34 columns; the
 * inspector takes a third, between 32 and 46; the main pane takes what is left,
 * and is never allowed under 24 — if it would be, the inspector collapses even
 * on a wide terminal, because the pane a person is reading matters more than the
 * pane describing it.
 */
export function layoutFor(columns: number, rows: number): Layout {
  const width = Math.max(MIN_COLUMNS, Math.floor(columns) || MIN_COLUMNS);
  const height = Math.max(MIN_ROWS, Math.floor(rows) || MIN_ROWS);

  const tree = clamp(Math.round(width * 0.25), 20, 34);
  const wanted = clamp(Math.round(width * 0.32), 32, 46);
  const collapsed = width < INSPECTOR_MIN_COLUMNS || width - tree - wanted < 24;
  const inspector = collapsed ? undefined : wanted;
  const main = width - tree - (inspector ?? 0);

  /*
   * Rows: one line of header, one of footer, one for the action's message, and
   * each pane's own border and title. The audit takes about a third of what is
   * left, between 4 and 10 lines, because it is a tail and the panes above it
   * are the subject.
   */
  const available = Math.max(8, height - 3);
  const auditHeight = clamp(Math.round(available * 0.3), 6, 12);
  const topHeight = Math.max(6, available - auditHeight);

  return {
    columns: width,
    rows: height,
    tree,
    main,
    ...(inspector === undefined ? {} : { inspector }),
    inspectorCollapsed: collapsed,
    // Two border lines and a title, and one row kept back for a pane's own
    // footer (the lint line, the exit-code line).
    listRows: Math.max(1, topHeight - 4),
    auditRows: Math.max(1, auditHeight - 4),
  };
}

/** `100×40`, as the header prints it and a capture therefore records. */
export const sizeOf = (layout: Layout): string => `${layout.columns}×${layout.rows}`;

/* ────────────────────────────────────────────────────────────────────────────
 * The width budget, applied to every cell (P10-F9, Draft 2.12 §13.7).
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * What `budget` needs to know about a cell. `rows.ts`'s `Cell` satisfies it.
 *
 * Deliberately not `Cell` itself: this file is arithmetic with no Ink and no
 * screen model in it, which is what lets `test/layout.test.ts` check every
 * width on a machine with no terminal.
 */
export interface Sized {
  readonly text: string;
  /** A fixed width in characters; `grow` when it should take the rest. */
  readonly width?: number;
  readonly grow?: boolean;
}

/** The narrowest a cell is squeezed to before it is dropped from the line. */
const MIN_CELL = 3;

/**
 * How wide each cell of one line may be drawn, inside `width` characters.
 *
 * P10-F9: the Phase 10 cockpit drew a 104-character line on a 100-column
 * terminal. The cause was that a cell with neither a `width` nor `grow` was
 * given `text.length` — *whatever the text happened to be* — so a row's width
 * was a property of its content rather than of the terminal, and a long enough
 * project path or step name pushed the pane's own border past the right edge.
 * That is why the same test passed in one checkout and failed in another.
 *
 * The contract this function keeps, and `test/layout.test.ts` asserts for
 * thousands of generated lines: **`sum(sizes) + gaps <= width`**, always, for
 * any cells and any width, where `gaps` is the single space the renderer puts
 * between cells. A caller that lays a line out with these numbers cannot
 * overflow.
 *
 * The arithmetic, in three steps:
 *
 * 1. Fixed cells ask for `width`, or the columns their text takes; growers ask
 *    for nothing yet.
 * 2. Whatever is left over is shared equally between the growers.
 * 3. If the total still exceeds the budget — which is the whole of the defect —
 *    the widest cells are capped until it fits (a water-fill, so the columns
 *    that are already short are not the ones that pay), and a cell squeezed
 *    below `MIN_CELL` is dropped to zero rather than drawn as an ellipsis on
 *    its own.
 */
export function budget(cells: readonly Sized[], width: number): number[] {
  if (cells.length === 0) return [];
  const gaps = cells.length - 1;
  const available = Math.max(0, Math.floor(width) - gaps);
  if (available <= 0) return cells.map(() => 0);

  const sizes = cells.map((one) =>
    one.grow === true ? 0 : Math.max(0, Math.floor(one.width ?? columnsOf(one.text))),
  );

  const growers = cells.reduce((n, one) => n + (one.grow === true ? 1 : 0), 0);
  if (growers > 0) {
    const spare = Math.max(0, available - sizes.reduce((sum, one) => sum + one, 0));
    const each = Math.floor(spare / growers);
    let extra = spare - each * growers;
    for (let at = 0; at < cells.length; at += 1) {
      if (cells[at]!.grow !== true) continue;
      sizes[at] = each + (extra > 0 ? 1 : 0);
      if (extra > 0) extra -= 1;
    }
  }

  const total = sizes.reduce((sum, one) => sum + one, 0);
  if (total <= available) return sizes;

  /*
   * Cap the widest cells until the line fits.
   *
   * Binary search for the cap rather than a decrement loop: a pane can be given
   * a cell whose text is a whole file path, and shrinking it a character at a
   * time is arithmetic nobody needs to do ten thousand times per frame.
   */
  const capFor = (room: number): number => {
    let low = 0;
    let high = Math.max(...sizes);
    const under = (cap: number): number =>
      sizes.reduce((sum, one) => sum + Math.min(one, cap), 0);
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (under(middle) <= room) low = middle;
      else high = middle - 1;
    }
    return low;
  };

  const capped = sizes.map((one) => Math.min(one, capFor(available)));

  /*
   * A column the cap cut to one or two characters is an ellipsis and nothing
   * else, so it is dropped and its space goes to the column beside it. Only a
   * column the cap actually *bit*: a two-character `ok` that asked for two is
   * whole, and dropping it would lose the one word the row is about.
   */
  for (let at = capped.length - 1; at >= 0; at -= 1) {
    const now = capped[at] ?? 0;
    if (now < (sizes[at] ?? 0) && now < MIN_CELL) capped[at] = 0;
  }

  /*
   * What the drops and the integer cap left unspent goes to the cells the cap
   * bit, left to right — the first columns of a row are the ones a reader needs
   * whole. A dropped column stays dropped: giving it back three characters
   * would only produce the ellipsis it was dropped for.
   */
  let left = available - capped.reduce((sum, one) => sum + one, 0);
  while (left > 0) {
    let spent = false;
    for (let at = 0; at < capped.length && left > 0; at += 1) {
      const now = capped[at] ?? 0;
      if (now === 0 || now >= (sizes[at] ?? 0)) continue;
      capped[at] = now + 1;
      left -= 1;
      spent = true;
    }
    if (!spent) break;
  }

  const drawn = capped.reduce((sum, one) => sum + one, 0);
  if (drawn > available) throw new Error(`budget produced ${drawn} for ${available}`);
  return capped;
}

/**
 * How many characters a line of these cells will draw, gaps included.
 *
 * The renderer's own arithmetic, exported so a test can state the invariant in
 * the renderer's terms rather than in the budget's. A column of zero width
 * draws nothing *and no separator*: on a terminal narrow enough that the gaps
 * alone would not fit, a line of spaces standing in for columns that were
 * dropped is exactly the overflow this is about.
 */
export const drawnWidth = (sizes: readonly number[]): number => {
  const drawn = sizes.filter((one) => one > 0);
  return drawn.reduce((sum, one) => sum + one, 0) + Math.max(0, drawn.length - 1);
};

/**
 * A sentence the model wrote, as the cockpit draws it (W2U-17). The model marks
 * a command a person may type as a document does, `yam bindings prune`, and the
 * app draws the mark as code; a terminal has no code style, so the command is
 * drawn as its words and the marks are not drawn at all.
 */
export const unmarked = (text: string): string => text.replace(/`([^`\n]+)`/g, "$1");

/**
 * Text as lines no wider than `width`, every character of it kept (W2-14).
 *
 * The cockpit cut what did not fit with an ellipsis, which is right for a row
 * in a table and wrong for a sentence a person acts on: the request overlay
 * drew the first thing a request asked for and cut it at the edge, so the end
 * of a program's arguments — an address it would send to — and the second and
 * third things asked for were never on the screen, and a key allowed them all.
 *
 * A line is broken at a space where there is one, and inside a word only when
 * the word is wider than the line: a path or an address is one word, and it is
 * shown whole across lines rather than shortened. The spaces a line is broken
 * at are the only characters that are not drawn.
 *
 * A word wider than the line breaks where its names part (W5-173): after the
 * last "/" or "\\" that fits, or before an "@", and at the line's edge only
 * where a name is itself wider than the line. Cut at the edge, a rule's path
 * read "exe:/applications/textedi" over "t.app/contents/macos/text" over "edit".
 */
export function wrap(text: string, width: number): string[] {
  const room = Math.max(1, Math.floor(width));
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const joined = line === "" ? word : `${line} ${word}`;
      if (columnsOf(joined) <= room) {
        line = joined;
        continue;
      }
      if (line !== "") lines.push(line);
      let rest = word;
      while (columnsOf(rest) > room) {
        // At least one character a row: a wide one in a row narrower than it is a row of its own.
        const head = namesBreak(rest, sliceColumns(rest, Math.max(room, columnsOf(firstOf(rest)))));
        if (head.length === rest.length) break;
        lines.push(head);
        rest = rest.slice(head.length);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

/** What starts a row that carries on an argument too wide for one (W2U-15). */
export const CARRIES_ON = "↪";

/**
 * A command as rows no wider than `width`, broken only between its arguments
 * (design §7.1; W2U-15).
 *
 * A person judging a command must see where each argument begins and ends.
 * `wrap` cut a word wider than its row at the row's edge and began the rest
 * where a new argument would, so "./data/2026-09-01/export-of-every-…-the-o"
 * and "nes-marked-archived.csv" read as two. Here an argument that fits a row
 * is never split; one wider than any row starts a row of its own and carries
 * on onto the rows under it behind `↪`, so they read as one argument.
 */
export function wrapArguments(text: string, width: number): string[] {
  const room = Math.max(2, Math.floor(width));
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ").filter((one) => one !== "")) {
    const joined = line === "" ? word : `${line} ${word}`;
    if (columnsOf(joined) <= room) {
      line = joined;
      continue;
    }
    if (line !== "") lines.push(line);
    if (columnsOf(word) <= room) {
      line = word;
      continue;
    }
    /*
     * Wider than any row: a row of its own, and the rest carried on behind the
     * mark — cut between letters, and never inside a hidden character's mark,
     * `⟨U+202E⟩`, which is one thing a person reads (W2U-35).
     */
    const atoms = word.match(/⟨U\+[0-9A-F]{4,6}⟩|[\s\S]/gu) ?? [];
    let row = "";
    let size = 0;
    for (const atom of atoms) {
      const wide = columnsOf(atom);
      if (size + wide > room && size > 0) {
        lines.push(row);
        row = CARRIES_ON;
        size = 1;
      }
      row += atom;
      size += wide;
    }
    line = row;
  }
  lines.push(line);
  return lines;
}

/** One entry of the cockpit's footer: the key, and what it does. */
export interface FooterKey {
  readonly key: string;
  readonly label: string;
}

/*
 * The footer's own copy of the cockpit's keys used to live here — six entries
 * and a `q`, maintained by hand beside `COMMAND_KEYS` and free to drift from it.
 * It did: `g` was spent by the input handler and advertised by neither.
 */
const QUIT_KEY: FooterKey = FOOTER_KEYS.find((one) => one.key === "q") as FooterKey;
/** The cockpit's keys the footer draws once `round` rounds have given way, `q` and `?` apart: they close the line. */
const coreAt = (round: number): readonly FooterKey[] => footerKeysAt(round).filter((one) => one.key !== "q" && one.key !== "?");
const helpAt = (round: number): readonly FooterKey[] => footerKeysAt(round).filter((one) => one.key === "?");

/** `^K commands` is four characters plus the two that separate it from the next. */
const widthOf = (one: FooterKey): number => one.key.length + 1 + one.label.length;

/**
 * The footer's keys for a terminal this wide (P10-F9).
 *
 * The core six and `q` where they fit; on a narrower terminal, without the
 * keys that repeat another way and with `?`, which lists every key (W3A-87) —
 * the six and `q` were kept "however narrow", and at 60 to 72 columns the
 * terminal cut the footer and `q quit` went with it. Then as many of the
 * screen's own single-letter keys as still fit, in the cockpit's own table's
 * order (TV-M03: the registry has no accelerators; `keys.ts` is where a
 * keystroke is decided). A screen with eight
 * actions on a hundred-column terminal used to wrap its footer onto a second
 * line and push a pane off the top of the terminal, which is the same defect as
 * the 104-character row one line lower down.
 */
export function footerFor(
  columns: number,
  bound: ReadonlyArray<{ key: string; label: string; footer?: string }>,
  /*
   * How many of `bound`, from its start, are the selected row's (W5-403):
   * they are kept, and the cockpit's own keys give way for them first. With a
   * request selected at 80x24 the line had room for the cockpit's keys alone.
   */
  lead = 0,
): FooterKey[] {
  const gap = 2;
  /*
   * One Enter, saying what Enter does here (W2U-34). The screen's own keys are
   * read before the cockpit's, so where a screen binds Enter — API sends the
   * request, Runs and Agents open the run's own screen — the footer's "Enter
   * open" said what Enter does elsewhere, and the screen's binding was printed
   * beside it as a bare carriage return.
   */
  const own = bound.find((one) => one.key === "Enter");
  const width = (keys: readonly FooterKey[]): number => keys.reduce((sum, one) => sum + widthOf(one) + gap, -gap);
  const at = (round: number): { core: FooterKey[]; tail: FooterKey[] } => ({
    core: coreAt(round).map((one) => (one.key === "Enter" && own !== undefined ? { key: "Enter", label: own.footer ?? own.label.toLowerCase() } : one)),
    tail: [...helpAt(round), QUIT_KEY],
  });
  let round = 0;
  const whole: FooterKey[] = bound.slice(0, lead).filter((one) => one.key.length === 1).map((one) => ({ key: one.key, label: one.label.toLowerCase() }));
  const fits = (keys: readonly FooterKey[]): boolean => width([...at(FOOTER_ROUNDS).core, ...keys, ...at(FOOTER_ROUNDS).tail]) <= columns;
  // In their fewer words when the whole ones do not fit even then.
  const leading = fits(whole) ? whole : bound.slice(0, lead).filter((one) => one.key.length === 1).map((one) => ({ key: one.key, label: one.footer ?? one.label.toLowerCase() }));
  while (round < FOOTER_ROUNDS && width([...at(round).core, ...leading, ...at(round).tail]) > columns) round += 1;
  const { core, tail } = at(round);
  const fixed = width([...core, ...tail]);
  let left = Math.max(0, Math.floor(columns) - fixed);

  const extra: FooterKey[] = [];
  for (const [at, action] of bound.entries()) {
    if (action.key.length !== 1) continue;
    if (at < lead) {
      const one = leading.find((each) => each.key === action.key);
      if (one !== undefined && widthOf(one) + gap <= left) {
        left -= widthOf(one) + gap;
        extra.push(one);
      }
      continue;
    }
    /*
     * As bound, not lowercased.
     *
     * The run screen binds `r` to run-again and `R` to resume-from-the-failing-
     * step. Lowercasing printed both as `r`, so the footer advertised one key
     * for two actions and the second was a lie — and React saw two children with
     * the same key, which is how this was found: it printed a warning into the
     * frame of a capture.
     */
    const one: FooterKey = { key: action.key, label: action.label.toLowerCase() };
    const cost = widthOf(one) + gap;
    if (cost > left) continue;
    left -= cost;
    extra.push(one);
  }
  return [...core, ...extra, ...tail];
}
