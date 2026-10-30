/**
 * A refusal of a call from under a host that runs several agents says why
 * (W4-101; computer-control design §3.4).
 *
 * One host — an IDE — started two Yam MCP servers, and its shell tool's
 * command-line calls were attributed to whichever agent the broker met first:
 * one program's consecutive calls went to different agents, and half were
 * refused "This session was opened by someone else". Now such a call is an
 * agent Yam cannot confirm, the same one every time, with none of either
 * agent's grants or sessions; and a refusal of it says so, naming the agents,
 * since nothing else in it would tell the caller why its agent's grants did
 * not apply.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { callBroker, createAdapterFactory, generateToken, startBroker, writePolicy, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

function displaySurface(): AgentSurface {
  let display = "primary";
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async (options: { id: string }) => {
      display = options.id;
    },
    displayName: () => display,
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
  } as unknown as AgentSurface;
}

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
/** The person's terminal (30); one host (90) with two MCP servers (100, 110) and its shell tool (400, 401). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-ide", session: 90, ...off }),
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
  state = mkdtempSync(join(tmpdir(), "yam-shared-host-"));
  // Every agent may see display :99 with nobody watching.
  writePolicy(state, [
    {
      id: "g_view",
      principal: "agent:*",
      permission: "screen.view",
      scope: ["*"],
      effect: "allow",
      lifetime: { kind: "always" },
      attendance: { unattended: { display: ":99", until: "2099-01-01T00:00:00Z" } },
      origin: "policy",
      createdBy: "You (terminal)",
      createdAt: "2026-10-30T00:00:00Z",
    },
  ]);
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["display"],
    factory: createAdapterFactory(async () => displaySurface(), () => ["display"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const agent = (pid: number, name: string) => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name }, pid } });
const tool = () => ({ url: broker.url, token, instance: `tool-${(n += 1)}`, hello: { kind: "unattributed" as const, transport: "cli" as const, pid: 401 } });

type Answer = { status?: string; result?: { sessionId?: string }; error?: { code?: string; message?: string } };

describe("a call from under a host that runs several agents (W4-101; design §3.4)", () => {
  it("uses neither agent's sessions, and its refusal names them both", async () => {
    const opened = (await callBroker(agent(100, "first"), "connect", { display: ":99" })) as Answer;
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    expect(((await callBroker(agent(110, "second"), "connect", { display: ":99" })) as Answer).status).toBe("succeeded");
    const used = (await callBroker(tool(), "snapshot", { session: opened.result!.sessionId })) as Answer;
    expect(used.status, JSON.stringify(used)).toBe("refused");
    expect(used.error?.message).toMatch(/^This session was opened by someone else\./);
    expect(used.error?.message).toMatch(/Yam cannot tell which agent this came from/);
    expect(used.error?.message).toContain("first (MCP)");
    expect(used.error?.message).toContain("second (MCP)");
  });

  it("is one and the same agent from one call to the next: the session it opened is its own every time", async () => {
    const opened = (await callBroker(tool(), "connect", { display: ":99" })) as Answer;
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    for (let call = 0; call < 10; call += 1) {
      const used = (await callBroker(tool(), "screenshot", { session: opened.result!.sessionId })) as Answer;
      expect(used.error?.message ?? "", `call ${call + 1}`).not.toMatch(/someone else/);
    }
  });

  it("says nothing more to an agent's own refused call", async () => {
    const refused = (await callBroker(agent(100, "first"), "screenshot", { session: "s_nobody" })) as Answer;
    expect(refused.status).not.toBe("succeeded");
    expect(refused.error?.message ?? "").not.toMatch(/cannot tell which agent/);
  });
});
