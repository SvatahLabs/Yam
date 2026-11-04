/**
 * W5-839 (c77): the tab strip's "‹" sat on the first key ("‹p API", "‹f
 * Flows"), and two agents of one name with no folder were two rows a person
 * could not tell apart ("Claude Code · controlling" twice). Now the mark has
 * a space after it, and each of two such agents says since when it is
 * connected, by this computer's clock.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { drawnInPty, hasScript, PACKAGE, paneWords, twoOfOneName } from "./pty/in-pty.js";

describe.runIf(hasScript)("the tab strip and two agents of one name, in a real terminal (W5-839)", () => {
  it("is drawn by the built package", () => {
    expect(existsSync(join(PACKAGE, "dist", "index.js")), "Run `pnpm --filter @svatah/yam-tui build` first.").toBe(true);
  });

  for (const size of [{ columns: 80, rows: 24 }, { columns: 120, rows: 40 }]) {
    it(`at ${size.columns}x${size.rows}`, () => {
      const responses = twoOfOneName() as { access: { agents: { agents: Array<{ id: string; since: string }> } } };
      const frame = drawnInPty(responses, size);
      const strip = frame.split("\n")[1] ?? "";
      expect(frame, frame).toContain(`${size.columns}×${size.rows}`);
      // The mark that says the strip has scrolled is not part of the first key.
      expect(strip, frame).toMatch(/^‹ [a-z] /);
      const agents = paneWords(frame, "1 Agents");
      // By this computer's clock, from the answers themselves: the minute may turn while the frame is drawn.
      const clock = (id: string): string => {
        const at = new Date(responses.access.agents.agents.find((one) => one.id === id)!.since);
        return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
      };
      // Where "since 23:07" and the state do not fit on one row, a number in the order listed (W5-902): one row each.
      expect(agents, frame).toMatch(new RegExp(`Claude Code (${clock("a_claude")}|#1) +controlling`));
      expect(agents, frame).toMatch(new RegExp(`Claude Code (${clock("a_claude2")}|#2) +controlling`));
      expect(agents, frame).not.toContain("…");
    });
  }
});
