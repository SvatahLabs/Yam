/**
 * A grant or request whose scope can never match is refused when it is given
 * (computer-control design §4, §5.1).
 *
 * W4-100 (CA-D06): the clipboard, and the shortcuts an operating system keeps
 * for itself, are the computer's, not one application's — their checks name
 * the display (`display:<id>`), so their grants match `*` or a display and
 * nothing else. A `clipboard.read` grant for `TextEdit` was taken when it was
 * given, shown as given, and never matched: g2's run 1 was refused with such
 * a grant in force.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { accessBroker, createAdapterFactory, generateToken, readPolicy, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

function displaySurface(): AgentSurface {
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async () => undefined,
    displayName: () => "primary",
    close: async () => undefined,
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

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-scope-never-"));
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
const agent = () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "asker" }, pid: 100 } });

type Failed = { status?: string; error?: { code?: string; message?: string } };
const grant = (permission: string, scope: string[]) => accessBroker(person(), "POST", "/access/grants", { permission, scope, agent: "*", until: "1h" });
const request = (permission: string, scope: string[]) => accessBroker(agent(), "POST", "/access/requests", { asks: [{ permission, scope }], reason: `check ${scope.join(", ")}` });
const kept = (permission: string): string[][] => readPolicy(state).grants.filter((one) => one.permission === permission).map((one) => one.scope);

describe("a grant for the clipboard or the system's shortcuts, named for one application (W4-100; design §4)", () => {
  for (const permission of ["clipboard.read", "clipboard.write", "input.system"]) {
    it(`refuses ${permission} for TextEdit when a person gives it, and keeps nothing`, async () => {
      const answer = await grant(permission, ["TextEdit"]);
      const body = answer.body as Failed;
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(body.error?.code).toBe("INVALID_ARGUMENT");
      expect(body.error?.message).toContain("TextEdit");
      expect(body.error?.message).toMatch(/not one application's/);
      expect(kept(permission)).toEqual([]);
    });

    it(`refuses an agent's request for ${permission} for TextEdit`, async () => {
      const answer = await request(permission, ["TextEdit"]);
      const body = answer.body as Failed;
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(body.error?.code).toBe("INVALID_ARGUMENT");
      expect(body.error?.message).toMatch(/not one application's/);
    });
  }

  it("takes the clipboard for every application, or for a display, as before", async () => {
    expect((await grant("clipboard.read", ["*"])).status).toBe(200);
    expect((await grant("clipboard.write", ["display::99"])).status).toBe(200);
    expect(kept("clipboard.read")).toEqual([["*"]]);
    expect(kept("clipboard.write")).toEqual([["display::99"]]);
    expect((await request("clipboard.read", ["*"])).status).toBe(200);
  });
});
