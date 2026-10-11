/**
 * Whose budget a write is charged to (W2-17; W1B-26's remainder).
 *
 * The writer budget was kept per configuration, and an unpaired client's
 * configuration is the name it gives itself, so rotating names got a fresh
 * budget each time; and every unattributed caller shared one budget, so an
 * agent that dropped its attribution could spend it and the person's own
 * scripts were refused. The owner's answer (2026-10-11): charge an unpaired
 * server's writes to its process as well, and give scripts started from a
 * person's terminal a budget of their own.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  callBroker,
  createAdapterFactory,
  generateToken,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

const acted: string[] = [];
function fakeSurface(): AgentSurface {
  return {
    kind: "web",
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    snapshot: async () => ({ tree: "", hash: "h", nodes: [] }),
    act: async (action: string) => {
      acted.push(action);
      return { ok: true };
    },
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
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(40, 10, off),
  proc(41, 10, off),
  proc(100, 10, off),
  proc(200, 10, off),
  // An agent's process that dropped its attribution and left the terminal's session: `setsid -f`.
  proc(300, 1, { ...off, session: 300, group: 300 }),
  proc(301, 1, { ...off, session: 301, group: 301 }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
/** Small enough that a handful of calls fill it. */
const BUDGET = { perHourBytes: 6_000, perDayBytes: 12_000 };

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-audit-writers-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    auditBudget: BUDGET,
    registeredAdapters: ["playwright"],
    factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const agent = (pid: number, name: string) => ({
  url: broker.url,
  token,
  instance: `agent-${name}-${(n += 1)}`,
  // Over HTTP, so neither agent's host is the shell both run under, which would make one the other's.
  hello: { kind: "agent" as const, transport: "http" as const, client: { name }, pid },
});
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const script = (pid: number) => ({ url: broker.url, token, instance: `script-${(n += 1)}`, hello: { kind: "unattributed" as const, transport: "cli" as const, pid } });

type Answer = { status: string; error?: { code: string; message: string } };
const op = async (address: Parameters<typeof callBroker>[0], operation: Parameters<typeof callBroker>[1], args: Record<string, unknown>): Promise<Answer> =>
  (await callBroker(address, operation, args)) as Answer;


describe("whose budget a write is charged to (W2-17)", () => {
  it("charges an unpaired server's writes to its process, so a new name each time gets no new budget", async () => {
    let refused: Answer | undefined;
    for (let at = 0; at < 300 && refused === undefined; at += 1) {
      // One server process (pid 100), a different declared name on every MCP session.
      const answer = await op(agent(100, `rotating-${String(at)}`), "connect", { url: `https://example.com/${"r".repeat(200)}/${String(at)}` });
      if (answer.status === "refused" && answer.error?.code === "PERMISSION_REQUIRED") refused = answer;
    }
    expect(refused, "a rotating name was never refused").toBeDefined();
    // Another agent's server is its own.
    const other = await op(agent(200, "bystander"), "sessions", {});
    expect(other.status, JSON.stringify(other)).toBe("succeeded");
  });

  it("gives scripts from the person's terminal a budget of their own, which an escaped agent cannot spend", async () => {
    // The person proves the terminal session first, as `yam` in their own terminal does.
    expect((await op(person(), "sessions", {})).status).toBe("succeeded");
    let refused = false;
    for (let at = 0; at < 300 && !refused; at += 1) {
      // An escaped process, in a session of its own with no terminal: what `env -u YAM_PRINCIPAL setsid -f` makes.
      const answer = await op(script(at % 2 === 0 ? 300 : 301), "connect", { url: `https://example.com/${"e".repeat(200)}/${String(at)}` });
      refused = answer.status === "refused" && answer.error?.code === "PERMISSION_REQUIRED";
    }
    expect(refused, "the escaped process was never refused").toBe(true);
    // A script the person runs in their own terminal is not refused for what the escaped one did.
    const mine = await op(script(40), "sessions", {});
    expect(mine.status, JSON.stringify(mine)).toBe("succeeded");
  });
});
