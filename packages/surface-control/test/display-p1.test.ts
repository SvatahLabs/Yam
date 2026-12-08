/**
 * The clipboard, a window and what is at a point, through the decision point
 * (CA-D06; computer-control design §4, §14.1, D12).
 *
 * `clipboard` needs `clipboard.read` to read and `clipboard.write` to write,
 * granted apart; `window` needs `window.manage` on the application that owns
 * the window, resolved before anything changes; `point` needs `screen.view`.
 * The Clipboard and Windows switches decide them whatever a grant says, and a
 * stop of everyone refuses the clipboard and windows as it refuses input.
 * Each case is checked by what reached the display surface — and the guard
 * set it was handed — never only by what a refusal said.
 *
 * Shown failing (see the CA-D06 report): with `admitDisplay`'s clipboard
 * branch deciding `clipboard.read` for both actions, "a write grant does not
 * let it read" reads; with `windows` left out of `guardFor`, "hands the
 * window's application to the guard set" sees no names.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import type { AgentSurface, DisplayGuardSet, PlannedApplication } from "@svatah/yam-surface";
import { executableFingerprint } from "@svatah/yam-surface";
import { readStop, accessBroker, callBroker, createAdapterFactory, generateToken, openAccessEvents, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

const called: Array<{ method: string; guard?: DisplayGuardSet; request?: unknown }> = [];
const reached = (method: string): typeof called => called.filter((one) => one.method === method);

const EDITOR = { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit", ancestors: ["200@t200", "1@t1"] };
const TERMINAL = { pid: 300, start: "t300", executable: "/usr/bin/xterm", name: "xterm", ancestors: ["300@t300", "1@t1"] };
const BROWSER = { pid: 400, start: "t400", executable: "/usr/bin/firefox", name: "firefox", ancestors: ["400@t400", "1@t1"] };
/** A password manager, in the ask set (Yam 0.2.13): what `*` still does not cover. */
const PASSWORDS = { pid: 500, start: "t500", executable: "/usr/bin/keepassxc", name: "keepassxc", ancestors: ["500@t500", "1@t1"] };
let yamCopy: PlannedApplication;

/** The windows on the fake display, by id: an editor's, a terminal's, one of a copy of Yam's, one nobody can attribute, a browser's, and a password manager's. */
const owners = (): Record<string, PlannedApplication | undefined> => ({ "0x1": EDITOR, "0x2": TERMINAL, "0x3": yamCopy, "0x4": undefined, "0x5": BROWSER, "0x6": PASSWORDS });

function displaySurface(): AgentSurface {
  let display = "primary";
  const note = (method: string, extra: Partial<(typeof called)[number]> = {}): void => void called.push({ method, ...extra });
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async (options: { id: string }) => {
      display = options.id;
    },
    displayName: () => display,
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
    clipboard: async (request: { action: string; text?: string }, options: { guard: DisplayGuardSet }) => {
      note("clipboard", { guard: options.guard, request });
      return { result: request.action === "read" ? { action: "read", text: "copied", length: 6, verified: true } : { action: "write", length: request.text!.length, verified: true } };
    },
    resolveWindow: async (request: { window?: string }) => {
      note("resolveWindow", { request });
      const id = request.window ?? "0x1";
      if (!(id in owners())) return { display, refused: { code: "STALE_REFERENCE", message: "There is no window with that id now." } };
      const application = owners()[id];
      return { display, window: id, ...(application === undefined ? {} : { application }) };
    },
    manageWindow: async (request: { action: string; window?: string }, options: { guard: DisplayGuardSet }) => {
      note("manageWindow", { guard: options.guard, request });
      return { result: { action: request.action, window: request.window ?? "0x1", application: "gedit", state: "normal", verified: true } };
    },
    point: async (request: unknown, options: { guard: DisplayGuardSet }) => {
      note("point", { guard: options.guard, request });
      return { result: { shared: true, application: "gedit", window: { id: "0x1" } } };
    },
  } as unknown as AgentSurface;
}

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return { pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra };
}

/** The person's terminal (30) and an agent's server (100) under a host of its own (90). */
const byPid = new Map(
  [
    proc(1, 0, { session: 1, terminal: 0 }),
    proc(10, 1, { executable: "/bin/bash" }),
    proc(30, 10, { group: 30, foreground: 30 }),
    proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
    proc(100, 90, { session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  ].map((one) => [one.pid, one]),
);
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
let root: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-display-p1-"));
  // The app, as a build in a folder of the test's own: a copy of its executable elsewhere is Yam by its fingerprint (W3A-10).
  root = mkdtempSync(join(tmpdir(), "yam-display-p1-app-"));
  const bundle = join(root, "Yam Test.app");
  mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
  const appExecutable = join(bundle, "Contents", "MacOS", "Yam Test");
  writeFileSync(appExecutable, "the app's own executable");
  writeFileSync(join(bundle, "Contents", "Resources", "app.asar"), "");
  byPid.set(600, proc(600, 1, { executable: appExecutable, session: 600, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  yamCopy = { pid: 900, start: "t900", executable: "/tmp/elsewhere/renamed", name: "renamed", fingerprint: executableFingerprint(appExecutable)!, ancestors: ["900@t900", "1@t1"] };
  byPid.set(601, proc(601, 600, { executable: appExecutable, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    askWaitMs: 300,
    platform: "linux",
    registeredAdapters: ["display"],
    factory: createAdapterFactory(async () => displaySurface(), () => ["display"]),
  });
  // The app's service calls once, as a person on the app: from then on the broker knows Yam's executable, and a copy of it.
  await callBroker({ url: broker.url, token, instance: "app", hello: { kind: "person", channel: "app", transport: "service", pid: 601 } } as never, "sessions", {});
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
});

let n = 0;
// A new agent each test, so no test waits behind another's unanswered requests.
const agent = () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: `agent ${String(n)}` }, pid: 100 } });
let person: ReturnType<typeof agent> | undefined;
const me = () => (person ??= { url: broker.url, token, instance: "person", hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } } as never);

type Answer = { status: string; sessionId?: string; result?: Record<string, unknown>; error?: { code: string; message: string; details?: Record<string, unknown> } };

const grant = async (body: Record<string, unknown>): Promise<void> => {
  const answer = await accessBroker(me(), "POST", "/access/grants", { until: "1h", agent: "*", ...body });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const revokeAll = async (): Promise<void> => {
  const listed = (await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string }> };
  for (const one of listed.grants.filter((g) => g.origin === "policy")) await accessBroker(me(), "DELETE", `/access/grants/${one.id}`);
};
const switchTo = async (capability: string, to: string): Promise<void> => {
  const answer = await accessBroker(me(), "POST", "/access/controls/switches", { capability, state: to });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};

/** A person view live for the test, a display session for an agent with `screen.view` on the editor, and the log emptied. */
async function opened(): Promise<{ who: ReturnType<typeof agent>; session: string; done: () => void }> {
  await revokeAll();
  const stop = new AbortController();
  const response = await openAccessEvents(me(), stop.signal, "watch");
  holdView(response);
  await grant({ permission: "screen.view", scope: ["gedit"] });
  const who = agent();
  const answer = (await callBroker(who, "connect", { display: ":99" })) as Answer;
  expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
  called.length = 0;
  return { who, session: answer.sessionId!, done: () => stop.abort() };
}

describe("the clipboard: read and write granted apart (CA-D06)", () => {
  it("refuses a read and a write with no grant, and neither reaches the display", async () => {
    const { who, session, done } = await opened();
    try {
      for (const args of [{ action: "read" }, { action: "write", text: "hello" }]) {
        const answer = (await callBroker(who, "clipboard", { session, ...args })) as Answer;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      }
      expect(reached("clipboard")).toEqual([]);
    } finally {
      done();
    }
  });

  it("writes with clipboard.write alone, and a write grant does not let it read", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.write", scope: ["*"] });
      const wrote = (await callBroker(who, "clipboard", { session, action: "write", text: "hello" })) as Answer;
      expect(wrote.status, JSON.stringify(wrote)).toBe("succeeded");
      const guard = reached("clipboard")[0]!.guard!;
      expect(guard.clipboardWrite).toBe(true);
      expect(guard.clipboardRead).toBeUndefined();
      called.length = 0;
      const read = (await callBroker(who, "clipboard", { session, action: "read" })) as Answer;
      expect(read.status, JSON.stringify(read)).toBe("refused");
      expect(reached("clipboard")).toEqual([]);
    } finally {
      done();
    }
  });

  it("reads with clipboard.read, and a declared secret never comes back", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.read", scope: ["*"] });
      const read = (await callBroker(who, "clipboard", { session, action: "read", secrets: ["copied"] })) as Answer;
      expect(read.status, JSON.stringify(read)).toBe("succeeded");
      expect(reached("clipboard")[0]!.guard!.clipboardRead).toBe(true);
      expect(JSON.stringify(read)).not.toContain("copied");
    } finally {
      done();
    }
  });

  it("refuses both while the Clipboard switch is off, whatever the grants say (D12)", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.read", scope: ["*"] });
      await grant({ permission: "clipboard.write", scope: ["*"] });
      await switchTo("clipboard", "off");
      for (const args of [{ action: "read" }, { action: "write", text: "hello" }]) {
        const answer = (await callBroker(who, "clipboard", { session, ...args })) as Answer;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
      }
      expect(reached("clipboard")).toEqual([]);
    } finally {
      await switchTo("clipboard", "ask");
      done();
    }
  });
});

describe("a window: window.manage on the application that owns it (CA-D06)", () => {
  it("refuses with no grant: the window is resolved, decided, and never changed", async () => {
    const { who, session, done } = await opened();
    try {
      const answer = (await callBroker(who, "window", { session, action: "minimize", window: "0x1" })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      expect(reached("resolveWindow")).toHaveLength(1);
      expect(reached("manageWindow")).toEqual([]);
    } finally {
      done();
    }
  });

  it("changes a window of a granted application, and hands the window's application to the guard set", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "window.manage", scope: ["gedit"] });
      const answer = (await callBroker(who, "window", { session, action: "move", window: "0x1", to: { x: 10, y: 20 } })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      const guard = reached("manageWindow")[0]!.guard!;
      expect(guard.windows?.names).toContain("gedit");
      expect(guard.windows?.all).toBeUndefined();
    } finally {
      done();
    }
  });

  it("does not let * reach a password manager's window, Yam's own, or one nobody can attribute", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "window.manage", scope: ["*"] });
      // Yam 0.2.13: the ask set (settings and passwords) is what `*` leaves out; a terminal's window is covered now (twin below).
      for (const window of ["0x6", "0x3", "0x4"]) {
        const answer = (await callBroker(who, "window", { session, action: "close", window })) as Answer;
        expect(answer.status, `${window}: ${JSON.stringify(answer)}`).toBe("refused");
        expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      }
      expect(reached("manageWindow")).toEqual([]);
    } finally {
      done();
    }
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): `*` covers a terminal's window now.
  it("lets * reach a terminal's window since 0.2.13", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "window.manage", scope: ["*"] });
      const answer = (await callBroker(who, "window", { session, action: "close", window: "0x2" })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(reached("manageWindow")).toHaveLength(1);
    } finally {
      done();
    }
  });

  it("refuses while the Windows switch is off (D12)", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "window.manage", scope: ["gedit"] });
      await switchTo("windows", "off");
      const answer = (await callBroker(who, "window", { session, action: "focus", window: "0x1" })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("manageWindow")).toEqual([]);
    } finally {
      await switchTo("windows", "ask");
      done();
    }
  });

  /*
   * What an agent reads of a window it may not see (design §7.3): its
   * screenshot masks the window, and a request to close it came back with
   * the window's application named, in the refusal and in the agent's own
   * request — "close windows of xterm", "firefox" — for any window id, or the
   * window under any point (wave 4's verification, re-checking W3B-34; W4-24).
   */
  it("names no application of a window the agent may not see, in the refusal or in its own request, and a terminal only as the person's terminal", async () => {
    type Asked = { preview: string[]; asks: Array<{ permission: string; scope: string[] }> };
    const mine = async (who: ReturnType<typeof agent>): Promise<Asked[]> => ((await accessBroker(who as never, "GET", "/access")).body as { requests: Asked[] }).requests;
    const theirs = async (): Promise<Asked[]> => ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests;
    // An agent with a host and a server of its own, so its request is made: the cases before this one spent the shared ones' quota.
    let pid = 4240;
    const ownServer = async (): Promise<{ who: ReturnType<typeof agent>; session: string; done: () => void }> => {
      const { done } = await opened();
      pid += 2;
      byPid.set(pid - 1, proc(pid - 1, 1, { executable: `/usr/bin/agent-host-${String(pid)}`, session: pid - 1, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
      byPid.set(pid, proc(pid, pid - 1, { session: pid - 1, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
      const one = agent();
      const who = { ...one, hello: { ...one.hello, pid } };
      const answer = (await callBroker(who, "connect", { display: ":99" })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      return { who, session: answer.sessionId!, done };
    };
    for (const [window, name] of [["0x5", "firefox"]] as const) {
      const { who, session, done } = await ownServer();
      try {
        const answer = (await callBroker(who, "window", { session, action: "close", window })) as Answer;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(JSON.stringify(answer), `${window}: the refusal`).not.toMatch(new RegExp(name, "i"));
        expect(JSON.stringify(answer)).toContain("close a window not shared with you");
        expect(JSON.stringify(await mine(who)), `${window}: the agent's own request`).not.toMatch(new RegExp(name, "i"));
        // The person reads what it is.
        expect(JSON.stringify(await theirs())).toMatch(new RegExp(`close windows of ${name}`, "i"));
      } finally {
        done();
      }
    }
    // A terminal is named as the person's terminal, never as a window not shared:
    // the person must know what they would allow (YB-25).
    {
      const { who, session, done } = await ownServer();
      try {
        const answer = (await callBroker(who, "window", { session, action: "close", window: "0x2" })) as Answer;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(JSON.stringify(answer)).toContain("windows of your terminal (xterm)");
        expect(JSON.stringify(answer)).not.toContain("not shared with you");
        expect(JSON.stringify(await mine(who))).toContain("your terminal (xterm)");
        expect(JSON.stringify(await theirs())).toMatch(/close windows of xterm/i);
      } finally {
        done();
      }
    }
    // Outside `*`, whatever the grant: the refusal does not say what it is either.
    // Yam 0.2.13: that is the ask set now, a password manager; `*` covers the terminal.
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "window.manage", scope: ["*"] });
      const answer = (await callBroker(who, "window", { session, action: "close", window: "0x6" })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(JSON.stringify(answer)).not.toMatch(/keepassxc/i);
      const onTerminal = (await callBroker(who, "window", { session, action: "close", window: "0x2" })) as Answer;
      expect(onTerminal.status, JSON.stringify(onTerminal)).toBe("succeeded");
    } finally {
      done();
    }
    // One it may see is named, as before.
    const seen = await ownServer();
    try {
      await grant({ permission: "screen.view", scope: ["firefox"] });
      const answer = (await callBroker(seen.who, "window", { session: seen.session, action: "close", window: "0x5" })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(JSON.stringify(answer)).toMatch(/close windows of firefox/i);
      expect(JSON.stringify(await mine(seen.who))).toMatch(/close windows of firefox/i);
    } finally {
      seen.done();
    }
  });

  it("refuses a malformed change before anything is resolved", async () => {
    const { who, session, done } = await opened();
    try {
      const answer = (await callBroker(who, "window", { session, action: "explode", window: "0x1" })) as Answer;
      expect(answer.status).toBe("refused");
      expect(answer.error?.code).toBe("INVALID_ARGUMENT");
      expect(reached("resolveWindow")).toEqual([]);
    } finally {
      done();
    }
  });
});

describe("a point: screen.view, and the guard set's view decides what is named (CA-D06)", () => {
  it("answers with screen.view on the display, and hands the view to the surface", async () => {
    const { who, session, done } = await opened();
    try {
      const answer = (await callBroker(who, "point", { session, at: { x: 5, y: 5 } })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(reached("point")[0]!.guard!.view.names).toContain("gedit");
    } finally {
      done();
    }
  });
});

describe("a stop of everyone refuses the clipboard and windows (design §8)", () => {
  it("reaches neither while agents are stopped", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.write", scope: ["*"] });
      await grant({ permission: "window.manage", scope: ["gedit"] });
      await accessBroker(me(), "POST", "/access/stop", {});
      called.length = 0;
      for (const [operation, args] of [
        ["clipboard", { session, action: "write", text: "x" }],
        ["window", { session, action: "focus", window: "0x1" }],
      ] as const) {
        const answer = (await callBroker(who, operation, args)) as Answer;
        expect(answer.status, `${operation}: ${JSON.stringify(answer)}`).toBe("refused");
        expect(answer.error?.code).toBe("ACCESS_STOPPED");
      }
      expect(reached("clipboard")).toEqual([]);
      expect(reached("manageWindow")).toEqual([]);
    } finally {
      await accessBroker(me(), "POST", "/access/resume", { at: readStop(state).at });
      done();
    }
  });
});
