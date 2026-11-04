/**
 * W5-835: Recent said "not paired — this is the name it gives itself" under
 * every line about an agent nobody paired (g4 on GNOME; p2d+1 on macOS). It is
 * said once, under the newest line about that agent.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeService, screenById, type FakeResponses } from "@svatah/yam-screens";
import { paneModel } from "../src/rows.js";
import { SCREENS } from "./pty/in-pty.js";

const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;

describe("Recent says an agent is not paired once (W5-835)", () => {
  it("under the newest line about it, and not again", async () => {
    const denied = (request: string, at: string): Record<string, unknown> => ({ at, kind: "access", detail: { event: "access.decided", request, agent: "p_cursor", status: "denied", by: "You (Yam)" } });
    const recent = [...(PERSON.status["recent"] as unknown[]), denied("ar_31d1", "2026-09-09T18:40:20.000Z"), denied("ar_31d2", "2026-09-09T18:40:40.000Z")];
    const responses = { ...FIXTURES, access: { status: { ...PERSON.status, recent }, agents: PERSON.agents, os: PERSON.os } } as FakeResponses;
    const state = await screenById("access").load(fakeService(responses), {});
    const lines = paneModel(state, Date.parse("2026-09-09T18:41:30.000Z"))["audit"]!.lines;
    const said = lines.map((line) => line.cells.map((cell) => cell.text).join(" "));
    const notes = said.filter((one) => one.includes("not paired — this is the name it gives itself"));
    expect(said.filter((one) => one.includes("cursor")).length, said.join("\n")).toBeGreaterThan(2);
    expect(notes, said.join("\n")).toHaveLength(1);
    // Under the newest line about cursor: the first, as Recent is newest first.
    const first = lines.findIndex((line) => line.cells.some((cell) => cell.text.includes("cursor")));
    expect(said[first + 1], said.join("\n")).toContain("not paired");
  });
});
