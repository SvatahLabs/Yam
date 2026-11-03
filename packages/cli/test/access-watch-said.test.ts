/**
 * A request on GNOME's desktop, in the watch, by the words a person knows the
 * place by (W5-481, the views' half of the asks). Since c49 each ask carries
 * `said` ("the desktop") beside its scope, the program it grants
 * (`gjs-console`); the watch said only "move and click your pointer in
 * gjs-console", a name a person at GNOME's desktop never sees. It now says
 * the desktop, and the program beside it; an ask without `said` is said by the
 * program, as before.
 */
import { describe, expect, it } from "vitest";
import { watchLines } from "../src/commands/access.js";

const DESKTOP = {
  id: "ar_desk",
  principal: "p_claude",
  asks: [
    { permission: "input.pointer", scope: ["gjs-console"], said: "the desktop" },
    { permission: "input.keyboard", scope: ["gjs-console"], said: "the desktop" },
  ],
  preview: ["click on the desktop", "press Delete on the desktop"],
  risk: "high",
};
const ASKER = { who: "Claude Code", paired: true, others: ["Claude Code"] };
const said = (request: typeof DESKTOP): string => watchLines(request, ASKER, { columns: 200 }).join(" ").replace(/\s+/g, " ");

describe("the watch says a request by the words a person knows the place by (W5-481)", () => {
  it("says the desktop, and not the program that draws it (W5-422)", () => {
    const line = said(DESKTOP);
    // The desktop alone (W5-422): GNOME's desktop-icons process, gjs-console, means nothing to a person.
    expect(line).toContain("move and click your pointer on the desktop; type and press keys on the desktop");
    expect(line).not.toContain("gjs-console");
  });

  it("says the program where an ask carries no words of its own", () => {
    const line = said({ ...DESKTOP, asks: DESKTOP.asks.map(({ said: _said, ...one }) => one) as typeof DESKTOP.asks });
    expect(line).toContain("move and click your pointer in gjs-console");
    expect(line).not.toContain("the desktop, the program");
  });
});
