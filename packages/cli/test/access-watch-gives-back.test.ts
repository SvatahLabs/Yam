/**
 * `yam access watch` and `yam access requests` say what the agent would do,
 * then what Yam does itself (W5-1133's watch half; the owner's W5-1106).
 *
 * g9's s2 watch view read "it would: Yam puts the keyboard back in gedit, then
 * types": the broker's line for what Yam does was printed as the first thing
 * the agent would do. Screens' `yamApart` carries it apart, and the cockpit
 * and the app say it as Yam's own sentence after the agent's lines.
 */
import { describe, expect, it } from "vitest";
import { accessSentence, watchLines } from "../src/commands/access.js";

const REQUEST = {
  id: "ar_gives_back",
  principal: "p_typist",
  batch: "sha256:type",
  asks: [{ permission: "input.keyboard", scope: ["gedit"] }],
  preview: ["Yam puts the keyboard back in gedit, then types", "type into gedit: “hello”"],
  risk: "low",
};

describe("the watch says Yam gives the keyboard back after what the agent would do (W5-1133)", () => {
  it("in `yam access watch`", () => {
    const lines = watchLines(REQUEST, { who: "claude-code (MCP)", paired: true }, { columns: 80 });
    const at = lines.findIndex((line) => line.trimStart().startsWith("it would "));
    expect(lines[at]).toBe("    it would type into gedit: “hello”");
    expect(lines[at + 1]).toBe("    Yam puts the keyboard back in gedit first.");
    expect(lines.join("\n")).not.toMatch(/it would:?\s*Yam/);
  });

  it("in `yam access requests`", () => {
    const lines = accessSentence("requests", 200, { requests: [REQUEST] }).split("\n");
    const at = lines.findIndex((line) => line.trimStart().startsWith("it would "));
    expect(lines[at]).toBe("    it would type into gedit: “hello”");
    expect(lines[at + 1]).toBe("    Yam puts the keyboard back in gedit first.");
    expect(lines.join("\n")).not.toMatch(/it would:?\s*Yam/);
  });
});
