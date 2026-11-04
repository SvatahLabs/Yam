/**
 * W5-882 (c77): with the request box open at 111x33, the row over the box
 * was blank. W5-843 emptied it (the hidden-pane line said "press 3", and 3
 * does nothing while the box holds the keys), and the row stayed, spent on
 * nothing. It is given back: the panes over the box take it.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { drawnInPty, g4Request, hasScript, PACKAGE } from "./pty/in-pty.js";

describe.runIf(hasScript)("the row over the request box, in a real terminal (W5-882)", () => {
  it("is drawn by the built package", () => {
    expect(existsSync(join(PACKAGE, "dist", "index.js")), "Run `pnpm --filter @svatah/yam-tui build` first.").toBe(true);
  });

  // At 80x24 the screen behind the box is one line that says so (W2-41), and has no such row.
  for (const size of [{ columns: 111, rows: 33 }, { columns: 120, rows: 40 }]) {
    it(`at ${size.columns}x${size.rows}, with ^o`, () => {
      const frame = drawnInPty(g4Request(), size, { keys: "\u000f" });
      const lines = frame.split("\n");
      expect(frame, frame).toContain(`${size.columns}×${size.rows}`);
      // The box's first row, not pane 3's title, which may name the request too.
      const box = lines.findLastIndex((line) => line.startsWith("│ Request from"));
      expect(box, frame).toBeGreaterThan(2);
      // Over the box's top border: a pane's bottom border, not an empty row.
      expect(lines[box - 2]?.trim(), frame).not.toBe("");
      expect(lines[box - 2], frame).toMatch(/^[└┗]/);
      // And the frame is still exactly the terminal.
      expect(lines.filter((line, at) => at < size.rows).length, frame).toBe(size.rows);
    });
  }
});
