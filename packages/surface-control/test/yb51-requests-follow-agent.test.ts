/**
 * A request made while Yam was closed is filed under the agent that made it,
 * and a grant never outlives its agent (YB-51).
 *
 * The UAT (Linux T7): an agent asked on the background service its client had
 * started; the service was handed over to the app; the person allowed it
 * "until it disconnects". The grant went to the old connection's id, which no
 * connection was, so the agent — connected again under a new id — was asked
 * again, and the grant was listed until a stop cleared it.
 *
 * The queue over a clock the test moves, and a broker of its own started
 * twice on the same state, as a handover or a restart does.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccessRequests, accessBroker, createAdapterFactory, generateToken, goodbyeBroker, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";
import type { AgentSurface } from "@svatah/yam-surface";

const PROCESS = "process:4242:t4242";
const AGENT = { agent: "p_before", configuration: "cfg_one", label: "Claude Code (MCP)", process: PROCESS };
const ask = (target: string, batch?: string) => ({ asks: [{ permission: "program.start" as const, scope: [target] }], preview: [`start ${target}`], ...(batch === undefined ? {} : { batch }) });

function queue(now: { at: number }, state = mkdtempSync(join(tmpdir(), "yam-yb51-"))) {
  const requests = new AccessRequests({ stateDir: state, now: () => now.at });
  return { state, requests, done: () => rmSync(state, { recursive: true, force: true }) };
}
const idOf = (asked: ReturnType<AccessRequests["ask"]>): string => {
  if (!("request" in asked)) throw new Error(`refused: ${asked.why}`);
  return asked.request.id;
};

describe("a request follows its agent to a new connection (YB-51)", () => {
  it("moves a request a restarted broker loaded to the same server's new connection, and an answer then reaches it", () => {
    const now = { at: 1_000_000 };
    const first = queue(now);
    try {
      const id = idOf(first.requests.ask(AGENT, ask("python3")));
      // The broker starts again on the same state: what it loads belongs to no connection yet.
      const { requests } = queue(now, first.state);
      expect(requests.get(id)?.principal).toBe("p_before");
      const moved = requests.rebind({ id: "p_after", configuration: "cfg_one", process: PROCESS, label: "Claude Code (MCP)" });
      expect(moved).toEqual({ from: ["p_before"], requests: [id], grants: 0 });
      expect(requests.get(id)?.principal).toBe("p_after");
      expect(requests.list({ agent: "p_after" }).map((one) => one.id)).toEqual([id]);
      // Until it disconnects goes to the connection that is here, and ends with it.
      const answered = requests.approve(id, "person", "disconnect");
      expect("grants" in answered && answered.grants.map((one) => one.principal)).toEqual(["p_after"]);
      expect(requests.grants().map((one) => one.principal)).toEqual(["p_after"]);
      requests.forgetAgent("p_after");
      expect(requests.grants()).toEqual([]);
    } finally {
      first.done();
    }
  });

  it("keeps an answer given while the agent was away for its next connection, and lists none in the meantime", () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      const id = idOf(requests.ask(AGENT, ask("perl")));
      requests.forgetAgent("p_before");
      const answered = requests.approve(id, "person", "disconnect");
      expect("grants" in answered).toBe(true);
      // Held aside: no id that no connection is holds a grant, and nothing is listed.
      expect(requests.grants()).toEqual([]);
      // Another process, or the same process under another configuration, gets nothing.
      expect(requests.rebind({ id: "p_stranger", configuration: "cfg_one", process: "process:1:t1" }).grants).toBe(0);
      expect(requests.rebind({ id: "p_other_config", configuration: "cfg_two", process: PROCESS }).grants).toBe(0);
      // Over HTTP, with no server process read, nothing moves.
      expect(requests.rebind({ id: "p_http", configuration: "cfg_one" }).grants).toBe(0);
      expect(requests.grants()).toEqual([]);
      // The same server comes back: the answer is its new connection's, and ends when it disconnects.
      expect(requests.rebind({ id: "p_back", configuration: "cfg_one", process: PROCESS }).grants).toBe(1);
      expect(requests.grants().map((one) => [one.principal, one.permission, one.scope])).toEqual([["p_back", "program.start", ["perl"]]]);
      requests.forgetAgent("p_back");
      expect(requests.grants()).toEqual([]);
    } finally {
      done();
    }
  });

  it("drops an answer held for an agent that never comes back when its request expires", () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      const id = idOf(requests.ask(AGENT, ask("ruby", "sha256:one-call")));
      requests.forgetAgent("p_before");
      expect("grants" in requests.approve(id, "person", "once")).toBe(true);
      now.at += 10 * 60_000 + 1;
      expect(requests.rebind({ id: "p_late", configuration: "cfg_one", process: PROCESS }).grants).toBe(0);
      expect(requests.grants()).toEqual([]);
    } finally {
      done();
    }
  });

  it("moves a request whose asker left to the connection whose identical ask merges into it", () => {
    const now = { at: 1_000_000 };
    const { requests, done } = queue(now);
    try {
      const id = idOf(requests.ask(AGENT, ask("node")));
      requests.forgetAgent("p_before");
      const merged = requests.ask({ ...AGENT, agent: "p_now", process: "process:5151:t5151" }, ask("node"));
      expect("request" in merged && !merged.created && merged.request.id).toBe(id);
      expect(requests.get(id)?.principal).toBe("p_now");
      const answered = requests.approve(id, "person", "disconnect");
      expect("grants" in answered && answered.grants.map((one) => one.principal)).toEqual(["p_now"]);
    } finally {
      done();
    }
  });
});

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
// The person's terminal (30), and an MCP server over stdio a person started from it (100).
const TREE = [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 }), proc(100, 10, off)];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

describe("an answer given across a broker restart reaches the agent, and ends with it (YB-51)", () => {
  let state: string;
  let token: string;
  let broker: RunningBroker | undefined;
  const clock = Date.parse("2026-11-27T07:30:00Z");
  const start = async (): Promise<RunningBroker> =>
    await startBroker({
      token,
      stateDir: state,
      processTable: table,
      now: () => clock,
      registeredAdapters: ["playwright"],
      factory: createAdapterFactory(async () => ({}) as unknown as AgentSurface, () => ["playwright"]),
    });
  beforeAll(() => {
    state = mkdtempSync(join(tmpdir(), "yam-yb51-broker-"));
    token = generateToken();
  });
  afterAll(async () => {
    await broker?.close();
    rmSync(state, { recursive: true, force: true });
  });

  let n = 0;
  const agent = (url: string) => ({ url, token, instance: `yb51-agent-${String((n += 1))}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "Claude Code" }, pid: 100 } });
  const person = (url: string) => ({ url, token, instance: `yb51-person-${String((n += 1))}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
  type Listed = { id: string; principal: string; permission: string; scope: string[] };

  it("files it under the agent's new connection, and its grant goes when it says goodbye", async () => {
    broker = await start();
    const before = agent(broker.url);
    const asked = await accessBroker(before, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["gedit"] }], reason: "to open the editor" });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const id = (asked.body as { request: { id: string; principal: string } }).request.id;
    const oldId = (asked.body as { request: { principal: string } }).request.principal;
    // Handed over: this broker ends, and another starts on the same state.
    await goodbyeBroker(before);
    await broker.close();
    broker = await start();
    const me = person(broker.url);
    // The person allows it before the agent is back.
    expect((await accessBroker(me, "POST", `/access/requests/${id}/approve`, { until: "disconnect" })).status).toBe(200);
    const grants = async (): Promise<Listed[]> => ((await accessBroker(me, "GET", "/access/grants")).body as { grants: Listed[] }).grants.filter((one) => one.scope.includes("gedit"));
    expect(await grants()).toEqual([]);
    // The same MCP server introduces itself again: the answer is its new connection's.
    const after = agent(broker.url);
    // Any call introduces it; this one, the person's list, is not the agent's to read.
    expect((await accessBroker(after, "GET", "/access/requests")).status).toBe(403);
    const held = await grants();
    expect(held.length).toBeGreaterThan(0);
    expect(held.every((one) => one.principal !== oldId && one.principal.startsWith("p_"))).toBe(true);
    // No request or grant stays under the id no connection is.
    const listed = ((await accessBroker(me, "GET", "/access/requests")).body as { requests: Array<{ id: string; principal: string }> }).requests;
    expect(listed.filter((one) => one.principal === oldId)).toEqual([]);
    await goodbyeBroker(after);
    expect(await grants()).toEqual([]);
  }, 20_000);
});
