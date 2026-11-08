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

/*
 * W5-1362: for one caller, script(1) inside an ssh login, `yam access
 * approve` said "It runs in a remote login over ssh, and Yam does not take
 * answers from one … Answer in Yam's window, or in a terminal on this computer
 * itself", while status said "Yam cannot tell which agent or person this is".
 * The broker gives status the reason, and status says approve's words.
 */
describe("yam access status from a remote login says so, as approve does (W5-1362)", () => {
  it("names the remote login and where to answer instead", () => {
    const said = accessSentence("status", 200, {
      ...body("An unnamed program · command line · pid 4433"),
      you: { kind: "unattributed", label: "An unnamed program · command line · pid 4433", notAPerson: "it runs in a remote login over ssh, and Yam does not take answers from one" },
    }).split("\n")[0];
    expect(said).toBe(
      "You are an unnamed program · command line · pid 4433. It runs in a remote login over ssh, and Yam does not take answers from one. Answer in Yam's window, or in a terminal on this computer itself.",
    );
    expect(said).not.toContain("cannot tell which agent or person");
  });
});

/*
 * W5-1434 (the wave 5 re-verify, rm runA/a-status-tee.txt): in a person's own
 * Terminal, `yam access status | tee f` said "Yam cannot tell which agent or
 * person this is", without the reason the broker gave (its output is piped),
 * and the refusals told the person to use "your own terminal", where they were.
 */
describe("yam access status with its output piped says why it is not the person, and what to do (W5-1434)", () => {
  it("says the output is not a terminal and to run it on its own", () => {
    const said = accessSentence("status", 200, {
      ...body("An unnamed program · command line · pid 2275"),
      you: { kind: "unattributed", label: "An unnamed program · command line · pid 2275", notAPerson: "its output is not a terminal" },
    }).split("\n")[0];
    expect(said).toBe(
      "You are an unnamed program · command line · pid 2275. Its output is not a terminal, so Yam does not take it for you. Run it on its own in your terminal, with its output not piped to another program or a file, or do it in Yam's window.",
    );
  });
});
