/**
 * An agent's screenshot of an application's session (W4-146; CC-09,
 * design.md:180, §8 step 1, §11.4, §17 T3; W2U-70's application half).
 *
 * An agent granted only `app.drive` on one application opened a session on it
 * through its accessibility interface (`ax` on macOS, `uia` on Windows) and
 * took a screenshot: it asked for nothing, and it was the whole screen,
 * unmasked — every other application, the sensitive set, Yam's own Access
 * screen — through a stop, the Screen switch Off, Apps Off and Deny.
 *
 * Now it is looking at the screen, as a display screenshot is: it needs
 * `screen.view` on that application, asked for once; the switches, Deny, a
 * stop of everyone and the operating system's holder refuse it with the
 * sentences a display screenshot gets; and the image shows that application
 * alone — taken through a display opened only to look, masked by a guard set
 * whose `view` is the application's own processes; on Windows too, through
 * the Windows driver's masked capture (CA-D03). A page's is as it was.
 *
 * And whoever else takes one (W4-147; D4 narrowed, the owner's "Mask it for
 * everyone (Recommended)", 2026-10-30): a person's, on the app or in a
 * terminal, and an unattributed client's show that application alone too,
 * through the same display opened only to look, and ask nobody anything.
 *
 * The surfaces are fakes that record what reached them; nothing is captured.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import type * as Discovery from "../src/discovery.js";
import type { AgentSurface, DisplayGuardSet } from "@svatah/yam-surface";
import { CAPABILITIES, type Capability } from "@svatah/yam-contract";
import { readStop,
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  openAccessEvents,
  readPolicy,
  startBroker,
  STOPPED_MESSAGE,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

/*
 * The adapters here are fakes, so whether this host could run the real ones
 * does not matter: `ax` is macOS's and `uia` Windows', and the broker refuses
 * an adapter of another platform before anything else (discovery.ts). The
 * readiness check alone is told they are here; the rest is the broker's own.
 */
vi.mock("../src/discovery.js", async (importOriginal) => {
  const real = await importOriginal<typeof Discovery>();
  return {
    ...real,
    checkAdapterReadiness: (adapter: string, registered: string[]) => {
      const { reason: _reason, ...readiness } = real.checkAdapterReadiness(adapter, registered);
      return { ...readiness, available: registered.includes(adapter) };
    },
  };
});

/** The application's own process, as its session reports it (`targetProcesses`). */
const TEXTEDIT_PID = 4242;

type Called = { method: string; guard?: DisplayGuardSet; open?: Record<string, unknown> };
const made: string[] = [];
const called: Called[] = [];
const note = (method: string, extra: Partial<Called> = {}): void => void called.push({ method, ...extra });
const reached = (method: string): Called[] => called.filter((one) => one.method === method);
const reset = (): void => {
  made.length = 0;
  called.length = 0;
};

/** The program the operating system holds to its permissions, as the display's helper says: Yam, unless a test says (design §13.3). */
let holder: { program: string; isYam: boolean } | undefined = { program: "Yam", isYam: true };
/** Why the display cannot be opened to look, when a test says so: the helper gone, or no Screen Recording. */
let cannotOpen: string | undefined;

/** An application's session: its whole-screen `screenshot` is what an agent must never get (adapter-ax `screencapture -x`). */
function applicationSurface(adapter: string): AgentSurface {
  return {
    kind: "desktop",
    capabilities: () => ({ screenshot: true }),
    open: async () => note(`${adapter}.open`),
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    // `act screenshot` is the adapter's own whole-screen `screenshot`, as adapter-ax (surface.ts:1053) and adapter-uia have it.
    act: async (action: string) => note(action === "screenshot" ? `${adapter}.screenshot` : `${adapter}.act`),
    screenshot: async () => note(`${adapter}.screenshot`),
    // What an action's evidence reads before it runs (T17).
    read: async () => "",
    describe: async () => ({ role: "window", name: "Untitled" }),
    targetProcesses: async () => [TEXTEDIT_PID],
  } as unknown as AgentSurface;
}

/** The display, opened only to look: the masked capture of the display path (adapter-display `screenshotFrame`). */
function displaySurface(): AgentSurface {
  let open = false;
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => note("display.open"),
    openDisplay: async (options: Record<string, unknown>) => {
      note("openDisplay", { open: { id: options["id"], lookOnly: options["lookOnly"] } });
      if (cannotOpen !== undefined) throw new Error(cannotOpen);
      open = true;
    },
    displayName: () => "primary",
    osHolder: () => (open ? holder : undefined),
    close: async () => note("display.close"),
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    screenshot: async () => note("display.screenshot"),
    screenshotFrame: async (_path: string, _request: unknown, options: { guard?: DisplayGuardSet }) => {
      note("screenshotFrame", options.guard === undefined ? {} : { guard: options.guard });
      return { id: "f_1", display: "primary", origin: { x: 0, y: 0 }, scale: 1, width: 1280, height: 800, takenAt: new Date().toISOString(), masked: [] };
    },
  } as unknown as AgentSurface;
}

/** A page: its screenshot is its own viewport (CC-12), and stays so. */
function pageSurface(): AgentSurface {
  return {
    kind: "web",
    capabilities: () => ({ screenshot: true }),
    open: async () => note("page.open"),
    act: async () => note("page.act"),
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    screenshot: async () => note("page.screenshot"),
    screenshotFrame: async (_path: string, _request: unknown, options: { guard?: DisplayGuardSet }) => {
      note("page.screenshotFrame", options.guard === undefined ? {} : { guard: options.guard });
      return { id: "f_page", display: "page", origin: { x: 0, y: 0 }, scale: 1, width: 800, height: 600, takenAt: new Date().toISOString(), masked: [] };
    },
  } as unknown as AgentSurface;
}

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return { pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra };
}
/** The person's terminal (30), a script with no terminal (40), and an agent's server (100) under a host of its own (90). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(40, 1, { session: 40, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 90, { session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
let root: string;
const clock = Date.parse("2026-10-30T10:00:00Z");

let stateBefore: string | undefined;
beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-app-screenshot-"));
  // The app, as a build in a folder of the test's own: how the app's channel is proven (principals.test.ts).
  root = mkdtempSync(join(tmpdir(), "yam-app-screenshot-app-"));
  const bundle = join(root, "Yam Test.app");
  mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
  const appExecutable = join(bundle, "Contents", "MacOS", "Yam Test");
  writeFileSync(appExecutable, "the app's own executable");
  writeFileSync(join(bundle, "Contents", "Resources", "app.asar"), "");
  byPid.set(600, proc(600, 1, { executable: appExecutable, session: 600, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  byPid.set(601, proc(601, 600, { executable: appExecutable, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  // Nothing here may fall back to the person's own state.
  stateBefore = process.env["YAM_BROKER_STATE_DIR"];
  process.env["YAM_BROKER_STATE_DIR"] = state;
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    now: () => clock,
    askWaitMs: 1_000,
    // TextEdit is a Mac's: the names a grant matches are macOS's.
    platform: "darwin",
    registeredAdapters: ["ax", "uia", "display", "playwright"],
    factory: createAdapterFactory(
      async (name: string) => {
        made.push(name);
        if (name === "display") return displaySurface();
        if (name === "playwright") return pageSurface();
        return applicationSurface(name);
      },
      () => ["ax", "uia", "display", "playwright"],
    ),
  });
});
afterAll(async () => {
  await broker.close();
  if (stateBefore === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = stateBefore;
  rmSync(state, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
});

let n = 0;
type Address = { url: string; token: string; instance: string; hello: Record<string, unknown> };
const agent = (extra: Record<string, unknown> = {}): Address => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent", transport: "stdio", client: { name: "an agent" }, pid: 100, ...extra } });
let person: Address | undefined;
const me = (): Address => (person ??= { url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });

type Answer = {
  status: string;
  sessionId?: string;
  result?: Record<string, unknown>;
  error?: { code: string; message: string; next?: { kind: string; sentence?: string }; details?: { kind?: string; permissions?: string[]; accessRequest?: { id: string } } };
};
const call = async (who: Address, operation: string, args: Record<string, unknown>): Promise<Answer> => (await callBroker(who as never, operation as never, args)) as Answer;
const grant = async (body: Record<string, unknown>): Promise<void> => {
  const answer = await accessBroker(me() as never, "POST", "/access/grants", { until: "1h", ...body });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const turn = async (capability: Capability, to: "off" | "ask" | "allowed"): Promise<void> => {
  const answer = await accessBroker(me() as never, "POST", "/access/controls/switches", { capability, state: to });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const clean = async (): Promise<void> => {
  const listed = (await accessBroker(me() as never, "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string }> };
  for (const one of listed.grants.filter((g) => g.origin === "policy")) await accessBroker(me() as never, "DELETE", `/access/grants/${one.id}`);
  for (const capability of CAPABILITIES) await turn(capability, "ask");
  for (const one of readPolicy(state).known) await accessBroker(me() as never, "DELETE", `/access/controls/known/${one.id}`);
  for (const one of await pending()) await accessBroker(me() as never, "POST", `/access/requests/${one.id}/deny`, {});
  holder = { program: "Yam", isYam: true };
  cannotOpen = undefined;
};
const pending = async (): Promise<Array<{ id: string; preview: string[]; permission?: string; target?: string }>> =>
  ((await accessBroker(me() as never, "GET", "/access/requests")).body as { requests: Array<{ id: string; preview: string[] }> }).requests;
/** A person view, live while the test needs one: attended grants count only then (D6), and a request is asked of it. */
const watching = async (): Promise<() => void> => {
  const stop = new AbortController();
  const response = await openAccessEvents(me() as never, stop.signal, "watch");
  expect(response.status).toBe(200);
  holdView(response);
  return () => stop.abort();
};

/** An agent with `app.drive` on TextEdit, and a session on it through its accessibility interface. */
async function onTextEdit(who: Address = agent()): Promise<{ who: Address; session: string }> {
  await grant({ permission: "app.drive", scope: ["TextEdit"], agent: "*" });
  const opened = await call(who, "connect", { app: "TextEdit", adapter: "ax" });
  expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
  return { who, session: opened.sessionId! };
}

/** Nothing reached a capture: not the application's whole screen, not the display's. */
const nothingCaptured = (): void => {
  expect(reached("ax.screenshot")).toEqual([]);
  expect(reached("uia.screenshot")).toEqual([]);
  expect(reached("screenshotFrame")).toEqual([]);
};

describe("an agent's screenshot of an application's session (W4-146)", () => {
  it("asks for screen.view on the application, and takes nothing without it", async () => {
    await clean();
    const done = await watching();
    try {
      const { who, session } = await onTextEdit();
      reset();
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.code).toBe("PERMISSION_REQUIRED");
      // Asked once, of the person: screen.view, on TextEdit.
      expect(shot.error?.details?.accessRequest?.id).toMatch(/^ar_/);
      const asked = await pending();
      expect(asked).toHaveLength(1);
      expect(JSON.stringify(asked[0])).toMatch(/screen\.view/);
      expect(JSON.stringify(asked[0])).toMatch(/TextEdit/);
      nothingCaptured();
      expect(made).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });

  it("with nobody at Yam, is refused and asks nothing", async () => {
    await clean();
    const { who, session } = await onTextEdit();
    reset();
    const shot = await call(who, "screenshot", { session });
    expect(shot.status, JSON.stringify(shot)).toBe("refused");
    expect(shot.error?.code).toBe("PERMISSION_REQUIRED");
    nothingCaptured();
    await clean();
  });

  it("with screen.view on it, shows that application alone: the display is opened only to look, masked to the application's own process", async () => {
    await clean();
    const done = await watching();
    try {
      const { who, session } = await onTextEdit();
      await grant({ permission: "screen.view", scope: ["TextEdit"], agent: "*" });
      reset();
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      // Never the application adapter's whole screen.
      expect(reached("ax.screenshot")).toEqual([]);
      expect(made).toEqual(["display"]);
      expect(reached("openDisplay").map((one) => one.open)).toEqual([{ id: "primary", lookOnly: true }]);
      const frames = reached("screenshotFrame");
      expect(frames).toHaveLength(1);
      // What the mask reveals: TextEdit's own process, and nothing a wildcard or a name could widen.
      expect(frames[0]!.guard!.view).toEqual({ pids: [TEXTEDIT_PID] });
      // Yam's own and the sensitive set travel with it, as for a display screenshot.
      expect(frames[0]!.guard!.excluded.trees?.some((one) => one.pid === process.pid)).toBe(true);
      expect(frames[0]!.guard!.sensitive?.names).toEqual(expect.arrayContaining(["system settings", "1password"]));
      // Yam 0.2.13 ("Narrow: settings + passwords"): the sensitive set the guard carries is the ask set; `*` covers Terminal now.
      expect(frames[0]!.guard!.sensitive?.names).not.toContain("terminal");
      expect(reached("display.close")).toHaveLength(1);
      expect(shot.result?.["frame"]).toMatchObject({ id: "f_1" });
    } finally {
      done();
      await clean();
    }
  });

  it("shows that application alone even under a grant of the whole screen", async () => {
    await clean();
    const done = await watching();
    try {
      const { who, session } = await onTextEdit();
      await grant({ permission: "screen.view", scope: ["*"], agent: "*" });
      reset();
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      expect(reached("screenshotFrame")[0]!.guard!.view).toEqual({ pids: [TEXTEDIT_PID] });
      expect(reached("ax.screenshot")).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });

  it("is refused during a stop of everyone, with a display screenshot's sentence", async () => {
    await clean();
    const done = await watching();
    try {
      const { who, session } = await onTextEdit();
      await grant({ permission: "screen.view", scope: ["TextEdit"], agent: "*" });
      await accessBroker(me() as never, "POST", "/access/stop", {});
      reset();
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.code).toBe("ACCESS_STOPPED");
      expect(shot.error?.message).toBe(STOPPED_MESSAGE);
      nothingCaptured();
      expect(made).toEqual([]);
    } finally {
      await accessBroker(me() as never, "POST", "/access/resume", { at: readStop(state).at });
      done();
      await clean();
    }
  });

  it("is refused with the Screen switch Off, whatever was granted", async () => {
    await clean();
    const done = await watching();
    try {
      const { who, session } = await onTextEdit();
      await grant({ permission: "screen.view", scope: ["*"], agent: "*" });
      await turn("screen", "off");
      reset();
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.code).toBe("PERMISSION_REQUIRED");
      expect(shot.error?.details?.kind).toBe("off");
      expect(shot.error?.message).toMatch(/^The screen is turned off on Access/);
      nothingCaptured();
      expect(made).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });

  it("is refused with Apps Off, as acting in the session is", async () => {
    await clean();
    const done = await watching();
    try {
      const { who, session } = await onTextEdit();
      await grant({ permission: "screen.view", scope: ["TextEdit"], agent: "*" });
      await turn("apps", "off");
      reset();
      const act = await call(who, "act", { session, action: "press", args: { key: "Enter" } });
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.details?.kind).toBe("off");
      expect(shot.error?.message).toBe(act.error?.message);
      nothingCaptured();
      expect(made).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });

  it("is refused once a person sets the agent to Deny", async () => {
    await clean();
    const paired = (await accessBroker(me() as never, "POST", "/access/agents", { name: "Claude Code" })).body as { agent: { id: string }; credential: string };
    const done = await watching();
    try {
      const { who, session } = await onTextEdit(agent({ credential: paired.credential, client: { name: "Claude Code" } }));
      await grant({ permission: "screen.view", scope: ["TextEdit"], agent: "*" });
      const set = await accessBroker(me() as never, "POST", "/access/controls/known", { agent: paired.agent.id, effect: "deny" });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      reset();
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.message).toBe("A person set this agent to Deny on Access, so it may not use this computer. Nothing was done.");
      nothingCaptured();
      expect(made).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });

  it("is refused while macOS holds another program to the screen's permissions, with the display's sentence", async () => {
    await clean();
    const done = await watching();
    try {
      const { who, session } = await onTextEdit();
      await grant({ permission: "screen.view", scope: ["TextEdit"], agent: "*" });
      holder = { program: "Terminal", isYam: false };
      reset();
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.details?.kind).toBe("os");
      expect(shot.error?.next?.sentence).toMatch(/^macOS holds Terminal to the permissions for the screen, not Yam/);
      nothingCaptured();
      expect(reached("display.close")).toHaveLength(1);
    } finally {
      done();
      await clean();
    }
  });

  it("is refused, never the whole screen, when the screen's windows cannot be listed", async () => {
    await clean();
    const done = await watching();
    try {
      const { who, session } = await onTextEdit();
      await grant({ permission: "screen.view", scope: ["TextEdit"], agent: "*" });
      cannotOpen = "The screen helper could not start.";
      reset();
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.message).toMatch(/TextEdit/);
      expect(shot.error?.message).toMatch(/Nothing was captured\.$/);
      nothingCaptured();
    } finally {
      done();
      await clean();
    }
  });

  it("on Windows too, asks for screen.view on the application, and with it shows that application alone (CA-D03)", async () => {
    await clean();
    const done = await watching();
    try {
      await grant({ permission: "app.drive", scope: ["Notepad"], agent: "*" });
      const who = agent();
      const opened = await call(who, "connect", { app: "Notepad", adapter: "uia" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const asked = await call(who, "screenshot", { session: opened.sessionId });
      expect(asked.status, JSON.stringify(asked)).toBe("refused");
      expect(asked.error?.code).toBe("PERMISSION_REQUIRED");
      expect(JSON.stringify(await pending())).toMatch(/Notepad/);
      nothingCaptured();
      await clean();
      await grant({ permission: "app.drive", scope: ["Notepad"], agent: "*" });
      await grant({ permission: "screen.view", scope: ["Notepad"], agent: "*" });
      reset();
      const shot = await call(who, "screenshot", { session: opened.sessionId });
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      // Through the Windows driver's masked capture, opened only to look: never UI Automation's whole screen.
      expect(reached("uia.screenshot")).toEqual([]);
      expect(made).toEqual(["display"]);
      expect(reached("openDisplay").map((one) => one.open)).toEqual([{ id: "primary", lookOnly: true }]);
      expect(reached("screenshotFrame")[0]!.guard!.view).toEqual({ pids: [TEXTEDIT_PID] });
      expect(reached("display.close")).toHaveLength(1);
    } finally {
      done();
      await clean();
    }
  });

  /*
   * The same capture as an action (re-check of W4-146): `act` with
   * `screenshot` reached the adapter's own whole-screen capture, unmasked,
   * with `app.drive` alone — and with the Screen switch Off. MCP refuses the
   * action (surface_act), the broker did not, so the CLI and `/op` took it.
   */
  it("refuses `act screenshot` on an application's session, which was the adapter's whole screen", async () => {
    await clean();
    const done = await watching();
    try {
      const { who, session } = await onTextEdit();
      reset();
      const acted = await call(who, "act", { session, action: "screenshot", args: {} });
      expect(acted.status, JSON.stringify(acted)).toBe("refused");
      expect(acted.error?.code).toBe("INVALID_ARGUMENT");
      expect(acted.error?.message).toMatch(/the screenshot operation/);
      expect(acted.error?.message).toMatch(/Nothing was captured\.$/);
      nothingCaptured();
      // Not even with screen.view on it: the action has no mask, so the operation is the way.
      await grant({ permission: "screen.view", scope: ["TextEdit"], agent: "*" });
      reset();
      expect((await call(who, "act", { session, action: "screenshot", args: {} })).status).toBe("refused");
      nothingCaptured();
      // Nor on Windows.
      await grant({ permission: "app.drive", scope: ["Notepad"], agent: "*" });
      const notepad = await call(who, "connect", { app: "Notepad", adapter: "uia" });
      expect(notepad.status, JSON.stringify(notepad)).toBe("succeeded");
      reset();
      expect((await call(who, "act", { session: notepad.sessionId, action: "screenshot", args: {} })).status).toBe("refused");
      nothingCaptured();
      // Its other actions are as they were.
      reset();
      const pressed = await call(who, "act", { session, action: "press", args: { key: "Enter" } });
      expect(pressed.status, JSON.stringify(pressed)).toBe("succeeded");
      expect(reached("ax.act")).toHaveLength(1);
    } finally {
      done();
      await clean();
    }
  });

  it("leaves an agent's screenshot of a page as it was", async () => {
    await clean();
    const done = await watching();
    try {
      await grant({ permission: "web.open", scope: ["https://example.com/*"], agent: "*" });
      const who = agent();
      const page = await call(who, "connect", { url: "https://example.com/" });
      expect(page.status, JSON.stringify(page)).toBe("succeeded");
      reset();
      const viewport = await call(who, "screenshot", { session: page.sessionId });
      expect(viewport.status, JSON.stringify(viewport)).toBe("succeeded");
      expect(reached("page.screenshotFrame")).toHaveLength(1);
      expect(reached("page.screenshotFrame")[0]!.guard).toBeUndefined();
      expect(made).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });
});

/*
 * A person's (off the app channel) and an unattributed client's screenshot of
 * an application's session (W4-147; design §8 step 1, §5.4; D4). After
 * W4-146 an agent's is decided and masked; these were still the adapter's
 * whole screen, through a stop of everyone and the Screen switch Off, while
 * their `act press` in the same session was stopped and their screenshot of
 * a display session was refused. A stop of everyone now refuses them to
 * anyone but the app's person, and the Screen switch refuses a script's, as
 * on the display; a person is held to no switch, there or on the display.
 *
 * And what they show (D4 narrowed; the owner, 2026-10-30: "Mask it for
 * everyone (Recommended)"): that application alone, whoever asks — a person
 * on the app or in a terminal, and a script — through the display opened
 * only to look, as an agent's. A person is asked nothing (`screen.view` is an
 * agent's grant), and neither is a script; `act screenshot`, which has no
 * masked form, is refused to them as to an agent; Windows refuses it to
 * anyone until its display driver can mask (CA-D03).
 */
describe("a person's and an unattributed client's screenshot of an application's session (W4-147)", () => {
  const script = (): Address => ({ url: broker.url, token, instance: `script-${(n += 1)}`, hello: { kind: "unattributed", transport: "cli", pid: 40 } });
  /** The person on the app: the service (601) under the app's own build (600). */
  const onTheApp = (): Address => ({ url: broker.url, token, instance: `app-${(n += 1)}`, hello: { kind: "person", channel: "app", transport: "service", pid: 601 } });
  /** Everyone but an agent, whose own is W4-146's above. */
  const anyone = (): ReadonlyArray<readonly [Address, string]> => [
    [script(), "unattributed"],
    [me(), "person (terminal)"],
    [onTheApp(), "person (app)"],
  ];

  it("is refused during a stop of everyone, as a display screenshot is, and `act screenshot` with it", async () => {
    for (const [who, label] of [[script(), "unattributed"], [me(), "person (terminal)"]] as const) {
      await clean();
      const done = await watching();
      try {
        const opened = await call(who, "connect", { app: "TextEdit", adapter: "ax" });
        expect(opened.status, `${label}: ${JSON.stringify(opened)}`).toBe("succeeded");
        const session = opened.sessionId!;
        expect((await accessBroker(me() as never, "POST", "/access/stop", {})).status).toBe(200);
        reset();
        const shot = await call(who, "screenshot", { session });
        expect(shot.status, `${label}: ${JSON.stringify(shot)}`).toBe("refused");
        expect(shot.error?.code, label).toBe("ACCESS_STOPPED");
        expect(shot.error?.message, label).toBe(STOPPED_MESSAGE);
        expect(shot.error?.next?.kind, label).toBe("do-not-retry");
        const acted = await call(who, "act", { session, action: "screenshot", args: {} });
        expect(acted.status, `${label}: ${JSON.stringify(acted)}`).toBe("refused");
        expect(acted.error?.code, label).toBe("ACCESS_STOPPED");
        nothingCaptured();
        // The display path, for the same caller under the same stop: the same refusal.
        const display = await call(who, "connect", { display: "primary" });
        expect(display.status, `${label}: ${JSON.stringify(display)}`).toBe("refused");
        expect(display.error?.code, label).toBe("ACCESS_STOPPED");
        expect(display.error?.message, label).toBe(shot.error?.message);
        // Once a person resumes: that application alone, never the adapter's whole screen (D4 narrowed).
        expect((await accessBroker(me() as never, "POST", "/access/resume", { at: readStop(state).at })).status).toBe(200);
        reset();
        const again = await call(who, "screenshot", { session });
        expect(again.status, `${label}: ${JSON.stringify(again)}`).toBe("succeeded");
        expect(reached("ax.screenshot"), label).toEqual([]);
        expect(reached("screenshotFrame").map((one) => one.guard?.view), label).toEqual([{ pids: [TEXTEDIT_PID] }]);
        await call(who, "close", { session });
      } finally {
        await accessBroker(me() as never, "POST", "/access/resume", { at: readStop(state).at });
        done();
        await clean();
      }
    }
  });

  it("is refused for a script with the Screen switch Off, as its display screenshot is; a person is held to no switch", async () => {
    await clean();
    const done = await watching();
    try {
      const who = script();
      const opened = await call(who, "connect", { app: "TextEdit", adapter: "ax" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const session = opened.sessionId!;
      const mine = await call(me(), "connect", { app: "TextEdit", adapter: "ax" });
      expect(mine.status, JSON.stringify(mine)).toBe("succeeded");
      await turn("screen", "off");
      reset();
      const shot = await call(who, "screenshot", { session });
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.code).toBe("PERMISSION_REQUIRED");
      expect(shot.error?.details?.kind).toBe("off");
      expect(shot.error?.details?.permissions).toEqual(["screen.view"]);
      expect(shot.error?.message).toMatch(/^The screen is turned off on Access/);
      const acted = await call(who, "act", { session, action: "screenshot", args: {} });
      expect(acted.status, JSON.stringify(acted)).toBe("refused");
      expect(acted.error?.code).toBe("PERMISSION_REQUIRED");
      expect(acted.error?.message).toBe(shot.error?.message);
      nothingCaptured();
      // The display path, for the same script with the switch Off: the same sentence.
      const display = await call(who, "connect", { display: "primary" });
      expect(display.status, JSON.stringify(display)).toBe("refused");
      expect(display.error?.details?.kind).toBe("off");
      expect(display.error?.message).toBe(shot.error?.message);
      // Its other actions there are as they were: the Screen switch is about seeing.
      reset();
      const pressed = await call(who, "act", { session, action: "press", args: { key: "Enter" } });
      expect(pressed.status, JSON.stringify(pressed)).toBe("succeeded");
      // A person is held to no switch (§5.4), as their display screenshot is not; what they get is that application alone.
      reset();
      const own = await call(me(), "screenshot", { session: mine.sessionId });
      expect(own.status, JSON.stringify(own)).toBe("succeeded");
      expect(reached("ax.screenshot")).toEqual([]);
      expect(reached("screenshotFrame").map((one) => one.guard?.view)).toEqual([{ pids: [TEXTEDIT_PID] }]);
      // With the switch back at Ask, the script's is that application alone too (D4 narrowed), and asks nothing.
      await turn("screen", "ask");
      reset();
      const again = await call(who, "screenshot", { session });
      expect(again.status, JSON.stringify(again)).toBe("succeeded");
      expect(reached("ax.screenshot")).toEqual([]);
      expect(reached("screenshotFrame").map((one) => one.guard?.view)).toEqual([{ pids: [TEXTEDIT_PID] }]);
      expect(await pending()).toEqual([]);
      await call(who, "close", { session });
      await call(me(), "close", { session: mine.sessionId });
    } finally {
      done();
      await clean();
    }
  });

  it("an agent's screenshot of a desktop session that names no application is refused, never the whole screen", async () => {
    await clean();
    const done = await watching();
    try {
      const who = agent();
      // Only a fake opens one: the real adapters need an application.
      const opened = await call(who, "connect", { adapter: "ax" });
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const shot = await call(who, "screenshot", { session: opened.sessionId });
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.code).toBe("UNSUPPORTED_OPERATION");
      expect(shot.error?.message).toMatch(/Nothing was captured\.$/);
      nothingCaptured();
      // And through a stop of everyone, the stop's sentence.
      expect((await accessBroker(me() as never, "POST", "/access/stop", {})).status).toBe(200);
      reset();
      const stopped = await call(who, "screenshot", { session: opened.sessionId });
      expect(stopped.error?.code, JSON.stringify(stopped)).toBe("ACCESS_STOPPED");
      nothingCaptured();
    } finally {
      await accessBroker(me() as never, "POST", "/access/resume", { at: readStop(state).at });
      done();
      await clean();
    }
  });

  it("shows that application alone, whoever asks: the display opened only to look, masked to the application's own process, and nobody asked", async () => {
    for (const [who, label] of anyone()) {
      await clean();
      const done = await watching();
      try {
        const opened = await call(who, "connect", { app: "TextEdit", adapter: "ax" });
        expect(opened.status, `${label}: ${JSON.stringify(opened)}`).toBe("succeeded");
        reset();
        const shot = await call(who, "screenshot", { session: opened.sessionId });
        expect(shot.status, `${label}: ${JSON.stringify(shot)}`).toBe("succeeded");
        // Never the application adapter's whole screen.
        expect(reached("ax.screenshot"), label).toEqual([]);
        expect(made, label).toEqual(["display"]);
        expect(reached("openDisplay").map((one) => one.open), label).toEqual([{ id: "primary", lookOnly: true }]);
        const frames = reached("screenshotFrame");
        expect(frames, label).toHaveLength(1);
        // TextEdit's own process: a person's view of everything is not widened into the image.
        expect(frames[0]!.guard!.view, label).toEqual({ pids: [TEXTEDIT_PID] });
        // Yam's own windows stay masked, whoever asks.
        expect(frames[0]!.guard!.excluded.trees?.some((one) => one.pid === process.pid), label).toBe(true);
        expect(reached("display.close"), label).toHaveLength(1);
        expect(shot.result?.["frame"], label).toMatchObject({ id: "f_1" });
        // `screen.view` is an agent's grant: nobody is asked.
        expect(await pending(), label).toEqual([]);
        await call(who, "close", { session: opened.sessionId });
      } finally {
        done();
        await clean();
      }
    }
  });

  it("is refused, never the whole screen, whoever asks, where the screen's windows cannot be listed or macOS holds another program", async () => {
    for (const [who, label] of anyone()) {
      await clean();
      try {
        const opened = await call(who, "connect", { app: "TextEdit", adapter: "ax" });
        expect(opened.status, `${label}: ${JSON.stringify(opened)}`).toBe("succeeded");
        cannotOpen = "The screen helper could not start.";
        reset();
        const shot = await call(who, "screenshot", { session: opened.sessionId });
        expect(shot.status, `${label}: ${JSON.stringify(shot)}`).toBe("refused");
        expect(shot.error?.code, label).toBe("UNSUPPORTED_OPERATION");
        expect(shot.error?.message, label).toMatch(/cannot show TextEdit alone/);
        expect(shot.error?.message, label).toMatch(/Nothing was captured\.$/);
        nothingCaptured();
        cannotOpen = undefined;
        holder = { program: "Terminal", isYam: false };
        reset();
        const held = await call(who, "screenshot", { session: opened.sessionId });
        expect(held.status, `${label}: ${JSON.stringify(held)}`).toBe("refused");
        expect(held.error?.details?.kind, label).toBe("os");
        nothingCaptured();
        await call(who, "close", { session: opened.sessionId });
      } finally {
        await clean();
      }
    }
  });

  it("refuses `act screenshot` to anyone, which has no masked form, and leaves their other actions as they were", async () => {
    for (const [who, label] of anyone()) {
      await clean();
      try {
        const opened = await call(who, "connect", { app: "TextEdit", adapter: "ax" });
        expect(opened.status, `${label}: ${JSON.stringify(opened)}`).toBe("succeeded");
        reset();
        const acted = await call(who, "act", { session: opened.sessionId, action: "screenshot", args: {} });
        expect(acted.status, `${label}: ${JSON.stringify(acted)}`).toBe("refused");
        expect(acted.error?.code, label).toBe("INVALID_ARGUMENT");
        expect(acted.error?.message, label).toMatch(/the screenshot operation/);
        expect(acted.error?.message, label).toMatch(/Nothing was captured\.$/);
        nothingCaptured();
        const pressed = await call(who, "act", { session: opened.sessionId, action: "press", args: { key: "Enter" } });
        expect(pressed.status, `${label}: ${JSON.stringify(pressed)}`).toBe("succeeded");
        expect(reached("ax.act"), label).toHaveLength(1);
        await call(who, "close", { session: opened.sessionId });
      } finally {
        await clean();
      }
    }
  });

  it("shows anyone that application alone on Windows too, through the Windows driver's masked capture, and asks nobody (CA-D03)", async () => {
    for (const [who, label] of anyone()) {
      await clean();
      try {
        const opened = await call(who, "connect", { app: "Notepad", adapter: "uia" });
        expect(opened.status, `${label}: ${JSON.stringify(opened)}`).toBe("succeeded");
        reset();
        const shot = await call(who, "screenshot", { session: opened.sessionId });
        expect(shot.status, `${label}: ${JSON.stringify(shot)}`).toBe("succeeded");
        expect(reached("uia.screenshot"), label).toEqual([]);
        expect(reached("openDisplay").map((one) => one.open), label).toEqual([{ id: "primary", lookOnly: true }]);
        // Notepad's own processes, whatever wider view a person holds.
        expect(reached("screenshotFrame")[0]!.guard!.view, label).toEqual({ pids: [TEXTEDIT_PID] });
        expect(await pending(), label).toEqual([]);
        // The action is still not a screenshot: it has no masked form.
        reset();
        const acted = await call(who, "act", { session: opened.sessionId, action: "screenshot", args: {} });
        expect(acted.status, `${label}: ${JSON.stringify(acted)}`).toBe("refused");
        nothingCaptured();
        await call(who, "close", { session: opened.sessionId });
      } finally {
        await clean();
      }
    }
  });

  it("is refused to anyone on a desktop session that names no application, never the whole screen", async () => {
    for (const [who, label] of anyone()) {
      await clean();
      try {
        // Only a fake opens one: the real adapters need an application.
        const opened = await call(who, "connect", { adapter: "ax" });
        expect(opened.status, `${label}: ${JSON.stringify(opened)}`).toBe("succeeded");
        reset();
        const shot = await call(who, "screenshot", { session: opened.sessionId });
        expect(shot.status, `${label}: ${JSON.stringify(shot)}`).toBe("refused");
        expect(shot.error?.code, label).toBe("UNSUPPORTED_OPERATION");
        expect(shot.error?.message, label).toMatch(/Nothing was captured\.$/);
        nothingCaptured();
        await call(who, "close", { session: opened.sessionId });
      } finally {
        await clean();
      }
    }
  });
});
