/**
 * W5-1133 (g9 on GNOME): a request to type into gedit carries what Yam does
 * itself before it types — "Yam puts the keyboard back in gedit, then types"
 * (W5-1106) — and the cockpit drew it as the first thing the agent would do:
 * "it would · Yam puts the keyboard back in gedit, then types" in the box,
 * and "it would Yam puts the keyboard back in gedit, then types; type into
 * gedit: …" on the Waiting card. What the agent would do is said first, and
 * what Yam does is its own sentence after it.
 */
import { describe, expect, it } from "vitest";
import { cockpit, fixture, paneOf, SIZES, words } from "./two-asking-harness.js";

const NOW = Date.now();
const person = fixture<{ status: Record<string, unknown>; agents: unknown; os: unknown }>("access-person.json");
const typesInGedit = {
  id: "ar_back",
  principal: "p_claude",
  agent: "a_claude",
  batch: "sha256:back",
  asks: [{ permission: "input.keyboard", scope: ["gedit"] }],
  preview: ["Yam puts the keyboard back in gedit, then types", "type into gedit: “g9 banner typed”"],
  risk: "medium",
  status: "pending",
  createdAt: new Date(NOW).toISOString(),
  expiresAt: new Date(NOW + 600_000).toISOString(),
};
const RESPONSES = { ...fixture<Record<string, unknown>>("fixtures-project.json"), access: { status: { ...person.status, requests: [typesInGedit], holds: [] }, agents: person.agents, os: person.os } };
const SENTENCE = "Yam puts the keyboard back in gedit first.";
/** Every row of the frame, its borders taken out, as one run of words. */
const said = (frame: string): string => words(frame.split("\n").map((row) => row.replace(/[│┃┏┓┗┛┌┐└┘─━▓░]/g, " ")));

describe("what Yam does itself is its own sentence, after what the agent would do (W5-1133)", () => {
  for (const size of SIZES) {
    it(`at ${String(size.columns)}x${String(size.rows)}`, async () => {
      const one = await cockpit(RESPONSES, size);
      await one.press("2");
      const at = `${String(size.columns)}x${String(size.rows)}\n${one.frame()}`;
      const card = said(paneOf(one.frame(), "2 Waiting").join("\n"));
      expect(card, at).toContain("it would type into gedit:");
      expect(card, at).toContain(SENTENCE);
      expect(card.indexOf(SENTENCE), at).toBeGreaterThan(card.indexOf("it would type into gedit:"));
      for (const frame of [one.frame(), (await one.press("\r"), one.frame())]) {
        expect(said(frame), frame).not.toMatch(/would\W+Yam\b/);
        expect(said(frame), frame).not.toContain("then types");
      }
    });
  }
});
