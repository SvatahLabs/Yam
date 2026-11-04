/**
 * One agent's refusals are said as its own (W5-1047; computer-control design
 * §3.4, §7.1).
 *
 * The cool-down after three refusals in five minutes is the configuration's.
 * In g7's run (a2) a person refused only cursor, three times, and the next
 * request of claude-code was refused "The person refused this agent three
 * times in the last five minutes". Both were unpaired, each named by the name
 * it gives itself, and one program (the rig) started both servers: the
 * second's parent is the first's host, so it is a server started inside the
 * first agent's tree, and its configuration is the first's (W1B-28, the
 * owner's rule): its quotas, deny-always and stops are cursor's, and so is
 * the cool-down. That is kept. What was false is the sentence: nobody refused
 * claude-code. It now says whose refusals they were and why they count, as
 * the cap's refusal does (W5-232). Two agents of two programs share nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { accessBroker, createAdapterFactory, generateToken, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

function fakeSurface(): AgentSurface {
  return {
    kind: "web",
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    snapshot: async () => ({ tree: "", hash: "h", nodes: [] }),
    act: async () => ({ ok: true }),
    read: async () => "https://example.com/",
    check: async () => ({ ok: true }),
    describe: async () => ({ role: "button", name: "Go" }),
    screenshot: async () => undefined,
  } as unknown as AgentSurface;
}

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${String(pid)}`,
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
/*
 * The person's terminal (30). One program (90) that started two servers (100
 * and 110), as g7's rig and an IDE do; and two programs (190, 290) with one
 * server each (200, 300).
 */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-ide", session: 90, ...off }),
  proc(100, 90, { session: 90, ...off }),
  proc(110, 90, { session: 90, ...off }),
  proc(190, 1, { executable: "/usr/bin/cursor", session: 190, ...off }),
  proc(200, 190, { session: 190, ...off }),
  proc(290, 1, { executable: "/usr/bin/claude", session: 290, ...off }),
  proc(300, 290, { session: 290, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
let clock = Date.parse("2026-11-04T12:00:00Z");

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-refusals-per-agent-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    now: () => clock,
    registeredAdapters: ["playwright"],
    factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
// Unpaired, over stdio: each is the name its client declares (design §5.3).
const agent = (pid: number, name: string) => ({ url: broker.url, token, instance: `agent-${name}-${String((n += 1))}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name }, pid } });
const person = () => ({ url: broker.url, token, instance: `person-${String((n += 1))}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
type Asked = { request?: { id: string }; error?: { message?: string } };
const ask = async (pid: number, name: string, what: string) => {
  const asked = await accessBroker(agent(pid, name), "POST", "/access/requests", { asks: [{ permission: "input.keyboard", scope: [what] }], reason: "to type" });
  return { status: asked.status, body: asked.body as Asked };
};

describe("three refusals of one unpaired agent (W5-1047)", () => {
  for (const [shape, cursor, claude, cooled] of [
    ["one program that started both servers (g7's a2): the second is counted as the first, and told so", 100, 110, true],
    ["two programs, a server each: the other is asked", 200, 300, false],
  ] as const) {
    it(shape, async () => {
      clock += 10 * 60_000;
      // Both are met first, as g7's agents looked at the screen before they asked.
      for (const [pid, name] of [[cursor, "cursor"], [claude, "claude-code"]] as const) expect((await ask(pid, name, `hello-${name}-${String(pid)}`)).status).toBe(200);
      clock += 61_000;
      for (const one of ((await accessBroker(person(), "GET", "/access/requests")).body as { requests: Array<{ id: string }> }).requests) {
        await accessBroker(person(), "POST", `/access/requests/${one.id}/approve`, { until: "disconnect" });
      }
      for (const at of [1, 2, 3]) {
        const asked = await ask(cursor, "cursor", `c-${String(cursor)}-${String(at)}`);
        expect(asked.status, JSON.stringify(asked.body)).toBe(200);
        // A minute apart, so that four a minute (W2-16) is not what stops either.
        clock += 61_000;
        expect((await accessBroker(person(), "POST", `/access/requests/${asked.body.request!.id}/deny`, {})).status).toBe(200);
      }
      // cursor is cooled down, in the words it always had…
      const again = await ask(cursor, "cursor", `c-${String(cursor)}-4`);
      expect(again.body.error?.message).toBe("The person refused this agent three times in the last five minutes, so Yam is not asking them again for a while. Nothing was done.");
      const other = await ask(claude, "claude-code", `cc-${String(claude)}`);
      if (!cooled) {
        expect(other.status, JSON.stringify(other.body)).toBe(200);
        return;
      }
      // …and claude-code is told whose refusals they were, and why they count for it.
      expect(other.body.error?.message ?? "").not.toContain("refused this agent");
      expect(other.body.error?.message).toMatch(
        /^This agent was started inside cursor \(MCP\)[^,]*, so Yam counts it as that agent, which the person refused three times in the last five minutes; Yam is not asking them again for either for a while\. Nothing was done\.$/,
      );
    });
  }
});
