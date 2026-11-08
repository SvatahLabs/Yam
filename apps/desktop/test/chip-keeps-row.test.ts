/**
 * W5-1405 (the wave 5 re-verify, rx): at 1280x800 at 200 % on Linux, Access's
 * waiting request moved 31 px as the pause came and went. W5-1268 kept a short
 * app's name whole in the least of the chip's words, and in Linux's fonts
 * "Claude… is using the whole screen" did not fit beside Access's crumb, so
 * the chip took a row of its own while the agent held the screen and gave it
 * back when the pause came (W5-718's rule: the row holds still). The name is
 * kept whole where it fits; where it does not, its start keeps the chip on the
 * bar's row before the chip takes a row of its own.
 */
import { describe, expect, it } from "vitest";
import { chipKeepsRow, leastChipWords } from "../src/renderer/shell/Access.js";

const chip = { words: "Claude Code is using the whole screen", agent: "Claude Code", target: "the whole screen" };

describe("the chip keeps the top bar's row while any of its least words fit there (W5-1405)", () => {
  it("keeps the row with what it uses begun, where the short name whole does not fit", () => {
    expect(leastChipWords(chip)).toBe("Claude… is using the whole screen");
    // Room for the begun form, not the whole name: a wider font than the Mac's.
    const fits = (text: string): boolean => text.length <= "Claude Code is using the …".length;
    expect(fits(leastChipWords(chip))).toBe(false);
    expect(chipKeepsRow(chip, fits)).toBe(true);
  });
  it("takes a row of its own only when none fits, and keeps it when the least whole fits", () => {
    expect(chipKeepsRow(chip, () => false)).toBe(false);
    expect(chipKeepsRow(chip, (text) => text === "Claude… is using the whole screen")).toBe(true);
  });
  it("asks the model's fewest words alone where it gives them", () => {
    const seen: string[] = [];
    expect(chipKeepsRow({ words: "Paused: Claude Code is using the whole screen", shorter: ["Paused"] }, (text) => (seen.push(text), false))).toBe(false);
    expect(seen).toEqual(["Paused"]);
  });
});
