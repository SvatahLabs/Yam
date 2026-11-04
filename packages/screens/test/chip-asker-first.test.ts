/*
 * While one agent's request waits, the chip does not lead a person to another
 * agent (W5-942). The coordinator's look at c83's frames
 * (final-c83-four-asks-*): with cursor's request waiting, the top bar's chip
 * said "Claude Code is using TextEdit", and a person reading the chip and then
 * the card could take the request for Claude Code's. The chip now says whose
 * request waits first, and the other agent's work second; Stop stays.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chipOf, fakeService, screenById, type AccessState, type FakeResponses } from "../src/index.js";

const FIXTURE = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const load = async (access: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access }))) as AccessState;
type Raw = Record<string, unknown>;
const AGENTS = {
  agents: [
    { id: "p_claude", label: "Claude Code (MCP)", connected: true, transport: "stdio", verified: true, paired: true, holder: "Claude Code (MCP)", since: "2026-09-09T18:02:00.000Z", configuration: "cfg_claude" },
    { id: "p_cursor", label: "Cursor (MCP)", connected: true, transport: "stdio", verified: true, paired: true, holder: "Cursor (MCP)", since: "2026-09-09T18:10:00.000Z", configuration: "cfg_cursor" },
  ],
};
const requests = (FIXTURE.status["requests"] as Raw[]).slice(0, 1);
const asking = (...principals: string[]): FakeResponses["access"] => ({
  status: { ...FIXTURE.status, requests: principals.map((principal, at) => ({ ...requests[0], id: `ar_${at}`, principal, batch: `sha256:${at}` })) },
  agents: AGENTS,
  os: FIXTURE.os,
});

describe("the chip says whose request waits before another agent's work (W5-942)", () => {
  it("names cursor's request first while Claude Code is using TextEdit, and keeps Stop", async () => {
    const state = await load(asking("p_cursor"));
    expect(state.requests.map((one) => one.name)).toEqual(["Cursor"]);
    const chip = chipOf(state);
    expect(chip.kind).toBe("controlling");
    expect(chip.words).toBe("Cursor's request waits · Claude Code is using TextEdit");
    // However little room, the fewest words still say whose request waits, never only the other agent.
    expect(chip.shorter).toEqual(["Cursor's request waits · Claude Code in TextEdit", "Cursor's request waits", "1 request waiting"]);
    for (const one of [chip.words, ...(chip.shorter ?? [])]) expect(one.startsWith("Claude Code"), one).toBe(false);
  });

  it("counts requests from more than one agent, before the work", async () => {
    const chip = chipOf(await load(asking("p_cursor", "p_zed")));
    expect(chip.words).toBe("2 requests waiting · Claude Code is using TextEdit");
    expect(chip.shorter?.at(-1)).toBe("2 requests waiting");
  });

  it("says nothing new when the agent at work is the one that asks", async () => {
    const chip = chipOf(await load(asking("p_claude")));
    expect(chip.words).toBe("Claude Code is using TextEdit");
  });
});
