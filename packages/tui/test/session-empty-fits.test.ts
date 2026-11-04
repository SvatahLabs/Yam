/**
 * W5-832: at 80x24, Session's zero state said "no session open · press c to
 * connect something" in a pane 45 columns wide inside, and "something" sat
 * alone on the next line (c74's cockpit-paused-session-80x24). It is said in
 * fewer words, whole on one line, with the key that does it.
 */
import { describe, expect, it } from "vitest";
import { drawnInPty, hasScript, paneRows, paused } from "./pty/in-pty.js";

describe.runIf(hasScript)("Session's zero state, in a real terminal (W5-832)", () => {
  for (const size of [
    { columns: 80, rows: 24 },
    { columns: 120, rows: 40 },
  ]) {
    it(`at ${size.columns}x${size.rows}: on one line, no word alone under it`, () => {
      const frame = drawnInPty(paused(), size, { screen: "session" });
      expect(frame, frame).toContain(`${size.columns}×${size.rows}`);
      const rows = paneRows(frame, "2 Sessions").map((row) => row.replace(/[▌▓░]/g, " ").trim());
      const at = rows.findIndex((row) => row.startsWith("no session open"));
      expect(rows[at], frame).toBe("no session open · press c to connect");
      expect(rows[at + 1], frame).toBe("");
    });
  }
});
