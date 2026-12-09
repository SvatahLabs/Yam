/**
 * What the record says of an answer (W5-992).
 *
 * The broker writes two lines for one answered request, access.requested and
 * access.decided {request, agent, status, asks, by}, and no access.granted
 * for an approval (only the grant route writes that). Neither line said how
 * long the answer gave the act for, so Recent could not say "once" (c88's
 * frames, c92's check). The decided line and its live event now carry
 * `lifetime`, the grant's `lifetime.kind`, whenever the decision made a grant.
 * And a take-back says whose permission it took, what and where (W5-953).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, normalize } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  AccessRequests,
  accessBroker,
  createAdapterFactory,
  generateToken,
  openAccessEvents,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RequestEvent,
  type RunningBroker,
} from "../src/index.js";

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
const TREE = [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 }), proc(100, 10, off)];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

type Entry = { kind: string; detail?: Record<string, unknown> };

describe("what the record says of an answer, in a broker", () => {
  let broker: RunningBroker;
  let token: string;
  let state: string;
  const rows: Array<Record<string, unknown>> = [];
  const stream = new AbortController();
  let n = 0;
  const agent = () => ({ url: broker.url, token, instance: `agent-${String((n += 1))}`, hello: { kind: "agent" as const, transport: "http" as const, client: { name: "an agent" }, pid: 100 } });
  const person = () => ({ url: broker.url, token, instance: `person-${String((n += 1))}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });

  beforeAll(async () => {
    state = mkdtempSync(join(tmpdir(), "yam-record-says-"));
    token = generateToken();
    broker = await startBroker({
      token,
      stateDir: state,
      processTable: table,
      registeredAdapters: ["playwright"],
      factory: createAdapterFactory(async () => ({ kind: "web" }) as unknown as AgentSurface, () => ["playwright"]),
    });
    const response = await openAccessEvents(person(), stream.signal, "watch");
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (done) return;
        buffered += decoder.decode(value, { stream: true });
        for (let end = buffered.indexOf("\n\n"); end >= 0; end = buffered.indexOf("\n\n")) {
          const data = buffered.slice(0, end).split("\n").find((line) => line.startsWith("data: "));
          buffered = buffered.slice(end + 2);
          if (data !== undefined) rows.push(JSON.parse(data.slice(6)) as Record<string, unknown>);
        }
      }
    })();
  });
  afterAll(async () => {
    stream.abort();
    await broker.close();
    rmSync(state, { recursive: true, force: true });
  });

  const entries = async (): Promise<Entry[]> => ((await accessBroker(person(), "GET", "/access/log")).body as { entries: Entry[] }).entries;
  const asked = async (scope: string): Promise<string> => {
    const answer = await accessBroker(agent(), "POST", "/access/requests", { asks: [{ permission: "program.start", scope: [scope] }], reason: "to start it" });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return (answer.body as { request: { id: string } }).request.id;
  };
  const decided = async (request: string): Promise<{ line: Record<string, unknown>; event: Record<string, unknown> }> => {
    const line = (await entries()).map((one) => one.detail ?? {}).find((one) => one["event"] === "access.decided" && one["request"] === request);
    await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "access.decided" && (one["request"] as { id?: string } | undefined)?.id === request)).toBeDefined());
    const event = rows.find((one) => one["kind"] === "access.decided" && (one["request"] as { id?: string } | undefined)?.id === request)!;
    expect(line, JSON.stringify(await entries())).toBeDefined();
    return { line: line!, event };
  };

  it.each([
    ["disconnect", "disconnect"],
    ["30m", "until"],
  ] as const)("says, on the decided line and its live event, an approval until %s gave the act for %s", async (until, kind) => {
    const request = await asked(`/usr/bin/tool-${until}`);
    expect((await accessBroker(person(), "POST", `/access/requests/${request}/approve`, { until })).status).toBe(200);
    const { line, event } = await decided(request);
    expect(line["status"]).toBe("approved");
    expect(line["lifetime"]).toBe(kind);
    expect(event["lifetime"]).toBe(kind);
  });

  it("says no lifetime when the answer made no grant", async () => {
    const request = await asked("/usr/bin/tool-denied");
    expect((await accessBroker(person(), "POST", `/access/requests/${request}/deny`, {})).status).toBe(200);
    const { line, event } = await decided(request);
    expect(line["status"]).toBe("denied");
    expect(line).not.toHaveProperty("lifetime");
    expect(event).not.toHaveProperty("lifetime");
  });

  /*
   * A take-back names what it took (W5-953): access.revoked carried only the
   * grant's id, and a grant given by answering a request has no
   * access.granted line to read whose and what from, so Recent said "You took
   * back a permission".
   */
  it("names whose permission, what and where, on the take-back's line and its live event, for a grant an answer made", async () => {
    // The program as the grant keeps it: its path as this host writes it (`\usr\bin\…` on Windows).
    const taken = normalize("/usr/bin/tool-taken-back");
    const request = await asked("/usr/bin/tool-taken-back");
    const approved = await accessBroker(person(), "POST", `/access/requests/${request}/approve`, { until: "disconnect" });
    expect(approved.status).toBe(200);
    const given = (approved.body as { grants: Array<{ id: string; principal: string; permission: string; scope: string[] }> }).grants[0]!;
    expect((await accessBroker(person(), "DELETE", `/access/grants/${given.id}`)).status).toBe(200);
    const line = (await entries()).map((one) => one.detail ?? {}).find((one) => one["event"] === "access.revoked" && one["grant"] === given.id);
    expect(line).toMatchObject({ grant: given.id, principal: given.principal, permission: "program.start", scope: [taken] });
    await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "access.revoked" && one["grant"] === given.id)).toBeDefined());
    expect(rows.find((one) => one["kind"] === "access.revoked" && one["grant"] === given.id)).toMatchObject({
      grant: given.id,
      principal: given.principal,
      permission: "program.start",
      scope: [taken],
    });
  });
});

describe("what the queue tells of an answer", () => {
  it("tells an Allow once as once, and a denial with no lifetime", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-record-says-queue-"));
    const events: RequestEvent[] = [];
    try {
      const requests = new AccessRequests({ stateDir: state, now: () => 6_000_000, onEvent: (event) => events.push(event) });
      const asker = { agent: "p_agent", configuration: "cfg_one", label: "Claude Code (MCP)" };
      const once = requests.ask(asker, { asks: [{ permission: "program.start", scope: ["bash"] }], preview: ["start bash"], batch: "sha256:abc" });
      const no = requests.ask(asker, { asks: [{ permission: "program.start", scope: ["perl"] }], preview: ["start perl"] });
      if (!("request" in once) || !("request" in no)) throw new Error("not made");
      expect("grants" in requests.approve(once.request.id, "You (terminal)", "once")).toBe(true);
      expect("request" in requests.deny(no.request.id, "You (terminal)")).toBe(true);
      const told = events.filter((one) => one.kind === "access.decided").map((one) => [one.request.id, one.request.status, one.lifetime]);
      expect(told).toEqual([
        [once.request.id, "approved", "once"],
        [no.request.id, "denied", undefined],
      ]);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });
});
