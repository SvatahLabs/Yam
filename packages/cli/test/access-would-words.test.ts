/**
 * `yam access watch` and `yam access requests` say what an agent would do in
 * the words the app and the cockpit use: "it would type into gedit: …", never
 * "it would: type into gedit: …" (W5-1203).
 *
 * g10's b1 run (R/g10/out/b1-sum.txt, L1133-2/3) read "it would: type into
 * gedit: “g10 first: …”" in both commands, while the app's Access row said
 * "It would type into gedit: …" and the cockpit "it would type into gedit: …"
 * for the same request: one request, two sentences.
 */
import { describe, expect, it } from "vitest";
import { accessSentence, watchLines } from "../src/commands/access.js";

const REQUEST = {
  id: "ar_would_words",
  principal: "p_typist",
  batch: "sha256:type",
  asks: [{ permission: "input.keyboard", scope: ["gedit"] }],
  preview: ["Yam puts the keyboard back in gedit, then types", "type into gedit: “hello”", "press Enter"],
  risk: "low",
};

describe("what it would do reads as one sentence, as the app and the cockpit say it (W5-1203)", () => {
  it("in `yam access watch`", () => {
    const lines = watchLines(REQUEST, { who: "claude-code (MCP)", paired: true }, { columns: 80 });
    const at = lines.findIndex((line) => line.trimStart().startsWith("it would"));
    expect(lines[at]).toBe("    it would type into gedit: “hello”");
    // The next line hangs under the first word of what it would do.
    expect(lines[at + 1]).toBe("             press Enter");
    expect(lines[at + 2]).toBe("    Yam puts the keyboard back in gedit first.");
    expect(lines.join("\n")).not.toContain("it would:");
  });

  it("in `yam access requests`", () => {
    const lines = accessSentence("requests", 200, { requests: [REQUEST] }).split("\n");
    const at = lines.findIndex((line) => line.trimStart().startsWith("it would"));
    expect(lines[at]).toBe("    it would type into gedit: “hello”");
    expect(lines[at + 1]).toBe("             press Enter");
    expect(lines[at + 2]).toBe("    Yam puts the keyboard back in gedit first.");
    expect(lines.join("\n")).not.toContain("it would:");
  });
});
