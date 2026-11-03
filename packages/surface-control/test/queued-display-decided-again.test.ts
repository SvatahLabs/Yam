/**
 * A `clipboard` write and a `window` change queued behind their holder's own
 * call on a display session (W5-630; design §12.4, CA-K06, §14.1).
 *
 * A holder's calls on one target run one at a time: a call that arrives while
 * its own earlier call runs waits its turn in the dispatcher, up to that
 * call's time. The decision point decided it, and made its guard set, as it
 * arrived. W5-610 and W5-611 decided a queued `input`, `act` or `request`
 * again at its turn; a clipboard write or a window change was still sent with
 * the guard set made when it arrived, so a grant the person revoked meanwhile,
 * a switch they turned Off, or a stop did not reach it.
 *
 * The fixture, kept here beside the tests that use it: a fake display surface
 * on the fake display driver's terms (no screen of this Mac's is reached, and
 * its clipboard is the fake's own), a broker in a temp state dir with its own
 * registry, and a person view live so attended grants count (D6). Each case is
 * checked by what reached the surface, and the guard set it was handed.
 *
 * The timing is the test's own, not a clock's: the agent's first call, a
 * clipboard write (holder "h"), is held inside the fake surface until the test
 * lets it go; the second (holder "h") is known to be in the queue when the
 * dispatcher looks up its target to wait its turn, synchronously, before it
 * waits.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import type { AgentSurface, DisplayGuardSet, PlannedApplication } from "@svatah/yam-surface";
import { accessBroker, callBroker, createAdapterFactory, generateToken, openAccessEvents, readStop, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

// ---- The display-session fixture -------------------------------------------------------------

/** What reached the display surface: each clipboard and window call, with the guard set it was handed. */
const called: Array<{ method: string; guard?: DisplayGuardSet; request?: Record<string, unknown> }> = [];
const reached = (method: string): typeof called => called.filter((one) => one.method === method);

/** The next clipboard call, held inside the surface until the test lets it go. */
let holding: { reached(): void; until: Promise<void> } | undefined;
function holdNextClipboard(): { readonly reached: Promise<void>; release(): void } {
  let reachedIt!: () => void;
  let release!: () => void;
  const at = new Promise<void>((done) => (reachedIt = done));
  const until = new Promise<void>((done) => (release = done));
  holding = { reached: reachedIt, until };
  return { reached: at, release };
}

const EDITOR: PlannedApplication = { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit", ancestors: ["200@t200", "1@t1"] };

function displaySurface(): AgentSurface {
  let display = "primary";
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
      called.push({ method: "clipboard", guard: options.guard, request });
      const held = holding;
      holding = undefined;
      if (held !== undefined) {
        held.reached();
        await held.until;
      }
      return { result: request.action === "read" ? { action: "read", text: "copied", length: 6, verified: true } : { action: "write", length: request.text!.length, verified: true } };
    },
    // A click is on the editor, and nowhere else: what a queued input call is decided on.
    resolveInput: async (request: { events: Array<{ type: string; at?: { x: number; y: number } }> }) => ({
      frame: "f_1",
      display,
      applications: [EDITOR],
      events: request.events.map((event, index) => ({ index, type: event.type, pointer: 0, needs: [], ...(event.at === undefined ? {} : { at: event.at }) })),
    }),
    input: async (request: { events: Array<{ type: string }> }, options: { guard?: DisplayGuardSet }) => {
      called.push({ method: "input", ...(options.guard === undefined ? {} : { guard: options.guard }), request: { events: request.events } });
      return { outcomes: request.events.map((one, index) => ({ index, type: one.type, status: "succeeded" as const, application: "gedit" })), verified: false as const };
    },
    resolveWindow: async (request: { window?: string }) => ({ display, window: request.window ?? "0x1", application: EDITOR }),
    manageWindow: async (request: { action: string; window?: string }, options: { guard: DisplayGuardSet }) => {
      called.push({ method: "manageWindow", guard: options.guard, request });
      return { result: { action: request.action, window: request.window ?? "0x1", application: "gedit", state: "normal", verified: true } };
    },
  } as unknown as AgentSurface;
}

function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return { pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra };
}
/** The person's terminal (30), and an agent's server (100) under a host of its own (90). */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 90, { session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;
let stateBefore: string | undefined;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-queued-display-"));
  // Nothing here may fall back to the person's own state.
  stateBefore = process.env["YAM_BROKER_STATE_DIR"];
  process.env["YAM_BROKER_STATE_DIR"] = state;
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
});
afterAll(async () => {
  await broker.close();
  if (stateBefore === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = stateBefore;
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
type Address = { url: string; token: string; instance: string; hello: Record<string, unknown> };
// A new agent each test, so no test waits behind another's.
const agent = (): Address => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent", transport: "stdio", client: { name: "an agent" }, pid: 100 } });
let person: Address | undefined;
const me = (): Address => (person ??= { url: broker.url, token, instance: "person", hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });

type Answer = {
  status: string;
  sessionId?: string;
  result?: { events?: Array<{ kind: string; operationName?: string }> };
  error?: { code: string; message: string; retryable?: boolean; next?: { kind: string; sentence?: string }; details?: { kind?: string; permissions?: string[] } };
};
const call = async (who: Address, operation: string, args: Record<string, unknown>): Promise<Answer> => (await callBroker(who as never, operation as never, args)) as Answer;
const grant = async (body: Record<string, unknown>): Promise<string> => {
  const answer = await accessBroker(me() as never, "POST", "/access/grants", { until: "1h", agent: "*", ...body });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return (answer.body as { grant: { id: string } }).grant.id;
};
const revoke = async (id: string): Promise<void> => {
  expect((await accessBroker(me() as never, "DELETE", `/access/grants/${id}`)).status).toBe(200);
};
const switchTo = async (capability: string, to: string): Promise<void> => {
  const answer = await accessBroker(me() as never, "POST", "/access/controls/switches", { capability, state: to });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
const revokeAll = async (): Promise<void> => {
  const listed = (await accessBroker(me() as never, "GET", "/access/grants")).body as { grants: Array<{ id: string; origin: string }> };
  for (const one of listed.grants.filter((g) => g.origin === "policy")) await revoke(one.id);
};

/**
 * A person view live for the test, a display session for an agent with
 * `screen.view` on the editor and `clipboard.write` for its first call, and
 * what reached the surface emptied.
 */
async function opened(): Promise<{ who: Address; session: string; done: () => Promise<void> }> {
  await revokeAll();
  holding = undefined;
  const stop = new AbortController();
  const response = await openAccessEvents(me() as never, stop.signal, "watch");
  holdView(response);
  await grant({ permission: "screen.view", scope: ["gedit"] });
  const who = agent();
  const answer = await call(who, "connect", { display: ":99" });
  expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
  called.length = 0;
  return {
    who,
    session: answer.sessionId!,
    done: async () => {
      stop.abort();
      await call(who, "close", { session: answer.sessionId });
      await revokeAll();
      for (const capability of ["clipboard", "windows"]) await switchTo(capability, "ask");
    },
  };
}

/**
 * The agent's first call on `session`, a clipboard write (holder "h"), held
 * inside the surface; then `second`, the same holder's, sent and known to be
 * waiting its turn behind it.
 */
async function queuedBehind(who: Address, session: string, second: () => Promise<Answer>): Promise<{ first: Promise<Answer>; second: Promise<Answer>; release(): void }> {
  const hold = holdNextClipboard();
  const first = call(who, "clipboard", { session, holder: "h", action: "write", text: "first" });
  await hold.reached;
  // The dispatcher looks up the target to wait its turn, synchronously, before it waits: the second call is in the queue once it has.
  let queued!: () => void;
  const inQueue = new Promise<void>((done) => (queued = done));
  const target = broker.sessions.targetKeyOf.bind(broker.sessions);
  const spy = vi.spyOn(broker.sessions, "targetKeyOf").mockImplementation((id: string) => {
    queued();
    return target(id);
  });
  const answer = second();
  // A second call answered before it queued (refused as it arrived, say) is no case of a queued one.
  const early = await Promise.race([inQueue.then(() => undefined), answer]);
  spy.mockRestore();
  if (early !== undefined) throw new Error(`The second call was answered before it queued: ${JSON.stringify(early)}`);
  return { first, second: answer, release: hold.release };
}

/**
 * The queued call's turn has come and gone, for a case whose agent was
 * answered before it did (a stop answers at once): it reached the surface, or
 * the broker recorded it refused.
 */
async function turnTaken(session: string, operation: "clipboard" | "window", method: string, before: number): Promise<void> {
  await vi.waitFor(
    async () => {
      const listed = await call(me(), "events", { session });
      const refused = listed.result?.events?.some((one) => one.kind === "operation.refused" && one.operationName === operation) === true;
      expect(refused || reached(method).length > before, JSON.stringify(listed.result?.events?.map((one) => `${one.kind} ${one.operationName ?? ""}`))).toBe(true);
    },
    { timeout: 10_000, interval: 20 },
  );
}

// ---- The cases -------------------------------------------------------------------------------

describe("a clipboard write queued behind its holder's own call (W5-630)", () => {
  it("writes nothing when the person revokes its clipboard.write grant during the queue", async () => {
    const { who, session, done } = await opened();
    try {
      const write = await grant({ permission: "clipboard.write", scope: ["*"] });
      const { first, second, release } = await queuedBehind(who, session, async () => await call(who, "clipboard", { session, holder: "h", action: "write", text: "second" }));
      await revoke(write);
      release();
      const [one, two] = await Promise.all([first, second]);
      expect(one.status, JSON.stringify(one)).toBe("succeeded");
      expect(two.status, JSON.stringify(two)).toBe("refused");
      expect(two.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(two.error?.details?.kind).toBe("access-changed");
      expect(two.error?.details?.permissions).toEqual(["clipboard.write"]);
      // Calling again asks the person, so it is worth calling again (§7).
      expect(two.error?.next?.kind).toBe("tell-person");
      expect(two.error?.retryable).toBe(true);
      expect(reached("clipboard").map((one) => one.request?.["text"])).toEqual(["first"]);
    } finally {
      await done();
    }
  });

  it("writes nothing when the person stops agents during the queue", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.write", scope: ["*"] });
      const { first, second, release } = await queuedBehind(who, session, async () => await call(who, "clipboard", { session, holder: "h", action: "write", text: "second" }));
      expect((await accessBroker(me() as never, "POST", "/access/stop", {})).status).toBe(200);
      try {
        // The agent hears of the stop at once (its call's signal); what matters is what reaches the surface at the queued call's turn.
        release();
        const [, two] = await Promise.all([first, second]);
        expect(two.status, JSON.stringify(two)).toBe("refused");
        expect(two.error?.code).toBe("ACCESS_STOPPED");
        await turnTaken(session, "clipboard", "clipboard", 1);
        expect(reached("clipboard").map((one) => one.request?.["text"])).toEqual(["first"]);
      } finally {
        await accessBroker(me() as never, "POST", "/access/resume", { at: readStop(state).at });
      }
    } finally {
      await done();
    }
  });

  it("still writes a queued write whose access nothing changed, with the guard set made at its turn", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.write", scope: ["*"] });
      const { first, second, release } = await queuedBehind(who, session, async () => await call(who, "clipboard", { session, holder: "h", action: "write", text: "second" }));
      release();
      const [one, two] = await Promise.all([first, second]);
      expect(one.status, JSON.stringify(one)).toBe("succeeded");
      expect(two.status, JSON.stringify(two)).toBe("succeeded");
      expect(reached("clipboard").map((one) => one.request?.["text"])).toEqual(["first", "second"]);
      expect(reached("clipboard")[1]!.guard?.clipboardWrite).toBe(true);
    } finally {
      await done();
    }
  });
});

describe("a window change queued behind its holder's own call (W5-630)", () => {
  it("changes nothing when the person revokes its window.manage grant during the queue", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.write", scope: ["*"] });
      const windows = await grant({ permission: "window.manage", scope: ["gedit"] });
      const { first, second, release } = await queuedBehind(who, session, async () => await call(who, "window", { session, holder: "h", action: "minimize", window: "0x1" }));
      await revoke(windows);
      release();
      const [one, two] = await Promise.all([first, second]);
      expect(one.status, JSON.stringify(one)).toBe("succeeded");
      expect(two.status, JSON.stringify(two)).toBe("refused");
      expect(two.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(two.error?.details?.kind).toBe("access-changed");
      expect(two.error?.details?.permissions).toEqual(["window.manage"]);
      expect(two.error?.next?.kind).toBe("tell-person");
      expect(two.error?.retryable).toBe(true);
      expect(reached("manageWindow")).toEqual([]);
    } finally {
      await done();
    }
  });

  it("changes nothing when the person turns Windows Off during the queue", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.write", scope: ["*"] });
      await grant({ permission: "window.manage", scope: ["gedit"] });
      const { first, second, release } = await queuedBehind(who, session, async () => await call(who, "window", { session, holder: "h", action: "close", window: "0x1" }));
      await switchTo("windows", "off");
      release();
      const [, two] = await Promise.all([first, second]);
      expect(two.status, JSON.stringify(two)).toBe("refused");
      expect(two.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      // A switch Off no answer changes: not one to call again for.
      expect(two.error?.next?.kind).toBe("do-not-retry");
      expect(two.error?.retryable).toBe(false);
      expect(reached("manageWindow")).toEqual([]);
    } finally {
      await done();
    }
  });

  it("changes nothing when the person stops agents during the queue", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.write", scope: ["*"] });
      await grant({ permission: "window.manage", scope: ["gedit"] });
      const { first, second, release } = await queuedBehind(who, session, async () => await call(who, "window", { session, holder: "h", action: "close", window: "0x1" }));
      expect((await accessBroker(me() as never, "POST", "/access/stop", {})).status).toBe(200);
      try {
        release();
        const [, two] = await Promise.all([first, second]);
        expect(two.status, JSON.stringify(two)).toBe("refused");
        expect(two.error?.code).toBe("ACCESS_STOPPED");
        await turnTaken(session, "window", "manageWindow", 0);
        expect(reached("manageWindow")).toEqual([]);
      } finally {
        await accessBroker(me() as never, "POST", "/access/resume", { at: readStop(state).at });
      }
    } finally {
      await done();
    }
  });

  it("still changes a queued window whose access nothing changed, with the guard set made at its turn", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.write", scope: ["*"] });
      await grant({ permission: "window.manage", scope: ["gedit"] });
      const { first, second, release } = await queuedBehind(who, session, async () => await call(who, "window", { session, holder: "h", action: "minimize", window: "0x1" }));
      release();
      const [, two] = await Promise.all([first, second]);
      expect(two.status, JSON.stringify(two)).toBe("succeeded");
      expect(reached("manageWindow")).toHaveLength(1);
      expect(reached("manageWindow")[0]!.guard?.windows?.names).toContain("gedit");
    } finally {
      await done();
    }
  });
});

/*
 * The other calls that wait in the queue are decided again too: an `act` and
 * a `request` (W5-611, queued-decided-again.test.ts) and `input` (W5-610,
 * display-decided.test.ts, a grant revoked). Input's stop is shown here, on
 * the same fixture: its decision again asks the stop as each check does.
 */
describe("an input call queued behind its holder's own call (W5-610, with W5-630's fixture)", () => {
  it("sends nothing when the person stops agents during the queue", async () => {
    const { who, session, done } = await opened();
    try {
      await grant({ permission: "clipboard.write", scope: ["*"] });
      await grant({ permission: "input.pointer", scope: ["gedit"] });
      const { first, second, release } = await queuedBehind(who, session, async () => await call(who, "input", { session, holder: "h", events: [{ type: "click", at: { x: 100, y: 100 } }] }));
      expect((await accessBroker(me() as never, "POST", "/access/stop", {})).status).toBe(200);
      try {
        release();
        const [, two] = await Promise.all([first, second]);
        expect(two.status, JSON.stringify(two)).toBe("refused");
        expect(two.error?.code).toBe("ACCESS_STOPPED");
        // Input's answer waits for its turn, so it says what its turn found.
        expect(two.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
        expect(two.error?.retryable).toBe(false);
        expect(reached("input")).toEqual([]);
      } finally {
        await accessBroker(me() as never, "POST", "/access/resume", { at: readStop(state).at });
      }
    } finally {
      await done();
    }
  });
});
