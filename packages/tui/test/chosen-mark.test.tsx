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
