/**
 * W5-919 — the cockpit's Agents pane after a stop, as the app says it.
 *
 * g6 on the GNOME guest (R/g6/shots/g6c-L841-1d-stopped.png): after Ctrl+X the
 * Agents pane listed four agents as "stopped", though three of them had left.
 * The app said "1 agent connected" and "3 agents not connected now".
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { paneModel } from "../src/rows.js";
import { SCREENS } from "./pty/in-pty.js";

const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;

async function stoppedWithGone(): Promise<{ lines: string[]; connected: string[]; gone: string[] }> {
  const responses = { ...FIXTURES, access: { status: { ...PERSON.status, stop: { global: true, agents: [], by: "You (the cockpit)" } }, agents: PERSON.agents, os: PERSON.os } } as FakeResponses;
  const loaded = (await screenById("access").load(fakeService(responses), {})) as AccessState;
  // Every agent but the first has left; a stop marks each "stopped", as screens does.
  const agents = loaded.agents.map((one, at) => ({ ...one, connected: at === 0, pill: { tone: "fail" as const, label: "stopped" } }));
  const state = { ...loaded, agents } as AccessState;
  const drawn = paneModel(state, Date.parse("2026-09-09T18:41:30.000Z"))["tree"]!.lines;
  return {
    lines: drawn.map((line) => line.cells.map((cell) => cell.text).join(" ").replace(/\s+/g, " ").trim()),
    connected: agents.filter((one) => one.connected).map((one) => one.name),
    gone: agents.filter((one) => !one.connected).map((one) => one.name),
  };
}

describe("Agents after a stop says who is still connected (W5-919)", () => {
  it("lists the connected agent as stopped, then how many are not connected now, never those as stopped", async () => {
    const { lines, connected, gone } = await stoppedWithGone();
    expect(gone.length, lines.join("\n")).toBeGreaterThan(0);
    expect(lines.filter((one) => /\bstopped$/.test(one)), lines.join("\n")).toHaveLength(connected.length);
    const note = lines.findIndex((one) => one === `${String(gone.length)} ${gone.length === 1 ? "agent" : "agents"} not connected now`);
    expect(note, lines.join("\n")).toBe(connected.length);
    for (const one of lines.slice(note + 1)) expect(one).toMatch(/\bgone$/);
  });
});
