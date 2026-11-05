/**
 * W5-1157: at 111x33 on GNOME (g7's a2, R/g7/sheets/sh-a2-ck.png,
 * g7-a2-k-111x33-2-after-refuse) the status line read "yam Ac… ●
 * claude-code's 2 requests wait · Paused: another program is sending keys or
 * clicks · ^x stop  111×33": the chip took 91 columns and the size 6, and
 * the screen's title was cut to two letters and "…", a word nobody reads.
 *
 * The chip keeps its whole wording, which says what an agent is doing (the
 * coordinator's call, round 4). The title is drawn whole or not at all, "yam"
 * alone; the rail under the line names the screen. At every width.
 */
import { describe, expect, it } from "vitest";
import { askedInGedit, cockpit, onGnomePaused } from "./two-asking-harness.js";

const CHIP = "● Claude Code's 2 requests wait · Paused: another program is sending keys or clicks · ^x stop";

describe("the cockpit's title is whole or \"yam\" alone, never a cut word (W5-1157)", () => {
  it("at 111x33, with two requests waiting and another program's input pausing agents: \"yam\" and the chip whole", async () => {
    const one = await cockpit(onGnomePaused([askedInGedit("ar_one", 0), askedInGedit("ar_two", 1000)]), { columns: 111, rows: 33 });
    const top = one.frame().split("\n")[0]!;
    expect(top.trimEnd(), one.frame()).toBe(` yam${" ".repeat(111 - 1 - 3 - CHIP.length - 2 - 6 - 1)}${CHIP}  111×33`);
  });

  for (const columns of [80, 90, 100, 104, 106, 108, 111, 114, 118, 120, 140]) {
    it(`at ${String(columns)} columns: the title is "Access" or nothing`, async () => {
      const rows = columns < 111 ? 24 : columns < 120 ? 33 : 40;
      const one = await cockpit(onGnomePaused([askedInGedit("ar_one", 0), askedInGedit("ar_two", 1000)]), { columns, rows });
      const top = one.frame().split("\n")[0]!;
      const left = top.slice(0, top.indexOf("●")).trim();
      expect(left, top).toMatch(/^yam(?: Access(?: {2}yam-fixtures)?)?$/);
      expect(top, top).not.toMatch(/^ yam \S*…/);
    });
  }
});
