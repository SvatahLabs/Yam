/**
 * W5-839 (c77): the tab strip's "‹" sat on the first key ("‹p API", "‹f
 * Flows"), and two agents of one name with no folder were two rows a person
 * could not tell apart ("Claude Code · controlling" twice). Now the mark has
 * a space after it, and each of two such agents says the order it connected
 * in, "Claude Code #1" (W5-906; it said since when, by this computer's clock).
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
      // The mark that says the strip has scrolled is not part of the first key, nor of "g then:" before it (W5-1421).
      expect(strip, frame).toMatch(/^ g then: ‹ [a-z] /);
      const agents = paneWords(frame, "1 Agents");
      // By the order they connected in, the same at every width (W5-906): a_claude 5 minutes ago, a_claude2 1 minute ago.
      expect(responses.access.agents.agents.find((one) => one.id === "a_claude")!.since < responses.access.agents.agents.find((one) => one.id === "a_claude2")!.since).toBe(true);
      expect(agents, frame).toMatch(/Claude Code #1 +controlling/);
      expect(agents, frame).toMatch(/Claude Code #2 +controlling/);
      expect(agents, frame).not.toMatch(/\d\d:\d\d/);
      expect(agents, frame).not.toContain("…");
    });
  }
});
