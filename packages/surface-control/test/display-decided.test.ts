/**
 * The display, through the decision point (CA-K05; computer-control design §4,
 * §5.2, §7.1, §10.2, §12.1, §12.4).
 *
 * Wave 3a refused every call that would reach the display, for everyone,
 * before any check was asked (CA-K01). That wall is gone: a display connect
 * and a display screenshot need `screen.view`, `input` needs `input.pointer`
 * and `input.keyboard` on each application it would touch, and one request
 * covers a batch. These are 3a's cases, held now to the decision point's
 * refusals — checked by what reached the display surface, never only by what
 * a refusal said — and its grants.
 *
 * The display here is a fake surface: two applications side by side (an
 * editor, and a terminal, which is in the sensitive set), and a log of every
 * call that reached it. The guard set it is handed is recorded, so a test
 * reads what the broker made of the grants.
 *
 * Shown failing (k05/shown-failing.md): with `admitDisplay`'s input branch
 * answering `{ args }` at once, "refuses input without a grant…" sees the
 * batch reach `input`; with the sensitive filter taken out of `decide`, "*
 * does not cover a terminal" runs the click; with `isYam`'s fingerprint line
 * removed, "a copy of Yam's executable at another path" runs it; with
 * `grantLive`'s display test removed, "an unattended grant covers only its
 * display" runs on :98.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import type { AgentSurface, DisplayGuardSet, InputPlan } from "@svatah/yam-surface";
import { executableFingerprint } from "@svatah/yam-surface";
import { readStop,
  accessBroker,
  CONNECTION_HEADER,
  callBroker,
  createAdapterFactory,
  displayTarget,
  generateToken,
  goodbyeBroker,
  helloBroker,
  openAccessEvents,
  reachesTheDisplay,
  startBroker,
  writeAppOwner,
  type ProcessFacts,
  type ProcessTable,
  type AskerView,
  type RunningBroker,
} from "../src/index.js";
import { TERMINAL_NOTE } from "@svatah/yam-contract";

/** Every adapter the factory was asked for, and every call that reached a display surface. */
const made: string[] = [];
const called: Array<{ method: string; guard?: DisplayGuardSet; events?: unknown; why?: string; person?: boolean; window?: string; withinMs?: number }> = [];

const EDITOR = { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit", ancestors: ["200@t200", "1@t1"] };
const TERMINAL = { pid: 300, start: "t300", executable: "/usr/bin/xterm", name: "xterm", ancestors: ["300@t300", "1@t1"] };
/** A password manager, in the ask set (Yam 0.2.13): what `*` still does not cover. */
const PASSWORDS = { pid: 310, start: "t310", executable: "/usr/bin/keepassxc", name: "keepassxc", ancestors: ["310@t310", "1@t1"] };
/** How long the display takes over a batch, set per test; and the batches it finished, in order. */
let slowInput = 0;
const finished: string[] = [];
/** Whether each batch's cancellation signal had fired when it ended. */
const cancelledInput: boolean[] = [];
/**
 * A person's hand on the computer, set per test (CC-16): while it is set, the
 * display refuses a batch as the surface and the helper do inside the grace
 * after their last physical event — `CONTROL_BUSY`, wait for release, until
 * this time — and sends nothing. The test lifts it; no clock decides it.
 */
let personUntil = 0;
/** A modifier key a person holds, set per test (W5-1026): while set, the display refuses a typed batch `KEY_HELD`, wait for release, until this time. */
let keyHeldUntil = 0;
/**
 * The broker's wait for a person's hands to be off (W5-419), held by the test:
 * each wait the broker begins, with the time it waits for, its signal, and the
 * way the test ends it. Nothing here sleeps.
 */
const handWaits: Array<{ until: number; signal?: AbortSignal; done: () => void }> = [];
/** A third application, set per test: what is on the right of the screen when a test puts it there. */
let right: InputPlan["applications"][number] = TERMINAL;
/** Which of the two has the keyboard as a batch begins, set per test: the editor, unless a test moves it (W5-1078). */
let keyboardAt = 0;
/**
 * Whether the display can give the keyboard back to a window, and what the
 * window does then, set per test (W5-1106): unset, a display that cannot, as
 * on Windows, whose plan names no window with the keyboard.
 */
let givesBack: "takes" | "gone" | "ignores" | undefined;

/** The program the operating system holds to its permissions, set per test: none, as on X11, unless a test says (design §13.3). */
let holder: { program: string; isYam: boolean } | undefined;
/** What a snapshot of the display lists, set per test: its references are the `[ref=…]` in it (W3B-90). */
let screenText = "display";

function displaySurface(): AgentSurface {
  let display = "primary";
  /** A button the last batch left down (CA-K11): a batch ending with `down` keeps it, an `up` lets go. */
  let down = false;
  const note = (method: string, extra: Partial<(typeof called)[number]> = {}): void => void called.push({ method, ...extra });
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => note("open"),
    openDisplay: async (options: { id: string }) => {
      display = options.id;
      note("openDisplay");
    },
    displayName: () => display,
    heldButton: () => (down ? { button: "left" } : undefined),
    osHolder: () => holder,
    touchHeld: () => note("touchHeld"),
    letGo: async (why: string) => {
      note("letGo", { why });
      down = false;
    },
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    displaySnapshot: async (guard: DisplayGuardSet) => {
      note("displaySnapshot", { guard });
      return { ref: "s0", nodes: [], text: screenText, tokensEstimate: 1, hash: "h" };
    },
    act: async () => note("act"),
    read: async () => note("read"),
    check: async () => note("check"),
    describe: async () => note("describe"),
    screenshot: async () => note("screenshot"),
    screenshotFrame: async (_path: string, _request: unknown, options: { guard?: DisplayGuardSet }) => {
      note("screenshotFrame", options.guard === undefined ? {} : { guard: options.guard });
      return { id: "f_1", display, origin: { x: 0, y: 0 }, scale: 1, width: 1280, height: 800, takenAt: new Date().toISOString(), masked: [] };
    },
    // The editor on the left with the keyboard; on the right, the terminal or whatever the test put there.
    resolveInput: async (request: { events: Array<{ type: string; at?: { x: number; y: number }; text?: string; keys?: string }> }): Promise<InputPlan> => {
      note("resolveInput");
      const applications = [EDITOR, right];
      let keyboard = keyboardAt;
      const events = request.events.map((event, index) => {
        if (event.type === "click" || event.type === "move") {
          const pointer = (event.at?.x ?? 0) < 640 ? 0 : 1;
          keyboard = pointer;
          // Placed on the display, as the display surface places it (W4-69): the frame is the display at scale 1 here.
          // And the monitor it is on, by the driver's bounds (W5-60): two side by side here, the editor's and the right one's.
          const monitor = pointer === 0 ? { x: 0, y: 0, width: 640, height: 800 } : { x: 640, y: 0, width: 640, height: 800 };
          return { index, type: event.type, pointer, needs: [], ...(event.at === undefined ? {} : { at: event.at, monitor }) };
        }
        if (event.type === "key") return { index, type: event.type, keyboard, needs: event.keys === "super" ? (["input.system"] as const) : [], keys: event.keys! };
        return { index, type: event.type, keyboard, needs: [], text: event.text ?? "" };
      });
      // And every monitor the driver knows, so the mark's corner is on none of them (W5-67).
      // And the window with the keyboard as it is planned, where the display can give it back (W5-1106): the editor's 0x1, the right one's 0x2.
      const back = givesBack === undefined ? {} : { keyboardWindow: keyboardAt === 0 ? "0x1" : "0x2" };
      return { frame: "f_1", display, applications, events, monitors: [{ x: 0, y: 0, width: 640, height: 800 }, { x: 640, y: 0, width: 640, height: 800 }], ...back };
    },
    // The keyboard given back to one window (W5-1106): taken, its window gone, or not taken in the time.
    giveKeyboard: async (window: string, options: { guard: DisplayGuardSet; withinMs: number }) => {
      note("giveKeyboard", { window, withinMs: options.withinMs, guard: options.guard });
      if (givesBack === "gone") return { taken: false, why: "gone" };
      if (givesBack === "ignores") return { taken: false, why: "not-taken" };
      keyboardAt = 0;
      return { taken: true, ms: 12 };
    },
    // A window on the right is the right one's: the terminal, or whatever the test put there (W5-204).
    resolveWindow: async (request: { window?: string }) => {
      note("resolveWindow");
      return { display, window: request.window ?? "0x2", application: right };
    },
    manageWindow: async (request: { action: string; window?: string }) => {
      note("manageWindow");
      return { result: { action: request.action, window: request.window ?? "0x2", application: right.name, state: "normal", verified: true } };
    },
    input: async (request: { events: unknown }, options: { guard?: DisplayGuardSet; signal?: AbortSignal; person?: boolean }) => {
      note("input", { events: request.events, ...(options.guard === undefined ? {} : { guard: options.guard }), ...(options.person === true ? { person: true } : {}) });
      // Slow enough that a second call arrives while the first runs (one agent, one queue); a cancelled one ends at once.
      if (slowInput > 0) {
        await new Promise<void>((done) => {
          const timer = setTimeout(done, slowInput);
          options.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            done();
          });
        });
      }
      if (personUntil > 0) {
        const events = request.events as Array<{ type: string }>;
        const details = { kind: "person", until: new Date(personUntil).toISOString() };
        const busy = "Someone at this computer is using its keyboard or mouse. Nothing was sent; try again once they have stopped for 3 seconds.";
        return { outcomes: events.map((one, index) => (index === 0 ? { index, type: one.type, status: "refused" as const, code: "CONTROL_BUSY", reason: busy, next: { kind: "wait-for-release" }, details } : { index, type: one.type, status: "not-run" as const })), verified: false as const };
      }
      // A modifier the person holds, as the display surface answers the helper's refusal for it (W5-1026).
      if (keyHeldUntil > 0) {
        const events = request.events as Array<{ type: string }>;
        const details = { held: "others", kind: "person", until: new Date(keyHeldUntil).toISOString() };
        const held = "Someone is holding a modifier key, which would change what is typed. Nothing was typed.";
        return { outcomes: events.map((one, index) => (index === 0 ? { index, type: one.type, status: "refused" as const, code: "KEY_HELD", reason: held, typed: 0, next: { kind: "wait-for-release" }, details } : { index, type: one.type, status: "not-run" as const })), verified: false as const };
      }
      cancelledInput.push(options.signal?.aborted === true);
      finished.push(JSON.stringify(request.events));
      const events = request.events as Array<{ type: string }>;
      const last = events.at(-1)?.type;
      if (last === "down") down = true;
      else if (down && last !== "move" && last !== "wait") down = false;
      // A helper stopped mid-batch says event by event what ran (§8): here, the first ran and the rest did not.
      if (options.signal?.aborted === true) {
        return {
          outcomes: events.map((one, index) => (index === 0 ? { index, type: one.type, status: "succeeded" as const, application: "gedit" } : index === 1 ? { index, type: one.type, status: "refused" as const, code: "ACCESS_STOPPED", reason: "Agents were stopped by a person. Nothing more was sent." } : { index, type: one.type, status: "not-run" as const })),
          verified: false as const,
        };
      }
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
 * The person's terminal (30), a script on a pipe (40), an agent's server (100)
 * under a host of its own (90) — not the shell the person's terminal runs in,
 * whose subtree would then be the agent's — and the app (600) with its
 * service (601).
 */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(40, 10, { stdinTerminal: false, stdoutTerminal: false }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 90, { session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
/** How long each read of the table takes: a slow one holds the guard set open (W3B-45's follow-up). */
let slowRead = 0;
const table: ProcessTable = {
  verifies: true,
  read: async (pid) => {
    if (slowRead > 0) await new Promise((done) => setTimeout(done, slowRead));
    return byPid.get(pid);
  },
  ownsConnection: async (pid) => byPid.has(pid),
};

let broker: RunningBroker;
let token: string;
let state: string;
let root: string;
let appExecutable: string;
let clock = Date.parse("2026-10-14T20:00:00Z");

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-display-decided-"));
  // The app, as a build in a folder of the test's own: how the app's channel is proven (principals.test.ts).
  root = mkdtempSync(join(tmpdir(), "yam-display-decided-app-"));
  const bundle = join(root, "Yam Test.app");
  mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
  appExecutable = join(bundle, "Contents", "MacOS", "Yam Test");
  writeFileSync(appExecutable, "the app's own executable");
  writeFileSync(join(bundle, "Contents", "Resources", "app.asar"), "");
  byPid.set(600, proc(600, 1, { executable: appExecutable, session: 600, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  byPid.set(601, proc(601, 600, { executable: appExecutable, terminal: 0, stdinTerminal: false, stdoutTerminal: false }));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    now: () => clock,
    askWaitMs: 1_500,
    waitOutHands: (until, signal) => new Promise<void>((done) => void handWaits.push({ until, ...(signal === undefined ? {} : { signal }), done })),
    // The applications these batches touch are an X11 desktop's: xterm and the rest are Linux's names.
    platform: "linux",
    // The window with the keyboard as a connect is asked, before a session opens (W5-1028): as resolveInput plans it.
    keyboardWindowOn: async () => (givesBack === undefined ? undefined : keyboardAt === 0 ? "0x1" : "0x2"),
    registeredAdapters: ["playwright", "display"],
    factory: createAdapterFactory(
      async (name: string) => {
        made.push(name);
        if (name === "display") return displaySurface();
        return { ...displaySurface(), kind: "web" } as AgentSurface;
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
/** The person's terminal, one connection for the whole file. */
let person: ReturnType<(typeof PRINCIPALS)["the person's terminal"]> | undefined;
const me = (): ReturnType<(typeof PRINCIPALS)["the person's terminal"]> => (person ??= PRINCIPALS["the person's terminal"]());

type Answer = { status: string; sessionId?: string; result?: Record<string, unknown>; error?: { code: string; message: string; next?: { kind: string; sentence?: string }; details?: { kind?: string; accessRequest?: { id: string } } } };

const grant = async (body: Record<string, unknown>): Promise<string> => {
  const answer = await accessBroker(me(), "POST", "/access/grants", { until: "1h", ...body });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return (answer.body as { grant: { id: string } }).grant.id;
};
const revokeAll = async (): Promise<void> => {
  const listed = (await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string }> };
  for (const one of listed.grants.filter((g) => g.origin === "policy")) await accessBroker(me(), "DELETE", `/access/grants/${one.id}`);
};
/** A person view, live while the test needs one: attended grants count only then (D6). */
const watching = async (): Promise<() => void> => {
  const stop = new AbortController();
  const response = await openAccessEvents(me(), stop.signal, "watch");
  expect(response.status).toBe(200);
  holdView(response);
  return () => stop.abort();
};
const reset = (): void => {
  made.length = 0;
  called.length = 0;
};
const reached = (method: string) => called.filter((one) => one.method === method);

describe("what a display call needs, and nothing reaches the display without it (CA-K05)", () => {
  it.each(["an agent", "an unattributed script"] as const)("refuses %s a display connect without a grant, before any adapter is made", async (who) => {
    reset();
    for (const args of [{ display: ":99" }, { adapter: "display" }, { display: ":99", adapter: "display" }]) {
      const answer = (await callBroker(PRINCIPALS[who](), "connect", args)) as Answer;
      expect(answer.status, `${JSON.stringify(args)}: ${JSON.stringify(answer)}`).toBe("refused");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      // Not the wall's sentence: the decision point's, with a next step.
      expect(answer.error?.message).not.toMatch(/not available in this version/);
      expect(answer.error?.next?.kind).toBeDefined();
    }
    expect(made).toEqual([]);
    expect(called).toEqual([]);
  });

  it.each(["the person's terminal", "the person on the app"] as const)("opens a display session for %s, recorded", async (who) => {
    reset();
    const answer = (await callBroker(PRINCIPALS[who](), "connect", { display: ":99" })) as Answer;
    expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
    expect(made).toEqual(["display"]);
    expect(reached("openDisplay")).toHaveLength(1);
  });

  it("tells the display a batch is the person's only for the person on the app, whatever a caller says (W3B-84 F5)", async () => {
    // A stop of everyone on disk stops agents, never the person (§8): the helper is told whose a batch is, and only the decision point says.
    const send = async (who: "the person on the app" | "the person's terminal"): Promise<unknown> => {
      const one = PRINCIPALS[who]();
      const opened = (await callBroker(one, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const answer = (await callBroker(one, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }], person: true })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      return reached("input")[0]?.person;
    };
    expect(await send("the person on the app")).toBe(true);
    expect(await send("the person's terminal")).toBeUndefined();
  });

  it("refuses input without a grant: the batch is resolved, decided, and never reaches the display", async () => {
    // Past the three requests the connects above left waiting, so the batch is asked about (W3B-60).
    clock += 11 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(answer.status).toBe("refused");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      // One request for the batch, with the person view live; nothing was sent.
      expect(answer.error?.details?.accessRequest?.id).toMatch(/^ar_/);
      expect(reached("resolveInput")).toHaveLength(1);
      expect(reached("input")).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });

  it("runs input with a grant, and hands the display the guard set the grants make", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      reset();
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "hello" }] })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      const ran = reached("input");
      expect(ran).toHaveLength(1);
      const guard = ran[0]!.guard!;
      expect(guard.pointer.names).toContain("gedit");
      expect(guard.pointer.all).toBeUndefined();
      expect(guard.keyboard.names).toContain("gedit");
      // The sensitive set travels with it, and Yam's identity: its fingerprint, and the broker as a root.
      expect(guard.sensitive?.names).toContain("keepassxc");
      expect(guard.sensitive?.names).toContain("gnome-control-center");
      // Yam 0.2.13: the guard's sensitive list is the ask set only (settings and passwords); `*` covers a terminal now.
      expect(guard.sensitive?.names).not.toContain("xterm");
      expect(guard.excluded.trees?.some((one) => one.pid === process.pid)).toBe(true);
      expect(guard.system).toBeUndefined();
      // A screenshot shows what the grants of screen.view cover, and needs one.
      const shot = (await callBroker(agent, "screenshot", { session: opened.sessionId })) as Answer;
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      expect(reached("screenshotFrame")[0]?.guard?.view.names).toContain("gedit");
    } finally {
      done();
      await revokeAll();
    }
  });

  /*
   * The mark on the screen (CA-D05) is shown from the event the broker sends
   * once a batch is admitted, before the display gets it: up as the input
   * starts, not seconds later when a long batch ends. A refused batch sends
   * neither event.
   */
  it("tells a person view that input is starting before it is sent, and says nothing of a refused batch", async () => {
    await revokeAll();
    const stop = new AbortController();
    const response = await openAccessEvents(me(), stop.signal, "watch");
    expect(response.status).toBe(200);
    const kinds: string[] = [];
    const events: Array<{ kind: string; agent?: string; paired?: boolean; point?: unknown; monitor?: unknown; monitors?: unknown }> = [];
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    const reading = (async () => {
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (done) return;
        buffered += decoder.decode(value, { stream: true });
        for (let end = buffered.indexOf("\n\n"); end >= 0; end = buffered.indexOf("\n\n")) {
          const data = buffered.slice(0, end).split("\n").find((line) => line.startsWith("data: "));
          buffered = buffered.slice(end + 2);
          if (data === undefined) continue;
          const event = JSON.parse(data.slice(6)) as { kind: string; agent?: string; paired?: boolean; point?: unknown };
          kinds.push(event.kind);
          events.push(event);
        }
      }
    })();
    const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 300));
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      await settle();
      kinds.length = 0;
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      await settle();
      const input = kinds.filter((kind) => kind.startsWith("input."));
      expect(input).toEqual(["input.starting", "input.dispatched"]);
      // Whether the agent was paired travels with it: the mark on the screen says so from these (W4-21).
      for (const event of events.filter((one) => one.kind.startsWith("input."))) expect(event, event.kind).toMatchObject({ agent: expect.any(String), paired: false });
      // Where the batch drives, placed on the display, so the app's mark is on the display being driven (W4-69).
      for (const event of events.filter((one) => one.kind.startsWith("input."))) expect(event.point, event.kind).toEqual({ x: 100, y: 100 });
      // With the bounds of the monitor that point is on, as the driver knows it, which the mark covers (W5-60).
      for (const event of events.filter((one) => one.kind.startsWith("input."))) expect(event.monitor, event.kind).toEqual({ x: 0, y: 0, width: 640, height: 800 });
      // And every monitor the driver knows, which the mark's corner keeps its input pixel and its border off (W5-67).
      for (const event of events.filter((one) => one.kind.startsWith("input."))) {
        expect(event.monitors, event.kind).toEqual([
          { x: 0, y: 0, width: 640, height: 800 },
          { x: 640, y: 0, width: 640, height: 800 },
        ]);
      }
      await revokeAll();
      kinds.length = 0;
      const refused = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(refused.status, JSON.stringify(refused)).toBe("refused");
      await settle();
      expect(kinds.filter((kind) => kind.startsWith("input."))).toEqual([]);
    } finally {
      stop.abort();
      await reading;
      await revokeAll();
    }
  });

  /*
   * Scenario 8 (design §13.3; CA-D02): on macOS a broker a terminal started
   * runs on the terminal's permissions, which reach every program the
   * terminal starts. However the grants read, nothing is sent and nothing
   * captured until the broker runs under Yam, and the refusal says how.
   */
  it("refuses input and a screenshot kind os while macOS holds another program to the permissions, and runs them under Yam", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      holder = { program: "Terminal", isYam: false };
      reset();
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer & { error?: { details?: Record<string, unknown> } };
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      expect(answer.error?.details).toMatchObject({ kind: "os", holder: "Terminal" });
      expect(answer.error?.message).toMatch(/adopt-broker/);
      expect(answer.error?.next).toMatchObject({ kind: "tell-person" });
      expect(reached("input")).toEqual([]);
      // With the app installed, the person is told to open it, by its path, not to run adopt-broker (YB-14).
      const bundle = join(root, "Yam Test.app");
      const record = writeAppOwner({ pid: 999_999, startedAt: new Date().toISOString(), appPath: bundle });
      try {
        const told = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer & { error?: { next?: { sentence?: string } } };
        expect(told.error?.code).toBe("PERMISSION_REQUIRED");
        expect(told.error?.next?.sentence).toContain(`Open the Yam app (${bundle})`);
        expect(told.error?.next?.sentence).not.toContain("adopt-broker");
        expect(told.error?.message).not.toContain("adopt-broker");
      } finally {
        rmSync(record, { force: true });
      }
      const shot = (await callBroker(agent, "screenshot", { session: opened.sessionId })) as Answer & { error?: { details?: Record<string, unknown> } };
      expect(shot.status, JSON.stringify(shot)).toBe("refused");
      expect(shot.error?.details).toMatchObject({ kind: "os" });
      expect(reached("screenshotFrame")).toEqual([]);
      holder = { program: "Yam", isYam: true };
      const under = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(under.status, JSON.stringify(under)).toBe("succeeded");
    } finally {
      holder = undefined;
      done();
      await revokeAll();
    }
  });

  /*
   * The terminal a person's view runs in is a hard exclusion (design §10.2):
   * an agent that may type into it could answer its own request there. The
   * broker hands the display every process a live view runs under. It asked
   * the process table for the whole chain at once, which only macOS's table
   * can answer; Linux's — like this file's — reads one process at a time, so
   * on Linux the list was empty, and an agent granted the terminal by name
   * typed `t` into the person's `yam access watch` and approved its own
   * request (the wave 3b verification, checker "policy").
   */
  it("keeps the terminal of a live person view from an agent's input, on a table that reads one process at a time", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      reset();
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      // The person's watch is pid 30, under the shell 10 its terminal runs: both are excluded, whatever the grants.
      expect(reached("input")[0]?.guard?.excluded.pids).toEqual(expect.arrayContaining([30, 10]));
    } finally {
      done();
      await revokeAll();
    }
  });

  it("* does not cover a password manager: a click on it is asked about, and nothing is sent (design §10.2)", async () => {
    await revokeAll();
    const done = await watching();
    // Yam 0.2.13: the ask set (settings and passwords) is what `*` does not cover; a terminal no longer is (twin below).
    right = PASSWORDS;
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["*"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      reset();
      const onEditor = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(onEditor.status, JSON.stringify(onEditor)).toBe("succeeded");
      expect(reached("input")[0]?.guard?.pointer.all).toBe(true);
      reset();
      const onPasswords = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 900, y: 100 } }] })) as Answer;
      expect(onPasswords.status).toBe("refused");
      expect(reached("input")).toEqual([]);
      // What the agent is told names no sensitive application (§7.3).
      expect(onPasswords.error?.message).not.toMatch(/keepassxc|password/i);
      // Naming it covers it.
      for (const permission of ["input.pointer"]) await grant({ permission, scope: ["keepassxc"], agent: "*" });
      reset();
      const named = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 900, y: 100 } }] })) as Answer;
      expect(named.status, JSON.stringify(named)).toBe("succeeded");
      expect(reached("input")[0]?.guard?.pointer.names).toContain("keepassxc");
    } finally {
      right = TERMINAL;
      done();
      await revokeAll();
    }
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): `*` now covers a terminal; only the ask set stays outside it.
  it("* covers a terminal since 0.2.13: a click on it is sent, with no ask", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["*"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      reset();
      const onTerminal = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 900, y: 100 } }] })) as Answer;
      expect(onTerminal.status, JSON.stringify(onTerminal)).toBe("succeeded");
      expect(onTerminal.error?.details?.accessRequest).toBeUndefined();
      expect(reached("input")).toHaveLength(1);
      expect(reached("input")[0]?.guard?.pointer.all).toBe(true);
      expect(reached("input")[0]?.guard?.sensitive?.names).not.toContain("xterm");
    } finally {
      done();
      await revokeAll();
    }
  });

  it("refuses Yam by identity: a copy of Yam's executable at another path, under *, and nothing is asked (W2-39, W3A-10)", async () => {
    await revokeAll();
    // The app's own connection teaches the broker Yam's executable (§3.3).
    await callBroker(PRINCIPALS["the person on the app"](), "sessions", {});
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["*"], agent: "*" });
      right = { pid: 900, start: "t900", executable: "/tmp/elsewhere/renamed", name: "renamed", fingerprint: executableFingerprint(appExecutable)!, ancestors: ["900@t900", "1@t1"] };
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      reset();
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 900, y: 100 } }] })) as Answer;
      expect(answer.status).toBe("refused");
      expect(answer.error?.details?.kind).toBe("excluded");
      expect(answer.error?.next?.kind).toBe("do-not-retry");
      expect(answer.error?.details?.accessRequest).toBeUndefined();
      expect(reached("input")).toEqual([]);
      // And the guard set the driver gets names that fingerprint, so a copy that appears later is refused there too.
      reset();
      const elsewhere = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(elsewhere.status, JSON.stringify(elsewhere)).toBe("succeeded");
      expect(reached("input")[0]?.guard?.excluded.fingerprints).toContain(executableFingerprint(appExecutable));
    } finally {
      right = TERMINAL;
      done();
      await revokeAll();
    }
  });

  it("an attended grant needs a person watching; an unattended one covers only its display, until its time (D6)", async () => {
    await revokeAll();
    const agent = PRINCIPALS["an agent"]();
    await grant({ permission: "screen.view", scope: ["gedit"], agent: "*", unattended: { display: ":99", until: "1h" } });
    await grant({ permission: "input.pointer", scope: ["gedit"], agent: "*", unattended: { display: ":99", until: "1h" } });
    // No person view is live in this test.
    const on99 = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
    expect(on99.status, JSON.stringify(on99)).toBe("succeeded");
    reset();
    const click = { type: "click", at: { x: 100, y: 100 } };
    expect(((await callBroker(agent, "input", { session: on99.sessionId, events: [click] })) as Answer).status).toBe("succeeded");
    expect(reached("input")).toHaveLength(1);
    // On another display it is no grant at all, and nobody can be asked.
    const on98 = (await callBroker(agent, "connect", { display: ":98" })) as Answer;
    expect(on98.status).toBe("refused");
    expect(on98.error?.next?.kind).toBe("tell-person");
    // After its time, neither.
    clock += 2 * 3_600_000;
    reset();
    const late = (await callBroker(agent, "input", { session: on99.sessionId, events: [click] })) as Answer;
    expect(late.status).toBe("refused");
    expect(reached("input")).toEqual([]);
    await revokeAll();
  });

  it("asks once for a batch, and Allow once approves that batch alone (design §5.1, §7.1)", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      // A newline is an Enter, and a direction override reorders what is read: both reach the request as they would be typed (CA-K05).
      const tail = "\nrm -rf ~ \u202Etxt.eman";
      const batch = { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "secret plan" }, { type: "type", text: tail }] };
      reset();
      const first = callBroker(agent, "input", batch) as Promise<Answer>;
      // The person sees one request for the batch: the application, and every character it would type.
      let pending: Array<{ id: string; preview: string[]; asks: Array<{ permission: string; scope: string[] }> }> = [];
      for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
        pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: typeof pending }).requests.filter((one) => one.preview.some((line) => line.includes("secret plan")));
        if (pending.length === 0) await new Promise((done_) => setTimeout(done_, 20));
      }
      expect(pending).toHaveLength(1);
      expect(pending[0]!.preview).toContain("type into gedit: “secret plan”");
      expect(pending[0]!.preview).toContain(`type into gedit: “${tail}”`);
      // Seeing gedit is allowed already: only what is missing is asked for (D7; W3B-102).
      expect(pending[0]!.asks.map((one) => one.permission).sort()).toEqual(["input.keyboard", "input.pointer"]);
      await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/approve`, { until: "once" });
      expect((await first).status).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
      /*
       * And the guard set the display checks every event against covers what the
       * person allowed once (the look checker, wave 3b's verification): the once
       * grants were spent before the guard set was made, so it covered nothing
       * of gedit and the X11 driver refused the click the person had just
       * allowed — "That window belongs to an application you were not allowed
       * to use." — while this fake, which does not read the guard, said it ran.
       */
      const once = reached("input")[0]!.guard!;
      expect(once.pointer.names ?? []).toContain("gedit");
      expect(once.keyboard.names ?? []).toContain("gedit");
      // A view loaded now draws the chip's "controlling" from it, for ten seconds (§16.2).
      const status = (await accessBroker(me(), "GET", "/access")).body as { input?: { session: string; at: string } };
      expect(status.input?.session).toBe(opened.sessionId);
      // The same batch again is asked again: once was spent; one event more is another batch.
      reset();
      const again = (await callBroker(agent, "input", { ...batch, events: [...batch.events, { type: "type", text: "!" }] })) as Answer;
      expect(again.status).toBe("refused");
      expect(reached("input")).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });

  /*
   * Only what is missing (D7; W3B-102 and W3B-55's L23, the owner's answer): a
   * person who allowed "see everything on the screen named :99" was asked
   * again, as part of *Use application*, to "see the windows of gedit", and
   * one who turned typing *Off* was asked to allow typing into it. What is
   * asked, and granted, is what the batch needs and nothing allows yet.
   */
  it("asks for, and grants, only what of Use application is missing: not what the whole screen allows, nor what a switch turned off (W3B-102)", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    const address = PRINCIPALS["an agent"]();
    const agent = { ...address, hello: { ...address.hello, client: { name: "an agent that may see the whole screen" } } };
    const turn = async (state_: "off" | "ask"): Promise<void> =>
      expect((await accessBroker(me(), "POST", "/access/controls/switches", { capability: "keyboard", state: state_ })).status).toBe(200);
    try {
      await grant({ permission: "screen.view", scope: [displayTarget(":99")], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const click = { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] };
      const asked = async (): Promise<{ id: string; asks: Array<{ permission: string; scope: string[] }> }> => {
        reset();
        const answer = (await callBroker(agent, "input", click)) as Answer;
        expect(answer.status).toBe("refused");
        expect(reached("input")).toEqual([]);
        const id = answer.error?.details?.accessRequest?.id;
        const requests = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string; asks: Array<{ permission: string; scope: string[] }> }> }).requests;
        const request = requests.find((one) => one.id === id);
        expect(request, JSON.stringify(answer)).toBeDefined();
        return request!;
      };

      // Typing switched off: not asked for, as it could not be allowed.
      await turn("off");
      const typingOff = await asked();
      expect(typingOff.asks).toEqual([{ permission: "input.pointer", scope: ["gedit"] }]);
      await accessBroker(me(), "POST", `/access/requests/${typingOff.id}/deny`, {});
      await turn("ask");

      // Seeing gedit is the whole screen's already: pointing and typing are asked for, and only they are granted.
      const missing = await asked();
      expect(missing.asks).toEqual([
        { permission: "input.pointer", scope: ["gedit"] },
        { permission: "input.keyboard", scope: ["gedit"] },
      ]);
      const grantsNow = async () => ((await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; permission: string; scope: string[] }> }).grants;
      const before = new Set((await grantsNow()).map((one) => one.id));
      expect((await accessBroker(me(), "POST", `/access/requests/${missing.id}/approve`, { until: "1h" })).status).toBe(200);
      const made_ = (await grantsNow()).filter((one) => !before.has(one.id));
      expect(made_.map((one) => [one.permission, one.scope]).sort()).toEqual([
        ["input.keyboard", ["gedit"]],
        ["input.pointer", ["gedit"]],
      ]);
      reset();
      expect(((await callBroker(agent, "input", click)) as Answer).status).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
    } finally {
      await accessBroker(me(), "POST", "/access/controls/switches", { capability: "keyboard", state: "ask" });
      done();
      await revokeAll();
      // And what the answer granted, which is not the policy's.
      const left = ((await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; scope: string[] }> }).grants;
      for (const one of left.filter((g) => g.scope.includes("gedit"))) expect((await accessBroker(me(), "DELETE", `/access/grants/${one.id}`)).status).toBe(200);
    }
  }, 20_000);

  /*
   * Allow once is once, even for two batches the agent sends together (W3B-45's
   * follow-up). The once grant was spent after the guard set was made, and the
   * guard set reads the process table, the switches and the sessions, so a
   * second batch the same as the first, sent while that went on, found the
   * grant unspent and ran too. It is spent when the batch is decided, and the
   * guard set is handed what it allowed.
   */
  it("Allow once runs one batch, even when the agent sends the same batch again while the first is being guarded", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      const batch = { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "once only" }] };
      reset();
      const first = callBroker(agent, "input", batch) as Promise<Answer>;
      let pending: Array<{ id: string; preview: string[] }> = [];
      for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
        pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: typeof pending }).requests.filter((one) => one.preview.some((line) => line.includes("once only")));
        if (pending.length === 0) await new Promise((done_) => setTimeout(done_, 20));
      }
      expect(pending).toHaveLength(1);
      // Each read of the process table now takes a while: the first batch's guard set is still being made when the second arrives.
      slowRead = 150;
      await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/approve`, { until: "once" });
      await new Promise((done_) => setTimeout(done_, 60));
      const second = callBroker(agent, "input", batch) as Promise<Answer>;
      const [one, two] = await Promise.all([first, second]);
      expect(one.status, JSON.stringify(one)).toBe("succeeded");
      expect(two.status, "the batch allowed once ran twice").not.toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
      expect(reached("input")[0]!.guard!.pointer.names ?? []).toContain("gedit");
    } finally {
      slowRead = 0;
      /*
       * Answer what this case left waiting, and move on past the budgets it
       * spent (three waiting from one server, four a minute, three refusals in
       * five minutes; W2-16): the cases after it ask from the same server.
       */
      const left = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string }> }).requests;
      for (const one of left) await accessBroker(me(), "POST", `/access/requests/${one.id}/deny`, {});
      done();
      await revokeAll();
      clock += 5 * 60_000 + 1_000;
    }
  });

  /*
   * Two batches the same, sent together, wait on one request (an identical
   * request waiting is that one, §7.4). Allowed once, each was decided again
   * under the answer with awaits between its checks, so each found the once
   * grant live and both ran: the person allowed one batch and two ran (the
   * wave 3b verification, checker "check-driver", re-checking W3B-45).
   */
  /*
   * A screenshot asked about alone (one check, not a batch) and allowed once
   * (W3B-45's single-check case, the wave 3b verification, checker
   * "check-driver"): the once grant was spent before the guard set was made,
   * so the screenshot was masked whole; and two screenshots the same, waiting
   * on one request, each found the grant live and both were taken.
   */
  it("Allow once on a screenshot shows what it allowed, once: one of two the same is taken, the other asked again", async () => {
    await revokeAll();
    const done = await watching();
    const pendingFor = async (not: string[]): Promise<string | undefined> => {
      for (let tries = 0; tries < 50; tries += 1) {
        const all = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string }> }).requests.filter((one) => !not.includes(one.id));
        if (all.length > 0) return all[0]!.id;
        await new Promise((d) => setTimeout(d, 20));
      }
      return undefined;
    };
    try {
      const agent = PRINCIPALS["an agent"]();
      const connecting = callBroker(agent, "connect", { display: ":99" }) as Promise<Answer>;
      const c = await pendingFor([]);
      await accessBroker(me(), "POST", `/access/requests/${c!}/approve`, { until: "once" });
      const opened = await connecting;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const one = callBroker(agent, "screenshot", { session: opened.sessionId }) as Promise<Answer>;
      const two = callBroker(agent, "screenshot", { session: opened.sessionId }) as Promise<Answer>;
      const r = await pendingFor([c!]);
      await new Promise((d) => setTimeout(d, 200));
      await accessBroker(me(), "POST", `/access/requests/${r!}/approve`, { until: "once" });
      const later = await pendingFor([c!, r!]);
      if (later !== undefined) await accessBroker(me(), "POST", `/access/requests/${later}/deny`, {});
      const answers = await Promise.all([one, two]);
      const taken = answers.filter((answer) => answer.status === "succeeded").length;
      expect(taken, `the screenshot allowed once was taken ${String(taken)} times`).toBe(1);
      expect(later, "the second screenshot is asked about again").toBeDefined();
      expect(reached("screenshotFrame")).toHaveLength(1);
      expect(reached("screenshotFrame")[0]!.guard!.view, "the screenshot allowed once shows the screen").not.toEqual({});
    } finally {
      const left = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string }> }).requests;
      for (const one of left) await accessBroker(me(), "POST", `/access/requests/${one.id}/deny`, {});
      done();
      await revokeAll();
      clock += 11 * 60_000;
    }
  });

  it("Allow once runs one of two identical batches that wait on the one request, and asks again for the other", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      const batch = { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "twice waiting" }] };
      reset();
      const first = callBroker(agent, "input", batch) as Promise<Answer>;
      const second = callBroker(agent, "input", batch) as Promise<Answer>;
      let pending: Array<{ id: string; preview: string[] }> = [];
      for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
        pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: typeof pending }).requests.filter((one) => one.preview.some((line) => line.includes("twice waiting")));
        if (pending.length === 0) await new Promise((done_) => setTimeout(done_, 20));
      }
      expect(pending).toHaveLength(1);
      await new Promise((done_) => setTimeout(done_, 200));
      await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/approve`, { until: "once" });
      // The batch that found the once spent is asked about again: the person says no this time.
      let again: Array<{ id: string; preview: string[] }> = [];
      for (let tries = 0; tries < 50 && again.length === 0; tries += 1) {
        again = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: typeof again }).requests.filter((one) => one.id !== pending[0]!.id && one.preview.some((line) => line.includes("twice waiting")));
        if (again.length === 0) await new Promise((done_) => setTimeout(done_, 20));
      }
      for (const one of again) await accessBroker(me(), "POST", `/access/requests/${one.id}/deny`, {});
      const [one, two] = await Promise.all([first, second]);
      const ran = [one, two].filter((answer) => answer.status === "succeeded").length;
      expect(ran, `the batch allowed once ran ${String(ran)} times: ${JSON.stringify([one.status, two.status])}`).toBe(1);
      expect(reached("input")).toHaveLength(1);
      expect(again, "the second batch is asked about again").toHaveLength(1);
    } finally {
      const left = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string }> }).requests;
      for (const one of left) await accessBroker(me(), "POST", `/access/requests/${one.id}/deny`, {});
      done();
      await revokeAll();
      clock += 5 * 60_000 + 1_000;
    }
  });

  /*
   * W3B-05 (wave 3b's scenario 1 in the X11 image): the person allowed the
   * agent's first screenshot — "see everything on the screen named :99" —
   * and the approval made input.pointer and input.keyboard grants on the
   * whole display too, *Use an application*'s bundle applied to no
   * application: every click and keystroke after it ran without a request.
   */
  it("allows what the person read when they allow a display session: seeing it, and no input (W3B-05)", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      const opening = callBroker(agent, "connect", { display: ":99" }) as Promise<Answer>;
      let pending: Array<{ id: string; asks: Array<{ permission: string; scope: string[] }> }> = [];
      for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
        pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: typeof pending }).requests.filter((one) => one.asks.some((ask) => ask.permission === "screen.view" && ask.scope.some((entry) => entry.startsWith("display:"))));
        if (pending.length === 0) await new Promise((done_) => setTimeout(done_, 20));
      }
      expect(pending).toHaveLength(1);
      const approved = (await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/approve`, { until: "disconnect" })).body as { grants?: Array<{ permission: string; scope: string[] }> };
      expect(approved.grants?.map((one) => one.permission)).toEqual(["screen.view"]);
      const opened = await opening;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const click = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(click.status, JSON.stringify(click)).toBe("refused");
      expect(reached("input")).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });

  it("keeps the input batch in the audit as one entry: points, applications, outcomes, typed text as its length", async () => {
    const log = (await accessBroker(me(), "GET", "/access/log")).body as { entries: Array<{ kind: string; operation?: { events?: Array<Record<string, unknown>> } }> };
    const batches = log.entries.filter((one) => one.kind === "input");
    expect(batches.length).toBeGreaterThan(0);
    const typed = batches.flatMap((one) => one.operation?.events ?? []).filter((one) => one["type"] === "type");
    expect(typed).toContainEqual(expect.objectContaining({ length: 11, outcome: "succeeded" }));
    expect(typed.every((one) => one["text"] === undefined)).toBe(true);
    expect(JSON.stringify(log)).not.toContain("secret plan");
    expect(batches.flatMap((one) => one.operation?.events ?? []).some((one) => Array.isArray(one["at"]))).toBe(true);
  });

  it("during a stop of everyone, refuses a display connect, input and a screenshot to all but the person on the app (W3A-17)", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      const mine = (await callBroker(me(), "connect", { display: ":99" })) as Answer;
      await accessBroker(me(), "POST", "/access/stop", {});
      reset();
      for (const [who, address] of [["an agent", agent], ["the person's terminal", me()], ["an unattributed script", PRINCIPALS["an unattributed script"]()]] as const) {
        const session = who === "an agent" ? opened.sessionId : mine.sessionId;
        for (const [operation, args] of [
          ["connect", { display: ":99" }],
          ["input", { session, events: [{ type: "click", at: { x: 100, y: 100 } }] }],
          ["screenshot", { session }],
        ] as const) {
          const answer = (await callBroker(address, operation, args)) as Answer;
          expect(answer.status, `${who} ${operation}: ${JSON.stringify(answer)}`).toBe("refused");
        }
      }
      expect(reached("input")).toEqual([]);
      expect(reached("screenshotFrame")).toEqual([]);
      const app = (await callBroker(PRINCIPALS["the person on the app"](), "connect", { display: ":99" })) as Answer;
      expect(app.status, JSON.stringify(app)).toBe("succeeded");
    } finally {
      await accessBroker(me(), "POST", "/access/resume", { at: readStop(state).at });
      done();
      await revokeAll();
    }
  });

  /*
   * One agent, one queue (design §12.1; CA-K06): an MCP host calls tools in
   * parallel, and the agent's second call was refused CONTROL_BUSY by its own
   * first. Shown failing with `waitTurn` answering at once: the second call is
   * refused, naming the agent itself.
   */
  /*
   * A caller that goes away mid-call cancels it (design §8). In wave 3b's
   * scenario 10 a batch holding a button ran on to its end — 8 s — after its
   * agent's host was killed: nothing told the broker until the agent's record
   * lapsed.
   */
  it("answers a batch a stop cut short event by event, not as unknown (W3B-84 F8)", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      slowInput = 5_000;
      const running = callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 1, y: 1 } }, { type: "type", text: "a" }, { type: "click", at: { x: 2, y: 2 } }] }) as Promise<Answer>;
      await new Promise((resolved) => setTimeout(resolved, 300));
      await accessBroker(me(), "POST", "/access/stop", {});
      const answer = (await running) as Answer & { result?: { outcomes?: Array<{ status: string; code?: string }> } };
      expect(JSON.stringify(answer)).not.toContain("OUTCOME_UNKNOWN");
      expect(JSON.stringify(answer)).toContain("ACCESS_STOPPED");
      expect(JSON.stringify(answer)).toContain("not-run");
    } finally {
      slowInput = 0;
      await accessBroker(me(), "POST", "/access/resume", { at: readStop(state).at });
      done();
      await revokeAll();
    }
  });

  // W5-150: a batch waiting on its request when agents are stopped is told so, not to wait for a person.
  it("tells a batch whose request a stop withdrew that agents are stopped (W5-150)", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      reset();
      const waiting = callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] }) as Promise<Answer>;
      let asked: string | undefined;
      for (let tries = 0; tries < 100 && asked === undefined; tries += 1) {
        asked = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests?: Array<{ id: string }> }).requests?.[0]?.id;
        if (asked === undefined) await new Promise((resolved) => setTimeout(resolved, 10));
      }
      expect(asked).toMatch(/^ar_/);
      await accessBroker(me(), "POST", "/access/stop", {});
      const answer = await waiting;
      expect(answer.status).toBe("refused");
      expect(answer.error?.code).toBe("ACCESS_STOPPED");
      expect(answer.error?.next?.kind).toBe("do-not-retry");
      expect(reached("input")).toEqual([]);
    } finally {
      await accessBroker(me(), "POST", "/access/resume", { at: readStop(state).at });
      done();
      await revokeAll();
    }
  });

  it("cancels a batch whose caller went away, rather than running it to its end", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      slowInput = 5_000;
      cancelledInput.length = 0;
      const { connection } = await helloBroker(agent);
      const gone = new AbortController();
      const started = Date.now();
      const sent = fetch(`${agent.url}/op`, {
        method: "POST",
        headers: { authorization: `Bearer ${agent.token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
        body: JSON.stringify({ operation: "input", args: { session: opened.sessionId, events: [{ type: "click", at: { x: 1, y: 1 } }] } }),
        signal: gone.signal,
      }).catch(() => undefined);
      await new Promise((resolved) => setTimeout(resolved, 300));
      gone.abort();
      await sent;
      for (let tries = 0; tries < 100 && cancelledInput.length === 0; tries += 1) await new Promise((resolved) => setTimeout(resolved, 20));
      expect(cancelledInput).toEqual([true]);
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      slowInput = 0;
      done();
      await revokeAll();
    }
  });

  /*
   * And one that goes away while a person is asked about its batch (wave 3b's
   * verification, in the X11 image): an agent asked to type into leafpad, its
   * host and its MCP server were killed while the request waited, and the
   * person then allowed it — and the batch ran, typing every character, for an
   * agent that was gone. The broker listened for its caller going away only
   * once the call had been admitted, and a call is admitted after the person's
   * answer; so the session's input got a signal that had not fired, and the
   * driver's refusal of a batch cancelled before it is sent (W3A-32) never came
   * into it.
   */
  it("sends nothing of a batch whose caller went away while a person was asked, though the person then allows it", async () => {
    await revokeAll();
    const done = await watching();
    try {
      // Past the minute the cases before it asked the person in, so its request is not held back by their count.
      clock += 2 * 3_600_000;
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      reset();
      cancelledInput.length = 0;
      const { connection } = await helloBroker(agent);
      const gone = new AbortController();
      const batch = { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "after the agent left" }] };
      const sent = fetch(`${agent.url}/op`, {
        method: "POST",
        headers: { authorization: `Bearer ${agent.token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
        body: JSON.stringify({ operation: "input", args: batch }),
        signal: gone.signal,
      }).catch(() => undefined);
      let pending: Array<{ id: string; preview: string[] }> = [];
      for (let tries = 0; tries < 100 && pending.length === 0; tries += 1) {
        pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: typeof pending }).requests.filter((one) => one.preview.some((line) => line.includes("after the agent left")));
        if (pending.length === 0) await new Promise((resolved) => setTimeout(resolved, 20));
      }
      expect(pending).toHaveLength(1);
      // The caller goes away while the person reads the request; then the person allows it.
      gone.abort();
      await sent;
      await new Promise((resolved) => setTimeout(resolved, 200));
      await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/approve`, { until: "disconnect" });
      for (let tries = 0; tries < 50 && reached("input").length === 0; tries += 1) await new Promise((resolved) => setTimeout(resolved, 20));
      // Nothing is sent: the session is not asked to run it, or is asked with its cancellation already fired, which a driver refuses whole (W3A-32).
      expect(cancelledInput, "a batch ran for a caller that had gone").not.toContain(false);
    } finally {
      done();
      await revokeAll();
    }
  });

  it("runs two calls one agent sends at once, in the order they came, and refuses another agent's meanwhile", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.pointer"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      slowInput = 300;
      finished.length = 0;
      const first = callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 1, y: 1 } }] }) as Promise<Answer>;
      await new Promise((resolved) => setTimeout(resolved, 50));
      const second = callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 2, y: 2 } }] }) as Promise<Answer>;
      await new Promise((resolved) => setTimeout(resolved, 50));
      // Another agent, on the same display, while the first agent's call holds it.
      const other = { ...PRINCIPALS["an agent"](), hello: { ...PRINCIPALS["an agent"]().hello, client: { name: "another agent" } } };
      const theirs = (await callBroker(other, "connect", { display: ":99" })) as Answer;
      const busy = (await callBroker(other, "input", { session: theirs.sessionId, events: [{ type: "click", at: { x: 3, y: 3 } }] })) as Answer;
      const [one, two] = await Promise.all([first, second]);
      expect(one.status, JSON.stringify(one)).toBe("succeeded");
      expect(two.status, JSON.stringify(two)).toBe("succeeded");
      expect(finished.slice(0, 2)).toEqual([JSON.stringify([{ type: "click", at: { x: 1, y: 1 } }]), JSON.stringify([{ type: "click", at: { x: 2, y: 2 } }])]);
      expect(busy.status, JSON.stringify(busy)).toBe("refused");
      expect(busy.error?.code).toBe("CONTROL_BUSY");
      /*
       * What the other agent can do, and nothing it cannot (W3B-62): the
       * sentence named "operation op_…" and said "Wait or request handoff",
       * which no tool offers.
       */
      expect(busy.error?.message).not.toMatch(/op_|handoff/i);
      expect(busy.error?.message).toMatch(/Wait for it to finish, then try again\./);
    } finally {
      slowInput = 0;
      done();
      await revokeAll();
    }
  });

  /*
   * CA-K11: a button one agent holds across calls. Another agent's input on
   * that display would land in the middle of the drag, so it is refused, and
   * told to wait; the holder's own refused call, and a call of its that asks
   * a person, let go of it first — the person's answer can take minutes.
   */
  it("refuses another agent's input while one holds a button down across calls, naming the holder, until it lets go (CA-K11)", async () => {
    await revokeAll();
    const done = await watching();
    const agent = PRINCIPALS["an agent"]();
    let opened: Answer | undefined;
    try {
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      const pressed = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "down", at: { x: 100, y: 100 } }] })) as Answer;
      expect(pressed.status, JSON.stringify(pressed)).toBe("succeeded");
      const other = { ...PRINCIPALS["an agent"](), hello: { ...PRINCIPALS["an agent"]().hello, client: { name: "another agent" } } };
      const theirs = (await callBroker(other, "connect", { display: ":99" })) as Answer;
      reset();
      const busy = (await callBroker(other, "input", { session: theirs.sessionId, events: [{ type: "click", at: { x: 3, y: 3 } }] })) as Answer;
      expect(busy.status, JSON.stringify(busy)).toBe("refused");
      expect(busy.error?.code).toBe("CONTROL_BUSY");
      expect(busy.error?.message).toMatch(/is holding the left mouse button down on this screen.*Wait a few seconds for it to let go, then try again\./);
      expect(reached("input")).toEqual([]);
      // Nor did the other agent's refusal let go of the holder's button: it is not theirs.
      expect(reached("letGo")).toEqual([]);
      // The holder moves and lets go; then the other agent's call runs.
      const moved = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "move", at: { x: 200, y: 200 } }] })) as Answer;
      expect(moved.status, JSON.stringify(moved)).toBe("succeeded");
      const up = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "up" }] })) as Answer;
      expect(up.status, JSON.stringify(up)).toBe("succeeded");
      const after = (await callBroker(other, "input", { session: theirs.sessionId, events: [{ type: "click", at: { x: 3, y: 3 } }] })) as Answer;
      expect(after.status, JSON.stringify(after)).toBe("succeeded");
      await callBroker(other, "close", { session: theirs.sessionId });
    } finally {
      // Closed, so a button left down by a failure here holds no other test's display.
      if (opened !== undefined) await callBroker(agent, "close", { session: opened.sessionId });
      done();
      await revokeAll();
    }
  });

  /*
   * W4-06: a held session has readers besides its holder. A person's call
   * on an agent's session reaches the surface as the agent's own does; only
   * the holder's starts the held button's idle time again.
   */
  it("starts a held button's idle time again on the holder's calls, not on a person reading the session (W4-06)", async () => {
    await revokeAll();
    const done = await watching();
    const agent = PRINCIPALS["an agent"]();
    let opened: Answer | undefined;
    try {
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "down", at: { x: 100, y: 100 } }] });
      reset();
      const read = (await callBroker(me(), "screenshot", { session: opened.sessionId })) as Answer;
      expect(read.status, JSON.stringify(read)).toBe("succeeded");
      expect(reached("screenshotFrame")).toHaveLength(1);
      expect(reached("touchHeld")).toEqual([]);
      const own = (await callBroker(agent, "screenshot", { session: opened.sessionId })) as Answer;
      expect(own.status, JSON.stringify(own)).toBe("succeeded");
      expect(reached("touchHeld")).toHaveLength(1);
    } finally {
      if (opened !== undefined) await callBroker(agent, "close", { session: opened.sessionId });
      done();
      await revokeAll();
    }
  });

  it("lets go of a held button before a person is asked about the holder's call, and when the holder's call is refused (CA-K11)", async () => {
    await revokeAll();
    let done = await watching();
    const agent = PRINCIPALS["an agent"]();
    let opened: Answer | undefined;
    try {
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "down", at: { x: 100, y: 100 } }] });
      reset();
      // A click on the terminal is asked about: the button goes before the question does.
      const asked = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 900, y: 100 } }] })) as Answer;
      expect(asked.status).toBe("refused");
      expect(reached("letGo").map((one) => one.why)).toEqual(["asking"]);
      expect(reached("input")).toEqual([]);
      // Held again, then refused with nobody watching: the refusal lets go of it.
      await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "down", at: { x: 100, y: 100 } }] });
      done();
      done = () => undefined;
      reset();
      // The broker sees the view go a moment later; until then a move runs, and the button stays down.
      let refused: Answer | undefined;
      for (let tries = 0; tries < 40 && refused?.status !== "refused"; tries += 1) {
        refused = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "move", at: { x: 120, y: 120 } }] })) as Answer;
        if (refused.status !== "refused") await new Promise((resolved) => setTimeout(resolved, 50));
      }
      expect(refused?.status, JSON.stringify(refused)).toBe("refused");
      expect(reached("letGo").map((one) => one.why)).toEqual(["refused"]);
    } finally {
      if (opened !== undefined) await callBroker(agent, "close", { session: opened.sessionId });
      done();
      await revokeAll();
    }
  });

  it("still opens a page for the same principals, so the rule is the display's and not everything's", async () => {
    reset();
    const answer = (await callBroker(PRINCIPALS["the person's terminal"](), "connect", { url: "https://example.com/" })) as Answer;
    expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
    expect(made).toEqual(["playwright"]);
  });

  it("says which calls reach the display: a display connect, and input, a screenshot or a snapshot of a display session", () => {
    const sessions = new Map<string, { adapter: string; targetId?: string }>([
      ["s_display", { adapter: "display", targetId: "display:primary" }],
      ["s_target", { adapter: "atspi", targetId: "display:primary" }],
      ["s_page", { adapter: "playwright" }],
    ]);
    const ctx = { sessions: { get: (id: string) => sessions.get(id) } } as unknown as Parameters<typeof reachesTheDisplay>[0];
    expect(reachesTheDisplay(ctx, "screenshot", { session: "s_display" })).toBe(true);
    expect(reachesTheDisplay(ctx, "screenshot", { session: "s_target" })).toBe(true);
    expect(reachesTheDisplay(ctx, "snapshot", { session: "s_display" })).toBe(true);
    expect(reachesTheDisplay(ctx, "screenshot", { session: "s_page" })).toBe(false);
    expect(reachesTheDisplay(ctx, "screenshot", { session: "s_gone" })).toBe(false);
    expect(reachesTheDisplay(ctx, "input", { session: "s_display" })).toBe(true);
    expect(reachesTheDisplay(ctx, "input", { session: "s_page" })).toBe(false);
    expect(reachesTheDisplay(ctx, "connect", { display: "primary" })).toBe(true);
    expect(reachesTheDisplay(ctx, "connect", { url: "https://example.com/" })).toBe(false);
    expect(reachesTheDisplay(ctx, "connect", { app: "TextEdit", adapter: "atspi" })).toBe(false);
  });
});

/*
 * A secret a batch declared, in the request a person reads (W3A-72 crossed
 * with CA-K05; the wave 3b verification's re-check, recheck-words). The
 * request's event withholds a declared secret with `withoutSecrets` — in any
 * case of its letters, and however an address encodes it (W1B-22, W3A-72) —
 * and the request kept for a view that opens later, or lists what waits,
 * withheld it only as written: an agent that declared "Tok3nXYZ" and typed
 * "TOK3NXYZ" had the event say "[secret]" and the list "TOK3NXYZ".
 */
describe("a secret a batch declared, in the request a person reads", () => {
  const waitingWith = async (marker: string): Promise<Array<{ id: string; preview: string[] }>> => {
    let pending: Array<{ id: string; preview: string[] }> = [];
    for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
      pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: typeof pending }).requests.filter((one) => one.preview.some((line) => line.includes(marker)));
      if (pending.length === 0) await new Promise((done_) => setTimeout(done_, 20));
    }
    return pending;
  };

  /** An agent of a configuration of its own: the requests the cases above leave waiting are another's, and count against theirs. */
  const secretive = (name: string) => {
    const address = PRINCIPALS["an agent"]();
    return { ...address, hello: { ...address.hello, client: { name } } };
  };

  it("is withheld from the request a view loads as from its event: in any case of its letters (W3A-72)", async () => {
    // Past the minute in which the cases above asked for this server four times.
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const agent = secretive("an agent that types a secret");
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      reset();
      const call = callBroker(agent, "input", { session: opened.sessionId, secrets: ["Tok3nXYZ"], events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "CASES Tok3nXYZ TOK3NXYZ tok3nxyz" }] }) as Promise<Answer>;
      const pending = await waitingWith("CASES");
      expect(pending).toHaveLength(1);
      expect(pending[0]!.preview).toContain("type into gedit: “CASES [secret] [secret] [secret]”");
      await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/deny`, {});
      expect((await call).status).toBe("refused");
      expect(reached("input")).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });

  /*
   * What a person allows is what they read (design §7.1; W2-21, W2U-30). A
   * secret may hide what a batch types, and nothing else: one declared as the
   * application's name — in any case, since W3A-72 — had the person's views
   * read "click in [secret]" and "type into [secret]: “rm -rf ~”", and their
   * asks "[secret]", while Allow granted the real application. A single call
   * that declares what it asks for secret is refused and asks nothing; a
   * batch was asked about.
   */
  it("may hide only what the batch types: one that hides the application or the words is refused, and nothing asked (W2-21)", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const agent = secretive("an agent that hides where it types");
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const events = [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "HIDDEN rm -rf ~" }];
      for (const secrets of [["gedit"], ["GEDIT"], ["type into"], ["edit: “HID"]]) {
        reset();
        const answer = (await callBroker(agent, "input", { session: opened.sessionId, secrets, events })) as Answer;
        expect(answer.status, JSON.stringify(secrets)).toBe("refused");
        expect(answer.error?.code, JSON.stringify(secrets)).toBe("INVALID_ARGUMENT");
        expect(answer.error?.next?.kind).toBe("do-not-retry");
        expect(answer.error?.details?.accessRequest).toBeUndefined();
        expect(reached("input")).toEqual([]);
      }
      const asked = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ preview: string[] }> }).requests;
      expect(asked.filter((one) => one.preview.some((line) => line.includes("HIDDEN") || line.includes("[secret]")))).toEqual([]);
      // A secret it only types is withheld, and the batch asked about.
      const call = callBroker(agent, "input", { session: opened.sessionId, secrets: ["rm -rf"], events }) as Promise<Answer>;
      const pending = await waitingWith("HIDDEN");
      expect(pending).toHaveLength(1);
      expect(pending[0]!.preview).toEqual(["click in gedit", "type into gedit: “HIDDEN [secret] ~”"]);
      await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/deny`, {});
      expect((await call).status).toBe("refused");
      expect(reached("input")).toEqual([]);
    } finally {
      done();
      await revokeAll();
    }
  });

  /*
   * The request's event and the request kept say the same (W3B-28's
   * re-check, check-broker). The preview is kept with the secrets withheld
   * already; the event withheld them again, and a second secret could then
   * match across the first's "[secret]" and the words after it — so with
   * "] in gedit" and then "Zq9" declared, the live views read "press
   * [secret[secret]", where the keys went unsaid, while the list read "press
   * [secret] in gedit" and nothing was refused.
   */
  it("is the same in the request's event as in the request kept, whatever a second secret matches", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const stop = new AbortController();
    const response = await openAccessEvents(me(), stop.signal, "watch");
    let said = "";
    const reader = response.body!.getReader();
    void (async () => {
      try {
        for (;;) {
          const { done: ended, value } = await reader.read();
          if (ended) return;
          said += new TextDecoder().decode(value);
        }
      } catch {
        // Ended by the test.
      }
    })();
    try {
      const agent = secretive("an agent with two secrets");
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      reset();
      const call = callBroker(agent, "input", { session: opened.sessionId, secrets: ["] in gedit", "Zq9"], events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "key", keys: "Zq9" }] }) as Promise<Answer>;
      const pending = await waitingWith("press ");
      expect(pending).toHaveLength(1);
      const event = async (): Promise<{ preview: string[] } | undefined> => {
        for (const until = Date.now() + 3_000; Date.now() < until; await new Promise((resolved) => setTimeout(resolved, 20))) {
          const line = said.split("\n").find((one) => one.startsWith("data:") && one.includes('"access.requested"') && one.includes(pending[0]!.id));
          if (line !== undefined) return (JSON.parse(line.slice("data:".length)) as { request: { preview: string[] } }).request;
        }
        return undefined;
      };
      expect((await event())?.preview).toEqual(pending[0]!.preview);
      expect(pending[0]!.preview).toContain("press [secret] in gedit");
      await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/deny`, {});
      expect((await call).status).toBe("refused");
    } finally {
      stop.abort();
      await revokeAll();
    }
  });
});

/*
 * What an agent reads of its own request (design §7.3; the wave 3b
 * verification, checker "break", W3B-34). A batch's request names every
 * application the batch would touch — which the broker found under the
 * agent's points, not in its words — and the agent read it back whole: an
 * agent that may see one editor clicked where the screenshot masked a
 * terminal, and `access_status` answered scope ["xterm"] and "xterm runs
 * commands as you…", so a request taught it what else was open. The person
 * reads the request whole; the agent reads what it may see, and "a window
 * not shared with you" for the rest.
 *
 * But a terminal is named (YB-25; the owner, 2026-11-11, reversing W3B-34 for
 * terminals): masked, the owner's harness asked them to let an agent "type
 * into a window not shared with you", and it was their own terminal.
 */
describe("what an agent reads of its own request", () => {
  type Asked = { id: string; status: string; expiresAt: string; preview: string[]; asks: Array<{ permission: string; scope: string[] }> };

  it("names a terminal it may not see as the person's terminal, while the person reads it whole (W3B-34, YB-25)", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const address = PRINCIPALS["an agent"]();
      const agent = { ...address, hello: { ...address.hello, client: { name: "an agent that clicks where it may not look" } } };
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      // The editor it may see, then the terminal it may not, and typing there.
      const events = [{ type: "click", at: { x: 100, y: 100 } }, { type: "click", at: { x: 900, y: 100 } }, { type: "type", text: "ls" }];
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events })) as Answer;
      expect(answer.status).toBe("refused");
      expect(answer.error?.next?.kind).toBe("wait-for-person");
      expect(reached("input")).toEqual([]);
      const id = answer.error?.details?.accessRequest?.id;
      expect(id).toMatch(/^ar_/);

      // The person reads every application it would touch, and what a terminal allows.
      const theirs = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests.find((one) => one.id === id);
      expect(theirs?.preview).toEqual(["xterm runs commands as you: allowing it allows everything you can do.", "click in gedit", "click in xterm", "type into xterm: “ls”"]);
      expect(theirs?.asks.filter((one) => one.scope.includes("xterm")).map((one) => one.permission)).toEqual(["screen.view", "input.pointer", "input.keyboard"]);
      const status = ((await accessBroker(me(), "GET", "/access")).body as { requests: Asked[] }).requests.find((one) => one.id === id);
      expect(status?.preview).toEqual(theirs?.preview);

      // The agent reads what it may see, that its request is waiting, and the terminal as the person's terminal: what typing there means.
      const mine = ((await accessBroker(agent, "GET", "/access")).body as { requests: Asked[] }).requests.find((one) => one.id === id);
      expect(mine, "its own request is listed").toBeDefined();
      expect(JSON.stringify(mine)).not.toContain("not shared with you");
      expect(mine?.status).toBe("pending");
      expect(mine?.expiresAt).toBe(theirs?.expiresAt);
      expect(mine?.preview).toEqual(["click in gedit", "click in your terminal (xterm)", "type into your terminal (xterm): “ls”", TERMINAL_NOTE]);
      expect(mine?.asks).toEqual([
        // Seeing gedit is allowed already: not asked again (W3B-102).
        { permission: "input.pointer", scope: ["gedit"] },
        { permission: "input.keyboard", scope: ["gedit"] },
        { permission: "screen.view", scope: ["your terminal (xterm)"] },
        { permission: "input.pointer", scope: ["your terminal (xterm)"] },
        { permission: "input.keyboard", scope: ["your terminal (xterm)"] },
      ]);

      // Withdrawing it answers the same.
      const withdrawn = await accessBroker(agent, "POST", `/access/requests/${id!}/deny`, {});
      expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200);
      expect((withdrawn.body as { request: Asked }).request.status).toBe("denied");
      expect(JSON.stringify(withdrawn.body)).toContain("your terminal (xterm)");
      expect(JSON.stringify(withdrawn.body)).not.toContain("not shared with you");
    } finally {
      done();
      await revokeAll();
    }
  });

  /*
   * YB-25 (UAT 2 of c80b81c7, row 5; the owner, 2026-11-11): with a handover
   * in the harness, typing into the terminal in front raised a form whose
   * first lines said "type into a window not shared with you: “echo hi”",
   * and the owner allowed typing into their own terminal. The terminal note
   * of YB-19 was under "… (+10 more lines)". What the harness is handed, what
   * `access_status` says and what the record keeps now name the terminal by
   * what is in front, and say what typing there means.
   */
  it("still asks a harness under a handover about the password manager in front, in its held ask, its access_status and the record (YB-25)", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    const agent = { url: broker.url, token, instance: `harness-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "claude-code" }, pid: 100, harness: { form: true } } };
    const answers: Array<Promise<unknown>> = [];
    const answer = (request: string, body: Record<string, unknown>): void => {
      answers.push(new Promise((settled) => setTimeout(() => void accessBroker(agent, "POST", `/access/requests/${request}/answer`, body).then(settled, settled), 20)));
    };
    try {
      // Handed over, in the harness, on its first connect.
      const opened = (await callBroker(agent, "connect", { display: ":99" }, undefined, { onHeld: (request: string) => answer(request, { answer: "handover" }) })) as Answer;
      await Promise.all(answers.splice(0));
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      // Yam 0.2.13: a handover covers a terminal now; what it leaves asked is the ask set, so a password manager is in front, with the keyboard.
      right = PASSWORDS;
      keyboardAt = 1;
      const held: Array<{ request: string; ask?: AskerView }> = [];
      const typed = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "echo hi" }] }, undefined, {
        onHeld: (request: string, ask?: AskerView) => {
          held.push({ request, ...(ask === undefined ? {} : { ask }) });
          answer(request, { answer: "deny" });
        },
      })) as Answer;
      await Promise.all(answers.splice(0));
      expect(typed.status, JSON.stringify(typed)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      const ask = held[0]!.ask!;
      // What the harness's form is made from: a window it may not see, as W3B-34 says one (YB-25 names terminals only), and its category.
      expect(ask.preview[0]).toBe("type into a window not shared with you: “echo hi”");
      expect(ask.preview).not.toContain(TERMINAL_NOTE);
      expect(JSON.stringify(ask)).not.toMatch(/keepassxc/i);
      expect(ask.asks.find((one) => one.permission === "input.keyboard")?.scope).toEqual(["a window not shared with you"]);
      expect(ask.sensitive).toEqual(["credentials"]);
      expect(ask.handover).toBeUndefined();

      // access_status reads the same words.
      const request = held[0]!.request;
      const mine = ((await accessBroker(agent, "GET", "/access")).body as { requests: Array<{ id: string; preview: string[] }> }).requests.find((one) => one.id === request);
      expect(mine?.preview).toEqual(ask.preview);

      // And the record keeps what the harness was told, with the application's category.
      type Entry = { kind: string; detail?: { event?: string; request?: string; told?: Array<{ permission: string; scope: string[] }>; sensitive?: string[]; asks?: Array<{ permission: string; scope: string[] }> } };
      const entries = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Entry[] }).entries.filter((one) => one.kind === "access" && one.detail?.request === request);
      expect(entries.map((one) => one.detail?.event)).toEqual(["access.requested", "access.decided"]);
      for (const one of entries) {
        expect(one.detail?.asks?.find((asked) => asked.permission === "input.keyboard")?.scope).toEqual(["KeePassXC"]);
        expect(one.detail?.told?.find((asked) => asked.permission === "input.keyboard")?.scope).toEqual(["a window not shared with you"]);
        expect(one.detail?.sensitive).toEqual(["credentials"]);
      }
    } finally {
      right = TERMINAL;
      keyboardAt = 0;
      await goodbyeBroker(agent);
      done();
      await revokeAll();
    }
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): a handover covers a terminal now, so typing into the one in front is sent with no ask.
  it("types into the terminal in front for a harness under a handover, asking nothing (0.2.13; was YB-25's ask)", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    const agent = { url: broker.url, token, instance: `harness-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "claude-code" }, pid: 100, harness: { form: true } } };
    const answers: Array<Promise<unknown>> = [];
    const answer = (request: string, body: Record<string, unknown>): void => {
      answers.push(new Promise((settled) => setTimeout(() => void accessBroker(agent, "POST", `/access/requests/${request}/answer`, body).then(settled, settled), 20)));
    };
    try {
      const opened = (await callBroker(agent, "connect", { display: ":99" }, undefined, { onHeld: (request: string) => answer(request, { answer: "handover" }) })) as Answer;
      await Promise.all(answers.splice(0));
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      keyboardAt = 1;
      const held: string[] = [];
      const typed = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "echo hi" }] }, undefined, {
        onHeld: (request: string) => {
          held.push(request);
          answer(request, { answer: "deny" });
        },
      })) as Answer;
      await Promise.all(answers.splice(0));
      expect(typed.status, JSON.stringify(typed)).toBe("succeeded");
      expect(held).toEqual([]);
      expect(reached("input")).toHaveLength(1);
    } finally {
      keyboardAt = 0;
      await goodbyeBroker(agent);
      done();
      await revokeAll();
    }
  });

  /*
   * The terminal a person's view runs in is masked whatever a grant names
   * (§10.2), so an agent that may see terminals by name is not told that one
   * of them is that terminal (W3B-34). And no answer lets an agent reach it:
   * the guard refuses it whatever the person says, so it is refused before
   * the person is asked (W5-86). On GNOME's Xorg desktop (p3, w510d) the
   * person was asked to let an agent type into the terminal running the
   * watch, allowed it, and the guard refused it after.
   */
  it("refuses the terminal a person's view runs in before asking, and tells the agent why without naming it (W3B-34; W5-86)", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const address = PRINCIPALS["an agent"]();
      const agent = { ...address, hello: { ...address.hello, client: { name: "an agent that may see terminals" } } };
      await grant({ permission: "screen.view", scope: ["xterm"], agent: "*" });
      // The person's watch (30) is what owns the window on the right.
      right = { pid: 30, start: "t30", executable: "/usr/bin/xterm", name: "xterm", ancestors: ["30@t30", "10@t10", "1@t1"] };
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const pendingBefore = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests.length;
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 900, y: 100 } }] })) as Answer;
      expect(answer.status).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(answer.error?.details?.accessRequest, JSON.stringify(answer)).toBeUndefined();
      expect(((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests.length).toBe(pendingBefore);
      expect(JSON.stringify(answer.error)).toContain("where a person answers Yam's requests");
      expect(JSON.stringify(answer.error)).toContain("do-not-retry");
      expect(JSON.stringify(answer)).not.toMatch(/xterm|terminal|runs commands/i);
    } finally {
      right = TERMINAL;
      done();
      await revokeAll();
    }
  });

  /*
   * One program, many windows (W5-491): gnome-terminal-server draws every
   * GNOME Terminal window, as Terminal and iTerm2 do every one of theirs, so
   * while `yam access watch` runs in one of them the guard refuses them all —
   * Yam cannot tell which window shows the watch: a tab moves to another
   * window after its shell started, so the `WINDOWID` it was given goes stale,
   * and a title is what a program writes. On GNOME (g3+2) a click into
   * another GNOME Terminal window was refused as "the window where a person
   * answers Yam's requests", which it was not. Both windows stay refused; the
   * sentence says what is true of each.
   */
  it("refuses every window of the program a person's view runs in, and says it cannot tell which one they answer in (W5-491)", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const address = PRINCIPALS["an agent"]();
      const agent = { ...address, hello: { ...address.hello, client: { name: "an agent that may see terminals" } } };
      await grant({ permission: "screen.view", scope: ["GNOME Terminal"], agent: "*" });
      // gnome-terminal-server (30) owns the watch's window and the other one: both are on the right.
      right = { pid: 30, start: "t30", executable: "/usr/libexec/gnome-terminal-server", name: "gnome-terminal-server", ancestors: ["30@t30", "10@t10", "1@t1"] };
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      for (const at of [{ x: 700, y: 100 }, { x: 1200, y: 700 }]) {
        const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at }] })) as Answer;
        expect(answer.status).toBe("refused");
        const message = answer.error?.message ?? "";
        // Not "the window where a person answers": of the other window, that is not so.
        expect(message, message).not.toMatch(/^That would reach the window where/);
        expect(message).toContain("where a person answers Yam's requests");
        expect(message).toContain("cannot tell which of its windows");
        expect(JSON.stringify(answer)).not.toMatch(/gnome|terminal|runs commands/i);
      }
      expect(reached("input")).toEqual([]);
    } finally {
      right = TERMINAL;
      done();
      await revokeAll();
    }
  });

  /*
   * The hand that allowed it (W5-419; CC-16; the owner, 2026-11-03: "Wait,
   * then run"). On X11 (g3+2) a call held on a request was refused
   * CONTROL_BUSY as the person answered it: the watch's o reached the X
   * server 17 ms before the request was decided, and a person's key pauses
   * agent input for 3 s. The watch said agents' clicks and keys wait; the act
   * the person allowed did not happen. Now the allowed act waits until their
   * hands have been off the keyboard and mouse for the grace, then runs —
   * and nothing is sent inside it: the display refuses there as before, and
   * the broker waits again. A stop during the wait ends it at once; the
   * call's deadline bounds it. The wait is the test's to end (`handWaits`).
   */
  describe("an act the person has just allowed waits out their hand, then runs (W5-419)", () => {
    const rows: Array<Record<string, unknown>> = [];
    let stream: AbortController | undefined;
    const listen = async (): Promise<void> => {
      stream = new AbortController();
      const response = await openAccessEvents(me(), stream.signal, "watch");
      expect(response.status).toBe(200);
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffered = "";
      void (async () => {
        for (;;) {
          const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
          if (done) return;
          buffered += decoder.decode(value, { stream: true });
          for (let end = buffered.indexOf("\n\n"); end >= 0; end = buffered.indexOf("\n\n")) {
            const data = buffered.slice(0, end).split("\n").find((line) => line.startsWith("data: "));
            buffered = buffered.slice(end + 2);
            if (data !== undefined) rows.push(JSON.parse(data.slice(6)) as Record<string, unknown>);
          }
        }
      })();
    };
    /** A connect, then a click the agent has no grant for: held on a request, which the person is about to answer. */
    const askedClick = async (also: ReadonlyArray<Record<string, unknown>> = [], events: ReadonlyArray<Record<string, unknown>> = [{ type: "click", at: { x: 100, y: 100 } }]): Promise<{ held: Promise<Answer>; request: string; batch: string; session: string; agent: ReturnType<(typeof PRINCIPALS)["an agent"]> }> => {
      // A person view is live: the call waits on its request, and the views hear of the wait.
      if (stream === undefined) await listen();
      clock += 5 * 60_000;
      await revokeAll();
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      for (const one of also) await grant(one);
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      finished.length = 0;
      rows.length = 0;
      handWaits.length = 0;
      const held = callBroker(agent, "input", { session: opened.sessionId, events }) as Promise<Answer>;
      let pending: Asked[] = [];
      for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
        pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests;
        if (pending.length === 0) await new Promise((wake) => setTimeout(wake, 20));
      }
      expect(pending).toHaveLength(1);
      return { held, request: pending[0]!.id, batch: JSON.stringify(events), session: opened.sessionId!, agent };
    };
    const approve = async (request: string): Promise<void> => {
      const answered = await accessBroker(me(), "POST", `/access/requests/${request}/approve`, { until: "once" });
      expect(answered.status, JSON.stringify(answered.body)).toBe(200);
    };
    const waitsFor = async (count: number): Promise<void> => {
      for (let tries = 0; tries < 200 && handWaits.length < count; tries += 1) await new Promise((wake) => setTimeout(wake, 10));
      expect(handWaits).toHaveLength(count);
    };

    afterEach(async () => {
      personUntil = 0;
      keyHeldUntil = 0;
      for (const one of handWaits.splice(0)) one.done();
      stream?.abort();
      stream = undefined;
      await revokeAll();
    });

    it("waits out the key that answered it, sending nothing inside the grace, then runs the act once", async () => {
      const { held, request, batch, session } = await askedClick();
      // The person's o, a physical key, just before the answer it gives: their hand is on the computer as the call goes ahead.
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      expect(handWaits[0]!.until).toBe(personUntil);
      // Nothing was sent: the display refused inside the grace, and the broker waits.
      expect(finished).toEqual([]);
      // And the views are told the act waits, for whom, and until when (the views' words are theirs).
      await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "display.person" && (one["allowed"] as { request?: string } | undefined)?.request === request)).toBeDefined());
      const told = rows.find((one) => one["kind"] === "display.person" && one["allowed"] !== undefined)!;
      expect(told).toMatchObject({ session, pausedUntil: new Date(personUntil).toISOString(), allowed: { request, by: expect.stringContaining("an agent"), agent: expect.any(String) } });
      // Their hands are off for the grace: the act runs, once.
      personUntil = 0;
      handWaits[0]!.done();
      const answer = await held;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(finished).toEqual([batch]);
    });

    it("waits again for a key the person presses while it waits, and runs only once their hands are off", async () => {
      const { held, request, batch } = await askedClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      // Another key inside the wait: the grace starts again from it.
      personUntil += 2_000;
      handWaits[0]!.done();
      await waitsFor(2);
      expect(handWaits[1]!.until).toBe(personUntil);
      expect(finished).toEqual([]);
      personUntil = 0;
      handWaits[1]!.done();
      const answer = await held;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(finished).toEqual([batch]);
    });

    it("ends at once, sending nothing, when agents are stopped during the wait (W5-184's rule)", async () => {
      const { held, request } = await askedClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      try {
        await accessBroker(me(), "POST", "/access/stop", {});
        // The wait is not ended by the test: the stop ends it.
        const answer = await held;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.code).toBe("ACCESS_STOPPED");
        expect(answer.error?.message).toMatch(/Nothing was sent/);
        expect(answer.error?.next?.kind).toBe("do-not-retry");
        // Their hands come off after it: still nothing is sent for that call.
        personUntil = 0;
        handWaits[0]!.done();
        await new Promise((wake) => setTimeout(wake, 50));
        expect(finished).toEqual([]);
        expect(reached("input")).toHaveLength(1);
      } finally {
        await accessBroker(me(), "POST", "/access/resume", { at: readStop(state).at });
      }
    });

    it("ends SESSION_CLOSED, sending nothing, when the session closes during the wait", async () => {
      const { held, request, session, agent } = await askedClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      // The agent closes its session while the act waits out the person's hand.
      const closed = (await callBroker(agent, "close", { session })) as Answer;
      expect(closed.status, JSON.stringify(closed)).toBe("succeeded");
      // Their hands come off: the wait ends, and the act is not sent to a session that is gone.
      personUntil = 0;
      handWaits[0]!.done();
      const answer = await held;
      expect(answer.status, JSON.stringify(answer)).not.toBe("succeeded");
      expect(answer.error?.code, JSON.stringify(answer)).toBe("SESSION_CLOSED");
      expect(finished).toEqual([]);
      expect(reached("input")).toHaveLength(1);
      expect(handWaits).toHaveLength(1);
    });

    /*
     * Only the person's stop is a stop (W5-709; p2d+1's run 5, l64-5): an
     * agent leaving, or its caller going away, ends the wait as well, and the
     * wait read any end as a stop, so the agent was told "Agents were stopped
     * by a person while this waited…" though nobody stopped anything.
     */
    it("ends SESSION_CLOSED in words of its own, sending nothing, when the agent leaves during the wait: nobody stopped it (W5-709)", async () => {
      const { held, request, agent } = await askedClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      // Its MCP session closes while the act waits out the person's hand; the test does not end the wait.
      await goodbyeBroker(agent);
      const answer = await held;
      expect(answer.error?.code, JSON.stringify(answer)).toBe("SESSION_CLOSED");
      expect(answer.error?.message).toBe("The agent left while this waited for the person's hands to be off the keyboard and mouse. Nothing was sent.");
      // The log keeps what ended the wait and that nothing was sent, as the answer says (W5-960).
      type Kept = { kind: string; outcome?: string; operation?: { session?: string; ended?: string; waited?: string; nothingSent?: boolean; events?: Array<{ outcome?: string }> } };
      const kept = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Kept[] }).entries.filter((one) => one.kind === "input" && one.operation?.ended !== undefined).at(-1);
      expect(kept?.outcome, JSON.stringify(kept)).toBe("failed SESSION_CLOSED");
      expect(kept?.operation).toMatchObject({ ended: "agent-left", waited: "hands", nothingSent: true, events: [{ outcome: "not-run" }] });
      personUntil = 0;
      handWaits[0]!.done();
      await new Promise((wake) => setTimeout(wake, 50));
      expect(finished).toEqual([]);
      expect(reached("input")).toHaveLength(1);
    });

    it("records SESSION_CLOSED, not a stop or an unknown outcome, when the caller goes away during the wait, and sends nothing (W5-709)", async () => {
      if (stream === undefined) await listen();
      clock += 5 * 60_000;
      await revokeAll();
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      finished.length = 0;
      handWaits.length = 0;
      const { connection } = await helloBroker(agent);
      // On a connection of its own, so its going is its socket closed, as a host killed closes it.
      const call = httpRequest(`${agent.url}/op`, { method: "POST", agent: false, headers: { authorization: `Bearer ${agent.token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection } });
      call.on("error", () => undefined);
      call.end(JSON.stringify({ operation: "input", args: { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] } }));
      let pending: Asked[] = [];
      for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
        pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests;
        if (pending.length === 0) await new Promise((wake) => setTimeout(wake, 20));
      }
      expect(pending).toHaveLength(1);
      personUntil = Date.now() + 3_000;
      await approve(pending[0]!.id);
      await waitsFor(1);
      // The caller goes away while the act waits; nobody reads its answer, and the log says what ended it.
      call.destroy();
      type Logged = { kind: string; outcome?: string; operation?: { name?: string; session?: string; ended?: string; waited?: string; nothingSent?: boolean; events?: Array<{ outcome?: string }> } };
      let logged: Logged | undefined;
      for (let tries = 0; tries < 100 && logged === undefined; tries += 1) {
        logged = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Logged[] }).entries.find((one) => one.kind === "input" && one.operation?.session === opened.sessionId);
        if (logged === undefined) await new Promise((wake) => setTimeout(wake, 20));
      }
      expect(logged?.outcome, JSON.stringify(logged)).toBe("failed SESSION_CLOSED");
      // Which of the three ended it, and that nothing was sent: the answer's words, kept (W5-960).
      expect(logged?.operation).toMatchObject({ ended: "caller-gone", waited: "hands", nothingSent: true, events: [{ outcome: "not-run" }] });
      personUntil = 0;
      handWaits[0]!.done();
      await new Promise((wake) => setTimeout(wake, 50));
      expect(finished).toEqual([]);
      expect(reached("input")).toHaveLength(1);
    });

    /*
     * What the person says during the wait holds when it ends (W5-566): the
     * act was decided before it, and was sent after it with the guard made
     * then, so a grant they revoked meanwhile, or the agent they set to Deny,
     * did not reach it. It is decided again before anything is sent.
     */
    it("sends nothing when the person revokes the grant that allowed it during the wait (W5-566)", async () => {
      const { held, request } = await askedClick();
      personUntil = Date.now() + 3_000;
      const answered = await accessBroker(me(), "POST", `/access/requests/${request}/approve`, { until: "1h" });
      expect(answered.status, JSON.stringify(answered.body)).toBe(200);
      await waitsFor(1);
      // The grant their answer made, revoked while the act waits out their hand.
      const listed = (await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string; permission: string }> };
      const made = listed.grants.filter((one) => one.origin === "approval");
      expect(made.length, JSON.stringify(listed)).toBeGreaterThan(0);
      for (const one of made) expect((await accessBroker(me(), "DELETE", `/access/grants/${one.id}`)).status).toBe(200);
      personUntil = 0;
      handWaits[0]!.done();
      const answer = (await held) as Answer & { error?: { retryable?: boolean } };
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      // Nothing was sent, and the person's answer could change it: calling again asks them.
      expect(answer.error?.retryable).toBe(true);
      expect(finished).toEqual([]);
      expect(reached("input")).toHaveLength(1);
      // And the views are told the act they allowed did not run, and why.
      await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "display.person" && (one["notRun"] as { why?: string } | undefined)?.why === "access-changed")).toBeDefined());
      const told = rows.find((one) => one["kind"] === "display.person" && one["notRun"] !== undefined)!;
      expect(told["notRun"]).toMatchObject({ request, said: "The act you allowed did not run: your access changed while it waited. Nothing was sent." });
      expect(told["allowed"]).toBeUndefined();
    });

    it("sends nothing when the person sets the agent to Deny during the wait, and says it is not one to call again for (W5-566)", async () => {
      const { held, request } = await askedClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      const denied = await accessBroker(me(), "POST", "/access/controls/known", { effect: "deny", name: "an agent" });
      expect(denied.status, JSON.stringify(denied.body)).toBe(200);
      try {
        personUntil = 0;
        handWaits[0]!.done();
        const answer = (await held) as Answer & { error?: { retryable?: boolean } };
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
        expect(answer.error?.next?.kind).toBe("do-not-retry");
        expect(answer.error?.retryable).toBe(false);
        expect(finished).toEqual([]);
        expect(reached("input")).toHaveLength(1);
      } finally {
        const id = (denied.body as { known?: { id?: string } }).known?.id;
        if (id !== undefined) await accessBroker(me(), "DELETE", `/access/controls/known/${id}`);
      }
    });

    /*
     * The keyboard moved while the act waited (W5-1078; g8's s3a tb8c on
     * GNOME): a batch that only types, asked about with gedit's window
     * keeping the keyboard, and allowed by a click on Yam's own window —
     * which gave Yam's window the keyboard. After the person's hands, the
     * batch was sent with gedit's grant to a keyboard in Yam's window, and the
     * driver refused it with "That window belongs to an application no agent
     * may use", which the person read as gedit's. It is planned again before
     * it is sent, and refused, nothing sent, saying where the keyboard went.
     */
    it("says the keyboard went to Yam's window, where the person answered, and sends nothing of a batch that only types (W5-1078)", async () => {
      // The app's own connection teaches the broker Yam's executable (§3.3).
      await callBroker(PRINCIPALS["the person on the app"](), "sessions", {});
      const { held, request, session } = await askedClick([], [{ type: "type", text: "hello" }]);
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      try {
        // The answer's click gave Yam's window the keyboard.
        right = { pid: 901, start: "t901", executable: appExecutable, name: "Yam Test", fingerprint: executableFingerprint(appExecutable)!, ancestors: ["901@t901", "1@t1"] };
        keyboardAt = 1;
        personUntil = 0;
        handWaits[0]!.done();
        const answer = (await held) as Answer & { error?: { retryable?: boolean; details?: { kind?: string } } };
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
        expect(answer.error?.message).toBe("The keyboard went to Yam's window, where the person answers Yam, before this was typed, and no agent may type there. Nothing was typed into gedit. Click in gedit first, then type.");
        expect(answer.error?.details?.kind).toBe("keyboard-moved");
        // Only the batch the hands refused reached the display: nothing went to Yam's window.
        expect(reached("input")).toHaveLength(1);
        expect(finished).toEqual([]);
        // And the views are told the act did not run, and why: not that their access changed.
        await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "display.person" && (one["notRun"] as { why?: string } | undefined)?.why === "keyboard-moved")).toBeDefined());
        const told = rows.find((one) => one["kind"] === "display.person" && one["notRun"] !== undefined)!;
        expect(told["notRun"]).toMatchObject({ request, said: "The act you allowed did not run: the keyboard went to Yam's window, where you answered, before it was typed. Nothing was typed into gedit." });
        // And the log keeps why it was refused, for `yam access log` to say once (W5-1076).
        type Logged = { kind: string; operation?: { session?: string; why?: string }; outcome?: string };
        let logged: Logged | undefined;
        for (let tries = 0; tries < 100 && logged === undefined; tries += 1) {
          logged = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Logged[] }).entries.find((one) => one.kind === "input" && one.operation?.session === session);
          if (logged === undefined) await new Promise((wake) => setTimeout(wake, 20));
        }
        expect(logged?.outcome, JSON.stringify(logged)).toBe("refused PERMISSION_REQUIRED");
        expect(logged?.operation?.why).toBe("keyboard-moved");
      } finally {
        right = TERMINAL;
        keyboardAt = 0;
      }
    });

    /*
     * The owner, 2026-11-04: "Give the keyboard back" (W5-1106). A batch that
     * only types, asked about while gedit's window had the keyboard, allowed
     * by a click in Yam's own window, which took it: the broker gives the
     * keyboard back to gedit's window, plans again and types. The request
     * said so first, and the access log keeps it.
     */
    describe("gives the keyboard back to the window the agent asked to type into (W5-1106)", () => {
      /** The answer's click gave Yam's window the keyboard: Yam's app is on the right, with the keyboard. */
      const keyboardToYam = (): void => {
        right = { pid: 901, start: "t901", executable: appExecutable, name: "Yam Test", fingerprint: executableFingerprint(appExecutable)!, ancestors: ["901@t901", "1@t1"] };
        keyboardAt = 1;
      };
      /** A batch that only types, asked about with gedit's window keeping the keyboard, allowed, and its hands' wait over with the keyboard in Yam's window. */
      const allowedInYam = async (): Promise<{ answer: Answer & { error?: { message?: string; details?: { kind?: string } } }; request: string; preview: string[] }> => {
        await callBroker(PRINCIPALS["the person on the app"](), "sessions", {});
        const { held, request } = await askedClick([], [{ type: "type", text: "hello" }]);
        const asked = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests.find((one) => one.id === request)!;
        personUntil = Date.now() + 3_000;
        await approve(request);
        await waitsFor(1);
        keyboardToYam();
        personUntil = 0;
        handWaits[0]!.done();
        return { answer: (await held) as Answer & { error?: { message?: string; details?: { kind?: string } } }, request, preview: asked.preview };
      };
      const C111 = "The keyboard went to Yam's window, where the person answers Yam, before this was typed, and no agent may type there. Nothing was typed into gedit. Click in gedit first, then type.";
      afterEach(() => {
        right = TERMINAL;
        keyboardAt = 0;
        givesBack = undefined;
      });

      it("says so in the request, gives gedit's window the keyboard, plans again and types; the log keeps it", async () => {
        givesBack = "takes";
        const { answer, request, preview } = await allowedInYam();
        // Before the person answered, the request said what Yam would do.
        expect(preview).toEqual(["Yam puts the keyboard back in gedit, then types", "type into gedit: “hello”"]);
        expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
        // The keyboard went to gedit's window alone, within the stated time, and nothing else was sent before it.
        expect(reached("giveKeyboard").map((one) => [one.window, one.withinMs])).toEqual([["0x1", 1_000]]);
        expect(finished).toEqual([JSON.stringify([{ type: "type", text: "hello" }])]);
        // Planned again after the keyboard came back, and sent with a guard that types into gedit.
        expect(reached("resolveInput").length).toBeGreaterThanOrEqual(3);
        const entry = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Array<{ kind: string; operation?: { requestId?: string; keyboardBack?: unknown } }> }).entries.filter((one) => one.kind === "input").at(-1)!;
        expect(entry.operation?.keyboardBack).toEqual({ application: "gedit", taken: true });
        expect(entry.operation?.requestId).toBeDefined();
        expect(request).toBeDefined();
      });

      it.each([
        ["gedit's window is gone", "gone" as const],
        ["the display cannot give the keyboard back, as on Windows", undefined],
      ])("refuses as before when %s, nothing typed", async (_case, mode) => {
        givesBack = mode;
        const { answer, preview } = await allowedInYam();
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.message).toBe(C111);
        expect(answer.error?.details?.kind).toBe("keyboard-moved");
        expect(finished).toEqual([]);
        if (mode === undefined) {
          // Nothing said of a give-back Yam cannot make, and none tried.
          expect(preview).toEqual(["type into gedit: “hello”"]);
          expect(reached("giveKeyboard")).toEqual([]);
        }
      });

      it("refuses, nothing typed, when gedit's window does not take the keyboard within 1 s, and the log keeps it", async () => {
        givesBack = "ignores";
        const { answer } = await allowedInYam();
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.message).toBe(
          "The keyboard went to Yam's window, where the person answers Yam, before this was typed, and no agent may type there. Yam gave the keyboard back to gedit, and gedit did not take it within 1 s. Nothing was typed into gedit. Click in gedit first, then type.",
        );
        expect(finished).toEqual([]);
        const entry = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Array<{ kind: string; operation?: { keyboardBack?: unknown } }> }).entries.filter((one) => one.kind === "input").at(-1)!;
        expect(entry.operation?.keyboardBack).toEqual({ application: "gedit", taken: false, why: "not-taken" });
      });

      it("gives nothing back when the keyboard went to a third application, not Yam's", async () => {
        givesBack = "takes";
        await callBroker(PRINCIPALS["the person on the app"](), "sessions", {});
        const { held, request } = await askedClick([], [{ type: "type", text: "hello" }]);
        personUntil = Date.now() + 3_000;
        await approve(request);
        await waitsFor(1);
        // The person clicked in the terminal, not in Yam: no window of Yam's took the keyboard, so Yam gives nothing back.
        keyboardAt = 1;
        personUntil = 0;
        handWaits[0]!.done();
        await held;
        expect(reached("giveKeyboard")).toEqual([]);
      });

      it("says nothing of it, and gives nothing back, where the batch clicks before it types: the keyboard was never the asked window's to give back", async () => {
        givesBack = "takes";
        await callBroker(PRINCIPALS["the person on the app"](), "sessions", {});
        const { held, request } = await askedClick([], [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "hello" }]);
        const asked = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests.find((one) => one.id === request)!;
        expect(asked.preview.some((line) => line.includes("keyboard back"))).toBe(false);
        await approve(request);
        expect(((await held) as Answer).status).toBe("succeeded");
        expect(reached("giveKeyboard")).toEqual([]);
      });
    });

    /*
     * The owner, 2026-11-04: "Cover the watch too" (W5-1126). An Allow
     * answered in `yam access watch` leaves the keyboard in the terminal that
     * watch runs in, which no agent may type into (§10.2): the broker gives
     * the keyboard back to the window the agent asked to type into, as after
     * an Allow in Yam's window — only where the window with the keyboard is
     * owned by a process the answering watch runs under (X11's
     * `_NET_WM_PID`, macOS's frontmost application), never by a title. A
     * terminal the watch does not run in, or a watch whose chain reaches no
     * window's process (over SSH), is refused as before.
     */
    describe("gives the keyboard back after an Allow answered in yam access watch, from the terminal that watch runs in (W5-1126)", () => {
      /** GNOME Terminal (7) runs the watch that answers (31) and a `yam access approve` (34); xterm (8) runs another watch (32); a watch inside tmux (33) runs under a tmux server (9) that left the terminal it started in. */
      const WINDOWED = [
        proc(7, 1, { executable: "/usr/libexec/gnome-terminal-server", session: 7, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
        proc(11, 7, { executable: "/bin/bash", session: 11 }),
        proc(31, 11, { session: 11, group: 31, foreground: 31 }),
        proc(34, 11, { session: 11, group: 34, foreground: 34 }),
        proc(8, 1, { executable: "/usr/bin/xterm", session: 8, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
        proc(12, 8, { executable: "/bin/bash", session: 12 }),
        proc(32, 12, { session: 12, group: 32, foreground: 32 }),
        proc(9, 1, { executable: "/usr/bin/tmux", session: 9, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
        // A watch over SSH (38): not the person at all (W5-1027). Its sshd is 15, not 10: 10 is the person's own shell in TREE, which this describe's afterAll would delete.
        proc(15, 1, { executable: "/usr/sbin/sshd", session: 15, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
        proc(14, 15, { executable: "/bin/bash", session: 14 }),
        proc(38, 14, { session: 14, group: 38, foreground: 38 }),
        // `script -qc 'yam access …' /dev/null` in that ssh shell (39): yam leads its own session, script opened its terminal (W5-1362).
        proc(16, 14, { executable: "/usr/bin/script", session: 14 }),
        proc(39, 16, { session: 39, group: 39, foreground: 39 }),
        proc(13, 9, { executable: "/bin/bash", session: 13 }),
        proc(33, 13, { session: 13, group: 33, foreground: 33 }),
        // `yam access status | tee f` in the person's own GNOME Terminal (51): its output is a pipe (W5-1480).
        proc(51, 11, { session: 11, group: 51, foreground: 51, stdoutTerminal: false }),
      ];
      const GNOME_TERMINAL = { pid: 7, start: "t7", executable: "/usr/libexec/gnome-terminal-server", name: "gnome-terminal-server", ancestors: ["7@t7", "1@t1"] };
      const XTERM = { pid: 8, start: "t8", executable: "/usr/bin/xterm", name: "xterm", ancestors: ["8@t8", "1@t1"] };
      const personAt = (pid: number) => ({ url: broker.url, token, instance: `watch-${pid}-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid } });
      const stops: Array<() => void> = [];
      /** A live `yam access watch` in the process given: its stream is its registration. */
      const watchIn = async (pid: number): Promise<ReturnType<typeof personAt>> => {
        const watch = personAt(pid);
        const stop = new AbortController();
        const response = await openAccessEvents(watch, stop.signal, "watch");
        expect(response.status).toBe(200);
        holdView(response);
        stops.push(() => stop.abort());
        return watch;
      };
      beforeAll(() => {
        for (const one of WINDOWED) byPid.set(one.pid, one);
      });
      afterAll(() => {
        for (const one of WINDOWED) byPid.delete(one.pid);
      });
      afterEach(() => {
        for (const stop of stops.splice(0)) stop();
        right = TERMINAL;
        keyboardAt = 0;
        givesBack = undefined;
      });
      /** A batch that only types, asked about with gedit's window keeping the keyboard, allowed by the person given, and its hands' wait over with the keyboard in the terminal given. */
      const allowedBy = async (answering: ReturnType<typeof personAt>, keyboardIn: InputPlan["applications"][number]): Promise<{ answer: Answer & { error?: { message?: string; details?: { kind?: string } } }; preview: string[]; session: string }> => {
        const { held, request, session } = await askedClick([], [{ type: "type", text: "hello" }]);
        const asked = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests.find((one) => one.id === request)!;
        personUntil = Date.now() + 3_000;
        const answered = await accessBroker(answering, "POST", `/access/requests/${request}/approve`, { until: "once" });
        expect(answered.status, JSON.stringify(answered.body)).toBe(200);
        await waitsFor(1);
        // The answer's o was typed in its terminal, which has the keyboard now.
        right = keyboardIn;
        keyboardAt = 1;
        personUntil = 0;
        handWaits[0]!.done();
        return { answer: (await held) as Answer & { error?: { message?: string; details?: { kind?: string } } }, preview: asked.preview, session };
      };
      const VIEW_REFUSED = "The keyboard went to the program where the person answers Yam before this was typed, and no agent may type there. Nothing was typed into gedit. Click in gedit first, then type.";

      it("gives gedit's window the keyboard from GNOME Terminal, where the answering watch runs, plans again and types; the request and the log say so", async () => {
        givesBack = "takes";
        const watch = await watchIn(31);
        const { answer, preview, session } = await allowedBy(watch, GNOME_TERMINAL);
        expect(preview).toEqual(["Yam puts the keyboard back in gedit, then types", "type into gedit: “hello”"]);
        expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
        expect(reached("giveKeyboard").map((one) => [one.window, one.withinMs])).toEqual([["0x1", 1_000]]);
        expect(finished).toEqual([JSON.stringify([{ type: "type", text: "hello" }])]);
        type Logged = { kind: string; operation?: { session?: string; keyboardBack?: unknown } };
        let logged: Logged | undefined;
        for (let tries = 0; tries < 100 && logged === undefined; tries += 1) {
          logged = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Logged[] }).entries.find((one) => one.kind === "input" && one.operation?.session === session);
          if (logged === undefined) await new Promise((wake) => setTimeout(wake, 20));
        }
        expect(logged?.operation?.keyboardBack).toEqual({ application: "gedit", taken: true, answeredIn: "watch" });
      });

      it("refuses as before, nothing typed, when the keyboard is in a terminal the answering watch does not run in", async () => {
        givesBack = "takes";
        const watch = await watchIn(31);
        await watchIn(32);
        const { answer } = await allowedBy(watch, XTERM);
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.message).toBe(VIEW_REFUSED);
        expect(answer.error?.details?.kind).toBe("keyboard-moved");
        expect(reached("giveKeyboard")).toEqual([]);
        expect(finished).toEqual([]);
      });

      it("refuses as before, nothing typed, when the answering watch runs inside tmux and its chain reaches no window's process", async () => {
        givesBack = "takes";
        await watchIn(31);
        const inTmux = await watchIn(33);
        const { answer } = await allowedBy(inTmux, GNOME_TERMINAL);
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.message).toBe(VIEW_REFUSED);
        expect(reached("giveKeyboard")).toEqual([]);
        expect(finished).toEqual([]);
      });

      it("a watch over SSH is no watch at all: it is not the person (W5-1027)", async () => {
        const stop = new AbortController();
        const response = await openAccessEvents(personAt(38), stop.signal, "watch");
        stop.abort();
        expect(response.status).toBe(403);
      });

      /*
       * W5-1362 (the verify's close, GNOME guest): for one caller, script(1)
       * inside an ssh login, `yam access approve` said "It runs in a remote
       * login over ssh", while `yam access status` said "an unnamed program …
       * Yam cannot tell which agent or person this is". Status carries the
       * reason the person check gave, the one approve's refusal gives.
       */
      it("a status from script(1) inside an ssh login says it is a remote login, as its approve does (W5-1362)", async () => {
        const overSsh = personAt(39);
        const status = await accessBroker(overSsh, "GET", "/access");
        expect(status.status).toBe(200);
        const you = (status.body as { you: { kind: string; notAPerson?: string } }).you;
        expect(you).toMatchObject({ kind: "unattributed", notAPerson: "it runs in a remote login over ssh, and Yam does not take answers from one" });
        const approve = await accessBroker(overSsh, "POST", "/access/requests/ar_none/approve", { until: "once" });
        expect(approve.status).toBe(403);
        const forPerson = (approve.body as { error?: { details?: { forPerson?: string } } }).error?.details?.forPerson ?? "";
        expect(forPerson.startsWith(`${you.notAPerson!.charAt(0).toUpperCase()}${you.notAPerson!.slice(1)}`), forPerson).toBe(true);
        // The person's own terminal carries none.
        const own = (await accessBroker(personAt(34), "GET", "/access")).body as { you: { kind: string; notAPerson?: string } };
        expect(own.you.kind).toBe("person");
        expect(own.you.notAPerson).toBeUndefined();
      });

      /*
       * W5-1480 (the wave 5 re-verify's close, macOS guest, c14-teej.json.txt):
       * `yam access status | tee` in the person's own Terminal still said "Yam
       * cannot tell which agent or person this is": the CLI had the words for
       * a piped output (cc425750), but status carried the person check's
       * reason only for a remote login, so the CLI never had it to say.
       */
      it("a status with its output piped in the person's own terminal says why, as its approve does (W5-1480)", async () => {
        const piped = personAt(51);
        const status = await accessBroker(piped, "GET", "/access");
        expect(status.status).toBe(200);
        const you = (status.body as { you: { kind: string; notAPerson?: string } }).you;
        expect(you).toMatchObject({ kind: "unattributed", notAPerson: "its output is not a terminal" });
        const approve = await accessBroker(piped, "POST", "/access/requests/ar_none/approve", { until: "once" });
        expect(approve.status).toBe(403);
        const forPerson = (approve.body as { error?: { details?: { forPerson?: string } } }).error?.details?.forPerson ?? "";
        expect(forPerson.startsWith("Its output is not a terminal"), forPerson).toBe(true);
      });

      it("refuses as before when the person answered with yam access approve in that terminal, not in a live watch", async () => {
        givesBack = "takes";
        await watchIn(31);
        const { answer } = await allowedBy(personAt(34), GNOME_TERMINAL);
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(answer.error?.message).toBe(VIEW_REFUSED);
        expect(reached("giveKeyboard")).toEqual([]);
      });

      /*
       * The coordinator's call of 2026-11-04 (W5-1171), following the owner's
       * "Give the keyboard back" (W5-1106) and "Cover the watch too"
       * (W5-1126): the cockpit (`yam`) is a person view in a terminal, as the
       * watch is. Its Allow gives the keyboard back by the same rule — the
       * window with the keyboard is owned by a process the answering cockpit
       * runs under — and is refused where the watch's is.
       */
      describe("and after an Allow answered in the cockpit, from the terminal the cockpit runs in (W5-1171)", () => {
        /** A cockpit in GNOME Terminal (35, under bash 11), one in xterm (36, under bash 12), and one over SSH (37, under bash 13). */
        const COCKPITS = [proc(35, 11, { session: 11, group: 35, foreground: 35 }), proc(36, 12, { session: 12, group: 36, foreground: 36 }), proc(37, 13, { session: 13, group: 37, foreground: 37 })];
        beforeAll(() => {
          for (const one of COCKPITS) byPid.set(one.pid, one);
        });
        afterAll(() => {
          for (const one of COCKPITS) byPid.delete(one.pid);
        });
        /** A live cockpit in the process given: its stream, of view `cockpit`, is its registration; its answers go from the same process. */
        const cockpitIn = async (pid: number): Promise<ReturnType<typeof personAt>> => {
          const cockpit = { ...personAt(pid), instance: `cockpit-${pid}-${(n += 1)}` };
          const stop = new AbortController();
          const response = await openAccessEvents(cockpit, stop.signal, "cockpit");
          expect(response.status).toBe(200);
          holdView(response);
          stops.push(() => stop.abort());
          return cockpit;
        };

        it("gives gedit's window the keyboard from GNOME Terminal, where the answering cockpit runs, plans again and types; the log says it was answered in the cockpit", async () => {
          givesBack = "takes";
          const cockpit = await cockpitIn(35);
          const { answer, preview, session } = await allowedBy(cockpit, GNOME_TERMINAL);
          expect(preview).toEqual(["Yam puts the keyboard back in gedit, then types", "type into gedit: “hello”"]);
          expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
          expect(reached("giveKeyboard").map((one) => [one.window, one.withinMs])).toEqual([["0x1", 1_000]]);
          expect(finished).toEqual([JSON.stringify([{ type: "type", text: "hello" }])]);
          type Logged = { kind: string; operation?: { session?: string; keyboardBack?: unknown } };
          let logged: Logged | undefined;
          for (let tries = 0; tries < 100 && logged === undefined; tries += 1) {
            logged = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Logged[] }).entries.find((one) => one.kind === "input" && one.operation?.session === session);
            if (logged === undefined) await new Promise((wake) => setTimeout(wake, 20));
          }
          expect(logged?.operation?.keyboardBack).toEqual({ application: "gedit", taken: true, answeredIn: "cockpit" });
        });

        it("refuses as before, nothing typed, when the keyboard is in a terminal the answering cockpit does not run in", async () => {
          givesBack = "takes";
          const cockpit = await cockpitIn(35);
          await cockpitIn(36);
          const { answer } = await allowedBy(cockpit, XTERM);
          expect(answer.status, JSON.stringify(answer)).toBe("refused");
          expect(answer.error?.message).toBe(VIEW_REFUSED);
          expect(answer.error?.details?.kind).toBe("keyboard-moved");
          expect(reached("giveKeyboard")).toEqual([]);
          expect(finished).toEqual([]);
        });

        it("refuses as before, nothing typed, when the answering cockpit runs inside tmux and its chain reaches no window's process", async () => {
          givesBack = "takes";
          await cockpitIn(35);
          const inTmux = await cockpitIn(37);
          const { answer } = await allowedBy(inTmux, GNOME_TERMINAL);
          expect(answer.status, JSON.stringify(answer)).toBe("refused");
          expect(answer.error?.message).toBe(VIEW_REFUSED);
          expect(reached("giveKeyboard")).toEqual([]);
          expect(finished).toEqual([]);
        });

        it("refuses as before when the person answered with yam access approve in the terminal a cockpit runs in", async () => {
          givesBack = "takes";
          await cockpitIn(35);
          const { answer } = await allowedBy(personAt(34), GNOME_TERMINAL);
          expect(answer.status, JSON.stringify(answer)).toBe("refused");
          expect(answer.error?.message).toBe(VIEW_REFUSED);
          expect(reached("giveKeyboard")).toEqual([]);
        });

        /*
         * W5-1028 (p2e continuation 3, L1187-1 on macOS): MCP's
         * `computer_type` is a connect, then an input. The connect asked
         * "see everything on your screen", the person allowed it in the
         * cockpit, and its key left the keyboard in the cockpit's terminal;
         * the input, granted to type into gedit, was first planned into that
         * terminal and refused as reaching where the person answers Yam. The
         * give-back covered only the act's own request. Now the window with
         * the keyboard is read when the connect asks, and the agent's next
         * input is given it back by the W5-1171 rule: the keyboard is in a
         * terminal the cockpit that answered the connect runs in.
         */
        describe("and after an Allow in the cockpit that answered the agent's connect, not its act (W5-1028)", () => {
          /** The agent's connect, held on its request with gedit's window keeping the keyboard, answered by the person given; then the keyboard is in the terminal given. */
          const connectAllowedBy = async (answering: ReturnType<typeof personAt>, keyboardIn: InputPlan["applications"][number]): Promise<{ session: string; agent: ReturnType<(typeof PRINCIPALS)["an agent"]> }> => {
            clock += 5 * 60_000;
            await revokeAll();
            await grant({ permission: "input.keyboard", scope: ["gedit"], agent: "*" });
            keyboardAt = 0;
            const agent = PRINCIPALS["an agent"]();
            const connecting = callBroker(agent, "connect", { display: ":99" }) as Promise<Answer>;
            let pending: Asked[] = [];
            for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
              pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests;
              if (pending.length === 0) await new Promise((wake) => setTimeout(wake, 20));
            }
            expect(pending).toHaveLength(1);
            const answered = await accessBroker(answering, "POST", `/access/requests/${pending[0]!.id}/approve`, { until: "once" });
            expect(answered.status, JSON.stringify(answered.body)).toBe(200);
            const opened = await connecting;
            expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
            // The answer's o was typed in its terminal, which has the keyboard now.
            right = keyboardIn;
            keyboardAt = 1;
            reset();
            finished.length = 0;
            return { session: opened.sessionId!, agent };
          };
          const typeHello = async (agent: ReturnType<(typeof PRINCIPALS)["an agent"]>, session: string): Promise<Answer> => (await callBroker(agent, "input", { session, events: [{ type: "type", text: "hello" }] })) as Answer;
          afterEach(async () => await revokeAll());

          it("gives gedit's window the keyboard back from GNOME Terminal, where the cockpit that answered the connect runs, and types; the log says so", async () => {
            givesBack = "takes";
            const cockpit = await cockpitIn(35);
            const { session, agent } = await connectAllowedBy(cockpit, GNOME_TERMINAL);
            const answer = await typeHello(agent, session);
            expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
            expect(reached("giveKeyboard").map((one) => [one.window, one.withinMs])).toEqual([["0x1", 1_000]]);
            expect(finished).toEqual([JSON.stringify([{ type: "type", text: "hello" }])]);
            type Logged = { kind: string; operation?: { session?: string; keyboardBack?: unknown } };
            let logged: Logged | undefined;
            for (let tries = 0; tries < 100 && logged === undefined; tries += 1) {
              logged = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Logged[] }).entries.find((one) => one.kind === "input" && one.operation?.session === session);
              if (logged === undefined) await new Promise((wake) => setTimeout(wake, 20));
            }
            expect(logged?.operation?.keyboardBack).toEqual({ application: "gedit", taken: true, answeredIn: "cockpit" });
          });

          it("gives it back once: the agent's next act, with the keyboard in that terminal again, is refused as before", async () => {
            givesBack = "takes";
            const cockpit = await cockpitIn(35);
            const { session, agent } = await connectAllowedBy(cockpit, GNOME_TERMINAL);
            expect((await typeHello(agent, session)).status).toBe("succeeded");
            keyboardAt = 1;
            reset();
            const again = await typeHello(agent, session);
            expect(again.status, JSON.stringify(again)).toBe("refused");
            expect(reached("giveKeyboard")).toEqual([]);
          });

          it("refuses as before, nothing typed, when the keyboard is in a terminal the answering cockpit does not run in", async () => {
            givesBack = "takes";
            const cockpit = await cockpitIn(35);
            await cockpitIn(36);
            const { session, agent } = await connectAllowedBy(cockpit, XTERM);
            const answer = await typeHello(agent, session);
            expect(answer.status, JSON.stringify(answer)).toBe("refused");
            expect(reached("giveKeyboard")).toEqual([]);
            expect(finished).toEqual([]);
          });

          it("refuses as before when the connect was answered with yam access approve in that terminal, not in a live cockpit", async () => {
            givesBack = "takes";
            await cockpitIn(35);
            const { session, agent } = await connectAllowedBy(personAt(34), GNOME_TERMINAL);
            const answer = await typeHello(agent, session);
            expect(answer.status, JSON.stringify(answer)).toBe("refused");
            expect(reached("giveKeyboard")).toEqual([]);
            expect(finished).toEqual([]);
          });
        });
      });
    });

    /*
     * An *Allow once* taken back while its act waits (W5-420; p1d+1 on
     * GNOME). The answer grants what the request asked — pointing and typing
     * in gedit, once, bound to the click — and the click spent the pointer's
     * as it was decided. Access listed what was left of the answer, with
     * Take back; the person pressed it inside the wait, and the click was
     * sent 9.2 s later: the act was decided again with the once grants as
     * they were at the decision, and its own was spent, so neither the row
     * nor the id its answer gave reached it.
     */
    type Listed = { grants: Array<{ id: string; origin: string; permission: string; lifetime: { kind: string } }> };
    const takenBackRefused = async (held: Promise<Answer>, request: string): Promise<void> => {
      personUntil = 0;
      handWaits[0]!.done();
      const answer = (await held) as Answer & { error?: { retryable?: boolean; details?: { kind?: string } } };
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      expect(answer.error?.details?.kind).toBe("access-changed");
      // Nothing was sent, and the person's answer could change it: calling again asks them.
      expect(answer.error?.retryable).toBe(true);
      expect(finished).toEqual([]);
      expect(reached("input")).toHaveLength(1);
      await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "display.person" && (one["notRun"] as { why?: string } | undefined)?.why === "access-changed")).toBeDefined());
      const told = rows.find((one) => one["kind"] === "display.person" && one["notRun"] !== undefined)!;
      expect(told["notRun"]).toMatchObject({ request, said: "The act you allowed did not run: your access changed while it waited. Nothing was sent." });
    };

    it("sends nothing when the person takes back the Allow once from the row Access lists for it during the wait (W5-420)", async () => {
      const { held, request } = await askedClick();
      const before = new Set(((await accessBroker(me(), "GET", "/access/grants")).body as Listed).grants.map((one) => one.id));
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      // The row p1d+1 pressed: what the answer made, as Access lists it while the act waits.
      const listed = (await accessBroker(me(), "GET", "/access/grants")).body as Listed;
      const row = listed.grants.find((one) => !before.has(one.id) && one.origin === "approval" && one.lifetime.kind === "once" && one.permission === "input.keyboard");
      expect(row, JSON.stringify(listed)).toBeDefined();
      expect((await accessBroker(me(), "DELETE", `/access/grants/${row!.id}`)).status).toBe(200);
      await takenBackRefused(held, request);
    });

    it("sends nothing when the person takes back the Allow once the act spent, by the id its answer gave, during the wait (W5-420)", async () => {
      const { held, request } = await askedClick();
      personUntil = Date.now() + 3_000;
      const answered = await accessBroker(me(), "POST", `/access/requests/${request}/approve`, { until: "once" });
      expect(answered.status, JSON.stringify(answered.body)).toBe(200);
      await waitsFor(1);
      // `yam access revoke <id>`, the API, or a view's Take back on a receipt: the pointer's, which the click spent as it was decided.
      const pointer = (answered.body as Listed).grants.find((one) => one.permission === "input.pointer");
      expect(pointer, JSON.stringify(answered.body)).toBeDefined();
      const revoked = await accessBroker(me(), "DELETE", `/access/grants/${pointer!.id}`);
      expect(revoked.status, JSON.stringify(revoked.body)).toBe(200);
      await takenBackRefused(held, request);
    });

    /*
     * A take-back names all it took (W5-1002): the broker takes back every
     * grant of the answer, and the banner said all three, but access.revoked
     * and its record line named the one grant pressed, so Recent and the
     * record said "see the windows of gedit" alone, and a view kept the
     * others' rows.
     */
    it("names every grant of the answer it took back, on the live event and the record's line (W5-1002)", async () => {
      const { held, request } = await askedClick();
      personUntil = Date.now() + 3_000;
      const answered = await accessBroker(me(), "POST", `/access/requests/${request}/approve`, { until: "once" });
      expect(answered.status, JSON.stringify(answered.body)).toBe(200);
      await waitsFor(1);
      const grants = (answered.body as Listed).grants;
      expect(grants.length).toBeGreaterThan(1);
      const pointer = grants.find((one) => one.permission === "input.pointer")!;
      expect((await accessBroker(me(), "DELETE", `/access/grants/${pointer.id}`)).status).toBe(200);
      await takenBackRefused(held, request);
      const others = grants.filter((one) => one.id !== pointer.id).map((one) => ({ grant: one.id, permission: one.permission, scope: one.scope }));
      await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "access.revoked" && one["grant"] === pointer.id)).toBeDefined());
      expect(rows.find((one) => one["kind"] === "access.revoked" && one["grant"] === pointer.id)).toMatchObject({ permission: "input.pointer", also: others });
      const line = ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Array<{ detail?: Record<string, unknown> }> }).entries
        .map((one) => one.detail ?? {})
        .find((one) => one["event"] === "access.revoked" && one["grant"] === pointer.id);
      expect(line).toMatchObject({ permission: "input.pointer", also: others });
    });

    /*
     * And once the act has ended, nothing of its Allow once is listed
     * (W5-670): the typing beside the click stayed in Access as a row the
     * agent might use once, after the click ran and after the agent left,
     * though it was bound to that click alone.
     */
    it("lists nothing of an Allow once after its act has run (W5-670)", async () => {
      const { held, request } = await askedClick();
      const before = new Set(((await accessBroker(me(), "GET", "/access/grants")).body as Listed).grants.map((one) => one.id));
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      personUntil = 0;
      handWaits[0]!.done();
      expect((await held).status).toBe("succeeded");
      const after = ((await accessBroker(me(), "GET", "/access/grants")).body as Listed).grants.filter((one) => !before.has(one.id));
      expect(after, JSON.stringify(after)).toEqual([]);
    });

    /*
     * An act that spent the whole of its Allow once as it was decided
     * (W5-671; c64): the typing and the seeing were allowed already, so the
     * click's request asked for the pointer alone. Access listed nothing of
     * it while it waited for the person's hands — only the chip's "Allowed:
     * goes ahead once…" and Stop — so a person who changed their mind saw no
     * row to take it back from. The answer's own id still reached it.
     */
    const askedWholeClick = async (): Promise<{ held: Promise<Answer>; request: string; before: Set<string> }> => {
      const asked = await askedClick([{ permission: "input.keyboard", scope: ["gedit"], agent: "*" }]);
      const pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<Asked & { asks?: Array<{ permission: string }> }> }).requests;
      expect(pending[0]?.asks?.map((one) => one.permission)).toEqual(["input.pointer"]);
      return { ...asked, before: new Set(((await accessBroker(me(), "GET", "/access/grants")).body as Listed).grants.map((one) => one.id)) };
    };
    const waitingRow = (listed: Listed, before: Set<string>): Listed["grants"][number] | undefined =>
      listed.grants.find((one) => !before.has(one.id) && one.origin === "approval" && one.lifetime.kind === "once" && one.permission === "input.pointer");

    it("lists what an act spent of its whole Allow once while it waits for the person's hands, in the grants and in Access's status, and not after it runs (W5-671)", async () => {
      const { held, request, before } = await askedWholeClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      const listed = (await accessBroker(me(), "GET", "/access/grants")).body as Listed;
      expect(waitingRow(listed, before), JSON.stringify(listed)).toBeDefined();
      // The status every view draws Access from lists it too.
      const status = (await accessBroker(me(), "GET", "/access")).body as Listed;
      expect(waitingRow(status, before), JSON.stringify(status.grants)).toBeDefined();
      personUntil = 0;
      handWaits[0]!.done();
      expect((await held).status).toBe("succeeded");
      // And it goes once the act has run (W5-670), with an event the views read Access again on.
      expect(waitingRow((await accessBroker(me(), "GET", "/access/grants")).body as Listed, before)).toBeUndefined();
      expect(waitingRow((await accessBroker(me(), "GET", "/access")).body as Listed, before)).toBeUndefined();
      await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "access.revoked" && Array.isArray(one["ended"]))).toBeDefined());
    });

    it("sends nothing when the person takes back a whole Allow once from the row Access lists for its waiting act (W5-671)", async () => {
      const { held, request, before } = await askedWholeClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      const row = waitingRow((await accessBroker(me(), "GET", "/access")).body as Listed, before);
      expect(row).toBeDefined();
      expect((await accessBroker(me(), "DELETE", `/access/grants/${row!.id}`)).status).toBe(200);
      await takenBackRefused(held, request);
      // Taken back, it is not listed again.
      expect(waitingRow((await accessBroker(me(), "GET", "/access/grants")).body as Listed, before)).toBeUndefined();
    });

    /*
     * A take-back ends the wait at once (W5-708; p2d+1's run 4): the act was
     * decided again only when the hands' wait ended, up to 3 s after the
     * person took it back, and meanwhile the chip and the banner said
     * "Allowed: goes ahead once your hands are off" under a footer that said
     * "Taken back". Here the hands' wait never ends by itself (the test's
     * `handWaits`, never let go), so an answer at all is the take-back's.
     */
    const within = async <T,>(answer: Promise<T>, ms: number): Promise<T | "still waiting"> =>
      await Promise.race([answer, new Promise<"still waiting">((done) => setTimeout(() => done("still waiting"), ms))]);
    const endedAtOnce = async (held: Promise<Answer>, request: string): Promise<Answer & { error?: { retryable?: boolean; details?: { kind?: string } } }> => {
      const answer = await within(held, 1_000);
      expect(answer, "the act still waited for the person's hands after it was taken back").not.toBe("still waiting");
      const told = answer as Answer & { error?: { retryable?: boolean; details?: { kind?: string } } };
      expect(told.status, JSON.stringify(told)).toBe("refused");
      expect(told.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(told.error?.details?.kind).toBe("access-changed");
      // The views hear it did not run, while the hands' wait has not ended: the row's notRun, with no `allowed`.
      await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "display.person" && (one["notRun"] as { why?: string } | undefined)?.why === "access-changed")).toBeDefined());
      const row = rows.find((one) => one["kind"] === "display.person" && one["notRun"] !== undefined)!;
      expect(row["notRun"]).toMatchObject({ request, said: "The act you allowed did not run: your access changed while it waited. Nothing was sent." });
      expect(row["allowed"]).toBeUndefined();
      expect(handWaits).toHaveLength(1);
      expect(finished).toEqual([]);
      expect(reached("input")).toHaveLength(1);
      return told;
    };

    it("ends the wait at once, sending nothing, when the person takes back the Allow once during it (W5-708)", async () => {
      const { held, request, before } = await askedWholeClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      const row = waitingRow((await accessBroker(me(), "GET", "/access")).body as Listed, before);
      expect(row).toBeDefined();
      expect((await accessBroker(me(), "DELETE", `/access/grants/${row!.id}`)).status).toBe(200);
      const told = await endedAtOnce(held, request);
      expect(told.error?.code).toBe("PERMISSION_REQUIRED");
      expect(told.error?.retryable).toBe(true);
    });

    it("ends the wait at once, sending nothing, when the person turns the pointer's switch Off during it (W5-708)", async () => {
      const { held, request } = await askedClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      try {
        expect((await accessBroker(me(), "POST", "/access/controls/switches", { capability: "pointer", state: "off" })).status).toBe(200);
        const told = await endedAtOnce(held, request);
        expect(told.error?.next?.kind).toBe("do-not-retry");
        expect(told.error?.retryable).toBe(false);
      } finally {
        await accessBroker(me(), "POST", "/access/controls/switches", { capability: "pointer", state: "ask" });
      }
    });

    it("waits on, and runs once, when what the person changes during the wait leaves the act allowed (W5-708)", async () => {
      const { held, request, batch } = await askedClick();
      personUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      // Something else allowed meanwhile: the act is decided again, still allowed, and waits on for the same hands.
      await grant({ permission: "screen.view", scope: ["xterm"], agent: "*" });
      expect(await within(held, 200)).toBe("still waiting");
      expect(handWaits).toHaveLength(1);
      personUntil = 0;
      handWaits[0]!.done();
      const answer = await held;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(finished).toEqual([batch]);
      // Sent twice in all: refused for the hand, and once more as it ran — not again for the change.
      expect(reached("input")).toHaveLength(2);
    });

    it("sends nothing of a queued act when the person takes back its Allow once while it waits its turn, and the other act runs (W5-420, W5-610)", async () => {
      if (stream === undefined) await listen();
      clock += 5 * 60_000;
      await revokeAll();
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      finished.length = 0;
      rows.length = 0;
      handWaits.length = 0;
      const pendingNow = async (): Promise<Asked> => {
        let pending: Asked[] = [];
        for (let tries = 0; tries < 100 && pending.length === 0; tries += 1) {
          pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests;
          if (pending.length === 0) await new Promise((wake) => setTimeout(wake, 20));
        }
        expect(pending).toHaveLength(1);
        return pending[0]!;
      };
      // Each act allowed once: the first waits out the person's hand, the second queues behind it.
      const first = callBroker(agent, "input", { session: opened.sessionId, holder: "h", events: [{ type: "click", at: { x: 100, y: 100 } }] }) as Promise<Answer>;
      const asked1 = await pendingNow();
      personUntil = Date.now() + 3_000;
      await approve(asked1.id);
      await waitsFor(1);
      const second = callBroker(agent, "input", { session: opened.sessionId, holder: "h", events: [{ type: "click", at: { x: 120, y: 120 } }] }) as Promise<Answer>;
      const asked2 = await pendingNow();
      const answered = await accessBroker(me(), "POST", `/access/requests/${asked2.id}/approve`, { until: "once" });
      expect(answered.status, JSON.stringify(answered.body)).toBe(200);
      await vi.waitFor(() => expect(rows.filter((one) => one["kind"] === "input.starting")).toHaveLength(2));
      // The second's, by the id its answer gave for what it spent.
      const pointer = (answered.body as Listed).grants.find((one) => one.permission === "input.pointer")!;
      const revoked = await accessBroker(me(), "DELETE", `/access/grants/${pointer.id}`);
      expect(revoked.status, JSON.stringify(revoked.body)).toBe(200);
      personUntil = 0;
      handWaits[0]!.done();
      const [one, two] = (await Promise.all([first, second])) as Array<Answer & { error?: { retryable?: boolean } }>;
      // The first, its own once untouched, runs; the second sends nothing.
      expect(one!.status, JSON.stringify(one)).toBe("succeeded");
      expect(two!.status, JSON.stringify(two)).toBe("refused");
      expect(two!.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(two!.error?.retryable).toBe(true);
      expect(finished).toHaveLength(1);
    });

    /*
     * A third wait inside a call (W5-610): a holder's call queued behind its
     * own running one is decided as it arrives and sent when its turn comes,
     * up to that call's time later. Here the first act waits out the person's
     * hand; the second, allowed by the grant their answer made, queues behind
     * it; the person revokes the grant meanwhile.
     */
    it("sends nothing of a call queued behind its holder's own when the person revokes its grant during the queue (W5-610)", async () => {
      if (stream === undefined) await listen();
      clock += 5 * 60_000;
      await revokeAll();
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      finished.length = 0;
      rows.length = 0;
      handWaits.length = 0;
      const first = callBroker(agent, "input", { session: opened.sessionId, holder: "h", events: [{ type: "click", at: { x: 100, y: 100 } }] }) as Promise<Answer>;
      let pending: Asked[] = [];
      for (let tries = 0; tries < 50 && pending.length === 0; tries += 1) {
        pending = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests;
        if (pending.length === 0) await new Promise((wake) => setTimeout(wake, 20));
      }
      expect(pending).toHaveLength(1);
      personUntil = Date.now() + 3_000;
      const answered = await accessBroker(me(), "POST", `/access/requests/${pending[0]!.id}/approve`, { until: "1h" });
      expect(answered.status, JSON.stringify(answered.body)).toBe(200);
      await waitsFor(1);
      // The second act, allowed by the grant the answer made, queues behind the first: its mark goes up as it is handed to the dispatcher.
      const second = callBroker(agent, "input", { session: opened.sessionId, holder: "h", events: [{ type: "click", at: { x: 120, y: 120 } }] }) as Promise<Answer>;
      await vi.waitFor(() => expect(rows.filter((one) => one["kind"] === "input.starting")).toHaveLength(2));
      const listed = (await accessBroker(me(), "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string }> };
      for (const one of listed.grants.filter((g) => g.origin === "approval")) expect((await accessBroker(me(), "DELETE", `/access/grants/${one.id}`)).status).toBe(200);
      personUntil = 0;
      handWaits[0]!.done();
      const [one, two] = (await Promise.all([first, second])) as Array<Answer & { error?: { retryable?: boolean } }>;
      expect(one!.error?.message, JSON.stringify(one)).toBe("Your access changed while this waited. Nothing was sent.");
      expect(two!.status, JSON.stringify(two)).toBe("refused");
      expect(two!.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(two!.error?.retryable).toBe(true);
      expect(finished).toEqual([]);
    });

    /*
     * An agent's acts keep the order they came in (W5-841; CA-K06): a click
     * held on its request, or waiting out the person's hand, is that agent's
     * call before a minimize it sends next. On GNOME (g4+2, L62-2) the
     * minimize, allowed by a grant, ran in 99 ms and hid gedit while the
     * click still waited in its admission: a call took its place in its
     * holder's line only once it was dispatched.
     */
    describe("an agent's later act waits behind its own earlier one (W5-841)", () => {
      const minimizeAfter = async (): Promise<{ held: Promise<Answer>; request: string; minimized: Promise<Answer> }> => {
        const { held, request, session, agent } = await askedClick([{ permission: "window.manage", scope: ["gedit"], agent: "*" }]);
        right = EDITOR;
        const minimized = callBroker(agent, "window", { session, action: "minimize", window: "0x2" }) as Promise<Answer>;
        return { held, request, minimized };
      };
      const order = (): string[] => called.map((one) => one.method).filter((method) => method === "input" || method === "manageWindow");
      afterEach(() => {
        right = TERMINAL;
      });

      it("runs the minimize after the click that waits on the person's answer, not before", async () => {
        const { held, request, minimized } = await minimizeAfter();
        // Allowed by its grant, it waits behind the click: nothing of it reaches the display.
        await new Promise((wake) => setTimeout(wake, 150));
        expect(reached("manageWindow")).toEqual([]);
        await approve(request);
        const [click, minimize] = await Promise.all([held, minimized]);
        expect(click.status, JSON.stringify(click)).toBe("succeeded");
        expect(minimize.status, JSON.stringify(minimize)).toBe("succeeded");
        expect(order()).toEqual(["input", "manageWindow"]);
      });

      /*
       * W5-852: a later act that runs out of its time in line behind a click
       * still being asked was told the click "is still running past its
       * time". It is waiting for the person, not running: said so, refused,
       * and nothing of the minimize sent.
       */
      it("says the earlier call waits for the person when a later act runs out behind it, and sends nothing (W5-852)", async () => {
        const { held, request, session, agent } = await askedClick([{ permission: "window.manage", scope: ["gedit"], agent: "*" }]);
        right = EDITOR;
        const minimize = (await callBroker(agent, "window", { session, action: "minimize", window: "0x2", deadlineMs: 300 })) as Answer & { error?: { message?: string } };
        expect(minimize.status, JSON.stringify(minimize)).toBe("refused");
        expect(minimize.error?.code).toBe("CONTROL_BUSY");
        expect(minimize.error?.message).not.toMatch(/still running/);
        expect(minimize.error?.message).toMatch(/waits for the person/);
        expect(minimize.error?.message).toMatch(/Nothing of this call was sent/);
        expect(reached("manageWindow")).toEqual([]);
        await approve(request);
        await held;
      });

      it("runs the minimize after the click that waits out the person's hand, not before", async () => {
        const { held, request, minimized } = await minimizeAfter();
        personUntil = Date.now() + 3_000;
        await approve(request);
        await waitsFor(1);
        await new Promise((wake) => setTimeout(wake, 150));
        expect(reached("manageWindow")).toEqual([]);
        personUntil = 0;
        handWaits[0]!.done();
        const [click, minimize] = await Promise.all([held, minimized]);
        expect(click.status, JSON.stringify(click)).toBe("succeeded");
        expect(minimize.status, JSON.stringify(minimize)).toBe("succeeded");
        // The click's first try inside the grace, its send, then the minimize.
        expect(order()).toEqual(["input", "input", "manageWindow"]);
      });

      it("changes no window when agents are stopped while the minimize waits behind the click, and says why (L58-3)", async () => {
        const { held, minimized } = await minimizeAfter();
        await new Promise((wake) => setTimeout(wake, 150));
        try {
          await accessBroker(me(), "POST", "/access/stop", {});
          const [click, minimize] = (await Promise.all([held, minimized])) as Array<Answer & { error?: { next?: { kind?: string } } }>;
          expect(click!.error?.code, JSON.stringify(click)).toBe("ACCESS_STOPPED");
          expect(minimize!.status, JSON.stringify(minimize)).toBe("refused");
          // Decided again at its turn, once the click was refused, as a call queued behind a running one is (W5-630).
          expect(minimize!.error?.code).toBe("ACCESS_STOPPED");
          expect(minimize!.error?.message).toMatch(/Nothing was sent/);
          await new Promise((wake) => setTimeout(wake, 50));
          expect(reached("manageWindow")).toEqual([]);
          expect(finished).toEqual([]);
        } finally {
          await accessBroker(me(), "POST", "/access/resume", { at: readStop(state).at });
        }
      });
    });

    /*
     * A modifier the person holds is their hand on the keyboard (W5-1026;
     * p2e's L1189-1: shift held 9 s, the typed act refused at 6.1 s KEY_HELD
     * with retryable false, inside the call's 30 s). A held key sends one
     * event as it goes down, so the grace ran out while it was held, and the
     * act was refused for good. Now it waits out the key as it waits out a
     * hand, and runs once the person lets go.
     */
    it("waits out a modifier key the person holds, sending nothing, and types once they let go (W5-1026)", async () => {
      const typed = [{ type: "type", text: "hello" }];
      const { held, request, batch } = await askedClick([], typed);
      keyHeldUntil = Date.now() + 3_000;
      await approve(request);
      await waitsFor(1);
      expect(handWaits[0]!.until).toBe(keyHeldUntil);
      expect(finished).toEqual([]);
      keyHeldUntil = 0;
      handWaits[0]!.done();
      const answer = await held;
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(finished).toEqual([batch]);
    });

    it("is refused for the held key with a wait for release, retryable, when it outlasts the call's deadline (W5-1026)", async () => {
      const { held, request } = await askedClick([], [{ type: "type", text: "hello" }]);
      keyHeldUntil = Date.now() + 10 * 60_000;
      await approve(request);
      const answer = (await held) as Answer & { error?: { retryable?: boolean } };
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.code).toBe("CONTROL_BUSY");
      expect(answer.error?.next?.kind).toBe("wait-for-release");
      expect(answer.error?.retryable).toBe(true);
      expect(answer.error?.message).toContain("Nothing was sent");
      expect(finished).toEqual([]);
    });

    it("says a typed act nobody was asked about, refused for a held key, may be asked again once it is let go (W5-1026)", async () => {
      if (stream === undefined) await listen();
      await revokeAll();
      const agent = PRINCIPALS["an agent"]();
      for (const permission of ["screen.view", "input.keyboard"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      keyHeldUntil = Date.now() + 3_000;
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "hello" }] })) as Answer & { error?: { retryable?: boolean } };
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      // A hand, as a person's input is (§8's table: someone holds the target), never a permission to ask for (W4-50).
      expect(answer.error?.code).toBe("CONTROL_BUSY");
      expect((answer.error?.details as { outcome?: string } | undefined)?.outcome).toBe("KEY_HELD");
      expect(answer.error?.next?.kind).toBe("wait-for-release");
      expect(answer.error?.retryable).toBe(true);
      expect(answer.error?.message).toContain("Someone is holding a modifier key");
    });

    it("is refused, nothing sent, saying so, when the hand outlasts the call's deadline", async () => {
      const { held, request } = await askedClick();
      // A pause that cannot end before the call's own deadline (the lease's, 30 s).
      personUntil = Date.now() + 10 * 60_000;
      await approve(request);
      const answer = await held;
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.code).toBe("CONTROL_BUSY");
      expect(answer.error?.next?.kind).toBe("wait-for-release");
      expect(answer.error?.message).toContain("The person allowed this");
      expect(answer.error?.message).toContain("Nothing was sent");
      expect(answer.error?.details).toMatchObject({ kind: "person", until: new Date(personUntil).toISOString(), request });
      expect(handWaits).toEqual([]);
      expect(finished).toEqual([]);
    });

    /*
     * And the views are told it did not run (W5-524). The refusal went to the
     * agent alone: the views heard the pause and, as it ended, a row without
     * `allowed`, so a person who allowed the act could not tell it ran from
     * it did not. Now the session's person row says so: `notRun`, with the
     * request, whose act, why, and the sentence a view says.
     */
    it("tells the views an allowed act that ran out of its call's time did not run, and why (W5-524)", async () => {
      const { held, request, session } = await askedClick();
      personUntil = Date.now() + 10 * 60_000;
      await approve(request);
      const answer = await held;
      expect(answer.error?.code).toBe("CONTROL_BUSY");
      await vi.waitFor(() => expect(rows.find((one) => one["kind"] === "display.person" && one["notRun"] !== undefined)).toBeDefined());
      const told = rows.find((one) => one["kind"] === "display.person" && one["notRun"] !== undefined)!;
      expect(told).toMatchObject({
        session,
        notRun: {
          request,
          by: expect.stringContaining("an agent"),
          agent: expect.any(String),
          why: "hands-past-deadline",
          said: "The act you allowed did not run: your hands were on the keyboard or mouse until its time ran out. Nothing was sent; the agent may ask again.",
        },
      });
      // A row that no longer waits: no `allowed`, so no view goes on saying it will go ahead.
      expect(told["allowed"]).toBeUndefined();
      expect(finished).toEqual([]);
    });

    it("keeps refusing, inside the grace, a batch nobody was asked about, once the pause has shown it was no stop (CC-16; YB-22)", async () => {
      await listen();
      clock += 5 * 60_000;
      await revokeAll();
      const agent = PRINCIPALS["an agent"]();
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      await grant({ permission: "input.pointer", scope: ["gedit"], agent: "*" });
      await grant({ permission: "input.keyboard", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      finished.length = 0;
      handWaits.length = 0;
      personUntil = Date.now() + 3_000;
      const answer = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.code).toBe("CONTROL_BUSY");
      expect(handWaits).toEqual([]);
      expect(finished).toEqual([]);
    });
  });

  /*
   * And its window: closing, moving or focusing the terminal a person's view
   * runs in reached the request the person was asked, though the guard refuses
   * it whatever they answer (W5-204; c22's W5-86 covered `input` only).
   */
  it("refuses a change to the window a person's view runs in before asking, as it refuses input there (W5-204)", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const address = PRINCIPALS["an agent"]();
      const agent = { ...address, hello: { ...address.hello, client: { name: "an agent that may see terminals" } } };
      await grant({ permission: "screen.view", scope: ["xterm"], agent: "*" });
      right = { pid: 30, start: "t30", executable: "/usr/bin/xterm", name: "xterm", ancestors: ["30@t30", "10@t10", "1@t1"] };
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      for (const action of ["close", "focus", "minimize"]) {
        reset();
        const pendingBefore = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests.length;
        const answer = (await callBroker(agent, "window", { session: opened.sessionId, action, window: "0x2" })) as Answer;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(reached("manageWindow")).toEqual([]);
        expect(answer.error?.details?.accessRequest, JSON.stringify(answer)).toBeUndefined();
        expect(((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Asked[] }).requests.length).toBe(pendingBefore);
        expect(JSON.stringify(answer.error)).toContain("where a person answers Yam's requests");
        expect(JSON.stringify(answer.error)).toContain("do-not-retry");
        expect(JSON.stringify(answer)).not.toMatch(/xterm|terminal|runs commands/i);
      }
    } finally {
      right = TERMINAL;
      done();
      await revokeAll();
    }
  });

  /*
   * And the person is told (W5-203): a refused call is not an access record,
   * so an agent's tries at the window where they answer Yam — refused before
   * they are asked (W5-86, W5-204) — reached neither Recent nor the watch.
   * Each try is one record and one event, with what it tried and on what
   * application (the agent is never told which); tries less than a minute
   * apart are one stretch, which Recent lists once, with its count.
   */
  it("records an agent's try at the window where a person answers Yam, tells the views, and lists a stretch of tries once (W5-203)", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const stream = new AbortController();
    const response = await openAccessEvents(me(), stream.signal, "watch");
    let said = "";
    void (async () => {
      const reader = response.body!.getReader();
      try {
        for (;;) {
          const { done: ended, value } = await reader.read();
          if (ended) return;
          said += new TextDecoder().decode(value);
        }
      } catch {
        // Ended by the test.
      }
    })();
    type Tried = { kind?: string; event?: string; agent?: string; operation?: string; application?: string; count?: number; since?: string };
    const told = (): Tried[] =>
      said
        .split("\n")
        .filter((line) => line.startsWith("data:") && line.includes('"access.view-refused"'))
        .map((line) => JSON.parse(line.slice("data:".length)) as Tried);
    const recorded = async (): Promise<Tried[]> =>
      ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Array<{ kind: string; detail?: Tried }> }).entries
        .filter((one) => one.kind === "access" && one.detail?.event === "access.view-refused")
        .map((one) => one.detail!);
    const recent = async (): Promise<Tried[]> =>
      ((await accessBroker(me(), "GET", "/access")).body as { recent: Array<{ detail?: Tried }> }).recent
        .filter((one) => one.detail?.event === "access.view-refused")
        .map((one) => one.detail!);
    const click = { type: "click", at: { x: 900, y: 100 } };
    try {
      const address = PRINCIPALS["an agent"]();
      const agent = { ...address, hello: { ...address.hello, client: { name: "an agent that tries the watch" } } };
      await grant({ permission: "screen.view", scope: ["xterm"], agent: "*" });
      right = { pid: 30, start: "t30", executable: "/usr/bin/xterm", name: "xterm", ancestors: ["30@t30", "10@t10", "1@t1"] };
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const before = (await recorded()).length;
      // Two batches into the watch's terminal, and a close of its window, ten seconds apart.
      for (const call of [
        () => callBroker(agent, "input", { session: opened.sessionId, events: [click] }),
        () => callBroker(agent, "input", { session: opened.sessionId, events: [click, click] }),
        () => callBroker(agent, "window", { session: opened.sessionId, action: "close", window: "0x2" }),
      ]) {
        const answer = (await call()) as Answer;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        clock += 10_000;
      }
      const tries = (await recorded()).slice(before);
      expect(tries.map((one) => [one.operation, one.application, one.count])).toEqual([
        ["input", "xterm", 1],
        ["input", "xterm", 2],
        ["window", "xterm", 3],
      ]);
      expect(new Set(tries.map((one) => one.since)).size).toBe(1);
      expect(tries.every((one) => typeof one.agent === "string" && one.agent !== "")).toBe(true);
      // Every view is told each try, with the stretch it belongs to.
      for (const until = Date.now() + 3_000; told().length < 3 && Date.now() < until; ) await new Promise((wait) => setTimeout(wait, 20));
      expect(told().map((one) => [one.operation, one.count, one.since, one.agent])).toEqual(tries.map((one) => [one.operation, one.count, one.since, one.agent]));
      // Recent lists the stretch once, as its last try.
      expect((await recent()).filter((one) => one.since === tries[0]!.since).map((one) => one.count)).toEqual([3]);
      // A try more than a minute after the last is a stretch of its own.
      clock += 61_000;
      expect(((await callBroker(agent, "input", { session: opened.sessionId, events: [click] })) as Answer).status).toBe("refused");
      const again = (await recorded()).at(-1)!;
      expect(again.count).toBe(1);
      expect(again.since).not.toBe(tries[0]!.since);
      expect((await recent()).slice(-2).map((one) => one.count)).toEqual([3, 1]);
    } finally {
      right = TERMINAL;
      stream.abort();
      await revokeAll();
    }
  });
});

/*
 * A batch in the audit, in design §9's shape (W3B-38; PA-13, the wave 3b
 * contract's step 12). Every batch was one `input` entry with who, the
 * session, the request id and each event's application and outcome — and no
 * decision: each permission a batch needed was decided in an entry of its
 * own, with its effect and source, and nothing tied it to the batch but where
 * it lay in the log. And the frame was kept only when the caller named one,
 * while the batch was judged against the latest whether it named one or not
 * (the checker "policy", unframed MCP batches and the command line). Shown
 * failing with the decisions written as entries of their own and the entry
 * keeping the caller's frame: `decisions` undefined, the frame undefined.
 */
describe("a batch in the audit, in design §9's shape (W3B-38)", () => {
  type Entry = { seq: number; kind: string; detail?: { event?: string; name?: string }; decision?: Record<string, unknown>; decisions?: Array<Record<string, unknown>>; operation?: { name?: string; session?: string; frame?: string; requestId?: string }; outcome?: string };
  const entries = async (): Promise<Entry[]> => ((await accessBroker(me(), "GET", "/access/log")).body as { entries: Entry[] }).entries;
  /** An agent of a configuration of its own, so what the cases above asked counts against theirs. */
  const audited = (name: string) => {
    const address = PRINCIPALS["an agent"]();
    return { ...address, hello: { ...address.hello, client: { name } } };
  };
  const waitingFor = async (session: string): Promise<string> => {
    for (let tries = 0; tries < 100; tries += 1) {
      const requests = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string; batch?: string; status: string; preview: string[] }> }).requests;
      const found = requests.find((one) => one.status === "pending" && one.preview.some((line) => line.startsWith("click in gedit")));
      if (found !== undefined) return found.id;
      await new Promise((done_) => setTimeout(done_, 20));
    }
    throw new Error(`no request for ${session}`);
  };

  it("holds the decisions that allowed it, each with the permission that allowed it and its scope, and the frame it was resolved against when it named none", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const agent = audited("an agent whose batches are audited");
      const pointer = await grant({ permission: "input.pointer", scope: ["gedit"], agent: "*" });
      const keyboard = await grant({ permission: "input.keyboard", scope: ["gedit", "mousepad"], agent: "*" });
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const before = (await entries()).length;
      const ran = (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }, { type: "type", text: "hello" }] })) as Answer;
      expect(ran.status, JSON.stringify(ran)).toBe("succeeded");
      const all = (await entries()).slice(before);
      // Yam 0.2.13 (§5.1): the first use of an application by an agent is an `access.app-used` record, once per agent and application.
      expect(all.filter((one) => one.kind === "access").map((one) => [one.detail?.event, one.detail?.name])).toEqual([["access.app-used", "gedit"]]);
      const added = all.filter((one) => !(one.kind === "access" && one.detail?.event === "access.app-used"));
      // One entry for the batch, and none beside it.
      expect(added.map((one) => one.kind)).toEqual(["input"]);
      const entry = added[0]!;
      expect(entry.operation?.session).toBe(opened.sessionId);
      expect(entry.operation?.frame).toBe("f_1");
      expect(entry.decisions).toEqual([
        { permission: "input.pointer", target: "gedit", effect: "allow", source: pointer, scope: ["gedit"], origin: "policy" },
        { permission: "input.keyboard", target: "gedit", effect: "allow", source: keyboard, scope: ["gedit", "mousepad"], origin: "policy" },
      ]);
      expect(entry.outcome).toBe("succeeded");
    } finally {
      done();
      await revokeAll();
    }
  });

  it("holds the request it was asked about and the person's answer: allowed, and refused", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const agent = audited("an agent that asks for its batches");
      await grant({ permission: "screen.view", scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      const session = opened.sessionId!;
      for (const answer of ["approve", "deny"] as const) {
        const before = (await entries()).length;
        const call = callBroker(agent, "input", { session, events: [{ type: "click", at: { x: 100 + (answer === "deny" ? 1 : 0), y: 100 } }] }) as Promise<Answer>;
        const request = await waitingFor(session);
        await accessBroker(me(), "POST", `/access/requests/${request}/${answer}`, answer === "approve" ? { until: "once" } : {});
        const ran = await call;
        expect(ran.status).toBe(answer === "approve" ? "succeeded" : "refused");
        const added = (await entries()).slice(before);
        // The request and its answer are the person's entries; the batch's decisions are in its own.
        expect(added.filter((one) => one.kind === "decision")).toEqual([]);
        const entry = added.find((one) => one.kind === "input")!;
        expect(entry.operation?.frame).toBe("f_1");
        if (answer === "approve") {
          expect(entry.decisions).toEqual([
            { permission: "input.pointer", target: "gedit", effect: "allow", source: expect.stringMatching(/^g_/), scope: ["gedit"], origin: "approval", request, answer: "approved" },
          ]);
          expect(entry.outcome).toBe("succeeded");
        } else {
          expect(entry.decisions).toEqual([{ permission: "input.pointer", target: "gedit", effect: "ask", source: "default", request, answer: "denied" }]);
          expect(entry.outcome).toBe("refused PERMISSION_REQUIRED");
        }
      }
    } finally {
      done();
      await revokeAll();
    }
  });

  it("holds the decision that refused it: a stop", async () => {
    clock += 5 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const agent = audited("an agent that is stopped");
      for (const permission of ["screen.view", "input.pointer"]) await grant({ permission, scope: ["gedit"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      await accessBroker(me(), "POST", "/access/stop", {});
      const before = (await entries()).length;
      const refused = (await callBroker(agent, "input", { session: opened.sessionId, frame: "f_1", events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer;
      expect(refused.error?.code).toBe("ACCESS_STOPPED");
      const entry = (await entries()).slice(before).find((one) => one.kind === "input")!;
      expect(entry.decisions).toEqual([{ effect: "deny", source: "stop", code: "ACCESS_STOPPED", kind: "stopped" }]);
      expect(entry.operation?.frame).toBe("f_1");
      expect(entry.outcome).toBe("refused ACCESS_STOPPED");
    } finally {
      await accessBroker(me(), "POST", "/access/resume", { at: readStop(state).at });
      done();
      await revokeAll();
    }
  });
});

/*
 * W3B-47 (the look checker, wave 3b's verification, in the X11 image): the
 * person's own screen was asked for as "see everything on the screen named
 * :99" — ":0" on a desktop. The connect named `primary`, and the decision
 * point resolved it to the broker's $DISPLAY before asking, so the request's
 * scope was `display::99` and every view's "your screen" (b33cf45d) was never
 * reached. The broker's own display is asked for as `display:primary`, however
 * the call named it; another display by its own name. And `display:primary`
 * is that one display, not every display: a grant of the person's screen does
 * not cover a second X server an agent opens a session on.
 */
describe("the person's own screen, asked for as theirs (W3B-47)", () => {
  const own = (name: string) => {
    const address = PRINCIPALS["an agent"]();
    return { ...address, hello: { ...address.hello, client: { name } } };
  };
  let was: string | undefined;
  beforeAll(() => {
    was = process.env["DISPLAY"];
    process.env["DISPLAY"] = ":99";
  });
  afterAll(() => {
    if (was === undefined) delete process.env["DISPLAY"];
    else process.env["DISPLAY"] = was;
  });

  it("asks for the broker's own display as display:primary, however the connect named it, and another display by its name", async () => {
    // Past every request the cases above left waiting, and the minute's budget.
    clock += 11 * 60_000;
    await revokeAll();
    const done = await watching();
    const asked: string[] = [];
    try {
      // An agent each, its request answered once read, so no three waiting requests are reached.
      const scopeOf = async (args: Record<string, unknown>): Promise<string[]> => {
        // Each in a minute of its own: the spellings are more requests than a minute allows.
        clock += 61_000;
        const agent = own(`an agent that opens the screen ${String(asked.length)}`);
        const answer = (await callBroker(agent, "connect", args)) as Answer;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        const id = answer.error?.details?.accessRequest?.id ?? "";
        asked.push(id);
        const requests = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string; asks: Array<{ permission: string; scope: string[] }> }> }).requests;
        const request = requests.find((one) => one.id === id);
        expect(request?.asks.map((one) => one.permission)).toEqual(["screen.view"]);
        await accessBroker(me(), "POST", `/access/requests/${id}/deny`, {});
        return request?.asks[0]?.scope ?? [];
      };
      expect(await scopeOf({ display: "primary" })).toEqual(["display:primary"]);
      expect(await scopeOf({ adapter: "display" })).toEqual(["display:primary"]);
      expect(await scopeOf({ display: ":99" })).toEqual(["display:primary"]);
      expect(await scopeOf({ display: ":98" })).toEqual(["display::98"]);
      // The person's screen however it is spelled, and another display's screen number dropped (W3B-110).
      expect(await scopeOf({ display: ":99.0" })).toEqual(["display:primary"]);
      expect(await scopeOf({ display: "unix:99" })).toEqual(["display:primary"]);
      expect(await scopeOf({ display: "PRIMARY" })).toEqual(["display:primary"]);
      expect(await scopeOf({ display: ":98.0" })).toEqual(["display::98"]);
    } finally {
      done();
      await revokeAll();
      clock += 6 * 60_000;
    }
  }, 20_000);

  it("covers the broker's own display with a grant of display:primary, and does not open another display on it", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = own("an agent the person let see their screen");
      await grant({ permission: "screen.view", scope: ["display:primary"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const shot = (await callBroker(agent, "screenshot", { session: opened.sessionId })) as Answer;
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      expect(reached("screenshotFrame")[0]?.guard?.view.all).toBe(true);
      await callBroker(agent, "close", { session: opened.sessionId });
      // Another display is not opened on the person's screen's grant: it is asked for by its own name (W3B-94).
      const other = (await callBroker(agent, "connect", { display: ":98" })) as Answer;
      expect(other.status, JSON.stringify(other)).toBe("refused");
      const requests = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string; asks: Array<{ scope: string[] }> }> }).requests;
      expect(requests.find((one) => one.id === other.error?.details?.accessRequest?.id)?.asks[0]?.scope).toEqual(["display::98"]);
    } finally {
      done();
      await revokeAll();
    }
  });
});

/*
 * W3B-60 (the reach checker, wave 3b's verification, R-1): with an agent's
 * three requests waiting, a call of its own that needed another was refused
 * with the sentence for nobody to ask and, as its accessRequest, the agent's
 * oldest request — for another permission. No request was made for it. With
 * nobody to ask it keeps today's sentence, word for word (§7.3; asking.test.ts
 * in mcp); with someone watching, the quota's; either way it names no request
 * as its own.
 */
describe("a call past an agent's three waiting requests (W3B-60)", () => {
  const own = (name: string) => {
    const address = PRINCIPALS["an agent"]();
    return { ...address, hello: { ...address.hello, client: { name } } };
  };

  it("names none of the three as its own, for a connect and for a batch, and with someone watching says that three are waiting", async () => {
    // Past every request the cases above left waiting.
    clock += 11 * 60_000;
    await revokeAll();
    const agent = own("an agent with three requests waiting");
    const first = new Set<string>();
    try {
      // A session opened while the person watched; then nobody is watching.
      const done = await watching();
      await grant({ permission: "screen.view", scope: ["display::97"], agent: "*" });
      const opened = (await callBroker(agent, "connect", { display: ":97" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      await revokeAll();
      done();
      // The broker hears the view close a moment later.
      await new Promise((settled) => setTimeout(settled, 300));
      for (const display of [":96", ":95", ":94"]) {
        const answer = (await callBroker(agent, "connect", { display })) as Answer;
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        const id = answer.error?.details?.accessRequest?.id;
        expect(id, JSON.stringify(answer)).toMatch(/^ar_/);
        first.add(id!);
      }
      expect(first.size).toBe(3);
      const past = [
        (await callBroker(agent, "connect", { display: ":93" })) as Answer,
        (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer,
      ];
      expect(past.map((answer) => [answer.status, answer.error?.next?.kind, answer.error?.details?.accessRequest?.id])).toEqual([
        ["refused", "tell-person", undefined],
        ["refused", "tell-person", undefined],
      ]);
      const quota = "This agent already has 3 requests waiting for the person; Yam asks no more until they are answered. Nothing was done.";
      const view = await watching();
      try {
        const watched = [
          (await callBroker(agent, "connect", { display: ":92" })) as Answer,
          (await callBroker(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 100, y: 100 } }] })) as Answer,
        ];
        // To wait for the person, and for none of the three by name: each is another call's (W3B-111).
        const wait = { kind: "wait-for-person", checkWith: "access_status" };
        expect(watched.map((answer) => [answer.status, answer.error?.message, answer.error?.details?.accessRequest?.id, answer.error?.next])).toEqual([
          ["refused", quota, undefined, wait],
          ["refused", quota, undefined, wait],
        ]);
      } finally {
        view();
      }
      const requests = ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string }> }).requests;
      expect(requests.filter((one) => !first.has(one.id))).toEqual([]);
    } finally {
      for (const id of first) await accessBroker(me(), "POST", `/access/requests/${id}/deny`, {});
      await revokeAll();
      clock += 6 * 60_000;
    }
  }, 20_000);
});

/*
 * W3B-55's L22 (the look checker, wave 3b's verification): one ask for the
 * person's screen was said three ways — the request "see everything on the
 * screen named :99", the refusal "see these windows on your screen", and the
 * agent's wait sentence "see what is on your screen" (and that for any display,
 * `:98` too). It is said as the request says it, everywhere.
 */
describe("the screen asked for, said one way (W3B-55, L22)", () => {
  const own = (name: string) => {
    const address = PRINCIPALS["an agent"]();
    return { ...address, hello: { ...address.hello, client: { name } } };
  };
  let was: string | undefined;
  beforeAll(() => {
    was = process.env["DISPLAY"];
    process.env["DISPLAY"] = ":99";
  });
  afterAll(() => {
    if (was === undefined) delete process.env["DISPLAY"];
    else process.env["DISPLAY"] = was;
  });

  it("says the person's screen and another display as the request does, refused with nobody to ask and asked with someone watching", async () => {
    clock += 11 * 60_000;
    await revokeAll();
    const asked: string[] = [];
    const messageOf = async (name: string, display: string): Promise<string> => {
      const answer = (await callBroker(own(name), "connect", { display })) as Answer;
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      const id = answer.error?.details?.accessRequest?.id;
      if (id !== undefined) {
        asked.push(id);
        await accessBroker(me(), "POST", `/access/requests/${id}/deny`, {});
      }
      // The words that say to call again, with the request's time (YB-56), are another test's.
      return (answer.error?.message ?? "").replace(/ \(request ar_[0-9a-f]+\)/, "").replace(/ Once the person has answered .*$/, "");
    };
    try {
      expect(await messageOf("an agent nobody can ask 1", ":99")).toBe("This needs a person's permission: see everything on your screen.");
      expect(await messageOf("an agent nobody can ask 2", ":98")).toBe("This needs a person's permission: see everything on the screen named :98.");
      const done = await watching();
      try {
        expect(await messageOf("an agent someone can ask 1", "primary")).toBe("Yam asked the person to let an agent someone can ask 1 see everything on your screen. Nothing was done.");
        expect(await messageOf("an agent someone can ask 2", ":98")).toBe("Yam asked the person to let an agent someone can ask 2 see everything on the screen named :98. Nothing was done.");
      } finally {
        done();
      }
      expect(asked).toHaveLength(4);
    } finally {
      await revokeAll();
      clock += 6 * 60_000;
    }
  }, 20_000);
});

/*
 * The references a display snapshot hands out, kept as every other adapter's
 * are (W3B-90). The display branch of the snapshot answered before it recorded
 * anything, so every reference an agent took from it — the latest snapshot's as
 * much as an older one's — was refused "No snapshots exist for this session.
 * Take a snapshot first.": a loop for an agent that did just that, and CC-01's
 * "an older reference is refused as stale" held only because nothing resolved.
 */
describe("the references a display snapshot hands out (W3B-90)", () => {
  it("resolves one from the latest snapshot, and refuses one from an older snapshot, or no snapshot's, as stale", async () => {
    reset();
    const who = PRINCIPALS["the person's terminal"]();
    const opened = (await callBroker(who, "connect", { display: ":99" })) as Answer;
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const session = opened.sessionId!;
    screenText = 'display "Primary display" [ref=s0]\n    window "notes" app=gedit box=0,0,640,800 id=1 [ref=s1]';
    try {
      const first = (await callBroker(who, "snapshot", { session })) as Answer;
      expect(first.status, JSON.stringify(first)).toBe("succeeded");
      const current = (await callBroker(who, "describe", { session, ref: "s1" })) as Answer;
      expect(current.status, JSON.stringify(current)).toBe("succeeded");
      const older = first.result?.["snapshotId"] as string;
      expect(older).toMatch(/^snap_/);

      // The frame changed: a second window, and a second snapshot of it.
      screenText += '\n    window (not shared) [ref=s2]';
      const second = (await callBroker(who, "snapshot", { session })) as Answer;
      expect(second.status, JSON.stringify(second)).toBe("succeeded");
      const latest = second.result?.["snapshotId"] as string;
      expect(latest).not.toBe(older);
      expect(((await callBroker(who, "describe", { session, ref: "s2", snapshot: latest })) as Answer).status).toBe("succeeded");

      const stale = (await callBroker(who, "describe", { session, ref: "s1", snapshot: older })) as Answer;
      expect(stale.status).toBe("refused");
      expect(stale.error?.code).toBe("STALE_REFERENCE");
      expect(stale.error?.message).toMatch(/^Reference is from generation \d+; current is \d+\./);
      const never = (await callBroker(who, "describe", { session, ref: "s9" })) as Answer;
      expect(never.error?.code).toBe("STALE_REFERENCE");
      expect(never.error?.message).toBe('Reference "s9" not found in any current-generation snapshot. Take a new snapshot.');
    } finally {
      screenText = "display";
    }
  });
});

/*
 * An answer given after the call stopped waiting is kept for the agent's next
 * call it covers (YB-56). The UAT (Linux T8): `computer_screenshot` asked,
 * its call stopped waiting, the person allowed it once 26 s after; the call
 * again opened the screen session with that answer, and the screenshot
 * itself asked again. The person was asked twice for one screenshot.
 */
describe("a late answer is kept for the agent's next call (YB-56)", () => {
  const pending = async (): Promise<string[]> =>
    ((await accessBroker(me(), "GET", "/access/requests")).body as { requests: Array<{ id: string; status: string }> }).requests.filter((one) => one.status === "pending").map((one) => one.id);
  const lapsed = async (agent: ReturnType<(typeof PRINCIPALS)["an agent"]>): Promise<string> => {
    const answer = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.next?.kind).toBe("wait-for-person");
    expect(answer.error?.message).toMatch(/Once the person has answered \(access_status shows it\), make this call again: their answer is kept for it until \d\d:\d\d, so they are not asked again\.$/);
    return answer.error!.details!.accessRequest!.id;
  };

  it("an Allow once given after the hold opens the screen session and takes one screenshot, with no new request", async () => {
    clock += 11 * 60_000;
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      const id = await lapsed(agent);
      expect((await accessBroker(me(), "POST", `/access/requests/${id}/approve`, { until: "once" })).status).toBe(200);
      const opened = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reset();
      const shot = (await callBroker(agent, "screenshot", { session: opened.sessionId })) as Answer;
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      expect(reached("screenshotFrame")).toHaveLength(1);
      expect(await pending()).toEqual([]);
      // One answer, one screenshot: the next is asked about.
      const again = (await callBroker(agent, "screenshot", { session: opened.sessionId })) as Answer;
      expect(again.status).toBe("refused");
      expect(again.error?.next?.kind).toBe("wait-for-person");
      expect(reached("screenshotFrame")).toHaveLength(1);
    } finally {
      for (const one of await pending()) await accessBroker(me(), "POST", `/access/requests/${one}/deny`, {});
      done();
      await revokeAll();
      clock += 11 * 60_000;
    }
  }, 20_000);

  it("a no given after the hold refuses the agent's next call it covers, with do-not-retry, and asks nobody", async () => {
    await revokeAll();
    const done = await watching();
    try {
      const agent = PRINCIPALS["an agent"]();
      const id = await lapsed(agent);
      expect((await accessBroker(me(), "POST", `/access/requests/${id}/deny`, {})).status).toBe(200);
      reset();
      const refused = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(refused.status).toBe("refused");
      expect(refused.error?.next?.kind).toBe("do-not-retry");
      expect(refused.error?.message).toBe("The person said no. Nothing was done.");
      expect(refused.error?.details?.accessRequest?.id).toBe(id);
      expect(await pending()).toEqual([]);
      expect(made).toEqual([]);
      // Used by one call: the one after is asked about again.
      const asked = (await callBroker(agent, "connect", { display: ":99" })) as Answer;
      expect(asked.error?.next?.kind).toBe("wait-for-person");
    } finally {
      for (const one of await pending()) await accessBroker(me(), "POST", `/access/requests/${one}/deny`, {});
      done();
      await revokeAll();
      clock += 11 * 60_000;
    }
  }, 20_000);
});
