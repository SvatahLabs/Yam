/**
 * The watch's request, as a terminal shows it (W5-154; EX-04).
 *
 * p2's macOS guest shot `yam access watch` with a request waiting
 * (watch-pending, 172×44):
 *
 *   ar_f3c979f3a0044c9830ca6dd1  p2-agent-screens (MCP) · ~ (not paired — this is the name it gives itself) wants: see the windows of Terminal; move and click your pointer in T
 *   erminal; type and press keys in Terminal  (risk high)
 *       it would: Terminal runs commands as you: allowing it allows everything you can do.
 *                 click in Terminal
 *
 * The line broke mid-word at the terminal's edge (W5-154); a raw id led it,
 * before who asks and what (W5-155); "· ~", the agent's folder, followed its
 * name unexplained (W5-156); and "click in Terminal", what the batch would do,
 * sat unlabelled under a risk drawn as the first thing it would do (W5-157).
 */
import { describe, expect, it } from "vitest";
import { answerKeys, fitKeys, watchLines } from "../src/commands/access.js";

const LABEL = "p2-agent-screens (MCP) · ~";
const REQUEST = {
  id: "ar_f3c979f3a0044c9830ca6dd1",
  principal: "p_screens",
  asks: [
    { permission: "screen.view", scope: ["Terminal"] },
    { permission: "input.pointer", scope: ["Terminal"] },
    { permission: "input.keyboard", scope: ["Terminal"] },
  ],
  preview: ["Terminal runs commands as you: allowing it allows everything you can do.", "click in Terminal"],
  risk: "high",
  reason: { text: "check the terminal" },
};
const ASKER = { who: LABEL, paired: false, mark: "not paired — this is the name it gives itself", others: [LABEL] };

describe("the watch's request line (W5-154..157)", () => {
  it("wraps between words at the terminal's width, never inside one (W5-154)", () => {
    for (const columns of [172, 120, 80]) {
      const lines = watchLines(REQUEST, ASKER, { columns });
      for (const line of lines) expect(line.length, `${String(columns)}: ${line}`).toBeLessThanOrEqual(columns);
      // Every word the request says is drawn whole on one line.
      const words = lines.flatMap((line) => line.trim().split(/\s+/));
      for (const word of ["Terminal;", "Terminal", "everything", "ar_f3c979f3a0044c9830ca6dd1", "p2-agent-screens"]) expect(words, `${String(columns)}: ${lines.join("\n")}`).toContain(word);
      expect(lines.join("\n")).not.toMatch(/ T\n|\nerminal/);
    }
  });

  it("says how many wait, wrapped with the rest", () => {
    const lines = watchLines(REQUEST, ASKER, { columns: 80, waiting: 3 });
    expect(lines.join(" ")).toMatch(/\(1 of 3 waiting\)/);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(80);
  });

  it("keeps each line whole where no width is known, as a pipe or a file gets it", () => {
    const lines = watchLines(REQUEST, ASKER, {});
    expect(lines[0]).toMatch(/type and press keys in Terminal\s+\(risk high\)$/);
  });

  it("breaks the keys line between keys, never between a key and its word", () => {
    const keys = answerKeys({ batch: "sha256:5f1c" }, true);
    for (const columns of [172, 80, 40]) {
      const lines = fitKeys(keys, columns);
      for (const line of lines) expect(line).toMatch(/^ {2}\[[^\]]+\] \S/);
      expect(lines.map((line) => line.trim()).join("  ")).toBe(keys.trim());
      if (columns >= 80) for (const line of lines) expect(line.length).toBeLessThanOrEqual(columns);
    }
  });
});
