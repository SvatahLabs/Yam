/**
 * What a person keeps ahead of time on Access (D12, W2U-90; computer-control
 * design §5.4): a switch per capability, and the known programs.
 *
 * Every case runs through the broker, as a client reaches it — an agent's MCP
 * server, a command line an agent's shell runs (attributed to that agent), and
 * an unattributed script's raw `/op` after hello — and is judged by what
 * reached the fake surfaces: the adapters the factory was asked for, and every
 * call that reached a display surface. Never only by what a refusal said.
 *
 * Shown failing (the W2U-90 commit says how): with the switch line taken out
 * of `decide`, "each switch Off…" sees the grant run the call; with
 * `knownGrants` answering none, "a paired agent set to Allow…" is asked; with
 * the name refusal taken out of the `known` route, "an agent known only by its
 * name…" is stored as Allow; with the sensitive filter taken out of `decide`,
 * "Allowed never reaches…" runs the click on the terminal. And (W3B-41)
 * before a shell or an interpreter was refused Allow, the route stored node
 * as Allow (200), and with node's Allow in the policy an unpaired node-hosted
 * agent's click ran unasked.
 */
import { holdView } from "./fixtures/hold-view.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { AgentSurface, DisplayGuardSet, InputPlan } from "@svatah/yam-surface";
import { executableFingerprint } from "@svatah/yam-surface";
import { CAPABILITIES, NAME_NOT_ALLOWED, RUNS_CODE_NOT_ALLOWED, type Capability } from "@svatah/yam-contract";
import { readStop,
  accessBroker,
  callBroker,
  createAdapterFactory,
  decide,
  generateToken,
  openAccessEvents,
  readPolicy,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

/** Every adapter the factory was asked for, and every call that reached a display surface. */
const made: string[] = [];
const called: Array<{ method: string; guard?: DisplayGuardSet; events?: unknown }> = [];

const EDITOR = { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit", ancestors: ["200@t200", "1@t1"] };
const TERMINAL = { pid: 300, start: "t300", executable: "/usr/bin/xterm", name: "xterm", ancestors: ["300@t300", "1@t1"] };
// Yam 0.2.13: a password manager, in the ask set, which an *Allowed* capability still does not reach.
const KEEPASSXC = { pid: 310, start: "t310", executable: "/usr/bin/keepassxc", name: "keepassxc", ancestors: ["310@t310", "1@t1"] };
let right: InputPlan["applications"][number] = TERMINAL;

function displaySurface(kind = "display"): AgentSurface {
  let display = "primary";
  const note = (method: string, extra: Partial<(typeof called)[number]> = {}): void => void called.push({ method, ...extra });
  return {
    kind,
    capabilities: () => ({}),
    open: async () => note("open"),
    openDisplay: async (options: { id: string }) => {
      display = options.id;
      note("openDisplay");
    },
    displayName: () => display,
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    displaySnapshot: async (guard: DisplayGuardSet) => {
      note("displaySnapshot", { guard });
      return { ref: "s0", nodes: [], text: "display", tokensEstimate: 1, hash: "h" };
    },
    act: async () => {
      note("act");
      return { ok: true };
    },
    read: async () => note("read"),
    check: async () => note("check"),
    describe: async () => note("describe"),
    screenshot: async () => note("screenshot"),
    screenshotFrame: async (_path: string, _request: unknown, options: { guard?: DisplayGuardSet }) => {
      note("screenshotFrame", options.guard === undefined ? {} : { guard: options.guard });
      return { id: "f_1", display, origin: { x: 0, y: 0 }, scale: 1, width: 1280, height: 800, takenAt: new Date().toISOString(), masked: [] };
    },
    // The editor on the left, and on the right the terminal or what a test put there. A paste needs the clipboard, a reserved chord the system.
    resolveInput: async (request: { events: Array<{ type: string; at?: { x: number }; text?: string; keys?: string }> }): Promise<InputPlan> => {
      note("resolveInput");
      const applications = [EDITOR, right];
      let keyboard = 0;
      const events = request.events.map((event, index) => {
        if (event.type === "click" || event.type === "move") {
          const pointer = (event.at?.x ?? 0) < 640 ? 0 : 1;
          keyboard = pointer;
          return { index, type: event.type, pointer, needs: [] };
        }
        if (event.type === "key") {
          const needs = event.keys === "super" ? (["input.system"] as const) : event.keys === "ctrl+v" ? (["clipboard.read"] as const) : event.keys === "ctrl+c" ? (["clipboard.write"] as const) : [];
          return { index, type: event.type, keyboard, needs, keys: event.keys! };
        }
        return { index, type: event.type, keyboard, needs: [], text: event.text ?? "" };
      });
      return { frame: "f_1", display, applications, events };
    },
    input: async (request: { events: unknown }, options: { guard?: DisplayGuardSet }) => {
      note("input", { events: request.events, ...(options.guard === undefined ? {} : { guard: options.guard }) });
      const events = request.events as Array<{ type: string }>;
      return { outcomes: events.map((one, index) => ({ index, type: one.type, status: "succeeded" as const, application: "gedit" })), verified: false as const };
    },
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

/**
 * The person's terminal (30), a script on a pipe (40), an agent's MCP server
 * (100) under its host (90), the agent's own shell running a command line
 * (110, under the host, as Claude Code's Bash tool runs), a second agent's
 * server (130) under a host of its own (120), and the app (600, 601).
 */
const HOST = "/opt/agents/an-agent-host";
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(40, 10, { stdinTerminal: false, stdoutTerminal: false }),
  proc(90, 1, { executable: HOST, session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 90, { session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(110, 90, { session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(120, 1, { executable: "/opt/agents/another-host", session: 120, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(130, 120, { session: 120, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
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
let appExecutable: string;
/** A folder of this file's own holding programs that run any code they are handed: `node`, `bash`, `python3.12`. */
let interpreters = "";

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-controls-"));
  root = mkdtempSync(join(tmpdir(), "yam-controls-app-"));
  const bundle = join(root, "Yam Test.app");
  mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
  appExecutable = join(bundle, "Contents", "MacOS", "Yam Test");
  writeFileSync(appExecutable, "the app's own executable");
  writeFileSync(join(bundle, "Contents", "Resources", "app.asar"), "");
  byPid.set(600, proc(600, 1, { executable: appExecutable, session: 600, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  byPid.set(601, proc(601, 600, { executable: appExecutable, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  /*
   * An agent hosted by an interpreter (140, `node some-other-agent.js`, as an
   * npm-installed agent is) and its MCP server (150).
   */
  interpreters = realpathSync(mkdtempSync(join(tmpdir(), "yam-controls-interpreters-")));
  for (const one of ["node", "bash", "python3.12", "java", "pypy3", "gjs", "node-22", "uvx", "uv", "pipx", "bunx", "pnpx", "tsx", "python3.13t", "pythonw", "env", "ld-linux-x86-64.so.2", "ld-musl-aarch64.so.1", "ld-2.31.so", "ld-2.28.so"]) writeFileSync(join(interpreters, one), "#!/bin/sh\n", { mode: 0o755 });
  byPid.set(140, proc(140, 1, { executable: join(interpreters, "node"), command: ["node", "/opt/agents/some-other-agent.js"], session: 140, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  byPid.set(150, proc(150, 140, { session: 140, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    askWaitMs: 300,
    registeredAdapters: ["playwright", "display", "process", "atspi", "ax", "uia"],
    // A signature this test controls: the host's, and the interpreters' as their makers sign them, as macOS's would be read (D12).
    signerOf: async (path) => (path === HOST ? "team:TEST/an-agent-host" : interpreters !== "" && path.startsWith(`${interpreters}/`) ? `team:HX7739G8FX/${basename(path)}` : undefined),
    factory: createAdapterFactory(
      async (name: string) => {
        made.push(name);
        return displaySurface(name === "display" ? "display" : name === "playwright" ? "web" : name === "process" ? "process" : "app");
      },
      () => ["playwright", "display", "process", "atspi", "ax", "uia"],
    ),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
  if (interpreters !== "") rmSync(interpreters, { recursive: true, force: true });
});

let n = 0;
type Address = { url: string; token: string; instance: string; hello: Record<string, unknown> };
const agent = (extra: Record<string, unknown> = {}): Address => ({
  url: broker.url,
  token,
  instance: `agent-${(n += 1)}`,
  hello: { kind: "agent", transport: "stdio", client: { name: "an agent" }, pid: 100, ...extra },
});
/** The command line the agent's shell runs: attributed to the agent by its host (design §3.4 rule 3). */
const agentsShell = (): Address => ({ url: broker.url, token, instance: `shell-${(n += 1)}`, hello: { kind: "unattributed", transport: "cli", pid: 110 } });
const script = (): Address => ({ url: broker.url, token, instance: `script-${(n += 1)}`, hello: { kind: "unattributed", transport: "cli", pid: 40 } });
let person: Address | undefined;
const me = (): Address => (person ??= { url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });

type Answer = { status: string; sessionId?: string; result?: Record<string, unknown>; error?: { code: string; message: string; next?: { kind: string }; details?: { kind?: string; accessRequest?: { id: string } } } };
const call = async (who: Address, operation: string, args: Record<string, unknown>): Promise<Answer> => (await callBroker(who as never, operation as never, args)) as Answer;

const grant = async (body: Record<string, unknown>): Promise<void> => {
  const answer = await accessBroker(me() as never, "POST", "/access/grants", { until: "1h", ...body });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const turn = async (capability: Capability, state_: "off" | "ask" | "allowed"): Promise<void> => {
  const answer = await accessBroker(me() as never, "POST", "/access/controls/switches", { capability, state: state_ });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const known = async (body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> =>
  (await accessBroker(me() as never, "POST", "/access/controls/known", body)) as { status: number; body: Record<string, unknown> };
const clean = async (): Promise<void> => {
  const listed = (await accessBroker(me() as never, "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string }> };
  for (const one of listed.grants.filter((g) => g.origin === "policy")) await accessBroker(me() as never, "DELETE", `/access/grants/${one.id}`);
  for (const capability of CAPABILITIES) await turn(capability, "ask");
  for (const one of readPolicy(state).known) await accessBroker(me() as never, "DELETE", `/access/controls/known/${one.id}`);
};
const watching = async (): Promise<() => void> => {
  const stop = new AbortController();
  const response = await openAccessEvents(me() as never, stop.signal, "watch");
  expect(response.status).toBe(200);
  holdView(response);
  return () => stop.abort();
};
const reset = (): void => {
  made.length = 0;
  called.length = 0;
};
const reached = (method: string) => called.filter((one) => one.method === method);
/** An adapter that drives an application through its accessibility interface on this platform. */
const APP_ADAPTER = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";
const pending = async (): Promise<Array<{ id: string; preview: string[] }>> =>
  ((await accessBroker(me() as never, "GET", "/access/requests")).body as { requests: Array<{ id: string; preview: string[] }> }).requests;

/** Every route a client reaches the broker by, as the agent or as a script. */
const ROUTES: ReadonlyArray<readonly [string, () => Address]> = [
  ["an agent's MCP server", () => agent()],
  ["the command line in the agent's shell", agentsShell],
  ["a script's raw /op", script],
];

describe("a switch Off refuses its route, whatever was granted (D12)", () => {
  it("lists every capability at Ask until a person changes one, and only a person may", async () => {
    await clean();
    const controls = (await accessBroker(me() as never, "GET", "/access/controls")).body as { switches: Array<{ capability: string; state: string; permissions: string[] }> };
    expect(controls.switches.map((one) => one.capability)).toEqual([...CAPABILITIES]);
    expect(controls.switches.every((one) => one.state === "ask")).toBe(true);
    expect(controls.switches.find((one) => one.capability === "keyboard")?.permissions).toEqual(["input.keyboard", "input.system"]);
    for (const [, who] of ROUTES) {
      const tried = await accessBroker(who() as never, "POST", "/access/controls/switches", { capability: "screen", state: "allowed" });
      expect(tried.status).toBe(403);
    }
    expect(readPolicy(state).switches).toEqual({});
  });

  it.each(ROUTES)("the screen, Off, refuses %s a display session and a screenshot, with a grant of everything", async (_label, who) => {
    await clean();
    const done = await watching();
    try {
      await agent();
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) {
        await grant({ permission, scope: ["*"], agent: "*" });
        await grant({ permission, scope: ["*"], agent: "unattributed" });
      }
      // Opened while the screen was on, so the screenshot has a session to aim at.
      const caller = who();
      await call(agent(), "sessions", {});
      const opened = await call(caller, "connect", { display: ":99" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      await turn("screen", "off");
      reset();
      const connect = await call(caller, "connect", { display: ":99" });
      expect(connect.status).toBe("refused");
      expect(connect.error?.code).toBe("PERMISSION_REQUIRED");
      expect(connect.error?.details?.kind).toBe("off");
      expect(connect.error?.message).toMatch(/^The screen is turned off on Access/);
      const shot = await call(caller, "screenshot", { session: opened.sessionId });
      expect(shot.status).toBe("refused");
      expect(made).toEqual([]);
      expect(reached("openDisplay")).toEqual([]);
      expect(reached("screenshotFrame")).toEqual([]);
      // A snapshot shows nothing of it: the guard set covers no window.
      const snapshot = await call(caller, "snapshot", { session: opened.sessionId });
      expect(snapshot.status, JSON.stringify(snapshot)).toBe("succeeded");
      expect(reached("displaySnapshot")[0]?.guard?.view).toEqual({});
    } finally {
      done();
      await clean();
    }
  });

  it.each(ROUTES)("the pointer, the keyboard and the clipboard, Off, refuse %s each its input, and nothing is sent", async (_label, who) => {
    await clean();
    const done = await watching();
    try {
      await agent();
      for (const permission of ["screen.view", "input.pointer", "input.keyboard", "input.system", "clipboard.read", "clipboard.write"]) {
        await grant({ permission, scope: ["*"], agent: "*" });
        await grant({ permission, scope: ["*"], agent: "unattributed" });
      }
      const caller = who();
      const opened = await call(caller, "connect", { display: ":99" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const cases: ReadonlyArray<readonly [Capability, Record<string, unknown>]> = [
        ["pointer", { type: "click", at: { x: 100, y: 100 } }],
        ["keyboard", { type: "type", text: "hello" }],
        ["keyboard", { type: "key", keys: "super" }],
        ["clipboard", { type: "key", keys: "ctrl+v" }],
        ["clipboard", { type: "key", keys: "ctrl+c" }],
      ];
      for (const [capability, event] of cases) {
        // With the switch at Ask, the grant runs it: what Off then refuses was allowed.
        reset();
        const before = await call(caller, "input", { session: opened.sessionId, events: [event] });
        expect(before.status, `${capability} ${JSON.stringify(event)} before: ${JSON.stringify(before)}`).toBe("succeeded");
        await turn(capability, "off");
        reset();
        const after = await call(caller, "input", { session: opened.sessionId, events: [event] });
        expect(after.status, `${capability} ${JSON.stringify(event)}: ${JSON.stringify(after)}`).toBe("refused");
        expect(after.error?.details?.kind).toBe("off");
        expect(reached("input")).toEqual([]);
        expect(await pending()).toEqual([]);
        await turn(capability, "ask");
      }
    } finally {
      done();
      await clean();
    }
  });

  it.each(ROUTES)("programs, Off, refuse %s a program, with a grant naming it", async (_label, who) => {
    await clean();
    await agent();
    await grant({ permission: "program.start", scope: ["*"], agent: "*" });
    await grant({ permission: "program.start", scope: ["*"], agent: "unattributed" });
    await turn("programs", "off");
    try {
      reset();
      const answer = await call(who(), "connect", { adapter: "process", app: "/bin/echo" });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.details?.kind).toBe("off");
      expect(answer.error?.message).toMatch(/^Programs is turned off on Access/);
      expect(made).toEqual([]);
    } finally {
      await clean();
    }
  });

  it.each(ROUTES)("apps, Off, refuse %s an application and a browser already running, and acting in one already open", async (_label, who) => {
    await clean();
    await agent();
    await grant({ permission: "app.drive", scope: ["*"], agent: "*" });
    await grant({ permission: "app.drive", scope: ["*"], agent: "unattributed" });
    try {
      const caller = who();
      const opened = await call(caller, "connect", { app: "gedit", adapter: APP_ADAPTER });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      await turn("apps", "off");
      reset();
      const app = await call(caller, "connect", { app: "gedit", adapter: APP_ADAPTER });
      expect(app.status).toBe("refused");
      expect(app.error?.details?.kind).toBe("off");
      const attach = await call(caller, "connect", { attach: "http://127.0.0.1:9333" });
      expect(attach.status).toBe("refused");
      expect(attach.error?.details?.kind).toBe("off");
      const act = await call(caller, "act", { session: opened.sessionId, action: "press", args: { key: "Enter" } });
      expect(act.status, JSON.stringify(act)).toBe("refused");
      expect(made).toEqual([]);
      expect(reached("act")).toEqual([]);
    } finally {
      await clean();
    }
  });

  it("windows, Off, refuse window.manage at the decision point (no operation moves a window in this version)", () => {
    const decision = decide(
      { id: "p_1", kind: "agent", label: "an agent", transport: "stdio" },
      { permission: "window.manage", target: "gedit" },
      { grants: [{ id: "g_1", principal: "p_1", permission: "window.manage", scope: ["gedit"], effect: "allow", lifetime: { kind: "always" }, attendance: "attended", origin: "policy", createdBy: "you", createdAt: "" }], personViewLive: true, switches: { windows: "off" } },
    );
    expect(decision.effect).toBe("deny");
    expect(decision.effect === "deny" ? decision.kind : "").toBe("off");
  });

  it("keeps a person's own use: the switches hold agents and scripts, not the person", async () => {
    await clean();
    await turn("screen", "off");
    try {
      reset();
      const answer = await call(me(), "connect", { display: ":99" });
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
    } finally {
      await clean();
    }
  });
});

describe("known programs (D12)", () => {
  let paired: { id: string; credential: string };
  const pairedAgent = (): Address => agent({ credential: paired.credential, client: { name: "Claude Code" } });

  it("pairs an agent for the cases below", async () => {
    const made_ = await accessBroker(me() as never, "POST", "/access/agents", { name: "Claude Code" });
    expect(made_.status).toBe(200);
    const body = made_.body as { agent: { id: string }; credential: string };
    paired = { id: body.agent.id, credential: body.credential };
  });

  it("a paired agent set to Allow runs on what is Allowed without a request, and every batch is audited", async () => {
    await clean();
    for (const capability of ["screen", "pointer", "keyboard"] as const) await turn(capability, "allowed");
    const set = await known({ agent: paired.id, effect: "allow" });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const done = await watching();
    try {
      const caller = pairedAgent();
      reset();
      const opened = await call(caller, "connect", { display: ":99" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const ran = await call(caller, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "hello" }] });
      expect(ran.status, JSON.stringify(ran)).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
      expect(reached("input")[0]?.guard?.pointer.all).toBe(true);
      expect(await pending()).toEqual([]);
      // Every decision names the known program as its source, and the batch is one entry that holds its own (W3B-38).
      type Decided = { source?: string; permission?: string; known?: string };
      const log = (await accessBroker(me() as never, "GET", "/access/log")).body as { entries: Array<{ kind: string; decision?: Decided; decisions?: Decided[]; operation?: { name?: string; session?: string } }> };
      const id = (set.body["known"] as { id: string }).id;
      const batches = log.entries.filter((one) => one.kind === "input" && one.operation?.session === opened.sessionId);
      expect(batches).toHaveLength(1);
      const decisions = [...log.entries.filter((one) => one.kind === "decision" && one.decision?.known === id).map((one) => one.decision!), ...(batches[0]!.decisions ?? []).filter((one) => one.known === id)];
      expect(decisions.map((one) => one.permission)).toEqual(expect.arrayContaining(["screen.view", "input.pointer", "input.keyboard"]));
      expect(decisions.every((one) => one.source?.startsWith("g_known_"))).toBe(true);
      // What is not Allowed is still asked: the clipboard is at Ask.
      reset();
      const paste = await call(caller, "input", { session: opened.sessionId, events: [{ type: "key", keys: "ctrl+v" }] });
      expect(paste.status).toBe("refused");
      expect(paste.error?.details?.accessRequest?.id).toMatch(/^ar_/);
      expect(reached("input")).toEqual([]);
    } finally {
      done();
    }
    // With nobody watching, Allowed is attended as any grant is (D6): refused, and nothing asked.
    reset();
    const unwatched = await call(pairedAgent(), "connect", { display: ":99" });
    expect(unwatched.status).toBe("refused");
    expect(unwatched.error?.details?.kind).toBe("unattended");
    expect(made).toEqual([]);
    await clean();
  });

  it("an Allow entry on a capability at Ask is still asked, and an unlisted program is asked", async () => {
    await clean();
    await turn("screen", "allowed");
    await known({ agent: paired.id, effect: "allow" });
    const done = await watching();
    try {
      // The pointer is at Ask: the paired agent asks for its click.
      const caller = pairedAgent();
      const opened = await call(caller, "connect", { display: ":99" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const click = await call(caller, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] });
      expect(click.status).toBe("refused");
      expect(click.error?.details?.accessRequest?.id).toMatch(/^ar_/);
      expect(reached("input")).toEqual([]);
      // Another agent, which nobody listed, is asked for the screen even though it is Allowed.
      reset();
      const other = await call({ ...agent(), hello: { kind: "agent", transport: "stdio", client: { name: "another agent" }, pid: 130 } }, "connect", { display: ":99" });
      expect(other.status).toBe("refused");
      expect(other.error?.details?.accessRequest?.id).toMatch(/^ar_/);
      expect(made).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });

  it("Allowed never reaches the sensitive set, Yam's own windows, or anything during a stop", async () => {
    await clean();
    for (const capability of ["screen", "pointer", "keyboard", "apps"] as const) await turn(capability, "allowed");
    await known({ agent: paired.id, effect: "allow" });
    // The app's own connection teaches the broker Yam's executable (§3.3).
    await call({ url: broker.url, token, instance: `app-${(n += 1)}`, hello: { kind: "person", channel: "app", transport: "service", pid: 601 } }, "sessions", {});
    const done = await watching();
    try {
      const caller = pairedAgent();
      const opened = await call(caller, "connect", { display: ":99" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      // A password manager is in the ask set: asked, never run. Yam 0.2.13: this was a terminal, which Allowed reaches now (twin below).
      right = KEEPASSXC;
      reset();
      const asked = await call(caller, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 900, y: 100 } }] });
      expect(asked.status).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(reached("resolveInput")).toHaveLength(1);
      right = TERMINAL;
      // And by name through its accessibility interface: asked, the application not opened.
      reset();
      const app = await call(caller, "connect", { app: "1Password", adapter: APP_ADAPTER });
      expect(app.status).toBe("refused");
      expect(made).toEqual([]);
      // Yam, by identity: a copy of its executable elsewhere is refused outright, and nothing is asked.
      right = { pid: 900, start: "t900", executable: "/tmp/elsewhere/renamed", name: "renamed", fingerprint: executableFingerprint(appExecutable)!, ancestors: ["900@t900", "1@t1"] };
      reset();
      const yam = await call(caller, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 900, y: 100 } }] });
      expect(yam.status).toBe("refused");
      expect(yam.error?.details?.kind).toBe("excluded");
      expect(yam.error?.details?.accessRequest).toBeUndefined();
      expect(reached("input")).toEqual([]);
      right = TERMINAL;
      // During a stop of everyone, nothing.
      await accessBroker(me() as never, "POST", "/access/stop", {});
      reset();
      const stopped = await call(caller, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] });
      expect(stopped.status).toBe("refused");
      expect(stopped.error?.code).toBe("ACCESS_STOPPED");
      expect(reached("input")).toEqual([]);
    } finally {
      right = TERMINAL;
      await accessBroker(me() as never, "POST", "/access/resume", { at: readStop(state).at });
      done();
      await clean();
    }
  });

  // Yam 0.2.13 (spec §3.1, §7: "D12 known programs set to Allow … never covers the ask set; covers the rest"): Allowed reaches a terminal now, on the display and through its accessibility interface.
  it("Allowed reaches a terminal now, on the display and by name (0.2.13)", async () => {
    await clean();
    for (const capability of ["screen", "pointer", "keyboard", "apps"] as const) await turn(capability, "allowed");
    await known({ agent: paired.id, effect: "allow" });
    const done = await watching();
    try {
      const caller = pairedAgent();
      const opened = await call(caller, "connect", { display: ":99" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      right = TERMINAL;
      reset();
      const terminal = await call(caller, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 900, y: 100 } }] });
      expect(terminal.status, JSON.stringify(terminal)).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
      reset();
      const app = await call(caller, "connect", { app: "Terminal", adapter: APP_ADAPTER });
      expect(app.status, JSON.stringify(app)).toBe("succeeded");
      // An application session on a terminal turns the watch's answers that allow off (W3B-56, kept in 0.2.13): closed, so the next case's person can answer.
      expect((await call(caller, "close", { session: app.sessionId })).status).toBe("succeeded");
    } finally {
      right = TERMINAL;
      done();
      await clean();
    }
  });

  it("an agent known only by its name cannot be set to Allow; Ask and Deny it can", async () => {
    await clean();
    // Connected, not paired: all Yam knows of it is the name it gives itself.
    const unpaired = agent({ client: { name: "Claude Code" } });
    await call(unpaired, "sessions", {});
    const agents = (await accessBroker(me() as never, "GET", "/access/agents")).body as { agents: Array<{ id: string; label: string; paired: boolean; transport: string }> };
    const connection = agents.agents.find((one) => !one.paired && one.transport === "stdio" && one.label.startsWith("Claude Code"))!;
    for (const body of [{ agent: connection.id, effect: "allow" }, { name: "Claude Code", effect: "allow" }]) {
      const refused = await known(body);
      expect(refused.status, JSON.stringify(refused.body)).toBe(400);
      expect((refused.body as { error: { message: string } }).error.message).toBe(NAME_NOT_ALLOWED);
    }
    expect(readPolicy(state).known).toEqual([]);
    // Deny by name refuses it, whatever a grant says.
    await grant({ permission: "screen.view", scope: ["*"], agent: "*" });
    const denied = await known({ agent: connection.id, effect: "deny" });
    expect(denied.status, JSON.stringify(denied.body)).toBe(200);
    expect((denied.body["known"] as { identity: { kind: string } }).identity.kind).toBe("name");
    const done = await watching();
    try {
      reset();
      const answer = await call(agent({ client: { name: "Claude Code" } }), "connect", { display: ":99" });
      expect(answer.status).toBe("refused");
      expect(answer.error?.message).toMatch(/set this agent to Deny/);
      expect(made).toEqual([]);
      // A hand-edited policy that says Allow for a name allows nothing more than Ask.
      const policyPath = join(state, "access", "policy.json");
      await clean();
      await turn("screen", "allowed");
      const hand = JSON.parse(readFileSync(policyPath, "utf8")) as Record<string, unknown>;
      writeFileSync(policyPath, JSON.stringify({ ...hand, known: [{ id: "k_hand", identity: { kind: "name", name: "Claude Code" }, label: "Claude Code", effect: "allow", setBy: "a hand", setAt: "" }] }), { mode: 0o600 });
      reset();
      const byName = await call(agent({ client: { name: "Claude Code" } }), "connect", { display: ":99" });
      expect(byName.status).toBe("refused");
      expect(byName.error?.details?.accessRequest?.id).toMatch(/^ar_/);
      expect(made).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });

  it("a program by its path is Allowed only while it is the program the person named: its signature on macOS", async () => {
    await clean();
    await turn("screen", "allowed");
    const set = await known({ program: HOST, effect: "allow" });
    // The test's host does not exist on this computer, so the route refuses it as missing; the rule is held at the decision point.
    expect([200, 404]).toContain(set.status);
    const { knownFor } = await import("../src/known-programs.js");
    const entry = { id: "k_x", identity: { kind: "executable" as const, path: HOST, signer: "team:TEST/an-agent-host" }, label: "an-agent-host", effect: "allow" as const, setBy: "you", setAt: "" };
    const same = await knownFor([entry], { host: HOST }, async () => "team:TEST/an-agent-host");
    const other = await knownFor([entry], { host: HOST }, async () => "team:SOMEONE/else");
    expect(same?.effect).toBe("allow");
    expect(other?.effect).toBe(process.platform === "darwin" ? "ask" : "allow");
    await clean();
  });

  it("a program that runs any code it is handed — an interpreter, a shell — cannot be set to Allow, and says why; Ask and Deny it can", async () => {
    await clean();
    const node = join(interpreters, "node");
    // The route, as the command line, the app and the cockpit reach it: Allow refused, with why and what to do instead.
    // And the ones a first list missed (W3B-41's re-check, check-broker): a JVM runs any jar, PyPy and GNOME's gjs any script, and Fedora's node is node-22 behind a link.
    // And the package runners an MCP server is started by, which a configuration's chain keeps — `uvx mcp-server-…` is python under uvx, so allowing uvx allowed every such server — Python's free-threaded and windowed builds and env (the wave 3b verification's second re-check of W3B-41, check2-broker).
    const runners = ["uvx", "uv", "pipx", "bunx", "pnpx", "tsx", "python3.13t", "pythonw", "env"].map((one) => join(interpreters, one));
    // And the dynamic loader run as a program, which runs whatever program it is handed (classify.ts says so of an application; the wave 4 verification's re-check of W3B-41, rx11-pol).
    runners.push(join(interpreters, "ld-linux-x86-64.so.2"), join(interpreters, "ld-musl-aarch64.so.1"));
    // And glibc's own file for it before 2.34, named for its version, which the link above names and a real path gives (the wave 4 verification's revert round of W4-31).
    runners.push(join(interpreters, "ld-2.31.so"), join(interpreters, "ld-2.28.so"));
    for (const program of [node, join(interpreters, "bash"), join(interpreters, "python3.12"), join(interpreters, "java"), join(interpreters, "pypy3"), join(interpreters, "gjs"), join(interpreters, "node-22"), ...runners]) {
      const refused = await known({ program, effect: "allow" });
      expect(refused.status, `${program}: ${JSON.stringify(refused.body)}`).toBe(400);
      expect((refused.body as { error: { message: string } }).error.message).toBe(RUNS_CODE_NOT_ALLOWED);
    }
    // A name an agent gives itself is a name, an interpreter's too: never Allow.
    const byName = await known({ name: "node", effect: "allow" });
    expect(byName.status, JSON.stringify(byName.body)).toBe(400);
    expect((byName.body as { error: { message: string } }).error.message).toBe(NAME_NOT_ALLOWED);
    expect(readPolicy(state).known).toEqual([]);
    // Ask and Deny only lower access: taken.
    for (const [program, effect] of [[node, "ask"], [join(interpreters, "bash"), "deny"]] as const) {
      const set = await known({ program, effect });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect((set.body["known"] as { effect: string }).effect).toBe(effect);
    }
    await clean();
  });

  it("an Allow a policy holds for an interpreter allows nothing: its agents are asked, and Access says it is read as Ask", async () => {
    await clean();
    for (const capability of ["screen", "pointer", "keyboard"] as const) await turn(capability, "allowed");
    const node = join(interpreters, "node");
    // A policy written before Yam refused it: node set to Allow, with the signature macOS would have recorded.
    const policyPath = join(state, "access", "policy.json");
    const hand = JSON.parse(readFileSync(policyPath, "utf8")) as Record<string, unknown>;
    const entry = { id: "k_node", identity: { kind: "executable", path: node, signer: "team:HX7739G8FX/node" }, label: "node", effect: "allow", setBy: "You (terminal)", setAt: "" };
    writeFileSync(policyPath, JSON.stringify({ ...hand, known: [entry] }), { mode: 0o600 });
    // The screen is the person's to give every agent here, so the session opens either way; the click is what Allow would lift.
    await grant({ permission: "screen.view", scope: ["*"], agent: "*" });
    const done = await watching();
    try {
      // An agent nobody paired, hosted by that node: its click is asked about, and nothing reaches the screen.
      const nodeHosted = { ...agent(), hello: { kind: "agent", transport: "stdio", client: { name: "some other node program" }, pid: 150 } };
      const opened = await call(nodeHosted, "connect", { display: ":99" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const click = await call(nodeHosted, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] });
      expect(click.status, JSON.stringify(click)).toBe("refused");
      expect(click.error?.details?.accessRequest?.id).toMatch(/^ar_/);
      expect(reached("input")).toEqual([]);
    } finally {
      done();
    }
    // And Access says so: the entry is read as Ask, beside what the policy says and why.
    const controls = (await accessBroker(me() as never, "GET", "/access/controls")).body as { known: Array<Record<string, unknown>> };
    expect(controls.known).toEqual([expect.objectContaining({ id: "k_node", effect: "ask", written: "allow", notAllowed: RUNS_CODE_NOT_ALLOWED })]);
    await clean();
  });

  it("a known program set to Deny is refused every capability, even with a grant", async () => {
    await clean();
    await grant({ permission: "screen.view", scope: ["*"], agent: "*" });
    await grant({ permission: "program.start", scope: ["*"], agent: "*" });
    await known({ agent: paired.id, effect: "deny" });
    const done = await watching();
    try {
      reset();
      for (const args of [{ display: ":99" }, { adapter: "process", app: "/bin/echo" }]) {
        const answer = await call(pairedAgent(), "connect", args);
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.message).toMatch(/set this agent to Deny/);
      }
      expect(made).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });
});

/*
 * W5-1326: `yam access grant … --agent vga`, a paired agent's name, answered
 * "Granted g_…" and listed it under vga, but the grant's principal was the
 * string "vga", which no agent is: it applied to nobody. A paired agent's
 * name is its id now; a name no agent has is refused, and nothing is granted.
 */
describe("a grant names its agent by id, or by a paired agent's name (W5-1326)", () => {
  it("a paired agent's name grants to that agent, and a name nobody has is refused", async () => {
    const { pairAgent } = await import("../src/policy.js");
    const paired = pairAgent(state, { name: "vga-1326", by: "test" }).agent;
    const asked = await accessBroker(me() as never, "POST", "/access/grants", { permission: "screen.view", scope: ["*"], agent: "VGA-1326", until: "1h" });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const made = (asked.body as { grant: { id: string; principal: string } }).grant;
    expect(made.principal).toBe(paired.id);
    await accessBroker(me() as never, "DELETE", `/access/grants/${made.id}`);
    const nobody = await accessBroker(me() as never, "POST", "/access/grants", { permission: "screen.view", scope: ["*"], agent: "nobody-1326", until: "1h" });
    expect(nobody.status, JSON.stringify(nobody.body)).toBe(400);
    expect(JSON.stringify(nobody.body)).toContain("Nothing was granted");
    expect(readPolicy(state).grants.some((one) => one.principal === "nobody-1326")).toBe(false);
  });
});
