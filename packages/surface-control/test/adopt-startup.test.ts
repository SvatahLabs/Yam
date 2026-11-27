/**
 * Who moved computer control into the app (0.2.6 fix 6; docs/spec/computer-control/release-0.2.6.md §6).
 *
 * On the 0.2.5 Mac guest, Recent said "You moved this copy of Yam under the
 * app" 22 minutes before anyone looked. Nobody had pressed anything: the
 * reopened Yam's service took the broker over as it opened, through the same
 * route the person's "Move the broker under Yam" uses, so the audit named the
 * person. The app's takeover now says `startup: true`, and the broker records
 * it; the person's own press records nothing more than before.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessBroker, createAdapterFactory, generateToken, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

/** A person at a terminal, as os-permissions.test.ts has one: the route and the record are the same for the app's channel. */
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
const TREE = [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 })];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

const opened: Array<{ broker: RunningBroker; state: string }> = [];
afterEach(async () => {
  for (const one of opened.splice(0)) {
    await one.broker.close().catch(() => undefined);
    rmSync(one.state, { recursive: true, force: true });
  }
});

/** A broker that can hand itself over, and what its audit says of the handover. */
async function adoptWith(body: Record<string, unknown>): Promise<{ status: number; detail: Record<string, unknown> | undefined }> {
  const state = mkdtempSync(join(tmpdir(), "yam-adopt-"));
  const token = generateToken();
  const broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["playwright"],
    factory: createAdapterFactory(async () => ({}) as never, () => ["playwright"]),
    onAdopt: () => undefined,
  });
  opened.push({ broker, state });
  const answer = await accessBroker({ url: broker.url, token, instance: "person", hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } }, "POST", "/access/broker/adopt", body);
  const dir = join(state, "audit");
  const lines = readdirSync(dir)
    .filter((one) => one.endsWith(".jsonl"))
    .flatMap((one) => readFileSync(join(dir, one), "utf8").split("\n").filter((line) => line.trim() !== ""))
    .map((line) => JSON.parse(line) as { detail?: Record<string, unknown> });
  return { status: answer.status, detail: lines.find((one) => one.detail?.["event"] === "broker.adopted")?.detail };
}

describe("the broker records whether the app took it over as it opened (0.2.6 fix 6)", () => {
  it("records startup for the app's takeover as it opens", async () => {
    const { status, detail } = await adoptWith({ startup: true });
    expect(status).toBe(200);
    expect(detail?.["startup"]).toBe(true);
  });

  it("records no startup for the person's own press", async () => {
    const { status, detail } = await adoptWith({});
    expect(status).toBe(200);
    expect(detail).toBeDefined();
    expect(detail).not.toHaveProperty("startup");
  });
});
