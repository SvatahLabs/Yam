/**
 * The two guards around a harness that can ask that nothing else checked
 * (HX-06; common.md D3, D5, I3): reverting either left every test green.
 *
 * The answer route's caller guard: only an agent's MCP connection whose
 * harness can ask reaches the `answer` handler. A person, a shell attributed
 * to an agent, a process nobody claims and an agent whose client cannot ask
 * are refused 403 at the route — for a request that is held and for one that
 * is not there alike — and each refusal is in the audit, the person's too.
 *
 * And the guard set the driver checks every act against (design §12.4): a
 * harness that can ask is the person present for its streamed calls, so the
 * attended grant its person gave in the harness reaches the driver as well as
 * the decision; for a call that is not streamed it does not.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface, DisplayGuardSet } from "@svatah/yam-surface";
import {
  AuditLog,
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  startBroker,
  type BrokerAddress,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

/** Every guard set the display was handed for a snapshot, in order. */
let guards: DisplayGuardSet[] = [];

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
    displaySnapshot: async (guard: DisplayGuardSet) => {
      guards.push(guard);
      return { ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" };
    },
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
/** The person's terminal (30); an agent's host (90) with its MCP server (100) and a shell under it (110); a process nobody claims (500). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, ...off }),
  proc(100, 90, { session: 90, ...off }),
  proc(110, 100, { executable: "/bin/bash", session: 90, ...off }),
  proc(500, 1, { session: 500, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeEach(async () => {
  guards = [];
  token = generateToken();
  state = mkdtempSync(join(tmpdir(), "yam-harness-guards-"));
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    askWaitMs: 1_500,
    harnessWaitMs: 2_500,
    registeredAdapters: ["display"],
    factory: createAdapterFactory(async () => displaySurface(), () => ["display"]),
  });
});
afterEach(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const person = (): BrokerAddress => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });
const harnessAgent = (): BrokerAddress => ({ url: broker.url, token, instance: `harness-${(n += 1)}`, hello: { kind: "agent", transport: "stdio", client: { name: "claude-code" }, pid: 100, harness: { form: true } } });
const plainAgent = (): BrokerAddress => ({ url: broker.url, token, instance: `plain-${(n += 1)}`, hello: { kind: "agent", transport: "stdio", client: { name: "claude-code" }, pid: 100 } });
/** A shell under the agent's MCP server: attributed to that agent, and not its MCP server. */
const shell = (): BrokerAddress => ({ url: broker.url, token, instance: `shell-${(n += 1)}`, hello: { kind: "unattributed", transport: "cli", pid: 110 } });
/** A process no agent and no person claims. */
const stranger = (): BrokerAddress => ({ url: broker.url, token, instance: `stranger-${(n += 1)}`, hello: { kind: "unattributed", transport: "cli", pid: 500 } });

const answerAs = async (address: BrokerAddress, request: string, body: Record<string, unknown>): Promise<number> =>
  (await accessBroker(address, "POST", `/access/requests/${request}/answer`, body)).status;

type Envelope = { status?: string; result?: { sessionId?: string }; error?: { message?: string } };

/** A connect held for the harness, answered by `answer` once it is held. */
async function connectHeld(address: BrokerAddress, display: string, answer: (request: string) => Promise<void>): Promise<Envelope> {
  let answered: Promise<void> = Promise.resolve();
  const envelope = (await callBroker(address, "connect", { display }, undefined, {
    onHeld: (request) => {
      answered = new Promise((done, failed) => setTimeout(() => answer(request).then(done, failed), 20));
    },
  })) as Envelope;
  await answered;
  return envelope;
}

describe("only a harness that can ask reaches the answer (HX-06; D5, I3)", () => {
  it("refuses a person, an attributed shell, a process nobody claims and an agent that cannot ask, 403 at the route, and records each", async () => {
    const agent = harnessAgent();
    const callers = { person: person(), "attributed shell": shell(), "unclaimed process": stranger(), "agent that cannot ask": plainAgent() };
    const tries: Array<{ who: string; held: number; missing: number }> = [];
    let id = "";
    let own = 0;
    const envelope = await connectHeld(agent, ":71", async (request) => {
      id = request;
      for (const [who, address] of Object.entries(callers)) {
        tries.push({ who, held: await answerAs(address, request, { answer: "once" }), missing: await answerAs(address, "ar_nosuchrequest", { answer: "once" }) });
      }
      // The guard lets the holding connection through, to the handler that knows the request is not there.
      own = await answerAs(agent, "ar_nosuchrequest", { answer: "once" });
      await answerAs(agent, request, { answer: "deny" });
    });
    expect(envelope.status, JSON.stringify(envelope)).toBe("refused");
    // Refused for who they are, whatever the request: not "there is no such request" (404).
    expect(tries).toEqual(Object.keys(callers).map((who) => ({ who, held: 403, missing: 403 })));
    expect(own).toBe(404);

    // Each refusal is recorded, the person's among them (the handler's own 403 records no person's).
    const refused = new AuditLog({ stateDir: state })
      .read()
      .entries.filter((entry) => entry.kind === "operation" && entry.outcome === "refused PERMISSION_REQUIRED" && (entry.operation as { name?: string }).name === "access.answer")
      .map((entry) => ({ who: (entry.principal as { kind?: string }).kind, request: (entry.operation as { request?: string }).request }));
    for (const request of [id, "ar_nosuchrequest"]) {
      const kinds = refused.filter((one) => one.request === request).map((one) => one.who);
      expect(kinds, `${request}: ${JSON.stringify(refused)}`).toHaveLength(Object.keys(callers).length);
      expect(kinds).toContain("person");
    }
  });
});

describe("a harness that can ask is the person present for the driver too (HX-06; D3, design §12.4)", () => {
  it("hands the driver the attended grant its person gave in the harness, for its streamed calls only", async () => {
    const agent = harnessAgent();
    const connected = await connectHeld(agent, ":72", async (request) => {
      expect(await answerAs(agent, request, { answer: "session" })).toBe(200);
    });
    expect(connected.status, JSON.stringify(connected)).toBe("succeeded");
    const session = connected.result!.sessionId!;

    // Streamed: what the harness's person allowed reaches the guard set, though no Yam window is open.
    const streamed = (await callBroker(agent, "snapshot", { session }, undefined, { onHeld: () => undefined })) as Envelope;
    expect(streamed.status, JSON.stringify(streamed)).toBe("succeeded");
    // Not streamed: nobody can be asked, and nobody is watching, so the attended grant does not count.
    const plain = (await callBroker(agent, "snapshot", { session })) as Envelope;
    expect(plain.status, JSON.stringify(plain)).toBe("succeeded");

    expect(guards).toHaveLength(2);
    expect(guards[0]!.view, JSON.stringify(guards[0])).not.toEqual(guards[1]!.view);
    expect(guards[0]!.view.all === true || (guards[0]!.view.names?.length ?? 0) > 0, JSON.stringify(guards[0]!.view)).toBe(true);
    expect(guards[1]!.view.all === true || (guards[1]!.view.names?.length ?? 0) > 0, JSON.stringify(guards[1]!.view)).toBe(false);
    await callBroker(agent, "close", { session });
  });
});
