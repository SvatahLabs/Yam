/**
 * The operating system's permissions on the broker's `/access/os` (PA-12,
 * CA-U06).
 *
 * The rows are what the broker is given — the command line gives it the
 * doctor's own checks, measured in the broker's process — and the rules are
 * the broker's: it asks the operating system only when Yam is the program
 * that holds the permission, because macOS asks a program once and asking for
 * a terminal would spend that once on the terminal; it names a setting to
 * open whoever holds it; and it hands itself over to the app only with no session
 * open. Checked by what the hooks were called with.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  startBroker,
  type OsPermissionRow,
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
    read: async () => "https://example.com/",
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
  terminal: 34816,
  foreground: pid,
  stdinTerminal: true,
  stdoutTerminal: true,
  ...extra,
});
const TREE = [proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10, { group: 30, foreground: 30 }), proc(900, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false })];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

/** Who holds the permissions: changed by a test, as moving the broker under the app would. */
let holder = { program: "Terminal", path: "/System/Applications/Utilities/Terminal.app", isYam: false };
let measured = 0;
let screenState: OsPermissionRow["state"] = "denied";
let refuseToAsk = false;
const rows = async (): Promise<OsPermissionRow[]> => {
  measured += 1;
  return [
    { permission: "Accessibility", state: "granted", holder, enables: ["pressing"], canRequest: false, check: "ax/accessibility", settings: "x-apple.systempreferences:a" },
    {
      permission: "Screen Recording",
      state: screenState,
      holder,
      enables: ["screenshots"],
      fix: "Switch it on in System Settings.",
      canRequest: holder.isYam,
      check: "ax/screen-recording",
      settings: "x-apple.systempreferences:s",
    },
  ];
};
const asked: string[] = [];
let adopted = 0;

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-os-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["playwright"],
    factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright"]),
    osPermissions: rows,
    requestOsPermission: async (check) => {
      asked.push(check);
      if (refuseToAsk) throw new Error("osascript did not start");
      return true;
    },
    onAdopt: () => {
      adopted += 1;
    },
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const agent = () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "http" as const, client: { name: "claude-code" }, pid: 900 } });

describe("the operating system's permissions (PA-12, CA-U06)", () => {
  it("answers the rows it was given, with who holds each", async () => {
    const answer = await accessBroker(person(), "GET", "/access/os");
    expect(answer.status).toBe(200);
    const body = answer.body as { rows: OsPermissionRow[] };
    expect(body.rows.map((one) => [one.permission, one.state, one.holder?.program])).toEqual([
      ["Accessibility", "granted", "Terminal"],
      ["Screen Recording", "denied", "Terminal"],
    ]);
  });

  it("measures once for the renderers' reloads, not once a load", async () => {
    const before = measured;
    await Promise.all([1, 2, 3].map(async () => await accessBroker(person(), "GET", "/access/os")));
    await accessBroker(person(), "GET", "/access/os");
    expect(measured - before, "every load of the chip measured the OS again").toBeLessThanOrEqual(1);
  });

  it("does not ask the operating system while a program other than Yam holds the permission", async () => {
    const answer = await accessBroker(person(), "POST", "/access/os/Screen%20Recording", {});
    expect(answer.status).toBe(409);
    const error = (answer.body as { error: { code: string; message: string; next?: { kind?: string } } }).error;
    expect(error.code).toBe("PERMISSION_REQUIRED");
    expect(error.message).toContain("Terminal");
    expect(error.message).toContain("yam access adopt-broker");
    expect(asked, "the broker asked macOS on the terminal's behalf").toEqual([]);
  });

  it("names the setting to open whoever holds it, the permission named as a person or the doctor names it", async () => {
    const settingOf = async (path: string) => ((await accessBroker(person(), "POST", path, { open: true })).body as { settings?: string }).settings;
    expect(await settingOf("/access/os/screen-recording")).toBe("x-apple.systempreferences:s");
    expect(await settingOf("/access/os/ax%2Faccessibility")).toBe("x-apple.systempreferences:a");
    expect(asked, "opening a setting asked macOS on the terminal's behalf").toEqual([]);
    expect((await accessBroker(person(), "POST", "/access/os/camera", {})).status).toBe(404);
  });

  it("asks once Yam holds it, measuring who holds it at the ask", async () => {
    holder = { program: "Yam Test", path: "/Applications/Yam Test.app", isYam: true };
    const before = measured;
    const answer = await accessBroker(person(), "POST", "/access/os/Screen%20Recording", {});
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(asked).toEqual(["ax/screen-recording"]);
    expect(measured, "the ask went on rows measured before the holder changed").toBeGreaterThan(before);
  });

  it("asks for Screen Recording before its setting opens, so macOS lists Yam there, and for nothing else", async () => {
    holder = { program: "Yam Test", path: "/Applications/Yam Test.app", isYam: true };
    await accessBroker(person(), "GET", "/access/os");
    asked.length = 0;
    const open = async (path: string) => await accessBroker(person(), "POST", path, { open: true });
    const screen = await open("/access/os/screen-recording");
    expect(screen.status, JSON.stringify(screen.body)).toBe(200);
    expect((screen.body as { settings?: string }).settings).toBe("x-apple.systempreferences:s");
    expect(asked, "the setting opened without Yam in its list").toEqual(["ax/screen-recording"]);
    await open("/access/os/accessibility");
    expect(asked, "a permission that was given was asked for again").toEqual(["ax/screen-recording"]);
  });

  it("opens the setting though the ask fails, and asks nothing once Screen Recording is given", async () => {
    asked.length = 0;
    refuseToAsk = true;
    const failed = await accessBroker(person(), "POST", "/access/os/screen-recording", { open: true });
    refuseToAsk = false;
    expect((failed.body as { settings?: string }).settings).toBe("x-apple.systempreferences:s");
    expect(asked).toEqual(["ax/screen-recording"]);
    screenState = "granted";
    asked.length = 0;
    await accessBroker(person(), "POST", "/access/os/screen-recording", { open: true });
    screenState = "denied";
    expect(asked, "macOS was asked for what it had given").toEqual([]);
  });

  it("is a person's: an agent can neither read the rows nor ask", async () => {
    expect((await accessBroker(agent(), "GET", "/access/os")).status).toBe(403);
    expect((await accessBroker(agent(), "POST", "/access/os/Screen%20Recording", {})).status).toBe(403);
    expect((await accessBroker(agent(), "POST", "/access/broker/adopt", {})).status).toBe(403);
  });

  it("hands itself to the app only with no session open", async () => {
    const opener = agent();
    const session = ((await callBroker(opener, "connect", { url: "https://example.com/" })) as { result?: { sessionId: string } }).result?.sessionId;
    expect(session).toBeDefined();
    const refused = await accessBroker(person(), "POST", "/access/broker/adopt", {});
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain("A session is open");
    await callBroker(opener, "close", { session });
    const answer = await accessBroker(person(), "POST", "/access/broker/adopt", {});
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    // What happens next, said truly (D3, YB-06): with no app open, nothing "through Yam" starts one under the app.
    const note = (answer.body as { note?: string }).note ?? "";
    expect(note).not.toContain("the next call through Yam starts one under the app");
    expect(note).toBe(
      "This background service is going. The Yam app starts the next one under itself when it is open; while it is not, the next call from a terminal or an agent opens it, when it is installed, or starts one under that program.",
    );
    await new Promise((done) => setTimeout(done, 120));
    expect(adopted).toBe(1);
  });
});
