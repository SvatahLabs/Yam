/**
 * Each web host an agent reaches is shown, though nobody is asked (YB-60, Yam 0.2.5;
 * docs/spec/computer-control/release-0.2.5.md §2).
 *
 * The 0.2.2 guest UAT: the agent's GET to https://example.com was allowed
 * under the catalogue's default and was not in Access's Recent, which lists
 * only the audit's access entries; a request to another host on the same http
 * session was not decided at all. The owner, 2026-11-27: allow, but show it.
 * The first time an agent's call reaches a host, an `access.web-reached`
 * entry, once an agent and host a broker run.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { accessBroker, callBroker, createAdapterFactory, generateToken, startBroker, type BrokerAddress, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";
import { webHostOf } from "../src/access-point.js";

const sent: string[] = [];
function httpSurface(): AgentSurface {
  return {
    kind: "http",
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    request: async (request: { url: string }) => {
      sent.push(request.url);
      return { status: 200, statusText: "OK", headers: {}, body: "<title>Example Domain</title>", durationMs: 1 };
    },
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
  session: 90,
  group: pid,
  terminal: 0,
  foreground: pid,
  stdinTerminal: false,
  stdoutTerminal: false,
  ...extra,
});
const TREE = [proc(1, 0, { session: 1 }), proc(30, 1, { session: 30, terminal: 34816, stdinTerminal: true, stdoutTerminal: true }), proc(90, 1, { executable: "/usr/bin/an-agent-host" }), proc(100, 90), proc(200, 1, { executable: "/usr/bin/another-host", session: 200 }), proc(210, 200, { session: 200 })];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
beforeEach(async () => {
  sent.length = 0;
  token = generateToken();
  state = mkdtempSync(join(tmpdir(), "yam-web-reached-"));
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["http"],
    factory: createAdapterFactory(async () => httpSurface(), () => ["http"]),
  });
});
afterEach(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const person = (): BrokerAddress => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });
const agent = (pid = 100, name = "claude-code"): BrokerAddress => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent", transport: "stdio", client: { name }, pid } });

type Envelope = { status?: string; result?: { sessionId?: string }; error?: { message?: string } };
type Row = { at: string; kind: string; who?: string; detail?: Record<string, unknown> };
const reached = async (): Promise<Array<Record<string, unknown>>> => {
  const status = (await accessBroker(person(), "GET", "/access")).body as { recent?: Row[] };
  return (status.recent ?? []).filter((one) => one.kind === "access" && one.detail?.["event"] === "access.web-reached").map((one) => one.detail!);
};
const request = (as: BrokerAddress, session: string, url: string): Promise<Envelope> =>
  callBroker(as, "request", { session, request: { name: "get", method: "GET", url } }) as Promise<Envelope>;

describe("each web host an agent reaches is shown, though nobody is asked (YB-60)", () => {
  it("says a connect's host once, a request to another host on the same session once more, and nothing for the same host again", async () => {
    const one = agent();
    const opened = (await callBroker(one, "connect", { adapter: "http", url: "https://Example.com/start" })) as Envelope;
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const session = opened.result!.sessionId!;
    expect(await reached()).toEqual([expect.objectContaining({ host: "example.com", permission: "web.open", via: "default" })]);

    // The same host again, by a path joined to the session's address: nothing new.
    expect((await request(one, session, "/again")).status).toBe("succeeded");
    expect((await request(one, session, "https://example.com:443/x")).status).toBe("succeeded");
    expect(await reached()).toHaveLength(1);

    // Another host on the same session: its own line, unasked as before.
    expect((await request(one, session, "https://other.example/x")).status).toBe("succeeded");
    const both = await reached();
    expect(both.map((row) => row.host)).toEqual(["example.com", "other.example"]);
    expect(both[1]).toEqual(expect.objectContaining({ permission: "http.request", via: "default" }));
    expect(sent).toEqual(["/again", "https://example.com:443/x", "https://other.example/x"]);
  });

  it("gives another agent reaching the same host a line of its own", async () => {
    const first = (await callBroker(agent(), "connect", { adapter: "http", url: "https://example.com" })) as Envelope;
    const second = (await callBroker(agent(210, "cursor"), "connect", { adapter: "http", url: "https://example.com/" })) as Envelope;
    expect(first.status).toBe("succeeded");
    expect(second.status).toBe("succeeded");
    const rows = await reached();
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.agent)).size).toBe(2);
  });

  it("says nothing for a person's own calls", async () => {
    const opened = (await callBroker(person(), "connect", { adapter: "http", url: "https://example.com" })) as Envelope;
    expect(opened.status).toBe("succeeded");
    expect(await reached()).toEqual([]);
  });
});

describe("a web address's host, as Recent names it", () => {
  it("is the lowercase hostname, without port or brackets, and only for the web", () => {
    expect(webHostOf("https://Example.COM:8443/a?b")).toBe("example.com");
    expect(webHostOf("/x", "https://api.example.com/v1/")).toBe("api.example.com");
    expect(webHostOf("http://[::1]:3000/")).toBe("::1");
    expect(webHostOf("file:///etc/passwd")).toBeUndefined();
    expect(webHostOf("not a url")).toBeUndefined();
  });
});
