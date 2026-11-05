/**
 * W5-1138: a grant with no end of its own is refused in words that say what
 * to add.
 *
 * g9 (continuation 2, d1): `yam access grant input.keyboard
 * gnome-terminal-server --agent unattributed`, with no --until, was refused
 * "Until it disconnects is for one connected agent; name one with --agent,
 * or give a time with --until.", though --agent was given. Programs a person
 * runs that are not agents, and every agent, have no one connection whose end
 * ends the grant, so the grant needs a time: the words name who the grant was
 * for and say to add --until.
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
/** The person's terminal (30). */
const TREE = [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 })];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-grant-time-"));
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
type Failed = { status?: string; error?: { code?: string; message?: string } };
const grant = (agent: string, until?: string) =>
  accessBroker(person(), "POST", "/access/grants", { permission: "input.keyboard", scope: ["gnome-terminal-server"], agent, ...(until === undefined ? {} : { until }) });
const kept = (): number => readPolicy(state).grants.filter((one) => one.permission === "input.keyboard").length;

describe("a grant with no connection to end it needs a time, and the refusal says so (W5-1138)", () => {
  for (const [agent, who] of [
    ["unattributed", "programs you run that are not agents"],
    ["*", "every agent"],
  ] as const) {
    for (const until of [undefined, "disconnect"]) {
      it(`--agent ${agent}${until === undefined ? "" : ` --until ${until}`}: names who it was for and says to add --until, not to name an agent`, async () => {
        const answer = await grant(agent, until);
        const body = answer.body as Failed;
        expect(answer.status, JSON.stringify(body)).toBe(400);
        expect(body.error?.code).toBe("INVALID_ARGUMENT");
        const words = body.error?.message ?? "";
        expect(words).not.toMatch(/name one with --agent/);
        expect(words).toContain(who);
        expect(words).toMatch(/--until 1h/);
        expect(words).toMatch(/Nothing was granted\.$/);
        expect(kept()).toBe(0);
      });
    }
  }

  it("--agent unattributed --until 1h is taken", async () => {
    const answer = await grant("unattributed", "1h");
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(kept()).toBe(1);
  });
});
