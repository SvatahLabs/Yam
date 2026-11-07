/**
 * W5-1201 (g10 on GNOME, L1134-2): a person's own `yam access resume`, refused
 * by the broker as not theirs (here: its output not a terminal), said the
 * agent's sentence — "Only a person can do this, … an agent is told only about
 * itself." — in the person's terminal and in its --json `refused`. The broker
 * has carried a sentence for the person beside it since W5-1134
 * (error.details.forPerson); the CLI a person reads now says that one.
 */
import { describe, expect, it } from "vitest";
import { PERSON_ONLY_FOR_PERSON } from "@svatah/yam-surface-control";
import { accessSentence } from "../src/commands/access.js";

/** The broker's message to an agent (access-point.ts PERSON_ONLY), and its refusal as server.ts sends it (personOnlyRefusal). */
const PERSON_ONLY = "Only a person can do this, from Yam or from their own terminal: it shows or changes what every agent may do on this computer, and an agent is told only about itself. Nothing was shown or changed.";
const refused = { status: "refused", error: { code: "PERMISSION_REQUIRED", message: PERSON_ONLY, retryable: false, details: { kind: "excluded", permissions: [], forPerson: PERSON_ONLY_FOR_PERSON } } };

describe("a person's command refused as not theirs (W5-1201)", () => {
  it("says the person's sentence, never the agent's", () => {
    const said = accessSentence("resume", 403, refused);
    expect(PERSON_ONLY_FOR_PERSON).toMatch(/^Yam could not tell that this came from you/);
    expect(said).toBe(PERSON_ONLY_FOR_PERSON);
    expect(said).not.toMatch(/an agent is told|Only a person/);
  });

  it("keeps a refusal's own message when it carries no sentence for the person", () => {
    expect(accessSentence("resume", 403, { status: "refused", error: { code: "PERMISSION_REQUIRED", message: PERSON_ONLY } })).toBe(PERSON_ONLY);
    expect(accessSentence("resume", 409, { status: "refused", error: { code: "STALE", message: "You stopped them again since.", details: { forPerson: 7 } } })).toBe("You stopped them again since.");
  });
});
