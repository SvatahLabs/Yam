/**
 * A call held for a person names its request as the hold begins (W4-99;
 * computer-control design §7.3, §7.5; PA-18, CA-D08).
 *
 * While a person view is live the broker holds an agent's call up to 25 s for
 * the person's answer. The MCP server offered the approval link — a URL-mode
 * elicitation — only from the call's answer, so after the hold: the link
 * could not help the person approve in time for the call it was for. The
 * broker now names the request to a caller that asks for it
 * (`accept: application/x-ndjson`) in a first line, `{"held":{"request":…}}`,
 * and answers with the envelope in the last; `callBroker` hands the first to
 * `onHeld`. A caller that does not ask is answered as before.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { callBroker, createAdapterFactory, generateToken, openAccessEvents, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";
import { holdView } from "./fixtures/hold-view.js";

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
/** The person's terminal (30); an agent's host (90) with its MCP server (100). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, ...off }),
  proc(100, 90, { session: 90, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

const WAIT_MS = 2_000;
let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-held-named-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    askWaitMs: WAIT_MS,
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
const agent = () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "asker" }, pid: 100 } });

type Refused = { status?: string; error?: { details?: { accessRequest?: { id?: string } } } };

describe("a call held for a person (W4-99; design §7.3, §7.5)", () => {
  it("names its request to the caller as the hold begins, and answers when the hold ends", async () => {
    const stop = new AbortController();
    // A person view is live, so the broker asks and holds rather than refusing at once.
    const view = await openAccessEvents(person(), stop.signal, "watch");
    expect(view.status).toBe(200);
    holdView(view);
    try {
      const began = Date.now();
      const named: Array<{ request: string; at: number }> = [];
      const answer = (await callBroker(agent(), "connect", { display: ":99" }, undefined, {
        onHeld: (request) => named.push({ request, at: Date.now() - began }),
      })) as Refused;
      const answeredAt = Date.now() - began;

      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      const id = answer.error?.details?.accessRequest?.id;
      expect(id).toMatch(/^ar_/);
      expect(named.map((one) => one.request), "the requests named while the call was held").toEqual([id]);
      expect(named[0]!.at, "named this long after the call began").toBeLessThan(1_000);
      expect(answeredAt, "the call answered once the hold ended").toBeGreaterThanOrEqual(WAIT_MS - 100);
    } finally {
      stop.abort();
    }
  });

  it("answers a caller that does not ask as before: one JSON envelope", async () => {
    const stop = new AbortController();
    const view = await openAccessEvents(person(), stop.signal, "watch");
    expect(view.status).toBe(200);
    holdView(view);
    try {
      const answer = (await callBroker(agent(), "connect", { display: ":98" })) as Refused;
      expect(answer.status).toBe("refused");
      expect(answer.error?.details?.accessRequest?.id).toMatch(/^ar_/);
    } finally {
      stop.abort();
    }
  });
});
