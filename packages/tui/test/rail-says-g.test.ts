/**
 * W5-1421 (wave 5's re-verification, the cockpit in GNOME Terminal): the
 * strip drew "a Agents and tools", "f Flows" and the rest as if the letter
 * were the key, but a letter goes to its screen only after `g`, and nothing on
 * the screen named `g`. On Session, `a` did nothing a person could see. The
 * strip says `g` comes first, wherever it scrolled to, and still fits.
 */
import { describe, expect, it } from "vitest";
import { RAIL_ENTRIES, railRow } from "../src/rail.js";

const printed = (row: ReturnType<typeof railRow>): number => {
  const entries = row.entries.reduce((sum, one) => sum + (one.lead === undefined ? 0 : one.lead.length + 1) + one.key.length + 1 + one.label.length + 2, 0);
  // As RailStrip draws it: " g then:", then the pad or " ‹ ", the entries, the words after them and "›".
  const lead = row.more.jump === undefined ? (row.more.left ? 2 : 1) : 1 + row.more.jump.length + (row.more.left ? 3 : 1);
  return lead + entries + (row.more.lead === undefined ? 0 : row.more.lead.length + 1) + (row.more.right ? 1 : 0);
};

describe("the strip says its letters come after g (W5-1421)", () => {
  it("says it on a wide strip and on one that scrolled", () => {
    expect(railRow("session", 200).more.jump).toBe("g then:");
    expect(railRow("access", 80).more.jump).toBe("g then:");
    expect(railRow("settings", 120, false).more.jump).toBe("g then:");
  });

  it("still fits, with the current screen on it", () => {
    for (const width of [40, 60, 80, 120, 200]) {
      for (const entry of RAIL_ENTRIES) {
        for (const project of [true, false]) {
          const row = railRow(entry.screen, width, project);
          expect(printed(row), `${entry.screen} at ${width}`).toBeLessThanOrEqual(width);
          expect(row.entries.some((one) => one.current)).toBe(true);
        }
      }
    }
  });
});
