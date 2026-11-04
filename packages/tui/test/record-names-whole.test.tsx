/**
 * W5-907: at 80x24, Record's flow names were cut at the end,
 * "booking-compensation.fl…", "guards-and-compensation…" and
 * "natural_language_login.…": the end cut away was ".flow", which every name
 * in the list under FLOWS has, and a name cut further would lose what tells
 * two apart. The list says each name without ".flow", where that leaves no
 * two the same, and each is whole.
 */
import { describe, expect, it } from "vitest";
import { paused } from "./pty/in-pty.js";
import { cockpit, paneOf, SIZES } from "./two-asking-harness.js";

describe("Record's flow names are whole (W5-907)", () => {
  for (const size of SIZES) {
    it(`at ${String(size.columns)}x${String(size.rows)}`, async () => {
      const one = await cockpit(paused(), size, "session", { mode: "record" });
      // The project's whole list, read after the first frames.
      await new Promise((done) => setTimeout(done, 1500));
      const frame = one.frame();
      const pane = paneOf(frame, "1 Who chooses");
      const flows = pane.slice(pane.findIndex((line) => line.includes("FLOWS")) + 1).filter((line) => /\S/.test(line));
      expect(flows.length, frame).toBeGreaterThan(3);
      for (const name of ["booking-compensation", "guards-and-compensation", "natural_language_login", "simple"]) expect(flows.some((line) => new RegExp(`(?:▸|\\s)${name}\\s`).test(`${line} `)), `${name}\n${frame}`).toBe(true);
      expect(flows.join("\n"), frame).not.toContain("…");
    });
  }
});
