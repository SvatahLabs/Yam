/**
 * An agent keeps its name (PA-16, design §3.1, §5.1; CA-U07), and W1B-16.
 *
 * A person pairs an agent: a record with a credential of its own, which the
 * agent's configuration carries. An MCP server presenting it is that agent
 * whatever its client calls itself, so what a person decided for it — *always*
 * among them, which only a paired agent can be given — follows it across a
 * broker restart, and a client declaring the same name without the credential
 * gets none of it. Over HTTP each MCP session presents its own, so two
 * sessions that declare one name are two agents when one of them is paired.
 *
 * Checked by the broker's own answers: `/decide`, the policy on disk, and the
 * principal each introduction was given.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { readStop,
  CONNECTION_HEADER,
  accessBroker,
  createAdapterFactory,
  generateToken,
  helloBroker,
  ownMcpServer,
  pairedConfiguration,
  policyPath,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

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
/**
 * A person's terminal (30); agents' servers (100, 200, 301) under hosts of
 * their own; and an HTTP server a person started (300), whose MCP sessions
 * are its agents and which lends nobody its shell.
 */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { ...off, session: 90, executable: "/Applications/Claude.app/Contents/MacOS/Claude" }),
  proc(100, 90, { ...off, session: 90 }),
  proc(91, 1, { ...off, session: 91, executable: "/Applications/Other.app/Contents/MacOS/Other" }),
  proc(200, 91, { ...off, session: 91 }),
  proc(92, 1, { ...off, session: 92, executable: "/Applications/Zed.app/Contents/MacOS/zed" }),
  proc(301, 92, { ...off, session: 92 }),
  proc(300, 10, off),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let state: string;
let token: string;
let broker: RunningBroker;

async function start(): Promise<void> {
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["playwright"],
    factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright"]),
  });
}

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-pairing-"));
  token = generateToken();
  await start();
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const agent = (pid: number, name: string, credential?: string, transport: "stdio" | "http" = "stdio") => ({
  url: broker.url,
  token,
  instance: `agent-${name}-${(n += 1)}`,
  hello: { kind: "agent" as const, transport, client: { name }, pid, ...(credential === undefined ? {} : { credential }) },
});

type Address = ReturnType<typeof agent>;
async function principalOf(address: Address): Promise<{ id: string; label: string; agent?: string; configuration?: string }> {
  return (await helloBroker(address)).principal as { id: string; label: string; agent?: string; configuration?: string };
}

/** What the broker decides for this agent: `allow`, or the refusal's code. */
async function decided(address: Address, permission: string, target: string): Promise<string> {
  const { connection } = await helloBroker(address);
  const response = await fetch(`${broker.url}/decide`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
    body: JSON.stringify({ permission, target }),
  });
  const body = (await response.json()) as { effect: string; code?: string };
  return body.effect === "allow" ? "allow" : (body.code ?? body.effect);
}

/** The agent asks; the person answers. Answers the person's answer. */
async function askAndAnswer(address: Address, permission: string, scope: string, answer: { until?: string; deny?: boolean; always?: boolean }): Promise<{ status: number; body: unknown }> {
  const asked = await accessBroker(address, "POST", "/access/requests", { asks: [{ permission, scope: [scope] }], reason: `check ${scope}` });
  const id = (asked.body as { request?: { id: string } }).request?.id;
  expect(id, JSON.stringify(asked.body)).toBeDefined();
  return answer.deny === true
    ? await accessBroker(person(), "POST", `/access/requests/${id!}/deny`, answer.always === true ? { always: true } : {})
    : await accessBroker(person(), "POST", `/access/requests/${id!}/approve`, { until: answer.until ?? "always" });
}

let paired: { id: string; credential: string };

describe("an agent keeps its name (PA-16, CA-U07)", () => {
  it("a person pairs an agent, and the policy keeps its credential only as a hash", async () => {
    const made = await accessBroker(person(), "POST", "/access/agents", { name: "Claude Code", profile: "computer" });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const body = made.body as { agent: { id: string; name: string }; credential: string; configuration: { mcpServers: { yam: { args: string[]; env: Record<string, string> } } } };
    expect(body.agent.id).toMatch(/^a_/);
    expect(body.configuration.mcpServers.yam.env["YAM_AGENT_KEY"]).toBe(body.credential);
    expect(body.configuration.mcpServers.yam.args).toEqual(["-y", "@svatah/yam-mcp", "--profile", "computer"]);
    paired = { id: body.agent.id, credential: body.credential };
    expect(readFileSync(policyPath(state), "utf8")).not.toContain(body.credential);
    // An agent cannot pair itself.
    expect((await accessBroker(agent(100, "claude-code"), "POST", "/access/agents", { name: "me" })).status).toBe(403);
  });

  it("the credential names the agent, not the name its client declares", async () => {
    const me = await principalOf(agent(100, "some other name", paired.credential));
    expect(me.agent).toBe(paired.id);
    expect(me.label).toMatch(/^Claude Code \(MCP\)/);
    const stranger = await principalOf(agent(200, "Claude Code"));
    expect(stranger.agent).toBeUndefined();
    const forged = await principalOf(agent(200, "Claude Code", `${paired.credential.slice(0, -2)}xx`));
    expect(forged.agent, "a credential that is not the one was taken").toBeUndefined();
  });

  it("always is given to a paired agent and to nothing else", async () => {
    // Unpaired: refused, at the request and at the grant.
    const unpaired = await askAndAnswer(agent(200, "Claude Code"), "program.start", "tail", { until: "always" });
    expect(unpaired.status).toBe(409);
    expect(JSON.stringify(unpaired.body)).toContain("only for a paired agent");
    for (const principal of ["unattributed", "*", "cfg_0123456789abcdef0123"]) {
      const granted = await accessBroker(person(), "POST", "/access/grants", { permission: "program.start", scope: ["tail"], agent: principal, until: "always" });
      expect(granted.status, principal).toBe(400);
    }
    // Paired: approved for good, on disk, in the paired agent's name.
    const approved = await askAndAnswer(agent(100, "claude-code", paired.credential), "program.start", "python3", { until: "always" });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const policy = JSON.parse(readFileSync(policyPath(state), "utf8")) as { grants: Array<{ principal: string; lifetime: { kind: string } }> };
    expect(policy.grants.filter((one) => one.lifetime.kind === "always").map((one) => one.principal)).toEqual([paired.id]);
  });

  it("a paired agent's always grant applies after a restart, and a client of the same name receives none of it", async () => {
    await broker.close();
    await start();
    // A new server process, a new host: the same agent by its credential.
    expect(await decided(agent(301, "claude-code", paired.credential), "program.start", "python3")).toBe("allow");
    // The same declared name, unpaired, from another host: refused as today, nothing of the paired agent's.
    expect(await decided(agent(200, "claude-code"), "program.start", "python3")).not.toBe("allow");
    expect(await decided(agent(200, "Claude Code"), "program.start", "python3")).not.toBe("allow");
  });

  /*
   * W2-31, from the wave 2 verification's contract run (contract-steps.md,
   * step 12, F11). `access_status` answers an agent about itself, so it can
   * ask for what it needs before it fails (design §14.1). A paired agent's
   * own answer listed no grants while its *always* grant was what allowed it:
   * the answer took the grants that named its connection or its
   * configuration, never its record, nor every agent.
   */
  it("shows a paired agent every grant that applies to it, its record's always grant among them (W2-31)", async () => {
    type Seen = { grants: Array<{ id: string; principal: string; permission: string }> };
    const grantsOf = async (address: Address): Promise<Seen["grants"]> => ((await accessBroker(address, "GET", "/access")).body as Seen).grants;
    const me = agent(301, "a name of its own", paired.credential);
    const stranger = agent(200, "Claude Code");
    // A grant to every agent, and one to the stranger's connection alone.
    const everyAgent = (await accessBroker(person(), "POST", "/access/grants", { permission: "app.drive", scope: ["Notes"], agent: "*", until: "15m" })).body as { grant: { id: string } };
    const strangers = (await accessBroker(person(), "POST", "/access/grants", { permission: "app.drive", scope: ["TextEdit"], agent: (await principalOf(stranger)).id })).body as { grant: { id: string } };
    try {
      const mine = await grantsOf(me);
      expect(mine.map((one) => one.principal), "the paired agent's own grants").toContain(paired.id);
      expect(mine.map((one) => one.id)).toContain(everyAgent.grant.id);
      expect(mine.map((one) => one.id), "another agent's grant").not.toContain(strangers.grant.id);
      // And a client of the same name sees none of the paired agent's.
      expect((await grantsOf(stranger)).map((one) => one.principal)).not.toContain(paired.id);
    } finally {
      await accessBroker(person(), "DELETE", `/access/grants/${everyAgent.grant.id}`);
      await accessBroker(person(), "DELETE", `/access/grants/${strangers.grant.id}`);
    }
  });

  it("a stop that names the paired agent reaches it under any name, and not a client of the same name", async () => {
    await accessBroker(person(), "POST", "/access/stop", { agent: paired.id });
    try {
      expect(await decided(agent(301, "yet another name", paired.credential), "program.start", "python3")).toBe("ACCESS_STOPPED");
      expect(await decided(agent(200, "Claude Code"), "program.start", "python3")).not.toBe("ACCESS_STOPPED");
    } finally {
      await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: paired.id });
    }
    expect(await decided(agent(301, "claude-code", paired.credential), "program.start", "python3")).toBe("allow");
  });

  it("a paired agent stopped by its record is told so by its own status, and a client of the same name is not (W2-37)", async () => {
    const stoppedAs = async (address: Address): Promise<unknown> => ((await accessBroker(address, "GET", "/access")).body as { stopped?: unknown }).stopped;
    await accessBroker(person(), "POST", "/access/stop", { agent: paired.id });
    try {
      // Its calls are refused (above); what it is told must agree, or an agent reads "not stopped" and keeps trying.
      expect(await stoppedAs(agent(301, "a name it has not used", paired.credential)), "the paired agent's own status").toBe(true);
      expect(await stoppedAs(agent(200, "Claude Code")), "a client of the same name without the credential").toBe(false);
    } finally {
      await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: paired.id });
    }
    expect(await stoppedAs(agent(301, "claude-code", paired.credential))).toBe(false);
  });

  it("renaming keeps the record, and forgetting ends the pairing and its grants", async () => {
    expect((await accessBroker(person(), "PATCH", `/access/agents/${paired.id}`, { name: "the build agent" })).status).toBe(200);
    expect((await principalOf(agent(100, "claude-code", paired.credential))).label).toMatch(/^the build agent \(MCP\)/);
    const listed = (await accessBroker(person(), "GET", "/access/agents")).body as { agents: Array<{ id: string; paired: boolean; label: string }> };
    expect(listed.agents.find((one) => one.id === paired.id)).toMatchObject({ paired: true, label: "the build agent (MCP)" });
    expect((await accessBroker(person(), "DELETE", `/access/agents/${paired.id}`)).status).toBe(200);
    expect((await principalOf(agent(100, "claude-code", paired.credential))).agent, "a forgotten credential still paired").toBeUndefined();
    expect(await decided(agent(100, "claude-code", paired.credential), "program.start", "python3")).not.toBe("allow");
    const policy = JSON.parse(readFileSync(policyPath(state), "utf8")) as { grants: unknown[]; agents?: unknown[] };
    expect(policy.agents ?? []).toEqual([]);
    expect(policy.grants).toEqual([]);
  });
});

describe("over HTTP, two sessions of one name are two agents when one is paired (W1B-16, CA-U07)", () => {
  it("deny-always follows the paired agent through a change of name, and does not reach the unpaired one", async () => {
    const made = (await accessBroker(person(), "POST", "/access/agents", { name: "cursor" })).body as { agent: { id: string }; credential: string };
    // One HTTP server (pid 300, a person's), two MCP sessions declaring the same name.
    const pairedSession = agent(300, "cursor", made.credential, "http");
    const plainSession = agent(300, "cursor", undefined, "http");
    const a = await principalOf(pairedSession);
    const b = await principalOf(plainSession);
    expect(a.agent).toBe(made.agent.id);
    expect(b.agent).toBeUndefined();
    expect(a.configuration).not.toBe(b.configuration);

    // The person denies the paired session for good.
    const denied = await askAndAnswer(pairedSession, "program.start", "curl", { deny: true, always: true });
    expect(denied.status, JSON.stringify(denied.body)).toBe(200);
    // A new name is no escape: the credential is the agent.
    expect(await decided(agent(300, "a brand new name", made.credential, "http"), "program.start", "curl")).toBe("PERMISSION_REQUIRED");
    // And the unpaired session of the same name is not the one refused for good: it is asked, as any agent is.
    const asked = await accessBroker(plainSession, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["curl"] }], reason: "check curl" });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
  });

  it("a timed approval for the unpaired name is not the paired agent's, nor the other way round", async () => {
    const made = (await accessBroker(person(), "POST", "/access/agents", { name: "zed" })).body as { agent: { id: string }; credential: string };
    const plain = agent(300, "zed", undefined, "http");
    const pairedSession = agent(300, "zed", made.credential, "http");
    expect((await askAndAnswer(plain, "program.start", "make", { until: "1h" })).status).toBe(200);
    expect(await decided(plain, "program.start", "make")).toBe("allow");
    expect(await decided(pairedSession, "program.start", "make"), "the paired agent inherited the name's approval").not.toBe("allow");
    expect((await askAndAnswer(pairedSession, "program.start", "ninja", { until: "1h" })).status).toBe(200);
    expect(await decided(agent(300, "renamed", made.credential, "http"), "program.start", "ninja")).toBe("allow");
    expect(await decided(plain, "program.start", "ninja"), "the name inherited the paired agent's approval").not.toBe("allow");
  });

  it("what an unpaired HTTP client still is: its declared name", async () => {
    // Two unpaired sessions declaring one name are one configuration, as before: pairing is the fix, said in the docs.
    const one = await principalOf(agent(300, "same-name", undefined, "http"));
    const two = await principalOf(agent(300, "same-name", undefined, "http"));
    expect(one.configuration).toBe(two.configuration);
  });
});

/*
 * W2-13: a request said who asked only by a label, and a client declaring a
 * paired agent's name is labelled as that agent — so the app, which told them
 * apart by label, showed an impostor under the paired name and offered it
 * *always*. The request now carries the paired agent's record when its asker
 * is one, as the agents list does, and a view tells them apart by that.
 */
describe("a request says which paired agent asks, by its record (W2-13)", () => {
  it("carries the record for the paired agent's own request, and none for a client that only gives its name", async () => {
    // A fresh minute: the asking budget is ten new requests a minute across every agent, and this file has asked before.
    await broker.close();
    await start();
    const made = (await accessBroker(person(), "POST", "/access/agents", { name: "Codex" })).body as { agent: { id: string }; credential: string };
    const ask = async (address: Address): Promise<{ id: string; agent?: string }> => {
      const asked = await accessBroker(address, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["date"] }], reason: "check date" });
      expect(asked.status, JSON.stringify(asked.body)).toBe(200);
      return (asked.body as { request: { id: string; agent?: string } }).request;
    };
    const own = await ask(agent(100, "codex", made.credential));
    const twin = await ask(agent(300, "Codex", undefined, "http"));
    expect(own.agent).toBe(made.agent.id);
    expect(twin.agent, "a name made the client the paired agent").toBeUndefined();
    // What a person's view reads: the same label on both, and the record only on the paired agent's.
    const waiting = ((await accessBroker(person(), "GET", "/access")).body as { requests: Array<{ id: string; agent?: string }> }).requests;
    expect(waiting.find((one) => one.id === own.id)?.agent).toBe(made.agent.id);
    expect(waiting.find((one) => one.id === twin.id)?.agent).toBeUndefined();
  });
});

/*
 * A broker whose state was moved (`YAM_BROKER_STATE_DIR`: a suite's, or the
 * test build's own, W3B-26) hands out configurations that reach it. Without
 * the variable, the agent's server found the account's broker, which never
 * issued its credential, and joined it as an agent nobody paired: the test
 * build's "Connect an agent" put an agent into the person's own Yam.
 */
describe("a configuration reaches the broker that made it (W3B-26)", () => {
  const yam = (configuration: Record<string, unknown>): { env: Record<string, string> } =>
    (configuration as { mcpServers: { yam: { env: Record<string, string> } } }).mcpServers.yam;

  it("the account's broker: the credential alone", () => {
    expect(yam(pairedConfiguration("k_one", undefined, {})).env).toEqual({ YAM_AGENT_KEY: "k_one" });
  });

  it("a broker whose state was moved: where its state is, and its own registry when it has one", () => {
    expect(yam(pairedConfiguration("k_one", "computer", { YAM_BROKER_STATE_DIR: "/tmp/yam-test-state" })).env).toEqual({
      YAM_AGENT_KEY: "k_one",
      YAM_BROKER_STATE_DIR: "/tmp/yam-test-state",
    });
    expect(yam(pairedConfiguration("k_one", "computer", { YAM_BROKER_STATE_DIR: "/tmp/yam-test-state", YAM_TEST_REGISTRY: "1" })).env).toEqual({
      YAM_AGENT_KEY: "k_one",
      YAM_BROKER_STATE_DIR: "/tmp/yam-test-state",
      YAM_TEST_REGISTRY: "1",
    });
  });
});

/*
 * The server a pairing names is this install's own when it carries one (D8):
 * the app stages `yam-mcp` beside the CLI, and an npm package older than the
 * app never asks the person in the harness.
 */
describe("a configuration names this install's MCP server (D8)", () => {
  const yam = (configuration: Record<string, unknown>): { command: string; args: string[] } =>
    (configuration as { mcpServers: { yam: { command: string; args: string[] } } }).mcpServers.yam;

  it("the CLI's bin.js with yam-mcp beside it: that Node, that bin.js, mcp and the profile", () => {
    const root = mkdtempSync(join(tmpdir(), "yam-own-mcp-"));
    try {
      mkdirSync(join(root, "yam", "dist"), { recursive: true });
      mkdirSync(join(root, "yam-mcp", "dist"), { recursive: true });
      writeFileSync(join(root, "yam", "dist", "bin.js"), "");
      writeFileSync(join(root, "yam-mcp", "dist", "index.js"), "");
      const server = ownMcpServer(join(root, "yam", "dist", "bin.js"), "/opt/node/bin/node");
      expect(server?.command).toBe("/opt/node/bin/node");
      expect(server?.args[1]).toBe("mcp");
      expect(yam(pairedConfiguration("k_one", "computer", {}, server)).args.slice(1)).toEqual(["mcp", "--profile", "computer"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("no yam-mcp beside it, or no entry: the published package through npx", () => {
    expect(ownMcpServer(undefined)).toBeUndefined();
    expect(ownMcpServer(join(tmpdir(), "no-such-yam", "dist", "bin.js"))).toBeUndefined();
    const shown = yam(pairedConfiguration("k_one", "computer", {}, undefined));
    expect([shown.command, ...shown.args]).toEqual(["npx", "-y", "@svatah/yam-mcp", "--profile", "computer"]);
  });

  /*
   * And the pairing route asks for it itself (HX-06): a broker started from
   * the app's CLI pairs an agent with the server beside it, not the published
   * package. The route names no server; the one this broker runs from does.
   */
  it("a pairing made by a broker run from a CLI with yam-mcp beside it names that server (HX-06)", async () => {
    const root = mkdtempSync(join(tmpdir(), "yam-own-mcp-"));
    const entry = process.argv[1];
    try {
      mkdirSync(join(root, "yam", "dist"), { recursive: true });
      mkdirSync(join(root, "yam-mcp", "dist"), { recursive: true });
      writeFileSync(join(root, "yam", "dist", "bin.js"), "");
      writeFileSync(join(root, "yam-mcp", "dist", "index.js"), "");
      process.argv[1] = join(root, "yam", "dist", "bin.js");
      const made = await accessBroker(person(), "POST", "/access/agents", { name: "Own server", profile: "computer" });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      const shown = yam((made.body as { configuration: Record<string, unknown> }).configuration);
      expect([shown.command, ...shown.args]).toEqual([process.execPath, realpathSync(join(root, "yam", "dist", "bin.js")), "mcp", "--profile", "computer"]);
    } finally {
      process.argv[1] = entry!;
      rmSync(root, { recursive: true, force: true });
    }
    // Run from anything else, the same route names the published package.
    const plain = await accessBroker(person(), "POST", "/access/agents", { name: "Published server", profile: "computer" });
    const shown = yam((plain.body as { configuration: Record<string, unknown> }).configuration);
    expect([shown.command, ...shown.args]).toEqual(["npx", "-y", "@svatah/yam-mcp", "--profile", "computer"]);
  });
});
