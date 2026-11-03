/**
 * The chosen row's mark (W5-260, and the question c28 was asked).
 *
 * `▌` is the cursor's gutter mark (view-layers frames README), the terminal's
 * form of the artboards' chosen row: `.row.active` and the TUI artboards'
 * `.cur` are a background and an inset bar down the left edge of the item's
 * box, so an item that takes two rows is chosen on both. The mark is drawn
 * on each row of the chosen line for that reason, and so a line taller than
 * the pane, read a row at a time (W3A-88), still shows it is the chosen one
 * when its first row has scrolled away.
 *
 * A notice is never chosen (W3B-106): the cursor passes over it. Where a pane
 * held nothing but notices — Access's "What agents may do · 0" with a key
 * that may still be held down, or a screen where a person's hand cannot be
 * told apart — the cursor had nowhere else to go and the notice was drawn as
 * the chosen row, `▌` on each of its rows (W5-260).
 */
import { describe, expect, it } from "vitest";
import { render } from "ink";
import { EventEmitter } from "node:events";
import { Frame } from "../src/widgets.js";
import type { Line, PaneContent } from "../src/rows.js";

class FakeStdout extends EventEmitter {
  frames: string[] = [];
  constructor(
    readonly columns: number,
    readonly rows: number,
  ) {
    super();
  }
  write = (frame: string): void => {
    this.frames.push(frame);
  };
}

const draw = (content: PaneContent, width = 40, height = 12, cursor = 0): string[] => {
  const stdout = new FakeStdout(width, height);
  const instance = render(<Frame box={{ x: 0, y: 0, width, height }} title={content.title} focused content={content} cursor={cursor} />, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    debug: true,
    patchConsole: false,
  });
  const frame = stdout.frames[stdout.frames.length - 1] ?? "";
  instance.unmount();
  return frame.replace(/\n$/, "").split("\n");
};

const HELD = "Shift and the left mouse button may still be held down: an agent's screen helper could not let go. Press and let go of each.";
const notice: Line = { key: "held-s_1", inert: true, wrap: true, cells: [{ text: HELD, grow: true, tone: "fail" }] };
const grant: Line = {
  key: "grant:g_1",
  fold: true,
  cells: [
    { text: "Claude Code", width: 14 },
    { text: "use the app TextEdit", grow: true },
    { text: "until it disconnects", width: 22, dim: true },
  ],
};

const pane = (...lines: Line[]): PaneContent => ({ title: "What agents may do", empty: "No agent may do anything.", lines });

describe("the chosen row's mark (W5-260)", () => {
  it("a notice alone in its pane is drawn, and not as chosen", () => {
    const rows = draw(pane(notice));
    expect(rows.join(" ").replace(/[│┃]/g, " ").replace(/\s+/g, " "), rows.join("\n")).toContain("may still be held down");
    expect(rows.filter((row) => row.includes("▌")), rows.join("\n")).toEqual([]);
  });

  it("with a permission under it, the mark is the permission's and never the notice's", () => {
    const rows = draw(pane(notice, grant));
    const marked = rows.filter((row) => row.includes("▌"));
    expect(marked.join("\n")).not.toMatch(/held down|let go/);
    expect(marked.join("\n")).toContain("Claude Code");
  });

  it("a chosen item that takes two rows is marked on both, as the artboards' inset bar is", () => {
    const rows = draw(pane(grant), 40);
    const at = rows.findIndex((row) => row.includes("Claude Code"));
    expect(rows[at + 1], rows.join("\n")).toContain("until it disconnects");
    expect([rows[at], rows[at + 1]].every((row) => row?.includes("▌")), rows.join("\n")).toBe(true);
  });
});

/*
 * W5-322: the mark took a column of the chosen row, so its cells sat a
 * column right of the rows above and below: "▌The screen           Off" over
 * "The pointer          Allowed". The artboards' `.cur` bar is down the left
 * edge of the item's box, in the padding every row has, and the text stays
 * where it is; `▌` is drawn there, in the gutter every row has.
 */
describe("the chosen row's cells stay in their columns (W5-322)", () => {
  // A switch as Access draws one at 80x24: what it covers under its name (W5-292).
  const switchLine = (key: string, name: string, pill: string, what: string): Line => ({
    key,
    wrap: true,
    under: 24,
    cells: [
      { text: name, width: 21 },
      { text: pill, width: 9 },
      { text: what, grow: true, dim: true },
    ],
  });
  const three = pane(
    switchLine("screen", "The screen", "Off", "See the windows on your screen."),
    switchLine("pointer", "The pointer", "Allowed", "Move and click your pointer."),
    switchLine("keyboard", "The keyboard", "Ask", "Type and press keys."),
  );
  const columnOf = (row: string, text: string): number => [...row].findIndex((_, at) => [...row].slice(at).join("").startsWith(text));

  for (const [at, chosen] of [
    [0, "The screen"],
    [1, "The pointer"],
    [2, "The keyboard"],
  ] as const) {
    it(`with ${chosen} chosen, every name, pill and line under it starts where the others do`, () => {
      const rows = draw(three, 40, 12, at);
      const names = ["The screen", "The pointer", "The keyboard"].map((name) => columnOf(rows.find((row) => row.includes(name)) ?? "", name));
      const pills = [
        ["The screen", "Off"],
        ["The pointer", "Allowed"],
        ["The keyboard", "Ask"],
      ].map(([name, pill]) => columnOf(rows.find((row) => row.includes(name!)) ?? "", pill!));
      const under = ["See the windows", "Move and click", "Type and press"].map((what) => columnOf(rows.find((row) => row.includes(what)) ?? "", what));
      expect(new Set(names).size, rows.join("\n")).toBe(1);
      expect(new Set(pills).size, rows.join("\n")).toBe(1);
      expect(new Set(under).size, rows.join("\n")).toBe(1);
      // The mark is in the gutter: the column between the border and the text, the one every row leaves blank.
      const marked = rows.filter((row) => row.includes("▌"));
      expect(marked.length, rows.join("\n")).toBe(2);
      for (const row of marked) expect(columnOf(row, "▌"), rows.join("\n")).toBe(names[0]! - 1);
    });
  }
});
