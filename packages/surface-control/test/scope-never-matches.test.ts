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
 *
 * W4-27's rest: an application is named one at a time. A pattern of names
 * (`Term*`) for an application-scoped permission allows nothing (§10.2), and
 * a person's denial by one — written by deny-always from an agent's request
 * that asked for `Term*` — refuses all of that permission, since the guard
 * set can keep out of reach only what it can name. Both were taken when
 * given.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { accessBroker, createAdapterFactory, generateToken, launchPolicyRefusal, readPolicy, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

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

describe("a pattern of names for an application-scoped permission (W4-27's rest; design §4)", () => {
  for (const permission of ["screen.view", "input.pointer", "input.keyboard", "window.manage", "app.drive"]) {
    it(`refuses ${permission} for Term* when a person gives it, and keeps nothing`, async () => {
      const answer = await grant(permission, ["Term*"]);
      const body = answer.body as Failed;
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(body.error?.code).toBe("INVALID_ARGUMENT");
      expect(body.error?.message).toContain('"Term*"');
      expect(body.error?.message).toMatch(/one at a time/);
      expect(kept(permission)).toEqual([]);
    });
  }

  it("refuses an agent's request that asks for a pattern, so nobody can deny it always", async () => {
    for (const scope of [["Term*"], ["TextEdit", "bundle:com.apple.*"]]) {
      const answer = await request("input.keyboard", scope);
      const body = answer.body as Failed;
      expect(answer.status, JSON.stringify(body)).toBe(400);
      expect(body.error?.code).toBe("INVALID_ARGUMENT");
      expect(body.error?.message).toMatch(/one at a time/);
    }
  });

  it("takes an application by name, by identity, every one, or a display, as before", async () => {
    for (const scope of [["TextEdit"], ["exe:/usr/bin/gedit"], ["*"], ["display::99"]]) {
      expect((await grant("window.manage", scope)).status, scope.join(",")).toBe(200);
    }
    expect(kept("window.manage")).toEqual([["TextEdit"], ["exe:/usr/bin/gedit"], ["*"], ["display::99"]]);
  });
});

/*
 * And as a launch flag (W5-30; design §4). `--grant clipboard.read=TextEdit`
 * and `--allow-app 'Term*'` were taken as given: `parseGrantFlags` skipped only
 * a flag that named no permission, so a configuration carried a grant that
 * never matched or a pattern that allowed nothing, while the grant and request
 * routes refused both (W4-100, W4-27). Each is refused when it is given: the
 * MCP server does not start with it, and the broker refuses an introduction
 * that carries it.
 */
describe("a launch flag whose scope can never be held as it reads (W5-30; design §4)", () => {
  it("names the flag and why, for a clipboard or shortcut grant for one application and for a pattern", () => {
    expect(launchPolicyRefusal({ grants: ["clipboard.read=TextEdit"] })).toMatch(/--grant clipboard\.read=TextEdit.*The clipboard is the computer's/);
    expect(launchPolicyRefusal({ grants: ["input.system=Terminal"] })).toMatch(/--grant input\.system=Terminal.*shortcuts your operating system keeps/);
    expect(launchPolicyRefusal({ grants: ["input.pointer=gedit,Term*"] })).toMatch(/--grant input\.pointer=gedit,Term\*.*"Term\*" is a pattern of names/);
    expect(launchPolicyRefusal({ allowApps: ["Terminal", "Term*"] })).toMatch(/--allow-app Term\*.*"Term\*" is a pattern of names/);
  });

  it("takes every flag that can be held, as before", () => {
    expect(launchPolicyRefusal({ grants: ["clipboard.read", "clipboard.write=*", "input.system=display:primary", "input.pointer=gedit,exe:/usr/bin/xterm", "screen.view=*"], allowApps: ["Terminal", "*"], allowPrograms: ["/usr/bin/xterm"] })).toBeUndefined();
    expect(launchPolicyRefusal({})).toBeUndefined();
  });

  it("refuses an introduction that carries one, and keeps no agent", async () => {
    const carrying = { ...agent(), hello: { ...agent().hello, launch: { grants: ["clipboard.read=TextEdit"] } } };
    await expect(accessBroker(carrying, "GET", "/access/status")).rejects.toThrow(/--grant clipboard\.read=TextEdit/);
    const patterned = { ...agent(), hello: { ...agent().hello, launch: { allowApps: ["Term*"] } } };
    await expect(accessBroker(patterned, "GET", "/access/status")).rejects.toThrow(/--allow-app Term\*/);
  });
});
