/**
 * W5-886 (c77's L77-2, decided): just after r on an act that waits for the
 * person's hands, while their pause is current, the chip says the pause,
 * "Paused while you use the keyboard or mouse", and no agent. The take-back
 * is said once, in panel 2 (W5-792, W5-831). The decision of 2026-11-03:
 * after Take back, while the hands are busy, the chip's pause stays. c74's
 * frame read "Taken back: it will not run" there; that was before W5-792.
 * W5-904: nor does the message row, while panel 2 says what became of the act.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { actWaiting, drawnInPty, hasScript, PACKAGE, paneWords } from "./pty/in-pty.js";

describe.runIf(hasScript)("the chip just after r, in a real terminal (W5-886)", () => {
  it("is drawn by the built package", () => {
    expect(existsSync(join(PACKAGE, "dist", "index.js")), "Run `pnpm --filter @svatah/yam-tui build` first.").toBe(true);
  });

  for (const size of [{ columns: 80, rows: 24 }, { columns: 120, rows: 40 }]) {
    it(`at ${size.columns}x${size.rows}: the pause, and the take-back once in panel 2`, () => {
      const frame = drawnInPty(actWaiting(), size, { keys: "2r", broker: true, captureMs: 4_000 });
      const chip = frame.split("\n")[0] ?? "";
      expect(chip, frame).toContain(`${size.columns}×${size.rows}`);
      expect(chip, frame).toContain("● Paused while you use the keyboard or mouse · ^x stop");
      expect(chip, frame).not.toMatch(/Taken back|Claude Code/);
      expect(paneWords(frame, "2 Waiting for you"), frame).toContain("The act you allowed did not run");
      // Once (W5-904): the message row's "✓ Taken back. The agent can no longer do that." said it again under the panes.
      expect(frame, frame).not.toContain("Taken back. The agent can no longer do that.");
    });
  }
});
