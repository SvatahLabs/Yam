/**
 * What one writer may put into the audit (W1B-26).
 *
 * Size retention removes the oldest days once the audit passes its size. The
 * per-entry caps (W1B-07) raised the number of calls that takes, and nothing
 * limited the rate, so an agent — or a script, or anyone calling the stop
 * route with a new agent string each time — could write until the days before
 * it were gone. The owner's answer (2026-10-10): a rate limit on what one
 * principal can write, and a floor of days that size never cuts.
 *
 * Here a broker with a small budget: an agent that writes past it is refused
 * before anything is dispatched, and the audit says once that it was; another
 * agent and a person go on; every unattributed caller shares one budget, since
 * a script is a new connection at every command; and a stop is never refused.
 * Checked by what reached the adapter and what the audit holds.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { readStop,
  CONNECTION_HEADER,
  callBroker,
  createAdapterFactory,
  generateToken,
  helloBroker,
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
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
/** Small enough that a handful of calls fill it. */
const BUDGET = { perHourBytes: 6_000, perDayBytes: 12_000 };

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-audit-limit-"));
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

function audit(): Array<{ kind: string; detail?: Record<string, unknown>; principal?: { label: string } }> {
  const dir = join(state, "audit");
  return readdirSync(dir)
    .filter((one) => one.endsWith(".jsonl"))
    .flatMap((one) => readFileSync(join(dir, one), "utf8").trim().split("\n"))
    .map((line) => JSON.parse(line) as { kind: string; detail?: Record<string, unknown> });
}

describe("what one writer may put into the audit (W1B-26)", () => {
  it("refuses an agent that writes past its budget, before anything is dispatched, and says so once", async () => {
    const flooder = agent(100, "flooder");
    const session = ((await callBroker(flooder, "connect", { url: "https://example.com/" })) as { result: { sessionId: string } }).result.sessionId;
    let refused: Answer | undefined;
    for (let at = 0; at < 200 && refused === undefined; at += 1) {
      const answer = await op(flooder, "act", { session, action: "navigate", args: { url: `https://example.com/${"x".repeat(200)}/${String(at)}` } });
      if (answer.status === "refused") refused = answer;
    }
    expect(refused, "the agent was never refused").toBeDefined();
    expect(refused!.error?.code).toBe("PERMISSION_REQUIRED");
    expect(refused!.error?.message).toContain("Nothing was done");

    acted.length = 0;
    for (let at = 0; at < 5; at += 1) {
      expect((await op(flooder, "act", { session, action: "navigate", args: { url: "https://example.com/again" } })).status).toBe("refused");
    }
    expect(acted, "a refused call reached the adapter").toEqual([]);
    const limited = audit().filter((one) => one.detail?.["event"] === "audit.limited");
    expect(limited, "the audit said it once, not once a call").toHaveLength(1);

    // Another agent, and the person, go on.
    const by = await op(agent(200, "bystander"), "sessions", {}); expect(by.status, JSON.stringify(by)).toBe("succeeded");
    const me = await op(person(), "sessions", {});
    expect(me.status, JSON.stringify(me)).toBe("succeeded");
  });

  it("never refuses a stop, and a stop does not copy every stopped agent into its entry", async () => {
    const flooder = agent(100, "flooder");
    const { connection } = await helloBroker(flooder);
    const before = audit().length;
    for (let at = 0; at < 20; at += 1) {
      const stopped = await fetch(`${broker.url}/access/stop`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
        body: JSON.stringify({ agent: `p_${"z".repeat(40)}${String(at)}` }),
      });
      expect(stopped.status).toBe(200);
    }
    const entries = audit().slice(before).filter((one) => one.detail?.["event"] === "access.stopped");
    expect(entries.length).toBeGreaterThan(0);
    const sizes = entries.map((one) => JSON.stringify(one).length);
    expect(sizes.at(-1)! - sizes[0]!, "a stop's entry grows with every agent stopped before it").toBeLessThan(40);
    const { connection: mine } = await helloBroker(person());
    await fetch(`${broker.url}/access/resume`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: mine },
      body: JSON.stringify({ at: readStop(state).at }),
    });
  });

  it("gives every unattributed caller one budget, since a script is a new connection at every command", async () => {
    let refused = false;
    for (let at = 0; at < 300 && !refused; at += 1) {
      const answer = await op(script(at % 2 === 0 ? 40 : 41), "connect", { url: `https://example.com/${"y".repeat(200)}/${String(at)}` });
      refused = answer.status === "refused" && answer.error?.code === "PERMISSION_REQUIRED";
    }
    expect(refused, "scripts on new connections were never refused").toBe(true);
    const me = await op(person(), "sessions", {});
    expect(me.status, JSON.stringify(me)).toBe("succeeded");
  });
});
