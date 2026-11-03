/**
 * The record says why a click another program claimed was refused (W5-411).
 *
 * The outcome's code was HELD_BY_ANOTHER_PROGRAM and the envelope's
 * PERMISSION_REQUIRED, which the audit keeps as the batch's outcome: `yam
 * access log` said "Refused: it was not allowed." of a click no grant could
 * have let through. The envelope's code is now the outcome's, and the log
 * says it in a person's words.
 */
import { describe, expect, it } from "vitest";
import { accessSentence } from "../src/commands/access.js";

describe("yam access log, of a click another program claimed (W5-411)", () => {
  it("says another program holds it, not that it was not allowed", () => {
    const entry = {
      seq: 7,
      at: "2026-11-03T06:00:00.000Z",
      kind: "input",
      principal: { kind: "agent", label: "Claude Code (MCP) · ~/w" },
      decisions: [{ permission: "input.pointer", target: "xterm", effect: "allow", source: "g_1" }],
      operation: { name: "input", session: "s_1", events: [{ type: "click", at: [900, 300], outcome: "refused HELD_BY_ANOTHER_PROGRAM" }] },
      outcome: "refused HELD_BY_ANOTHER_PROGRAM",
    };
    const said = accessSentence("log", 200, { verified: true, entries: [entry] });
    expect(said).toContain("clicked (refused: another program holds that input there, so it would not reach the application). Refused: another program holds that input there, so it would not reach the application.");
    expect(said).not.toContain("not allowed");
  });
});
