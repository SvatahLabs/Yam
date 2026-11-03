/**
 * `yam access status` counts what waits for a person, as the watch, the app
 * and the cap do (W5-232).
 *
 * Its line was "N grants, M requests.", where M was every request the broker
 * had kept since it started — allowed, refused, expired and withdrawn ones
 * with the waiting — while the watch said "1 of 3 waiting" and the cap
 * counted the three. And it did not say whose: a program running two agents
 * read an empty list as the person's, when it was its own (W4-101).
 */
import { describe, expect, it } from "vitest";
import { accessSentence } from "../src/commands/access.js";

const request = (id: string, status: string) => ({ id, principal: "p_a", status, asks: [], preview: [], risk: "low", expiresAt: "2026-11-03T12:10:00.000Z" });
const body = (kind: string, label: string, statuses: readonly string[]) => ({
  you: { kind, label },
  stopped: false,
  watched: true,
  grants: [{}, {}],
  requests: statuses.map((status, index) => request(`ar_${String(index)}`, status)),
});

describe("yam access status counts what waits for a person (W5-232)", () => {
  it("counts the waiting ones for the person, as the watch does, not every one the broker kept", () => {
    const said = accessSentence("status", 200, body("person", "You (terminal)", ["approved", "pending", "denied", "pending", "expired", "pending"])).split("\n");
    expect(said).toContain("2 grants. 3 requests are waiting for you.");
  });

  it("says one", () => {
    expect(accessSentence("status", 200, body("person", "You (terminal)", ["pending"])).split("\n")).toContain("2 grants. 1 request is waiting for you.");
    expect(accessSentence("status", 200, body("person", "You (terminal)", ["approved"])).split("\n")).toContain("2 grants. Nothing is waiting for you.");
  });

  it("says, to an agent, that they are its own", () => {
    const said = accessSentence("status", 200, body("agent", "second-agent (MCP) · w", ["pending", "pending", "approved", "pending"])).split("\n");
    expect(said).toContain("2 grants. 3 of this agent's requests are waiting for the person.");
    expect(accessSentence("status", 200, body("agent", "an agent Yam cannot confirm", [])).split("\n")).toContain("2 grants. None of this agent's requests is waiting for the person.");
  });
});
