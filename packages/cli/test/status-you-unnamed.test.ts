/**
 * `yam access status` names an unnamed program in the middle of its sentence
 * with a small letter (W5-1022).
 *
 * The broker labels a caller it cannot attribute "An unnamed program ·
 * command line · pid 3295", a label that starts a line elsewhere. Status put
 * it after "You are", so a program the person runs read "You are An unnamed
 * program · command line · pid 3295: Yam cannot tell which agent or person
 * this is." (p2e, live on the macOS guest at 586f65c7).
 */
import { describe, expect, it } from "vitest";
import { accessSentence } from "../src/commands/access.js";

const body = (label: string) => ({ you: { kind: "unattributed", label }, stopped: false, watched: true, grants: [], requests: [] });

describe("yam access status names an unnamed program mid-sentence (W5-1022)", () => {
  it("says 'You are an unnamed program', not 'You are An unnamed program'", () => {
    const first = accessSentence("status", 200, body("An unnamed program · command line · pid 3295")).split("\n")[0];
    expect(first).toBe("You are an unnamed program · command line · pid 3295: Yam cannot tell which agent or person this is.");
  });

  it("leaves a label that is a name as it is", () => {
    const first = accessSentence("status", 200, body("Acme runner · pid 12")).split("\n")[0];
    expect(first).toBe("You are Acme runner · pid 12: Yam cannot tell which agent or person this is.");
  });
});
