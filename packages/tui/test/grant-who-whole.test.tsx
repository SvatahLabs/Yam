/**
 * W5-1136 (g9 on GNOME, L1089-1): at 120x40 and 111x33 the cockpit's "What
 * agents may do" row for a grant to programs that are not agents read
 * "programs y…ot agents": the name column cuts a name in its middle, which
 * tells "p2b-agent-screens" from "p2b-agent-screens-2" and cut these words in
 * two. The who is said in whole words.
 */
import { describe, expect, it } from "vitest";
import { cockpit, fixture, SIZES } from "./two-asking-harness.js";

const person = fixture<{ status: Record<string, unknown>; agents: unknown; os: unknown }>("access-person.json");
const grants = (person.status["grants"] as Array<Record<string, unknown>>).map((one, at) => (at === 0 ? { ...one, principal: "unattributed" } : one));
const RESPONSES = { ...fixture<Record<string, unknown>>("fixtures-project.json"), access: { status: { ...person.status, grants }, agents: person.agents, os: person.os } };

describe("a grant to programs that are not agents names them in whole words (W5-1136)", () => {
  for (const size of SIZES) {
    it(`at ${String(size.columns)}x${String(size.rows)}`, async () => {
      const one = await cockpit(RESPONSES, size);
      await one.press("2");
      const frame = one.frame();
      const at = `${String(size.columns)}x${String(size.rows)}\n${frame}`;
      expect(frame, at).toContain("non-agent programs");
      expect(frame, at).not.toMatch(/programs y…|…ot agents|programs you run that…/);
    });
  }
});
