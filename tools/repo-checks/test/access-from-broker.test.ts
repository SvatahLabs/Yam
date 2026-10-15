/**
 * A person's Access, drawn from a real broker's answers (computer-control
 * design §16.1; W2U-75, W2U-76).
 *
 * The screens' model is held to answers written by hand — `access-person.json`
 * in packages/screens — and the views were reviewed over them. Wave 2U's
 * verification asked a real broker and found it answering otherwise, three
 * ways the sample was kinder than the product (W2U-74, W2U-75, W2U-76). This
 * is the one package both are importable in: a broker of this file's own,
 * asked as a person in a terminal is, and its answers given to the model as
 * the app's service and the cockpit give them. What the model makes of them
 * is what both renderers draw.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  goodbyeBroker,
  helloBroker,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "@svatah/yam-surface-control";
import { chipOf, fakeService, screenById, wordsFindings, type AccessState } from "@svatah/yam-screens";

type Surface = Awaited<ReturnType<Parameters<typeof createAdapterFactory>[0]>>;
const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";
/** A surface that does what it is told and drives nothing. */
const fakeSurface = (kind: "web" | "desktop"): Surface =>
  ({
    kind,
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    snapshot: async () => ({ tree: "", hash: "h", nodes: [] }),
    act: async () => ({ ok: true }),
    read: async () => "https://example.com/",
    check: async () => ({ ok: true }),
    describe: async () => ({ role: "button", name: "Go" }),
    screenshot: async () => undefined,
  }) as unknown as Surface;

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
/** A person's terminal (30), and agents' MCP servers (100, 102, 202), each under a host of its own. */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { ...off, session: 90, executable: "/Applications/Claude.app/Contents/MacOS/Claude" }),
  proc(100, 90, { ...off, session: 90 }),
  proc(92, 1, { ...off, session: 92, executable: "/Applications/Codex.app/Contents/MacOS/Codex" }),
  proc(102, 92, { ...off, session: 92 }),
  proc(93, 1, { ...off, session: 93, executable: "/Applications/Zed.app/Contents/MacOS/zed" }),
  proc(202, 93, { ...off, session: 93 }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let root: string;
let token: string;
let broker: RunningBroker;
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-access-from-broker-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: join(root, "state"),
    register: { dir: join(root, "registry") },
    processTable: table,
    registeredAdapters: ["playwright", DESKTOP],
    factory: createAdapterFactory(async (name) => fakeSurface(name === DESKTOP ? "desktop" : "web"), () => ["playwright", DESKTOP]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(root, { recursive: true, force: true });
});

let n = 0;
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });

/** Confirm an agent's configuration in this file's broker state, as a person does once (design §5.3; D10). */
async function confirmHere(address: Parameters<typeof accessBroker>[0]): Promise<void> {
  const status = (await accessBroker(address, "GET", "/access")).body as { you?: { configuration?: string } };
  const dir = join(root, "state", "access");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const path = join(dir, "confirmations.json");
  const kept = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { confirmations: unknown[] }).confirmations : [];
  writeFileSync(path, `${JSON.stringify({ schemaVersion: 1, confirmations: [...kept, { configuration: status.you?.configuration, by: "a test, as the person", at: new Date().toISOString() }] })}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

const agent = (name: string, launch: Record<string, unknown> = {}) => ({
  url: broker.url,
  token,
  instance: `agent-${name}-${(n += 1)}`,
  hello: { kind: "agent" as const, transport: "stdio" as const, client: { name }, pid: 100, launch },
});

/** Access as the model makes it of what this broker answers a person. */
async function personsAccess(): Promise<AccessState> {
  const asked = async (path: string): Promise<unknown> => {
    const answer = await accessBroker(person(), "GET", path);
    expect(answer.status, `${path}: ${JSON.stringify(answer.body)}`).toBe(200);
    return answer.body;
  };
  const access = { status: await asked("/access"), agents: await asked("/access/agents"), os: { rows: [] } };
  return (await screenById("access").load(fakeService({ access }))) as AccessState;
}

describe("what an agent is using, said as a person reads it (W2U-75)", () => {
  it("names an app by its name and a page by its address, on the chip and in Access", async () => {
    const claude = agent("Claude Code", { allowApps: ["TextEdit"] });
    // Its configuration confirmed, so --allow-app drives TextEdit (D10): this test is about how Access names it.
    await confirmHere(claude);
    await helloBroker(claude);
    const opened = async (args: Record<string, unknown>): Promise<string> => {
      const answer = (await callBroker(claude, "connect", args)) as { result?: { sessionId?: string } };
      expect(answer.result?.sessionId, JSON.stringify(answer)).toBeDefined();
      return answer.result!.sessionId!;
    };
    for (const session of [await opened({ app: "TextEdit", adapter: DESKTOP }), await opened({ url: "https://shop.example.com/pay?order=7" })]) {
      expect(((await callBroker(claude, "control", { session, action: "take" })) as { status: string }).status).toBe("succeeded");
    }
    const state = await personsAccess();
    const chip = chipOf(state);
    // Claude Code here is an agent nobody paired, which the chip says (W3A-21).
    expect(chip.words, "the chip named what is held by the key it is filed under").toBe("Claude Code (not paired) in TextEdit");
    expect(wordsFindings(chip.words)).toEqual([]);
    expect(state.holds.map((one) => one.targetName)).toEqual(["TextEdit", "shop.example.com/pay"]);
    expect(state.agents.find((one) => one.name === "Claude Code")?.holds).toEqual(["TextEdit", "shop.example.com/pay"]);
    await goodbyeBroker(claude);
  });
});

/*
 * W2U-76: the broker lists a paired agent by its record — so one not
 * connected now is still there to rename or forget — and again by each
 * connection that presents its credential. Access listed both: with two real
 * agents it said "3 agents connected", and both rows of the paired one said
 * "controlling". Each agent is listed once now, a paired one by its record
 * with its connection under it.
 */
describe("a paired agent, listed once (W2U-76)", () => {
  it("is one agent, counted once, with its connection under its record", async () => {
    const made = await accessBroker(person(), "POST", "/access/agents", { name: "Codex" });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const paired = made.body as { agent: { id: string }; credential: string };
    const codex = { url: broker.url, token, instance: `agent-codex-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "codex-cli" }, pid: 102, credential: paired.credential, launch: { allowApps: ["Notes"] } } };
    await confirmHere(codex);
    const zed = { url: broker.url, token, instance: `agent-zed-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "zed" }, pid: 202 } };
    const connection = ((await helloBroker(codex)).principal as { id: string }).id;
    await helloBroker(zed);
    const app = (await callBroker(codex, "connect", { app: "Notes", adapter: DESKTOP })) as { result?: { sessionId?: string } };
    expect(app.result?.sessionId, JSON.stringify(app)).toBeDefined();
    expect(((await callBroker(codex, "control", { session: app.result!.sessionId!, action: "take" })) as { status: string }).status).toBe("succeeded");
    // What the broker lists, as the verification found it: the paired agent twice, by its record and by its connection.
    const listed = ((await accessBroker(person(), "GET", "/access/agents")).body as { agents: Array<{ id: string; label: string }> }).agents;
    expect(listed.filter((one) => one.label.startsWith("Codex")).map((one) => one.id)).toEqual([paired.agent.id, connection]);

    const state = await personsAccess();
    const connected = state.agents.filter((one) => one.connected);
    expect(connected.map((one) => [one.name, one.paired, one.pill.label]), "a paired agent was listed by its record and by its connection").toEqual([
      ["Codex", true, "controlling"],
      ["zed", false, "connected"],
    ]);
    expect(connected[0]?.id).toBe(paired.agent.id);
    expect(connected[0]?.connections?.map((one) => one.id)).toEqual([connection]);
    expect(state.subtitle).toMatch(/^2 agents connected · /);
    expect(chipOf(state).words).toBe("Codex is using Notes");
    await goodbyeBroker(codex);
    await goodbyeBroker(zed);
  });
});
