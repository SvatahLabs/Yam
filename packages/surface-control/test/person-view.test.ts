/**
 * What a person's Access is told, by a broker of this file's own (PA-06,
 * PA-09, computer-control design §16.1; W2U-74).
 *
 * The Access screen, the chip and the cockpit are drawn from a person's
 * `GET /access` and `GET /access/agents`. The sample data they were reviewed
 * over (`packages/screens/test/fixtures/access-person.json`) was kinder than
 * the broker, and a fix agent asking a real broker found what it hid (wave
 * 2U's verification, W2U-23). These ask the broker itself, as the app and the
 * cockpit do: a person in a terminal of their own, and agents introduced as
 * MCP servers introduce them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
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
} from "../src/index.js";
import { confirmAgent } from "./fixtures/confirm.js";

const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";
function fakeSurface(kind: "web" | "desktop" = "web"): AgentSurface {
  return {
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
/** A person's terminal (30), and two agents' MCP servers (100, 200) under hosts of their own. */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { ...off, session: 90, executable: "/Applications/Claude.app/Contents/MacOS/Claude" }),
  proc(100, 90, { ...off, session: 90 }),
  proc(91, 1, { ...off, session: 91, executable: "/Applications/Cursor.app/Contents/MacOS/Cursor" }),
  proc(200, 91, { ...off, session: 91 }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let root: string;
let token: string;
let broker: RunningBroker;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-person-view-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: join(root, "state"),
    // A registry of this file's own: the person's status lists the brokers in it, and none is the account's.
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


/** This file's broker state. */
const STATE_DIR = (): string => join(root, "state");

/** An agent whose configuration a person has confirmed (D10), so what its flags allow is allowed: this file tests something else. */
const ready = async <A extends Parameters<typeof confirmAgent>[0]>(address: A): Promise<A> => {
  await confirmAgent(address, STATE_DIR());
  return address;
};

let n = 0;
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const agent = (pid: number, name: string, launch: Record<string, unknown> = {}, transport: "stdio" | "http" = "stdio") => ({
  url: broker.url,
  token,
  instance: `agent-${name}-${(n += 1)}`,
  hello: { kind: "agent" as const, transport, client: { name }, pid, launch },
});
type Address = ReturnType<typeof person> | ReturnType<typeof agent>;

interface Grant {
  readonly principal: string;
  readonly permission: string;
  readonly scope: string[];
  readonly origin: string;
}
const idOf = async (address: Address): Promise<string> => ((await helloBroker(address)).principal as { id: string }).id;
const status = async (address: Address): Promise<{ grants: Grant[] }> => {
  const answer = await accessBroker(address, "GET", "/access");
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body as { grants: Grant[] };
};

/*
 * W2U-74: an agent's MCP server started with `--allow-program git` may start
 * git, and PA-06 says the person sees it in Access, "from this agent's
 * configuration". A person's status listed the launch grants of the person's
 * own connection — none — so no Access screen ever drew one; only
 * `GET /access/grants` (`yam access grants`) knew them.
 */
describe("what an agent's configuration allows, in a person's status (PA-06; W2U-74)", () => {
  it("is listed for every agent still connected, to a person; to an agent, only its own", async () => {
    const claude = await ready(agent(100, "Claude Code", { allowPrograms: ["git"] }));
    const cursor = await ready(agent(200, "cursor", {}, "http"));
    const claudeId = await idOf(claude);
    await idOf(cursor);
    const launched = (grants: readonly Grant[]): string[][] => grants.filter((one) => one.origin === "launch").map((one) => [one.principal, one.permission, one.scope.join(", ")]);

    expect(launched((await status(person())).grants), "a person's status lists no configuration's grant").toEqual([[claudeId, "program.start", "git"]]);
    // What the grants route lists, the status lists: one record of who may do what.
    const route = (await accessBroker(person(), "GET", "/access/grants")).body as { grants: Grant[] };
    expect(launched(route.grants)).toEqual([[claudeId, "program.start", "git"]]);
    // An agent is told its own, as it was, and not another's.
    expect(launched((await status(claude)).grants)).toEqual([[claudeId, "program.start", "git"]]);
    expect(launched((await status(cursor)).grants)).toEqual([]);

    // It lasts until the agent disconnects: gone, it allows nothing, and is not listed.
    await goodbyeBroker(claude);
    expect(launched((await status(person())).grants)).toEqual([]);
    await goodbyeBroker(cursor);
  });
});

/*
 * W2U-75: a hold is filed under its target's key — "target:app:textedit" for
 * an app, "s_…:target" for a page opened by its address — and a person's
 * status gave the key alone, so the chip said "Claude Code is using
 * target:app:textedit". Each hold carries the session it is on now: the label
 * it was opened with, its kind and how Yam reaches it, which the views name
 * it by (the screens' model; tools/repo-checks gives it this broker's answer).
 */
describe("what is held, in a person's status (W2U-75)", () => {
  it("carries the session each hold is on, as it was opened; one whose session closed, its key alone", async () => {
    const claude = await ready(agent(100, "Claude Code", { allowApps: ["TextEdit"] }));
    const opened = async (args: Record<string, unknown>): Promise<string> => {
      const answer = (await callBroker(claude, "connect", args)) as { result?: { sessionId?: string } };
      expect(answer.result?.sessionId, JSON.stringify(answer)).toBeDefined();
      return answer.result!.sessionId!;
    };
    const app = await opened({ app: "TextEdit", adapter: DESKTOP });
    const page = await opened({ url: "https://shop.example.com/pay?order=7" });
    for (const session of [app, page]) expect(((await callBroker(claude, "control", { session, action: "take" })) as { status: string }).status).toBe("succeeded");
    const holds = async (): Promise<unknown> => ((await accessBroker(person(), "GET", "/access")).body as { holds: unknown }).holds;

    expect(await holds()).toEqual([
      { target: "target:app:textedit", holder: "Claude Code (MCP)", label: "TextEdit", kind: "desktop", adapter: DESKTOP },
      { target: `${page}:target`, holder: "Claude Code (MCP)", label: "https://shop.example.com/pay", kind: "web", adapter: "playwright" },
    ]);
    // Closing a session gives up nothing it held: the hold stays, with nothing open to name it by.
    expect(((await callBroker(claude, "close", { session: page })) as { status: string }).status).toBe("succeeded");
    expect(await holds()).toEqual([
      { target: "target:app:textedit", holder: "Claude Code (MCP)", label: "TextEdit", kind: "desktop", adapter: DESKTOP },
      { target: `${page}:target`, holder: "Claude Code (MCP)" },
    ]);
    await goodbyeBroker(claude);
  });
});
