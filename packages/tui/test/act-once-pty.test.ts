/**
 * W5-800: the act allowed once said "once" apart from its words.
 *
 * An act the person allowed once and that is not sent yet is the first row of
 * Waiting (W5-740): "Claude Code will move and click your pointer in
 * TextEdit", and "once". The "once" was a column of its own, as how long a
 * permission lasts is, and folded under the row where both did not fit: at
 * 80x24 and 120x40 it sat on a line by itself under the act's words
 * (R/c69/evidence/frames/cockpit-act-waiting-*.txt), and at 111x33 it sat
 * at the pane's far edge, a column away from "TextEdit". Now it ends the act's
 * own words, "…your pointer in TextEdit once", at every size.
 *
 * In a real pseudo-terminal (`test/pty/in-pty.ts`), which reads the built package.
 */
import { describe, expect, it } from "vitest";
import { actWaiting, drawnInPty, hasScript, paneRows } from "./pty/in-pty.js";

describe.runIf(hasScript)("an act allowed once keeps \"once\" with its words (W5-800)", () => {
  for (const size of [
    { columns: 80, rows: 24 },
    { columns: 111, rows: 33 },
    { columns: 120, rows: 40 },
  ]) {
    it(`at ${size.columns}x${size.rows}`, () => {
      const frame = drawnInPty(actWaiting(), size);
      expect(frame, frame).toContain(`${size.columns}×${size.rows}`);
      const rows = paneRows(frame, "Waiting for you").map((row) => row.replace(/[▌▓░]/g, " ").trim());
      // Never a line of its own.
      expect(rows, frame).not.toContain("once");
      // The last of its words and "once" on one row, a space apart.
      expect(rows.some((row) => / TextEdit once$/.test(row) || row === "TextEdit once"), frame).toBe(true);
      // And why it waits, under it, as before.
      expect(rows.join(" ").replace(/\s+/g, " "), frame).toContain("Allowed once, not sent yet: it waits until your hands have been off the keyboard and mouse for 3 seconds.");
    });
  }
});
