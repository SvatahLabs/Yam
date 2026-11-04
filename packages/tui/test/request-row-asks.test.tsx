/**
 * W5-947: panel 2's request row read "Claude Code #2  type and press keys in
 * TextEdit", with no word saying it asks, under "Claude Code #1  will move and
 * click…"; and Agents listed #2 above #1 (the broker's order). Now the row
 * says "asks to", as the desktop's request row does (Access.tsx: "… asks to
 * type and press keys in TextEdit"), and two agents told apart by their
 * numbers are listed in the order of their numbers.
 */
import { describe, expect, it } from "vitest";
import { cockpit, paneOf, SIZES, twoAsking, words } from "./two-asking-harness.js";

describe("panel 2 says who asks for what, and Agents lists #1 before #2 (W5-947)", () => {
  for (const size of SIZES) {
    it(`at ${size.columns}x${size.rows}`, async () => {
      const one = await cockpit(twoAsking(), size);
      const frame = one.frame();
      const waiting = words(paneOf(frame, "2 Waiting"));
      expect(waiting, frame).toMatch(/Claude Code #2 asks to type and press keys in TextEdit/);
      const agents = paneOf(frame, "1 Agents");
      const first = agents.findIndex((line) => line.includes("Claude Code #1"));
      const second = agents.findIndex((line) => line.includes("Claude Code #2"));
      expect(first, frame).toBeGreaterThanOrEqual(0);
      expect(second, frame).toBeGreaterThan(first);
    });
  }
});
