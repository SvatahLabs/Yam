/**
 * `yam access grants` says what a configuration's flags allow only once a
 * person has confirmed it (W3B-55, L17; D10).
 *
 * The look checker of wave 3b's verification found the list printing "allow
 * input.pointer gedit disconnect (launch)" for what the broker holds as *ask*
 * until the configuration is confirmed, and nothing of confirming it. The
 * broker now answers such a grant as `ask`, with its reason; the line says it
 * is held and how to confirm.
 */
import { describe, expect, it } from "vitest";
import { accessSentence } from "../src/commands/access.js";

const grant = (effect: string, reason?: string) => ({
  id: "g_launch_1",
  principal: "p_1",
  permission: "input.pointer",
  scope: ["gedit"],
  effect,
  lifetime: { kind: "disconnect" },
  origin: "launch",
  ...(reason === undefined ? {} : { reason }),
});

describe("the grants' lines (W3B-55, L17)", () => {
  it("says a held flag is asked about until its configuration is confirmed, and how to confirm it", () => {
    const line = accessSentence("grants", 200, { grants: [grant("ask", "its configuration is not confirmed")] });
    expect(line).not.toMatch(/\ballow input\.pointer/);
    expect(line).toMatch(/ask input\.pointer gedit/);
    expect(line).toMatch(/until a person confirms this agent's configuration/);
    expect(line).toMatch(/yam access confirm/);
  });

  it("says nothing of confirming for a flag already confirmed", () => {
    const line = accessSentence("grants", 200, { grants: [grant("allow")] });
    expect(line).toBe("g_launch_1  p_1  allow input.pointer gedit  disconnect  (launch)");
  });
});

/*
 * A denial or ask kept in a person's policy whose `exe:` names no program
 * (W5-78): it is kept, and the list says, under its line, that it stops
 * nothing and how to change it, in the broker's words.
 */
describe("a denial that names no program, in the grants' lines (W5-78)", () => {
  it("says, under the denial's line, that it stops nothing, and how to change or revoke it", () => {
    const denial = { ...grant("deny"), id: "g_dead", principal: "agent:*", scope: ["exe:/applications/textedit.app/contents/macos/textedit"], lifetime: { kind: "always" }, origin: "policy" };
    const sentence = "This denial names no program, so it stops nothing: there is no program at /applications/textedit.app/contents/macos/textedit. There is one at /System/Applications/TextEdit.app/Contents/MacOS/TextEdit.";
    const line = accessSentence("grants", 200, { grants: [denial, grant("allow")], stopsNothing: [{ grant: "g_dead", permission: "input.pointer", effect: "deny", entry: denial.scope[0], sentence }] });
    expect(line.split("\n")).toEqual([
      "g_dead  agent:*  deny input.pointer exe:/applications/textedit.app/contents/macos/textedit  always  (policy)",
      `  ${sentence} Change its path in the policy file, or revoke it: yam access revoke g_dead.`,
      "g_launch_1  p_1  allow input.pointer gedit  disconnect  (launch)",
    ]);
  });
});
