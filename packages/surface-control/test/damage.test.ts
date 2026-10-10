/**
 * A broker that meets damage answers, and keeps running (W1B-21).
 *
 * The independent re-check of W1B-10 and W1B-11 (2026-10-10) found two ways a
 * request ended the broker that every agent and every view was using: a
 * person's `yam access log --verify` over an audit with a directory or an
 * unreadable file in place of a day, and a stop into a state directory whose
 * `access` is a file. Each threw inside a route; the route's promise had no
 * catch, and Node ends a process on an unhandled rejection. And a damaged
 * audit file made every sweep give up before it expired a session.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { accessBroker, createAdapterFactory, generateToken, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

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
const TREE = [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 }), proc(40, 10, { stdinTerminal: false, stdoutTerminal: false })];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };
const fake = (): AgentSurface => ({ kind: "web", capabilities: () => ({}), open: async () => undefined, close: async () => undefined }) as unknown as AgentSurface;

let state: string;
let token: string;
let broker: RunningBroker;
let n = 0;
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const script = () => ({ url: broker.url, token, instance: `script-${(n += 1)}`, hello: { kind: "unattributed" as const, transport: "cli" as const, pid: 40 } });

beforeEach(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-damage-"));
  token = generateToken();
  broker = await startBroker({ token, stateDir: state, processTable: table, registeredAdapters: ["playwright"], factory: createAdapterFactory(async () => fake(), () => ["playwright"]) });
});
afterEach(async () => {
  await broker.close();
  try {
    // The unreadable day the first case made, so the directory can be removed.
    chmodSync(join(state, "audit", "2026-10-02.jsonl"), 0o600);
  } catch {
    // Not made by this case.
  }
  rmSync(state, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("a broker that meets damage answers, and keeps running (W1B-21)", () => {
  it("names a damaged audit to a person who verifies it, rather than ending", async () => {
    const audit = join(state, "audit");
    mkdirSync(join(audit, "2026-10-01.jsonl"), { recursive: true });
    writeFileSync(join(audit, "2026-10-02.jsonl"), "{}\n", { mode: 0o600 });
    chmodSync(join(audit, "2026-10-02.jsonl"), 0o000);
    writeFileSync(join(audit, "2026-10-03.jsonl"), "null\n", { mode: 0o600 });
    const verified = await accessBroker(person(), "GET", "/access/log?verify=true");
    expect(verified.status).toBe(200);
    const body = verified.body as { verified: boolean; problems: Array<{ sentence: string }> };
    expect(body.verified).toBe(false);
    expect(body.problems.map((one) => one.sentence).join("\n")).toMatch(/2026-10-02\.jsonl cannot be read/);
    expect(body.problems.map((one) => one.sentence).join("\n")).toMatch(/2026-10-03\.jsonl:1 is not an entry/);
    expect((await accessBroker(person(), "GET", "/access")).status).toBe(200);
  });

  it("answers a stop its state cannot hold, and goes on answering", async () => {
    writeFileSync(join(state, "access"), "not a directory");
    const stopped = await accessBroker(script(), "POST", "/access/stop", {});
    expect(stopped.status).toBe(500);
    expect((stopped.body as { error?: { code: string; message: string } }).error).toMatchObject({ code: "OUTCOME_UNKNOWN" });
    expect((await accessBroker(person(), "GET", "/access")).status).toBe(200);
  });
});
