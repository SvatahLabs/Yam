/**
 * Nothing reaches the display before wave 3b (CA-K01; the owner's answer of
 * 2026-10-12: no one, a proven person included).
 *
 * The display adapter is registered and in the catalogue, and three things
 * would make it reachable as soon as it is: the broker opens a connect that
 * names no target, `checksFor` asks nothing of one, and the command line and
 * the service route every catalogue operation without a list of their own. So
 * the decision point refuses, for every principal and before any check is
 * asked or any adapter is made: a connect that names a display or the display
 * adapter, any `input`, and a screenshot of a display session. Checked here by
 * what reached the adapter factory — nothing — not only by what the refusal
 * said.
 *
 * Shown failing without the rule: with `reachesTheDisplay`'s refusal removed
 * from `admit`, `connect {adapter: "display"}` reaches the factory for every
 * principal, and the person's terminal's `connect {display}` does too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  DISPLAY_NOT_YET,
  callBroker,
  createAdapterFactory,
  generateToken,
  reachesTheDisplay,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

/** Every adapter the factory was asked for, and every method called on what it made. */
const made: string[] = [];
const called: string[] = [];

function recordingSurface(kind: "web" | "display"): AgentSurface {
  const note = (method: string) => async () => {
    called.push(method);
    if (method === "snapshot") return { ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" };
    return undefined;
  };
  return {
    kind,
    capabilities: () => ({}),
    open: note("open"),
    close: async () => undefined,
    snapshot: note("snapshot"),
    act: note("act"),
    read: note("read"),
    check: note("check"),
    describe: note("describe"),
    screenshot: note("screenshot"),
    input: note("input"),
    screenshotFrame: note("screenshotFrame"),
  } as unknown as AgentSurface;
}

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return {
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
  };
}

/** The person's terminal (30), a script on a pipe (40), an agent's server (100), and the app (600) with its service (601). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(40, 10, { stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = {
  verifies: true,
  read: async (pid) => byPid.get(pid),
  ownsConnection: async (pid) => byPid.has(pid),
};

let broker: RunningBroker;
let token: string;
let state: string;
let root: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-display-not-yet-"));
  // The app, as a build in a folder of the test's own: how the app's channel is proven (principals.test.ts).
  root = mkdtempSync(join(tmpdir(), "yam-display-not-yet-app-"));
  const bundle = join(root, "Yam Test.app");
  mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
  writeFileSync(join(bundle, "Contents", "MacOS", "Yam Test"), "");
  writeFileSync(join(bundle, "Contents", "Resources", "app.asar"), "");
  byPid.set(600, proc(600, 1, { executable: join(bundle, "Contents", "MacOS", "Yam Test"), session: 600, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  byPid.set(601, proc(601, 600, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["playwright", "display"],
    factory: createAdapterFactory(
      async (name: string) => {
        made.push(name);
        return recordingSurface(name === "display" ? "display" : "web");
      },
      () => ["playwright", "display"],
    ),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
});

let n = 0;
const PRINCIPALS = {
  "an agent": () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "an agent" }, pid: 100, launch: { allowApps: ["*"] } } }),
  "the person's terminal": () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } }),
  "the person on the app": () => ({ url: broker.url, token, instance: `app-${(n += 1)}`, hello: { kind: "person" as const, channel: "app" as const, transport: "service" as const, pid: 601 } }),
  "an unattributed script": () => ({ url: broker.url, token, instance: `script-${(n += 1)}`, hello: { kind: "unattributed" as const, transport: "cli" as const, pid: 40 } }),
} as const;

type Answer = { status: string; error?: { code: string; message: string; next?: { kind: string } } };

describe("nothing reaches the display before wave 3b (CA-K01)", () => {
  it.each(Object.keys(PRINCIPALS))("refuses %s a display connect, input and a display screenshot before anything is dispatched", async (who) => {
    const address = PRINCIPALS[who as keyof typeof PRINCIPALS]();
    made.length = 0;
    called.length = 0;
    for (const [operation, args] of [
      ["connect", { display: "primary" }],
      ["connect", { adapter: "display" }],
      ["connect", { display: "primary", adapter: "display" }],
      ["connect", { adapter: "display", app: "TextEdit" }],
      ["input", { session: "s_anything", events: [{ type: "click", at: { x: 10, y: 10 } }] }],
      ["input", { session: "s_anything", events: [{ type: "type", text: "hello" }] }],
    ] as const) {
      const answer = (await callBroker(address, operation, args)) as Answer;
      expect(answer.status, `${operation} ${JSON.stringify(args)}: ${JSON.stringify(answer)}`).toBe("refused");
      expect(answer.error?.code).toBe("UNSUPPORTED_OPERATION");
      expect(answer.error?.message).toBe(DISPLAY_NOT_YET);
      expect(answer.error?.next?.kind).toBe("do-not-retry");
    }
    // Nothing was made, and nothing was called on anything.
    expect(made).toEqual([]);
    expect(called).toEqual([]);
  });

  it("still opens a page for the same principals, so the refusal is the display's and not everything's", async () => {
    made.length = 0;
    const answer = (await callBroker(PRINCIPALS["the person's terminal"](), "connect", { url: "https://example.com/" })) as Answer;
    expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
    expect(made).toEqual(["playwright"]);
  });

  it("refuses a screenshot of a display session, and of nothing else", () => {
    const sessions = new Map<string, { adapter: string; targetId?: string }>([
      ["s_display", { adapter: "display", targetId: "display:primary" }],
      ["s_target", { adapter: "atspi", targetId: "display:primary" }],
      ["s_page", { adapter: "playwright" }],
    ]);
    const ctx = { sessions: { get: (id: string) => sessions.get(id) } } as unknown as Parameters<typeof reachesTheDisplay>[0];
    expect(reachesTheDisplay(ctx, "screenshot", { session: "s_display" })).toBe(true);
    expect(reachesTheDisplay(ctx, "screenshot", { session: "s_target" })).toBe(true);
    expect(reachesTheDisplay(ctx, "screenshot", { session: "s_page" })).toBe(false);
    expect(reachesTheDisplay(ctx, "screenshot", { session: "s_gone" })).toBe(false);
    expect(reachesTheDisplay(ctx, "input", {})).toBe(true);
    expect(reachesTheDisplay(ctx, "connect", { url: "https://example.com/" })).toBe(false);
    expect(reachesTheDisplay(ctx, "connect", { app: "TextEdit", adapter: "atspi" })).toBe(false);
  });
});
