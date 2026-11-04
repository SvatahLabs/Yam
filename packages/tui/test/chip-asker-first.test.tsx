/**
 * W5-945: at 80x24, with two Claude Codes, the chip read "● Claude Code #1:
 * waits for your hands": it dropped "in TextEdit" for "#1" with columns free
 * to its left (the fitting counted two spaces between the halves; the line is
 * drawn with one). And with #2 asking, it named #1's waiting act while #2's
 * request is what panel 2 offers to allow. As on the desktop (W5-942), where
 * another agent's request waits, the chip says whose request waits first and
 * the other agent's work second, or only whose request waits.
 */
import { describe, expect, it } from "vitest";
import { cockpit, SIZES, twoAsking, twoOfOneName } from "./two-asking-harness.js";

describe("the chip keeps the place, and names whose request waits first (W5-945)", () => {
  it("at 80x24, with two Claude Codes and nothing asked, keeps \"in TextEdit\"", async () => {
    const one = await cockpit(twoOfOneName(), { columns: 80, rows: 24 });
    const frame = one.frame();
    expect(frame.split("\n")[0], frame).toContain("Claude Code #1 in TextEdit: waits for your hands · ^x stop");
  });
  for (const size of SIZES) {
    it(`at ${size.columns}x${size.rows}, with #2 asking, says #2's request first`, async () => {
      const one = await cockpit(twoAsking(), size);
      const frame = one.frame();
      const chip = frame.split("\n")[0] ?? "";
      expect(chip, frame).toContain("Claude Code #2's request waits");
      expect(chip, frame).toContain("^x stop");
      // #1's work, where it is said, comes second and is said whole: whose it is, and that it waits.
      if (chip.includes("#1")) {
        expect(chip.indexOf("#2"), frame).toBeLessThan(chip.indexOf("#1"));
        expect(chip, frame).toMatch(/Claude Code #1(?: in TextEdit)?: waits for your hands|Claude Code #1 goes ahead in TextEdit once your hands are off/);
      }
    });
  }
});
