/**
 * A handover waits for Set up on a Mac (N2, Yam 0.2.5; docs/spec/computer-control/release-0.2.5.md §3).
 *
 * The 0.2.3 guest rerun: the Screen Recording grant ends in macOS's Quit &
 * Reopen, which ended the agent's handover, so the person was asked again.
 * The owner, 2026-11-27: an agent asking for a handover before Set up is done
 * is told to wait. Only the app's own broker, on macOS, by the rows it
 * measured; nothing is made or asked.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessBroker, generateToken, setupUnfinished, startBroker, type BrokerAddress, type OsPermissionRow, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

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
const TREE = [proc(1, 0, { session: 1 }), proc(30, 1, { session: 30, terminal: 34816, stdinTerminal: true, stdoutTerminal: true }), proc(90, 1, { executable: "/usr/bin/an-agent-host" }), proc(100, 90)];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

const row = (permission: string, state: OsPermissionRow["state"]): OsPermissionRow => ({ permission, state, enables: [], canRequest: false, check: `ax/${permission.toLowerCase().replace(/ /g, "-")}` });
const GRANTED = [row("Accessibility", "granted"), row("Screen Recording", "granted"), row("Automation", "granted")];

let started: Array<{ broker: RunningBroker; state: string }> = [];
afterEach(async () => {
  for (const one of started) {
    await one.broker.close();
    rmSync(one.state, { recursive: true, force: true });
  }
  started = [];
});

let n = 0;
async function brokerWith(options: { platform: NodeJS.Platform; rows?: OsPermissionRow[]; underApp?: boolean }): Promise<{ person: () => BrokerAddress; agent: () => BrokerAddress }> {
  const token = generateToken();
  const state = mkdtempSync(join(tmpdir(), "yam-setup-wait-"));
  const broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    platform: options.platform,
    ...(options.underApp === undefined ? {} : { underApp: options.underApp }),
    ...(options.rows === undefined ? {} : { osPermissions: async () => options.rows! }),
  });
  started.push({ broker, state });
  return {
    person: () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } }),
    agent: () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent", transport: "stdio", client: { name: "claude-code" }, pid: 100 } }),
  };
}

type Answer = { status: number; body: { message?: string; next?: { kind?: string; sentence?: string }; request?: { id?: string }; error?: unknown } };
const ask = async (as: BrokerAddress, body: Record<string, unknown>): Promise<Answer> => (await accessBroker(as, "POST", "/access/requests", body)) as Answer;
const pending = async (person: BrokerAddress): Promise<unknown[]> => ((await accessBroker(person, "GET", "/access/requests")).body as { requests: unknown[] }).requests;

describe("a handover waits for Set up on a Mac (N2)", () => {
  it("tells the agent to wait, and asks nothing, while the app's broker lacks Screen Recording", async () => {
    const one = await brokerWith({ platform: "darwin", underApp: true, rows: [row("Accessibility", "granted"), row("Screen Recording", "denied")] });
    const answer = await ask(one.agent(), { handover: true, reason: "to finish the report" });
    expect(answer.status).toBe(200);
    expect(answer.body.request).toBeUndefined();
    expect(answer.body.next?.kind).toBe("tell-person");
    expect(answer.body.next?.sentence).toBe(
      "Yam's Set up is not finished on this computer: it still needs Screen Recording. Granting Screen Recording makes macOS quit and reopen Yam, which would end a handover. Open Yam, then Access, then Set up, and finish it; then ask me again.",
    );
    expect(answer.body.message).toBe(answer.body.next?.sentence);
    expect(await pending(one.person())).toEqual([]);
  });

  it("asks as before once both are granted", async () => {
    const one = await brokerWith({ platform: "darwin", underApp: true, rows: GRANTED });
    const answer = await ask(one.agent(), { handover: true, reason: "to finish the report" });
    expect(answer.status).toBe(200);
    expect(answer.body.request?.id).toMatch(/^ar_/);
    expect(await pending(one.person())).toHaveLength(1);
  });

  it("asks for named permissions even while Set up is not done: only a handover waits", async () => {
    const one = await brokerWith({ platform: "darwin", underApp: true, rows: [row("Accessibility", "denied"), row("Screen Recording", "denied")] });
    const answer = await ask(one.agent(), { asks: [{ permission: "http.request", scope: ["api.example.com"] }], reason: "to read the API" });
    expect(answer.body.request?.id).toMatch(/^ar_/);
  });

  it("holds nothing back off macOS, with no rows, or for a broker a terminal started", async () => {
    for (const options of [
      { platform: "linux" as const, underApp: true, rows: [row("Screen Recording", "denied")] },
      { platform: "darwin" as const, underApp: true },
      { platform: "darwin" as const, rows: [row("Screen Recording", "denied")] },
    ]) {
      const one = await brokerWith(options);
      const answer = await ask(one.agent(), { handover: true, reason: "to finish the report" });
      expect(answer.body.request?.id, JSON.stringify(options)).toMatch(/^ar_/);
    }
  });
});

describe("what Set up still needs, as the agent says it (N2)", () => {
  it("names only what is missing, both when both are", () => {
    expect(setupUnfinished("darwin", [row("Accessibility", "prompt-pending"), row("Screen Recording", "denied")])).toContain("it still needs Accessibility and Screen Recording.");
    expect(setupUnfinished("darwin", [row("Accessibility", "denied"), row("Screen Recording", "granted")])).toContain("it still needs Accessibility.");
    expect(setupUnfinished("darwin", [row("Accessibility", "unknown"), row("Screen Recording", "not-applicable")])).toBeUndefined();
    expect(setupUnfinished("win32", [row("Screen Recording", "denied")])).toBeUndefined();
  });
});
