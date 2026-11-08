/**
 * W5-1302 (vg shots/C-04-access-after-grants.png, macOS guest at 200 %): with
 * no stop keys reported and no agent connected, Access's You panel said Stop
 * every agent is "with Stop on the chip; this window has no key for it",
 * while the chip read "No agents" and showed no Stop. The button in view was
 * Access's own "Stop every agent", at its top, which is there whether or not
 * an agent is connected. The row names it first, and the chip's Stop for
 * when an agent works.
 */
import { describe, expect, it } from "vitest";
import { stopKeysWords } from "../src/index.js";

describe("the You panel's Stop row names the button in view (W5-1302)", () => {
  it("with no stop keys, Access's own button first", () => {
    const line = stopKeysWords(undefined).line;
    expect(line.startsWith("with Stop every agent at the top of Access")).toBe(true);
    expect(line).toContain("Stop on the chip while an agent works");
    expect(line).toContain("this window has no key for it");
  });
});
