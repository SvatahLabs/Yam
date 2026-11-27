/**
 * The broker's side of starting a GUI program on Linux (YB-52).
 *
 * An AT-SPI connect with `launch` starts the program only when no application
 * of that name has a window; otherwise it attaches. The person is asked
 * "start …" only for a connect that will start it. And the variables that
 * make an allowed program another one are refused for every adapter that
 * starts a program, AT-SPI included, which hands `launch.env` to the
 * person's session.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import type { AgentSurface } from "@svatah/yam-surface";
import { accessBroker, callBroker, createAdapterFactory, generateToken, openAccessEvents, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${String(pid)}`,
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

/** The applications that have a window on the accessibility bus, as `atspiWillLaunch` reads it. */
const RUNNING = new Set(["gedit"]);
const asked: Array<{ adapter: string; app: string }> = [];

type Answer = { status: string; error?: { code: string; message: string; details?: { accessRequest?: { id: string } } } };
type Listed = { id: string; status: string; asks: Array<{ permission: string; scope: string[] }> };

describe("start is asked only when Yam will start the program, and its environment is checked for every adapter (YB-52)", () => {
  let state: string;
  let token: string;
  let broker: RunningBroker;
  let n = 0;
  const agent = () => ({ url: broker.url, token, instance: `yb52-agent-${String((n += 1))}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "an agent" }, pid: 100 } });
  const person = () => ({ url: broker.url, token, instance: `yb52-person-${String((n += 1))}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
  let me: ReturnType<typeof person>;
  let stop: AbortController;

  beforeAll(async () => {
    state = mkdtempSync(join(tmpdir(), "yam-yb52-"));
    token = generateToken();
    broker = await startBroker({
      token,
      stateDir: state,
      processTable: table,
      askWaitMs: 100,
      platform: "linux",
      willLaunch: async (adapter, app) => {
        asked.push({ adapter, app });
        return !RUNNING.has(app);
      },
      registeredAdapters: ["atspi", "process"],
      factory: createAdapterFactory(async () => ({}) as unknown as AgentSurface, () => ["atspi", "process"]),
    });
    me = person();
    stop = new AbortController();
    const response = await openAccessEvents(me, stop.signal, "watch");
    expect(response.status).toBe(200);
    holdView(response);
  });
  afterAll(async () => {
    stop.abort();
    await broker.close();
    rmSync(state, { recursive: true, force: true });
  });

  const requestOf = async (answer: Answer): Promise<Listed> => {
    const id = answer.error?.details?.accessRequest?.id;
    expect(id, JSON.stringify(answer)).toBeDefined();
    const listed = ((await accessBroker(me, "GET", "/access/requests")).body as { requests: Listed[] }).requests;
    const request = listed.find((one) => one.id === id)!;
    await accessBroker(me, "POST", `/access/requests/${id!}/deny`, {});
    return request;
  };
  const grant = async (permission: string, scope: string): Promise<void> => {
    const answer = await accessBroker(me, "POST", "/access/grants", { permission, scope: [scope], agent: "*", until: "1h" });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  };

  it("asks to drive an application that already has a window, not to start it", async () => {
    asked.length = 0;
    const answer = (await callBroker(agent(), "connect", { adapter: "atspi", app: "gedit", launch: { path: "/usr/bin/gedit" } })) as Answer;
    expect(answer.status).toBe("refused");
    expect(asked).toEqual([{ adapter: "atspi", app: "gedit" }]);
    const request = await requestOf(answer);
    expect(request.asks.map((one) => one.permission)).toEqual(["app.drive"]);
  });

  it("asks to start one that has no window, as before", async () => {
    const answer = (await callBroker(agent(), "connect", { adapter: "atspi", app: "mousepad", launch: { path: "/usr/bin/mousepad" } })) as Answer;
    expect(answer.status).toBe("refused");
    const request = await requestOf(answer);
    // Starting is asked first; driving what it starts is decided after.
    expect(request.asks.map((one) => one.permission)).toContain("program.start");
  });

  it("refuses DISPLAY in an AT-SPI launch's environment, allowed or not", async () => {
    await grant("app.drive", "mousepad");
    await grant("program.start", "/usr/bin/mousepad");
    const answer = (await callBroker(agent(), "connect", { adapter: "atspi", app: "mousepad", launch: { path: "/usr/bin/mousepad", env: { DISPLAY: ":1", LANG: "C" } } })) as Answer;
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.message).toBe("An agent may not set DISPLAY for a program it starts: each can make an allowed program run another one. Nothing was started.");
  });

  it("tells a process connect that sets DISPLAY where a program with windows is started from", async () => {
    await grant("program.start", "/usr/bin/xclock");
    const answer = (await callBroker(agent(), "connect", { adapter: "process", launch: { path: "/usr/bin/xclock", env: { DISPLAY: ":0" } } })) as Answer;
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.message).toBe(
      'An agent may not set DISPLAY for a program it starts: each can make an allowed program run another one. Nothing was started. To start a program with windows on Linux, connect with adapter "atspi", app and launch.path: Yam starts it on the person\'s screen.',
    );
  });
});
