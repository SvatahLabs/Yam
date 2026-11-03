/**
 * The cap per agent counts what the person is shown (W5-232; design §7.4).
 *
 * p3's desk run: one program (the rig) ran an MCP client, generic-computer-
 * client, which asked three times; the person's watch showed "1 of 3
 * waiting". The same program then started a second client, second-agent,
 * whose first ask was refused "This agent already has 3 requests waiting for
 * the person", while `yam access status --json`, run by that program, listed
 * `requests: []`.
 *
 * Here that scene, deterministically: a host (90) runs two MCP servers (100,
 * 110) and its shell tool (400, 401); the person's terminal is 30. What it
 * shows: the three are pending, answerable, shown to the person and counted —
 * one set. The second server, started by the program that runs the first
 * agent, is that agent (W1B-28): its configuration is the first's, so the
 * first's three are its own to wait on. And the `status` the program read was
 * not the person's: once the program runs two agents, its own command line is
 * an agent Yam cannot confirm (W4-101), whose status lists none of theirs.
 *
 * The cap's words named neither: "This agent" was told of three requests the
 * person reads under another agent's name.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessBroker, generateToken, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${pid}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 10,
  group: pid,
  terminal: 34816,
  foreground: pid,
  stdinTerminal: true,
  stdoutTerminal: true,
  ...extra,
});
const off = { terminal: 0, stdinTerminal: false, stdoutTerminal: false };
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/a-rig", session: 90, ...off }),
  proc(100, 90, { session: 90, ...off }),
  proc(110, 90, { session: 90, ...off }),
  proc(400, 90, { executable: "/bin/bash", session: 90, ...off }),
  proc(401, 400, { session: 90, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-cap-shown-"));
  token = generateToken();
  broker = await startBroker({ token, stateDir: state, processTable: table, registeredAdapters: [] });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const agent = (pid: number, name: string) => ({ url: broker.url, token, instance: `agent-${String(pid)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name }, pid } });
const person = () => ({ url: broker.url, token, instance: `person-${String((n += 1))}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const program = () => ({ url: broker.url, token, instance: `cli-${String((n += 1))}`, hello: { kind: "unattributed" as const, transport: "cli" as const, pid: 401 } });

type Request = { id: string; status: string; principal: string };
type Status = { you: { kind: string; label: string }; requests: Request[] };
const ask = (who: ReturnType<typeof agent>, scope: string) =>
  accessBroker(who, "POST", "/access/requests", { asks: [{ permission: "input.pointer", scope: [scope] }], reason: `click ${scope}` });

describe("the cap per agent counts what the person is shown (W5-232; design §7.4)", () => {
  it("counts the requests the person can answer, and says whose they are to an agent counted with another", async () => {
    const first = agent(100, "generic-computer-client");
    for (const scope of ["gedit", "xterm", "GNOME Terminal"]) expect((await ask(first, scope)).status).toBe(200);

    // The person is shown three, each still answerable: what the cap counts.
    const shown = ((await accessBroker(person(), "GET", "/access/requests")).body as { requests: Request[] }).requests;
    expect(shown.map((one) => one.status)).toEqual(["pending", "pending", "pending"]);
    expect(readdirSync(join(state, "access", "requests")).filter((name) => name.endsWith(".json"))).toHaveLength(3);
    const mine = (await accessBroker(person(), "GET", "/access")).body as Status;
    expect(mine.you.kind).toBe("person");
    expect(mine.requests.filter((one) => one.status === "pending")).toHaveLength(3);

    // A second client the same program started is the first agent (W1B-28): the cap counts the first's three.
    const second = agent(110, "second-agent");
    const refused = await ask(second, "gedit's Save");
    expect(refused.status).toBe(429);
    const said = (refused.body as { error?: { message?: string } }).error?.message ?? "";
    // Its own status lists the three it is counted with, so what it is told and what it reads agree.
    const its = (await accessBroker(second, "GET", "/access")).body as Status;
    expect(its.you.label).toMatch(/^second-agent/);
    expect(its.requests.map((one) => one.id).sort()).toEqual(shown.map((one) => one.id).sort());
    // And the refusal names the agent the person reads those three under, and why they are counted for this one.
    expect(said).toMatch(/^This agent was started inside generic-computer-client \(MCP\)[^,]*, so Yam counts it as that agent, which already has 3 requests waiting for the person;/);
    expect(said).toMatch(/Nothing was done\.$/);

    // The program's own `yam access status` is no view of the person's: with two agents under it, it is an agent Yam cannot confirm, with none of theirs.
    const programs = (await accessBroker(program(), "GET", "/access")).body as Status;
    expect(programs.you).toMatchObject({ kind: "agent", label: "an agent Yam cannot confirm" });
    expect(programs.requests).toEqual([]);
  });
});
