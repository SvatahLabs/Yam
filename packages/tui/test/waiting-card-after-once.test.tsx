/**
 * W5-1156: at 80x24 on GNOME (g7's a2, R/g7/sheets/sh-a2-ck.png,
 * g7-a2-k-80x24-4-after-once), claude-code asked twice, the answer box opened
 * on the second request and Access chose it (W5-65), and `o` allowed it once.
 * The request left the list, the cursor stayed at its row number, and that row
 * was now a permission under the first request: the window drew the
 * permission whole and cut the waiting card above it, which read "high risk /
 * it would click in gedit / allowing this lets it type anywhere in gedit"
 * with no name. A person read what an unnamed agent asked.
 *
 * After an answer, the cursor goes to the request that still waits, and its
 * card is drawn from its first line, the asker's name, at 80x24, 111x33 and
 * 120x40.
 */
import { describe, expect, it } from "vitest";
import { askedInGedit as asked, cockpit, onGnomePaused as onGnome, paneOf } from "./two-asking-harness.js";

const settle = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Access with one request waiting, a second arriving (the box opens on it), and `o` pressed on it: the Waiting pane after. */
async function afterOnce(size: { columns: number; rows: number }): Promise<{ waiting: string[]; frame: string }> {
  const requests = [asked("ar_one", 0)];
  const one = await cockpit(onGnome(requests), size);
  await one.press("2");
  requests.push(asked("ar_two", 1000));
  one.service.emit({ kind: "access.requested", request: asked("ar_two", 1000) } as never);
  // A key in the box's first moment answers nothing (W2U-47's guard).
  await settle(900);
  requests.splice(1, 1);
  await one.press("o");
  // Confirmed with Return, a moment after the key (YB-57).
  await settle(600);
  await one.press("\r");
  one.service.emit({ kind: "access.decided", request: { ...asked("ar_two", 1000), status: "approved" } } as never);
  await settle(600);
  const frame = one.frame();
  return { waiting: paneOf(frame, "2 Waiting for you"), frame };
}

const AFTER_ONCE_80X24 = [
  "▌Claude Code    asks to move and click your",
  "▌               pointer in gedit; type and",
  "▌               press keys in gedit",
  "▌               high risk",
  "                it would click in gedit",
  "                allowing this lets it type",
  "                anywhere in gedit",
];

describe("after `o`, the request that still waits is chosen and its card begins with its name (W5-1156)", () => {
  for (const size of [
    { columns: 80, rows: 24 },
    { columns: 111, rows: 33 },
    { columns: 120, rows: 40 },
  ]) {
    it(`at ${String(size.columns)}x${String(size.rows)}`, async () => {
      const { waiting, frame } = await afterOnce(size);
      expect(waiting[0], frame).toContain("Waiting for you · 1");
      // The card's first line is drawn, chosen: the name and what it asks; above it only what is above the card (the pause's notice, or its rows the window's edge cuts, left blank by W5-1089).
      const named = waiting.findIndex((row) => /^▌Claude Code\s+asks to move and click/.test(row));
      expect(named, frame).toBeGreaterThan(0);
      expect(waiting.slice(1, named).join(" "), frame).not.toMatch(/high risk|it would|asks to|allowing this/);
      // The rest of the card, whole, under it.
      const words = waiting.join(" ").replace(/[░▓▌]/g, "").replace(/\s+/g, " ");
      expect(words, frame).toContain("high risk it would click in gedit");
      // The golden at 80x24: the card whole, from its name, the cursor on it.
      if (size.columns === 80) expect(waiting.slice(4, 11).map((row) => row.replace(/[░▓]\s*$/, "").trimEnd()), frame).toEqual(AFTER_ONCE_80X24);
    });
  }
});
