/**
 * A batch the stop keys cut short is answered with what was typed, not as
 * unknown (YB-34; the owner's UAT 2 re-run, rows 4 and 5).
 *
 * The agent was typing 451 characters when the person pressed the stop keys.
 * The helper read the stop between two characters, 51 in, and said so; the
 * surface then waited for its screenshot, and the broker, which waits 250 ms
 * for a stopped call's own answer, said "Agents were stopped while this was
 * running; whether it took effect is unknown." — to the agent and to the
 * audit. And `access.stopped` recorded `stoppedAgents: 0`.
 *
 * Now the agent is told who stopped it, where the stop file says, and how
 * much of the text went: "Agents were stopped by a person, with the stop keys
 * (Control-Option-Shift-Escape). 51 of 451 characters were typed; nothing
 * more was sent." The broker waits long enough for that answer, and the stop's
 * record counts the agents it cut short mid-call.
 *
 * Shown failing on the old dispatcher and server: the first three cases are
 * answered "Agents were stopped by a person. Nothing more was sent." (and
 * CANCELLED for the third); the broker's case answers OUTCOME_UNKNOWN and
 * records `stoppedAgents: 0`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InputEvent } from "@svatah/yam-schema";
import type { AgentSurface, DisplayGuardSet } from "@svatah/yam-surface";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  createCoordinationStore,
  createEventStore,
  createSessionStore,
  dispatchConnect,
  dispatchInput,
  generateToken,
  readStop,
  startBroker,
  writeStop,
  type DispatchContext,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";
import { CallEnded } from "../src/dispatcher.js";

const GUARD = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } as unknown as DisplayGuardSet;
const LONG = "x".repeat(451);
const BATCH: InputEvent[] = [{ type: "key", keys: "super+n" }, { type: "type", text: LONG }, { type: "key", keys: "Return" }];

type Stopped = { code: "ACCESS_STOPPED" | "CANCELLED"; typed?: number };

/** A display whose helper the stop reached at the `type`, as the display surface answers it: the key before it ran. */
function displaySurface(stopped: Stopped): AgentSurface {
  const reason = stopped.code === "ACCESS_STOPPED" ? "Agents were stopped by a person. Nothing more was sent." : "Cancelled. Nothing more was sent.";
  return {
    kind: "display",
    capabilities: () => ({}),
    open: async () => undefined,
    openDisplay: async () => undefined,
    displayName: () => ":99",
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    screenshot: async () => undefined,
    input: async (request: { events: InputEvent[] }) => ({
      outcomes: request.events.map((one, index) =>
        index === 0
          ? { index, type: one.type, status: "succeeded" as const, application: "TextEdit" }
          : index === 1
            ? { index, type: one.type, status: stopped.code === "ACCESS_STOPPED" ? ("refused" as const) : ("failed" as const), code: stopped.code, reason, ...(stopped.typed === undefined ? {} : { typed: stopped.typed }) }
            : { index, type: one.type, status: "not-run" as const },
      ),
      verified: false as const,
    }),
  } as unknown as AgentSurface;
}

type Answer = {
  status: string;
  error?: { code?: string; message?: string; retryable?: boolean; next?: { kind?: string } };
  result?: { outcomes: Array<{ index: number; status: string; code?: string; reason?: string; typed?: number }> };
};

/** The batch, stopped by `by` (nobody named when undefined), its call's signal aborted by the stop as `applyStop` does. */
async function run(stopped: Stopped, by: string | undefined): Promise<Answer> {
  const state = mkdtempSync(join(tmpdir(), "yam-yb34-"));
  try {
    const controller = new AbortController();
    const ctx: DispatchContext = { sessions: createSessionStore(), coordination: createCoordinationStore(), events: createEventStore(), display: { stateDir: state } };
    const surface = displaySurface(stopped);
    const connected = (await dispatchConnect(ctx, { display: ":99", displayOpen: { id: ":99" }, adapterFactory: createAdapterFactory(async () => surface, () => ["display"]) } as never)) as {
      status: string;
      result: { sessionId: string };
    };
    expect(connected.status, JSON.stringify(connected)).toBe("succeeded");
    writeStop(state, { by: by ?? "someone" });
    controller.abort(new CallEnded("stop"));
    return (await dispatchInput({ ...ctx, signal: controller.signal }, { session: connected.result.sessionId, events: BATCH, guard: GUARD })) as Answer;
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

describe("a batch the stop keys cut short says what was typed (YB-34)", () => {
  it("tells the agent who stopped it and how many of the text's characters were typed", async () => {
    const answer = await run({ code: "ACCESS_STOPPED", typed: 51 }, "The stop keys (Control-Option-Shift-Escape)");
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.code).toBe("ACCESS_STOPPED");
    expect(answer.error?.retryable).toBe(false);
    expect(answer.error?.next?.kind).toBe("do-not-retry");
    expect(answer.error?.message).toBe("Agents were stopped by a person, with the stop keys (Control-Option-Shift-Escape). 51 of 451 characters were typed; nothing more was sent.");
    expect(answer.result?.outcomes.map((one) => one.status)).toEqual(["succeeded", "refused", "not-run"]);
    expect(answer.result?.outcomes[1]).toMatchObject({ code: "ACCESS_STOPPED", typed: 51 });
  });

  it("says where the stop came from, and that none of the text went when the stop came first", async () => {
    const answer = await run({ code: "ACCESS_STOPPED", typed: 0 }, "You (Yam's tray)");
    expect(answer.error?.message).toBe("Agents were stopped by a person, from Yam's tray. None of the 451 characters were typed; nothing was sent.");
  });

  it("answers a cancel the stop made — the broker's cancel, read before the stop file — as the stop", async () => {
    const answer = await run({ code: "CANCELLED", typed: 51 }, undefined);
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.code).toBe("ACCESS_STOPPED");
    expect(answer.error?.next?.kind).toBe("do-not-retry");
    expect(answer.error?.message).toBe("Agents were stopped by a person. 51 of 451 characters were typed; nothing more was sent.");
    expect(answer.result?.outcomes[1]).toMatchObject({ status: "refused", code: "ACCESS_STOPPED", typed: 51 });
  });
});

/*
 * The broker's side: a stopped call's own answer that comes 350 ms after the
 * stop — a helper finishing its character, a surface giving up its
 * screenshot — is the answer, not "unknown"; and the stop's record counts
 * the agent it cut short.
 */
function proc(pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts {
  return { pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra };
}
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 90, { session: 90, terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let state: string;
let token: string;
let broker: RunningBroker;
let n = 0;
/** Released by the test: the stopped call's own answer, late. */
let answerLate: (() => void) | undefined;
const agent = () => ({ url: broker.url, token, instance: `agent-${(n += 1)}`, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "an agent" }, pid: 100 } });
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const webSurface = (): AgentSurface =>
  ({
    kind: "web",
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    snapshot: async () => {
      await new Promise<void>((done) => (answerLate = done));
      return { ref: "s1", nodes: [], text: "late", tokensEstimate: 1, hash: "h1" };
    },
  }) as unknown as AgentSurface;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-yb34-broker-"));
  token = generateToken();
  broker = await startBroker({ token, stateDir: state, processTable: table, registeredAdapters: ["playwright"], factory: createAdapterFactory(async () => webSurface(), () => ["playwright"]) });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("the broker waits for a stopped call's own answer (YB-34)", () => {
  it("answers with the call's own answer 350 ms after the stop, not unknown, and counts the agent the stop cut short", async () => {
    const me = agent();
    const opened = (await callBroker(me, "connect", { adapter: "playwright" })) as { status: string; sessionId?: string };
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    const running = callBroker(me, "snapshot", { session: opened.sessionId }) as Promise<Answer>;
    for (let tries = 0; tries < 100 && answerLate === undefined; tries += 1) await new Promise((done) => setTimeout(done, 10));
    expect(answerLate, "the call reached the surface").toBeDefined();
    const stopped = await accessBroker(person(), "POST", "/access/stop", { by: "The stop keys (Control-Option-Shift-Escape)" });
    expect(stopped.status, JSON.stringify(stopped.body)).toBe(200);
    setTimeout(() => answerLate?.(), 350);
    const answer = await running;
    expect(answer.error?.code, JSON.stringify(answer)).not.toBe("OUTCOME_UNKNOWN");
    const seen = (await accessBroker(person(), "GET", "/access")).body as { recent: Array<{ detail?: { event?: string; stoppedAgents?: number } }> };
    const record = seen.recent.find((one) => one.detail?.event === "access.stopped");
    expect(record?.detail?.stoppedAgents, JSON.stringify(record)).toBe(1);
    await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at });
  });
});
