/**
 * A request's lines name the person's screen in words, never by its key
 * (EX-04; the wave 4 verification). An agent asking ahead for
 * `input.system` on `display:primary` — as a batch asks it — had every view
 * draw "press shortcuts your operating system keeps for itself, such as
 * opening a launcher: display:primary" as a line of what it would do, and
 * `input.pointer` on the screen read "use display:primary". The app's see
 * pass drew it (access-asks-wave-4) and no rule looks inside a line of what
 * an agent would do, which is the agent's to word.
 */
import { describe, expect, it } from "vitest";
import { previewOf } from "../src/index.js";

describe("a request's lines on the whole screen (EX-04)", () => {
  it("names no display by its key", () => {
    for (const permission of ["input.system", "input.pointer", "input.keyboard", "clipboard.read", "clipboard.write", "window.manage", "screen.view"] as const) {
      for (const target of ["display:primary", "display::98"]) {
        const line = previewOf({ permission, target });
        expect(line, `${permission} on ${target}`).not.toMatch(/display:/);
      }
    }
  });

  it("still says which screen when it is not the person's own", () => {
    expect(previewOf({ permission: "input.system", target: "display::98" })).toMatch(/the screen named :98/);
    expect(previewOf({ permission: "input.system", target: "display:primary" })).toBe("press shortcuts your operating system keeps for itself, such as opening a launcher");
  });
});
