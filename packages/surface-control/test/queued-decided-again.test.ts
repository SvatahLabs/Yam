/**
 * An `act` or a `request` queued behind its holder's own call (W5-611;
 * design §12.4, CA-K06).
 *
 * A holder's calls on one target run one at a time: a call that arrives while
 * its own earlier call runs waits its turn in the dispatcher, up to that
 * call's time. The decision point decided it as it arrived. W5-610 decided a
 * queued `input` call again at its turn; an `act` or a `request` was still
 * sent on the decision made when it arrived, so a grant the person revoked
 * meanwhile, or the agent they set to Deny, did not reach it.
 *
 * The timing is the test's own, not a clock's: the first call is held inside
 * the fake page's `act` until the test lets it go, and the second is known to
 * be in the queue when the dispatcher looks up its target to wait its turn —
 * synchronously, before it waits.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import type { AgentSurface } from "@svatah/yam-surface";
import { CAPABILITIES, type Capability } from "@svatah/yam-contract";
import { accessBroker, callBroker, createAdapterFactory, generateToken, openAccessEvents, readPolicy, readStop, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";

/** What reached the page: each action with its URL, and each HTTP request. */
const sent: string[] = [];
/** The first act of a case, held inside the page until the test lets it go. */
let hold: { readonly reached: Promise<void>; release(): void } | undefined;
let holding: { reached(): void; until: Promise<void> } | undefined;

function holdNextAct(): { readonly reached: Promise<void>; release(): void } {
  let reached!: () => void;
  let release!: () => void;
  const at = new Promise<void>((done) => (reached = done));
  const until = new Promise<void>((done) => (release = done));
  holding = { reached, until };
  return { reached: at, release };
}

function pageSurface(): AgentSurface {
  return {
    kind: "web",
    capabilities: () => ({}),
    open: async () => undefined,
    act: async (action: string, _ref: unknown, args: { url?: string } | undefined) => {
      const held = holding;
      holding = undefined;
      if (held !== undefined) {
        held.reached();
        await held.until;
      }
      sent.push(`${action} ${args?.url ?? ""}`.trim());
      return { ok: true };
    },
    request: async (req: { url?: string }) => {
      sent.push(`request ${req.url ?? ""}`);
      return { status: 200, headers: {}, body: "" };
    },
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    read: async () => "https://example.com/",
    screenshot: async () => undefined,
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
  state = mkdtempSync(join(tmpdir(), "yam-queued-decided-again-"));
  // Nothing here may fall back to the person's own state.
  stateBefore = process.env["YAM_BROKER_STATE_DIR"];
  process.env["YAM_BROKER_STATE_DIR"] = state;
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    askWaitMs: 1_000,
    registeredAdapters: ["playwright"],
    factory: createAdapterFactory(async () => pageSurface(), () => ["playwright"]),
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
const agent = (): Address => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent", transport: "stdio", client: { name: "an agent" }, pid: 100 } });
let person: Address | undefined;
const me = (): Address => (person ??= { url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });

type Answer = {
  status: string;
  sessionId?: string;
  error?: { code: string; message: string; retryable?: boolean; next?: { kind: string; sentence?: string }; details?: { kind?: string; permissions?: string[] } };
};
const call = async (who: Address, operation: string, args: Record<string, unknown>): Promise<Answer> => (await callBroker(who as never, operation as never, args)) as Answer;
const grant = async (body: Record<string, unknown>): Promise<string> => {
  const answer = await accessBroker(me() as never, "POST", "/access/grants", { until: "1h", ...body });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return (answer.body as { grant: { id: string } }).grant.id;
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
  sent.length = 0;
  hold = undefined;
  holding = undefined;
};
/** A person view, live while the test needs one: attended grants count only then (D6). */
const watching = async (): Promise<() => void> => {
  const stop = new AbortController();
  const response = await openAccessEvents(me() as never, stop.signal, "watch");
  expect(response.status).toBe(200);
  holdView(response);
  return () => stop.abort();
};

/**
 * The agent's first call on `session`, holder "h", held inside the page; then
 * `second`, the same holder's, sent and known to be waiting its turn behind it.
 */
async function queuedBehind(who: Address, session: string, second: () => Promise<Answer>): Promise<{ first: Promise<Answer>; second: Promise<Answer>; release(): void }> {
  // What connecting sent (its first navigation) is not this case's.
  sent.length = 0;
  hold = holdNextAct();
  const first = call(who, "act", { session, holder: "h", action: "navigate", args: { url: "https://example.com/first" } });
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
  await inQueue;
  spy.mockRestore();
  const release = hold.release;
  return { first, second: answer, release };
}

describe("an act or a request queued behind its holder's own call (W5-611)", () => {
  it("sends nothing of an act queued behind its holder's own when the person revokes its grant during the queue", async () => {
    await clean();
    const done = await watching();
    try {
      await grant({ permission: "web.open", scope: ["https://example.com/*"], agent: "*" });
      // Script in a page asks by default (D2): the grant is what allows it.
      const script = await grant({ permission: "web.script", scope: ["*"], agent: "*" });
      const who = agent();
      const page = await call(who, "connect", { url: "https://example.com/" });
      expect(page.status, JSON.stringify(page)).toBe("succeeded");
      const { first, second, release } = await queuedBehind(who, page.sessionId!, async () => await call(who, "act", { session: page.sessionId, holder: "h", action: "evaluate", args: { script: "1" } }));
      expect((await accessBroker(me() as never, "DELETE", `/access/grants/${script}`)).status).toBe(200);
      release();
      const [one, two] = await Promise.all([first, second]);
      expect(one.status, JSON.stringify(one)).toBe("succeeded");
      expect(two.status, JSON.stringify(two)).toBe("refused");
      expect(two.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(two.error?.details?.kind).toBe("access-changed");
      expect(two.error?.details?.permissions).toEqual(["web.script"]);
      // Calling again asks the person, so it is worth calling again (§7).
      expect(two.error?.next?.kind).toBe("tell-person");
      expect(two.error?.retryable).toBe(true);
      expect(sent).toEqual(["navigate https://example.com/first"]);
    } finally {
      done();
      await clean();
    }
  });

  it("still sends a queued act whose access nothing changed", async () => {
    await clean();
    const done = await watching();
    try {
      await grant({ permission: "web.open", scope: ["https://example.com/*"], agent: "*" });
      const who = agent();
      const page = await call(who, "connect", { url: "https://example.com/" });
      expect(page.status, JSON.stringify(page)).toBe("succeeded");
      const { first, second, release } = await queuedBehind(who, page.sessionId!, async () => await call(who, "act", { session: page.sessionId, holder: "h", action: "navigate", args: { url: "https://example.com/next" } }));
      release();
      const [one, two] = await Promise.all([first, second]);
      expect(one.status, JSON.stringify(one)).toBe("succeeded");
      expect(two.status, JSON.stringify(two)).toBe("succeeded");
      expect(sent).toEqual(["navigate https://example.com/first", "navigate https://example.com/next"]);
    } finally {
      done();
      await clean();
    }
  });

  it("sends nothing of a request queued behind its holder's own when the person sets the agent to Deny during the queue", async () => {
    await clean();
    const done = await watching();
    try {
      await grant({ permission: "web.attach", scope: ["http://127.0.0.1:9333"], agent: "*" });
      await grant({ permission: "web.open", scope: ["https://example.com/*"], agent: "*" });
      const who = agent();
      // A browser that was already running: what a person's Deny reaches in a session already open (D12).
      const page = await call(who, "connect", { attach: "http://127.0.0.1:9333" });
      expect(page.status, JSON.stringify(page)).toBe("succeeded");
      const { first, second, release } = await queuedBehind(who, page.sessionId!, async () => await call(who, "request", { session: page.sessionId, holder: "h", request: { name: "request", method: "GET", url: "https://example.com/items" } }));
      const denied = await accessBroker(me() as never, "POST", "/access/controls/known", { effect: "deny", name: "an agent" });
      expect(denied.status, JSON.stringify(denied.body)).toBe(200);
      release();
      const [, two] = await Promise.all([first, second]);
      expect(two.status, JSON.stringify(two)).toBe("refused");
      expect(two.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(two.error?.details?.kind).toBe("access-changed");
      // A Deny no answer changes: not one to call again for.
      expect(two.error?.next?.kind).toBe("do-not-retry");
      expect(two.error?.retryable).toBe(false);
      expect(sent.filter((one) => one.startsWith("request"))).toEqual([]);
    } finally {
      done();
      await clean();
    }
  });

  it("sends nothing of an act queued behind its holder's own when the person turns Apps Off during the queue", async () => {
    await clean();
    const done = await watching();
    try {
      await grant({ permission: "web.attach", scope: ["http://127.0.0.1:9333"], agent: "*" });
      await grant({ permission: "web.open", scope: ["https://example.com/*"], agent: "*" });
      const who = agent();
      const page = await call(who, "connect", { attach: "http://127.0.0.1:9333" });
      expect(page.status, JSON.stringify(page)).toBe("succeeded");
      const { first, second, release } = await queuedBehind(who, page.sessionId!, async () => await call(who, "act", { session: page.sessionId, holder: "h", action: "navigate", args: { url: "https://example.com/next" } }));
      await turn("apps", "off");
      release();
      const [, two] = await Promise.all([first, second]);
      expect(two.status, JSON.stringify(two)).toBe("refused");
      expect(two.error?.message).toBe("Your access changed while this waited. Nothing was sent.");
      expect(two.error?.next?.kind).toBe("do-not-retry");
      expect(two.error?.retryable).toBe(false);
      expect(sent).toEqual(["navigate https://example.com/first"]);
    } finally {
      done();
      await clean();
    }
  });
  it("sends nothing of an act queued behind its holder's own when the person stops agents during the queue", async () => {
    await clean();
    const done = await watching();
    try {
      await grant({ permission: "web.script", scope: ["*"], agent: "*" });
      const who = agent();
      const page = await call(who, "connect", { url: "https://example.com/" });
      expect(page.status, JSON.stringify(page)).toBe("succeeded");
      const { first, second, release } = await queuedBehind(who, page.sessionId!, async () => await call(who, "act", { session: page.sessionId, holder: "h", action: "evaluate", args: { script: "1" } }));
      expect((await accessBroker(me() as never, "POST", "/access/stop", {})).status).toBe(200);
      try {
        // The agent hears of the stop at once (its call's signal); what matters here is what reaches the page at the queued call's turn.
        release();
        const [, two] = await Promise.all([first, second]);
        expect(two.status, JSON.stringify(two)).toBe("refused");
        expect(two.error?.code).toBe("ACCESS_STOPPED");
        // Both answers came with the stop; the queued call's turn comes once the first ends, and its outcome is on the session's record.
        await vi.waitFor(async () => {
          const listed = (await call(me(), "events", { session: page.sessionId })) as Answer & { result?: { events?: Array<{ kind: string; operationName?: string }> } };
          expect(listed.result?.events?.some((one) => one.operationName === "evaluate" && (one.kind === "operation.refused" || one.kind === "operation.succeeded"))).toBe(true);
        });
        expect(sent.filter((one) => one.startsWith("evaluate"))).toEqual([]);
      } finally {
        await accessBroker(me() as never, "POST", "/access/resume", { at: readStop(state).at });
      }
    } finally {
      done();
      await clean();
    }
  });
});
