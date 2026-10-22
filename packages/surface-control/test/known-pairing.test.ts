/**
 * A paired agent is matched by its pairing, never by a name entry (W3B-32,
 * the owner's answer of 2026-10-18): a person who denied an impostor from its
 * row, when the impostor gave exactly the paired agent's name, denied the
 * paired agent too. And names fold as the views fold them (W3A-83).
 */
import type { KnownProgram } from "@svatah/yam-contract";
import { describe, expect, it } from "vitest";
import { knownFor } from "../src/known-programs.js";

const paired: KnownProgram = { id: "k_agent", identity: { kind: "agent", agent: "a_deploy" }, label: "deploy", effect: "allow", setBy: "you", setAt: "" };
const impostor: KnownProgram = { id: "k_name", identity: { kind: "name", name: "deploy" }, label: "deploy", effect: "deny", setBy: "you", setAt: "" };

describe("a paired agent and a name entry (W3B-32)", () => {
  it("leaves the paired agent Allowed when a name entry with its name is Deny", async () => {
    expect((await knownFor([paired, impostor], { paired: "a_deploy", declared: "deploy" }))?.effect).toBe("allow");
  });

  it("still denies a connection that only gives that name", async () => {
    expect((await knownFor([paired, impostor], { declared: "deploy" }))?.effect).toBe("deny");
  });

  it("denies a lookalike of the denied name, as the views read it", async () => {
    // A Cyrillic "е" and a zero for an "o", spaced and cased otherwise.
    expect((await knownFor([impostor], { declared: "  DЕPL0Y " }))?.effect).toBe("deny");
  });
});
