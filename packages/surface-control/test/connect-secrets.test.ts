/**
 * `connect` withholds what it was told is secret (W1B-32).
 *
 * `act` has taken `secrets` since SF-15, and wave 1b made the broker keep a
 * declared secret out of every record however it is written (W1B-12, W1B-22).
 * `connect` took none: a token in the address it opened, the endpoint it
 * joined or the program it started was kept in the audit's decision and
 * operation entries (the independent re-check of W1B-22, 2026-10-10). Read here
 * by what the audit holds, not by what the call answered.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { OPERATIONS } from "@svatah/yam-contract";
import {
  callBroker,
  createAdapterFactory,
  generateToken,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

function fakeSurface(): AgentSurface {
  return {
    kind: "web",
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    snapshot: async () => ({ tree: "", hash: "h", nodes: [] }),
    act: async () => ({ ok: true }),
    read: async () => "about:blank",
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
  terminal: 0,
  foreground: pid,
  stdinTerminal: false,
  stdoutTerminal: false,
  ...extra,
});
const TREE = [proc(1, 0, { session: 1 }), proc(10, 1, { executable: "/bin/bash" }), proc(100, 10)];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-connect-secrets-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["playwright"],
    factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

const agent = () => ({
  url: broker.url,
  token,
  instance: "agent-secrets",
  hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "secret-keeper" }, pid: 100 },
});

/** Everything the audit holds, as text. */
function audit(): string {
  const dir = join(state, "audit");
  return readdirSync(dir)
    .filter((one) => one.endsWith(".jsonl"))
    .map((one) => readFileSync(join(dir, one), "utf8"))
    .join("");
}

describe("connect's secrets (W1B-32)", () => {
  it("is part of the contract, with a flag on the command line", () => {
    const connect = OPERATIONS.find((one) => one.name === "connect")!;
    expect(connect.inputSchema.safeParse({ url: "https://example.com/", secrets: ["x"] }).data).toMatchObject({ secrets: ["x"] });
    expect(connect.cli.flags.map((one) => one.name)).toContain("secret");
  });

  it("keeps a token in the address it opens out of the audit", async () => {
    const answer = (await callBroker(agent(), "connect", {
      url: "https://example.com/start?token=tok-91c2e7aa",
      adapter: "playwright",
      secrets: ["tok-91c2e7aa"],
    })) as { status: string };
    expect(answer.status).toBe("succeeded");
    const kept = audit();
    expect(kept).toContain("example.com");
    expect(kept).not.toContain("tok-91c2e7aa");
  });

  it("keeps a token in the endpoint it joins out of the audit", async () => {
    await callBroker(agent(), "connect", {
      attach: "ws://127.0.0.1:9/devtools/browser/end-5b0d44f1",
      adapter: "playwright",
      secrets: ["end-5b0d44f1"],
    });
    expect(audit()).not.toContain("end-5b0d44f1");
  });
});
