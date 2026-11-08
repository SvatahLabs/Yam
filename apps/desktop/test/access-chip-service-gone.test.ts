/**
 * W5-1441 (the wave 5 re-verify, rw montage/m4-gone-1100.png, m1-access-607.png): once Yam's service had gone after
 * it had answered, the chip said "Access not checked" ("Not checked" when narrow), while the foot said "Yam's service
 * stopped" and the body "Yam's service is not running". W5-1077 had already said "Access not checked" says nothing of
 * why. With the service gone, an unchecked chip says what the foot says.
 */
import { describe, expect, it } from "vitest";
import { chipWhenGone } from "../src/renderer/shell/Access.js";

describe("the Access chip with Yam's service gone (W5-1441)", () => {
  it("says the service stopped, as the foot does, where it would say Access or agents not checked", () => {
    for (const words of ["Access not checked", "Agents not checked"]) {
      const chip = chipWhenGone({ kind: "unchecked", words, count: 0, shorter: ["Not checked"] }, true);
      expect(chip).toMatchObject({ kind: "unchecked", words: "Yam's service stopped", shorter: ["Service stopped"] });
    }
  });

  it("keeps what only the service knew as not known, and leaves the chip as it is while the service answers", () => {
    expect(chipWhenGone({ kind: "agents", words: "2 agents connected", count: 2, shorter: ["2 agents"] }, true)).toMatchObject({ words: "Agents not known" });
    expect(chipWhenGone({ kind: "unchecked", words: "Access not checked", count: 0, shorter: ["Not checked"] }, false)).toMatchObject({ words: "Access not checked" });
  });
});
