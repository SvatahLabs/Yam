/**
 * An agent whose server has gone is gone, with or without a goodbye
 * (computer-control design §3.4, §5.1, §8; W3B-42).
 *
 * An MCP server over stdio says goodbye when it leaves (`POST /goodbye`), and
 * the broker then ends what the agent held until it disconnected: `agent.left`
 * in the audit and to every person view, its running batches cancelled, its
 * display sessions closed — which closes their helpers' standard input, and a
 * helper lets go of everything before it ends — and the agent no longer among
 * those who may drive Yam. A server that cannot say goodbye — killed, or ended
 * by a host before it could — left all of that standing: the broker marked the
 * agent not live when the next introduction happened to look at its server,
 * and did nothing else. The wave 3b verification ("policy") saw it after an
 * SDK client's close: no `agent.left`, the display session `ready` with its
 * owner gone and its X helper running, and the app's answers inert for more
 * than thirty seconds, naming an agent that had gone.
 *
 * Now the broker's liveness check — the server's pid with its start time,
 * which `Principals` already reads — ends the agent the way a goodbye does:
 * at the thirty-second sweep, and at any introduction that finds it gone
 * first. Once: a goodbye that comes after says nothing twice.
 *
 * And the goodbye a server says as it leaves waits for the broker a few
 * seconds at most: a server whose host has gone is not kept running by a
 * broker that does not answer, which finds it gone at its sweep instead.
 *
 * Shown failing on 29045a0a (fix-life/w3b42-broker-1-failing.txt): no
 * `agent.left`, the session still open, what it had until it disconnected
 * still held, the agent still listed as a driver;
 * and the goodbye to a broker that never answers still waiting at the test's
 * limit.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface, InputPlan } from "@svatah/yam-surface";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  goodbyeBroker,
  helloBroker,
  openAccessEvents,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

/** What reached the display: the sessions it closed, and whether each batch was cancelled when it ended. */
const closed: string[] = [];
const cancelled: boolean[] = [];
let inputStarted = 0;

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
    close: async () => void closed.push(display),
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
    resolveInput: async (): Promise<InputPlan> => ({
      frame: "f_1",
      display,
      applications: [{ pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit", ancestors: ["200@t200"] }],
      events: [{ index: 0, type: "hold", keyboard: 0, needs: [], keys: "shift" }],
    }),
    // A batch that holds a key until it is cancelled, as a `hold` does for up to ten seconds.
    input: async (request: { events: Array<{ type: string }> }, options: { signal?: AbortSignal }) => {
      inputStarted += 1;
      await new Promise<void>((done) => {
        const timer = setTimeout(done, 10_000);
        options.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          done();
        });
      });
      cancelled.push(options.signal?.aborted === true);
      return { outcomes: request.events.map((one, index) => ({ index, type: one.type, status: "succeeded" as const })), verified: false as const };
    },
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
/** The person's terminal (30); two agents' hosts (90, 95), each with its MCP server (100, 105). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, ...off }),
  proc(100, 90, { session: 90, ...off }),
  proc(95, 1, { executable: "/usr/bin/another-host", session: 95, ...off }),
  proc(105, 95, { session: 95, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-agent-gone-"));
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
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const agent = (pid: number, name: string, grants: string[]) => ({
  url: broker.url,
  token,
  instance: `agent-${(n += 1)}`,
  hello: { kind: "agent" as const, transport: "stdio" as const, client: { name }, pid, launch: { grants } },
});
const idOf = async (address: ReturnType<typeof agent>): Promise<string> => ((await helloBroker(address)).principal as { id: string }).id;

/** A person view, read as it arrives: what the broker told the person. */
async function watch(): Promise<{ said: () => string; end: () => void }> {
  const stop = new AbortController();
  const response = await openAccessEvents(person(), stop.signal, "watch");
  expect(response.status).toBe(200);
  let said = "";
  const reader = response.body!.getReader();
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        said += new TextDecoder().decode(value);
      }
    } catch {
      // Ended by the test.
    }
  })();
  return { said: () => said, end: () => stop.abort() };
}

/** The broker's record of agents leaving, by agent. */
const leftInAudit = (): string[] =>
  (existsSync(join(state, "audit")) ? readdirSync(join(state, "audit")).sort() : [])
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(state, "audit", name), "utf8").split("\n"))
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { detail?: { event?: string; agent?: string } })
    .filter((entry) => entry.detail?.event === "agent.left")
    .map((entry) => entry.detail!.agent!);
const leftInView = (said: string, id: string): number => said.split("\n").filter((line) => line.startsWith("data:") && line.includes('"agent.left"') && line.includes(id)).length;
const yamDrivers = async (): Promise<string[]> => ((await accessBroker(person(), "GET", "/access")).body as { yamDrivers: string[] }).yamDrivers;
const connected = async (id: string): Promise<unknown> =>
  ((await accessBroker(person(), "GET", "/access/agents")).body as { agents: Array<{ id: string; connected?: boolean }> }).agents.find((one) => one.id === id)?.connected;
/** The permissions an agent holds until it disconnects, as a person's status lists them. */
const untilDisconnect = async (id: string): Promise<string[]> =>
  ((await accessBroker(person(), "GET", "/access")).body as { grants: Array<{ principal: string; permission: string; lifetime: { kind: string } }> }).grants
    .filter((one) => one.principal === id && one.lifetime.kind === "disconnect")
    .map((one) => one.permission)
    .sort();
const settle = async (test: () => boolean | Promise<boolean>, ms = 3_000): Promise<void> => {
  for (const until = Date.now() + ms; Date.now() < until && !(await test()); ) await new Promise((done) => setTimeout(done, 20));
};

describe("an agent whose server has gone without a goodbye (W3B-42; design §5.1, §8)", () => {
  it("is gone at the sweep: agent.left, its batch cancelled, its display session closed, and it no longer drives Yam", async () => {
    const view = await watch();
    try {
      // What lets it see the screen, and its configuration's grant naming Yam, confirmed: it may drive Yam.
      expect((await accessBroker(person(), "POST", "/access/grants", { permission: "screen.view", scope: ["*"], agent: "*", until: "1h" })).status).toBe(200);
      const gone = agent(100, "yam-driver", ["input.keyboard=*", "input.pointer=Yam"]);
      const id = await idOf(gone);
      const configuration = ((await accessBroker(person(), "GET", "/access/agents")).body as { agents: Array<{ id: string; configuration: string }> }).agents.find((one) => one.id === id)!.configuration;
      expect((await accessBroker(person(), "POST", "/access/confirmations", { configuration })).status).toBe(200);
      expect(await yamDrivers()).toEqual(["yam-driver (MCP)"]);
      // And what a person gave it until it disconnects.
      expect((await accessBroker(person(), "POST", "/access/grants", { permission: "clipboard.read", scope: ["display::99"], agent: id, until: "disconnect" })).status).toBe(200);
      expect(await untilDisconnect(id), "its configuration's grants and the person's").toEqual(["clipboard.read", "input.keyboard", "input.pointer"]);
      const opened = (await callBroker(gone, "connect", { display: ":99" })) as { status: string; sessionId?: string };
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      // A batch holding a key when the server goes.
      const running = callBroker(gone, "input", { session: opened.sessionId, events: [{ type: "hold", keys: "shift", durationMs: 10_000 }] });
      await settle(() => inputStarted > 0);
      expect(inputStarted).toBe(1);

      // The server is gone, with no goodbye: killed, or ended before it could say one.
      byPid.delete(100);
      await broker.sweep();
      await settle(() => leftInView(view.said(), id) > 0 && closed.length > 0);

      expect(leftInAudit(), "agent.left in the audit").toEqual([id]);
      expect(leftInView(view.said(), id), "agent.left to the person's view").toBe(1);
      await running;
      expect(cancelled, "its running batch was cancelled").toEqual([true]);
      expect(closed, "its display session was closed, which ends its helper").toEqual([":99"]);
      expect(broker.sessions.get(opened.sessionId!), "its display session").toBeUndefined();
      expect(await yamDrivers(), "who may drive Yam").toEqual([]);
      expect(await untilDisconnect(id), "what it had until it disconnected").toEqual([]);
      expect(await connected(id)).toBe(false);
    } finally {
      view.end();
    }
  });

  it("is gone at the next introduction that finds its server gone first, and is said to have left once", async () => {
    const view = await watch();
    try {
      const gone = agent(105, "another", []);
      const id = await idOf(gone);
      byPid.delete(105);
      // The person's next command: its introduction reads the live agents' servers (§3.4 rule 3).
      await helloBroker(person());
      await settle(() => leftInView(view.said(), id) > 0);
      expect(leftInView(view.said(), id), "agent.left at the introduction").toBe(1);
      // Neither the sweep nor a late goodbye says it again.
      await broker.sweep();
      await goodbyeBroker(gone);
      await new Promise((done) => setTimeout(done, 100));
      expect(leftInView(view.said(), id)).toBe(1);
      expect(leftInAudit().filter((one) => one === id)).toHaveLength(1);
      expect(await connected(id)).toBe(false);
    } finally {
      view.end();
    }
  });
});

describe("a goodbye the broker does not answer (W3B-42)", () => {
  it("waits a few seconds at most, so a server leaving is not held open by it", async () => {
    // A broker that takes the introduction and then answers nothing more.
    const silent = createServer((request, response) => {
      if (request.url === "/hello") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ connection: "c_silent", principal: { id: "p_silent", kind: "agent" } }));
      }
    });
    await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done));
    try {
      const address = { url: `http://127.0.0.1:${String((silent.address() as AddressInfo).port)}`, token: "t", instance: "silent", hello: { kind: "agent" as const, transport: "stdio" as const, pid: 100 } };
      await helloBroker(address);
      const started = Date.now();
      const said = await Promise.race([goodbyeBroker(address).then(() => "said"), new Promise((done) => setTimeout(() => done("still waiting"), 8_000))]);
      expect(said).toBe("said");
      expect(Date.now() - started).toBeLessThan(8_000);
    } finally {
      silent.closeAllConnections();
      silent.close();
    }
  }, 15_000);
});
