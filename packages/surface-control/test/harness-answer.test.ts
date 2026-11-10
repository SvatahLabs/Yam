/**
 * Yam as an extension of the harness (the owner's requirement of 2026-11-09;
 * common.md D1–D6, interface I1–I4).
 *
 * An MCP server whose client can show a form introduces itself with
 * `harness: { form: true }`. Its streamed calls that need an answer are held
 * for the person in that harness — not refused for want of a Yam window — and
 * the held line carries the request as the agent may read it, for the server
 * to put to the person. Its own code answers on `POST
 * /access/requests/:id/answer`: once, for this session, or no with a reason.
 * Only the connection whose call is held may answer, while it is held, and
 * once; whoever answers first, the harness or Yam, wins. The audit says the
 * answer came from the harness. And a harness that can ask counts as a person
 * present: an attended grant holds for its streamed calls.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  accessBroker,
  brokerHealth,
  callBroker,
  createAdapterFactory,
  decideBroker,
  generateToken,
  openAccessEvents,
  startBroker,
  type AskerView,
  type BrokerAddress,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";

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
const off = { terminal: 0, stdinTerminal: false, stdoutTerminal: false };
/** The person's terminal (30); an agent's host (90) with its MCP server (100), and a shell (110) and a nested server (120) under that server. */
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, ...off }),
  proc(100, 90, { session: 90, ...off }),
  proc(110, 100, { executable: "/bin/bash", session: 90, ...off }),
  proc(120, 110, { session: 90, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };
/** The same machine, where the broker cannot read which process holds a socket. */
const unverifying: ProcessTable = { verifies: false, read: async (pid) => byPid.get(pid), ownsConnection: async () => false };

const ASK_MS = 1_500;
const HARNESS_MS = 2_500;
/*
 * A broker of its own for each case: a minute's requests, and denials, are
 * counted per agent configuration and across every agent (§7.4), and the
 * cases here make more of both than a minute allows.
 */
let broker: RunningBroker;
let token: string;
let dirs: string[] = [];
let started: RunningBroker[] = [];

const startOne = async (processTable: ProcessTable): Promise<RunningBroker> => {
  const state = mkdtempSync(join(tmpdir(), "yam-harness-answer-"));
  dirs.push(state);
  const one = await startBroker({
    token,
    stateDir: state,
    processTable,
    askWaitMs: ASK_MS,
    harnessWaitMs: HARNESS_MS,
    registeredAdapters: ["display"],
    factory: createAdapterFactory(async () => displaySurface(), () => ["display"]),
  });
  started.push(one);
  return one;
};

beforeEach(async () => {
  token = generateToken();
  broker = await startOne(table);
});
afterEach(async () => {
  for (const one of started) await one.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  started = [];
  dirs = [];
});

let n = 0;
const person = (): BrokerAddress => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } });
/** An MCP server whose client can show a form (I1). */
const harnessAgent = (on: RunningBroker = broker, pid = 100): BrokerAddress => ({
  url: on.url,
  token,
  instance: `harness-${(n += 1)}`,
  hello: { kind: "agent", transport: "stdio", client: { name: "claude-code" }, pid, harness: { form: true } },
});
const plainAgent = (): BrokerAddress => ({ url: broker.url, token, instance: `plain-${(n += 1)}`, hello: { kind: "agent", transport: "stdio", client: { name: "claude-code" }, pid: 100 } });
/** A shell under the agent's MCP server: attributed to that agent. */
const shell = (): BrokerAddress => ({ url: broker.url, token, instance: `shell-${(n += 1)}`, hello: { kind: "unattributed", transport: "cli", pid: 110 } });

type Envelope = {
  status?: string;
  result?: { sessionId?: string };
  error?: { code?: string; message?: string; next?: { kind?: string; sentence?: string }; details?: { accessRequest?: { id?: string } } };
};

let displays = 0;
const nextDisplay = (): string => `:${String(40 + (displays += 1))}`;

/** One connect to a display, held or not; `onHeld` sees each request it is held on, with what it asks. */
async function connectDisplay(address: BrokerAddress, onHeld?: (request: string, ask?: AskerView) => void, display = nextDisplay()): Promise<{ answer: Envelope; held: Array<{ request: string; ask?: AskerView }>; ms: number }> {
  const held: Array<{ request: string; ask?: AskerView }> = [];
  const began = Date.now();
  const answer = (await callBroker(address, "connect", { display }, undefined, onHeld === undefined
    ? {}
    : {
        onHeld: (request, ask) => {
          held.push({ request, ...(ask === undefined ? {} : { ask }) });
          onHeld(request, ask);
        },
      })) as Envelope;
  const ms = Date.now() - began;
  // Every answer the case gave while it was held has been answered too.
  await Promise.all(answering.splice(0));
  if (answer.status === "succeeded" && answer.result?.sessionId !== undefined) await callBroker(address, "close", { session: answer.result.sessionId });
  return { answer, held, ms };
}

const answerAs = async (address: BrokerAddress, request: string, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> =>
  (await accessBroker(address, "POST", `/access/requests/${request}/answer`, body)) as { status: number; body: Record<string, unknown> };

/** Answer once it is held: on the next turn, so the hold has begun; `connectDisplay` waits for it to be answered. */
const answering: Array<Promise<unknown>> = [];
const later = (work: () => Promise<unknown>): void => {
  answering.push(new Promise((done, failed) => setTimeout(() => work().then(done, failed), 20)));
};

describe("a harness that can ask (D1; I1, I2, I4)", () => {
  it("is held for its person, not refused, when no Yam window is open; the held line carries what it asks", async () => {
    const agent = harnessAgent();
    const { answer, held, ms } = await connectDisplay(agent, () => undefined);
    expect(held).toHaveLength(1);
    const ask = held[0]!.ask!;
    expect(ask.asks.map((one) => one.permission)).toEqual(["screen.view"]);
    expect(ask.preview.length).toBeGreaterThan(0);
    expect(ask.risk).toMatch(/^(low|medium|high)$/);
    expect(Date.parse(ask.expiresAt)).toBeGreaterThan(Date.now());
    // Unanswered, it waited the harness's budget; with no Yam window open, the person is told how to answer still (HX-03).
    expect(ms).toBeGreaterThanOrEqual(HARNESS_MS - 100);
    expect(answer.status).toBe("refused");
    // Taken back, and said so (YB-08), with until when the request still waits.
    expect(answer.error?.message).toMatch(new RegExp(`^Nobody answered the prompt in claude-code within 3 seconds, so it was taken back\\. Nothing was done, and request ${held[0]!.request} still waits in Yam until \\d\\d:\\d\\d\\.$`));
    expect(answer.error?.next?.kind).toBe("tell-person");
    expect(answer.error?.details?.accessRequest?.id).toBe(held[0]!.request);
  });

  it("waits for the person in Yam when the hold ran out with Yam's window open, as before (HX-03)", async () => {
    const stop = new AbortController();
    await openAccessEvents(person(), stop.signal, "watch");
    try {
      const { answer, held } = await connectDisplay(harnessAgent(), () => undefined);
      expect(answer.error?.next).toMatchObject({ kind: "wait-for-person", request: held[0]!.request, checkWith: "access_status" });
    } finally {
      stop.abort();
    }
  });

  it("goes ahead once on `once`, and is held again for the same call after", async () => {
    const agent = harnessAgent();
    const display = nextDisplay();
    const answers: number[] = [];
    const first = await connectDisplay(agent, (request) => later(async () => answers.push((await answerAs(agent, request, { answer: "once" })).status)), display);
    expect(answers).toEqual([200]);
    expect(first.answer.status, JSON.stringify(first.answer)).toBe("succeeded");
    const second = await connectDisplay(agent, (request) => later(async () => answerAs(agent, request, { answer: "deny" })), display);
    expect(second.held, "the once answer was spent").toHaveLength(1);
    expect(second.answer.status).toBe("refused");
  });

  it("goes ahead for the session on `session`: the next call is not held", async () => {
    const agent = harnessAgent();
    const display = nextDisplay();
    const first = await connectDisplay(agent, (request) => later(async () => answerAs(agent, request, { answer: "session" })), display);
    expect(first.answer.status, JSON.stringify(first.answer)).toBe("succeeded");
    const second = await connectDisplay(agent, () => undefined, display);
    expect(second.held).toEqual([]);
    expect(second.answer.status, JSON.stringify(second.answer)).toBe("succeeded");
  });

  it("is refused on `deny`, with who refused and their reason, and nothing to retry (D4)", async () => {
    const agent = harnessAgent();
    const answered: Array<Record<string, unknown>> = [];
    const { answer } = await connectDisplay(agent, (request) => later(async () => answered.push((await answerAs(agent, request, { answer: "deny", reason: "not on my main screen" })).body)));
    expect(answered[0]).toMatchObject({ state: "denied" });
    expect(answer.status).toBe("refused");
    expect(answer.error?.message).toBe('The person said no in claude-code\'s prompt: "not on my main screen". Nothing was done.');
    expect(answer.error?.next).toEqual({ kind: "do-not-retry" });
  });

  it("is refused on `deny` without a reason as the person's no", async () => {
    const agent = harnessAgent();
    const { answer } = await connectDisplay(agent, (request) => later(async () => answerAs(agent, request, { answer: "deny" })));
    expect(answer.error?.message).toBe("The person said no in claude-code's prompt. Nothing was done.");
  });
});

describe("who may answer, and when (D5; I3)", () => {
  it("refuses another agent's token (403), an attributed shell (403), and anything but once, session or deny (400)", async () => {
    const agent = harnessAgent();
    const other = harnessAgent();
    const tries: Array<{ who: string; status: number }> = [];
    const { answer } = await connectDisplay(agent, (request) =>
      later(async () => {
        tries.push({ who: "another agent", status: (await answerAs(other, request, { answer: "once" })).status });
        tries.push({ who: "a shell under it", status: (await answerAs(shell(), request, { answer: "once" })).status });
        tries.push({ who: "the same agent, always", status: (await answerAs(agent, request, { answer: "always" })).status });
        tries.push({ who: "a reason past 200", status: (await answerAs(agent, request, { answer: "deny", reason: "x".repeat(201) })).status });
        tries.push({ who: "its own", status: (await answerAs(agent, request, { answer: "deny" })).status });
      }),
    );
    expect(tries).toEqual([
      { who: "another agent", status: 403 },
      { who: "a shell under it", status: 403 },
      { who: "the same agent, always", status: 400 },
      { who: "a reason past 200", status: 400 },
      { who: "its own", status: 200 },
    ]);
    expect(answer.status).toBe("refused");
  });

  it("refuses a person's terminal (403): a person answers in Yam", async () => {
    const agent = harnessAgent();
    const statuses: number[] = [];
    await connectDisplay(agent, (request) =>
      later(async () => {
        statuses.push((await answerAs(person(), request, { answer: "once" })).status);
        await answerAs(agent, request, { answer: "deny" });
      }),
    );
    expect(statuses).toEqual([403]);
  });

  it("answers 409 to a second answer, and to one after the hold", async () => {
    const agent = harnessAgent();
    const second: number[] = [];
    let id = "";
    const { answer } = await connectDisplay(agent, (request) => {
      id = request;
      later(async () => {
        second.push((await answerAs(agent, request, { answer: "deny" })).status);
        second.push((await answerAs(agent, request, { answer: "once" })).status);
      });
    });
    expect(second).toEqual([200, 409]);
    expect(answer.status).toBe("refused");

    // Held, unanswered, until the hold ended: too late.
    const unanswered = harnessAgent();
    const ended = await connectDisplay(unanswered, () => undefined);
    const late = await answerAs(unanswered, ended.held[0]!.request, { answer: "once" });
    expect(late.status).toBe(409);
    expect(id).toMatch(/^ar_/);
  });

  it("lets Yam answer first, and then answers the harness 409", async () => {
    const stop = new AbortController();
    const view = await openAccessEvents(person(), stop.signal, "watch");
    expect(view.status).toBe(200);
    try {
      const agent = harnessAgent();
      const statuses: Array<{ who: string; status: number }> = [];
      const { answer } = await connectDisplay(agent, (request) =>
        later(async () => {
          statuses.push({ who: "Yam", status: (await accessBroker(person(), "POST", `/access/requests/${request}/approve`, { until: "once" })).status });
          statuses.push({ who: "the harness", status: (await answerAs(agent, request, { answer: "deny" })).status });
        }),
      );
      expect(statuses).toEqual([
        { who: "Yam", status: 200 },
        { who: "the harness", status: 409 },
      ]);
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
    } finally {
      stop.abort();
    }
  });
});

describe("a prompt the person closed unanswered (HX-03)", () => {
  it("ends the hold at once, nothing done, and the request waits in Yam; with nobody at Yam the person is told how to answer", async () => {
    const agent = harnessAgent();
    const dismissed: Array<Record<string, unknown>> = [];
    const { answer, held, ms } = await connectDisplay(agent, (request) => later(async () => dismissed.push((await answerAs(agent, request, { answer: "dismiss" })).body)));
    expect(ms, "not held to the budget").toBeLessThan(HARNESS_MS - 1_000);
    const id = held[0]!.request;
    expect(dismissed).toEqual([{ request: id, state: "pending" }]);
    expect(answer.status).toBe("refused");
    expect(answer.error?.message).toMatch(new RegExp(`^The person closed the prompt in claude-code without answering\\. Nothing was done, and request ${id} still waits in Yam until \\d\\d:\\d\\d\\.$`));
    expect(answer.error?.next).toEqual({
      kind: "tell-person",
      sentence: "You closed the prompt without answering, so nothing was done. You can still answer it in Yam's window, or with yam access watch in your own terminal, and then I can try again.",
    });
    const pending = (await accessBroker(person(), "GET", "/access/requests")) as { body: { requests?: Array<{ id: string }> } };
    expect((pending.body.requests ?? []).map((one) => one.id)).toContain(id);
    // A person can still answer it; the harness, no longer holding it, cannot.
    expect((await answerAs(agent, id, { answer: "once" })).status).toBe(409);
  });

  it("waits for the person in Yam when its window is open", async () => {
    const stop = new AbortController();
    await openAccessEvents(person(), stop.signal, "watch");
    try {
      const agent = harnessAgent();
      const { answer, held, ms } = await connectDisplay(agent, (request) => later(async () => answerAs(agent, request, { answer: "dismiss" })));
      expect(ms).toBeLessThan(HARNESS_MS - 1_000);
      expect(answer.error?.next).toEqual({ kind: "wait-for-person", request: held[0]!.request, checkWith: "access_status" });
    } finally {
      stop.abort();
    }
  });

  it("is only the holder's, while it holds: another agent 403, a missing request 404, after the hold 409", async () => {
    const agent = harnessAgent();
    const other = harnessAgent();
    const tries: number[] = [];
    const { held } = await connectDisplay(agent, (request) =>
      later(async () => {
        tries.push((await answerAs(other, request, { answer: "dismiss" })).status);
        tries.push((await answerAs(agent, "ar_000000000000000000000000", { answer: "dismiss" })).status);
        tries.push((await answerAs(agent, request, { answer: "deny" })).status);
      }),
    );
    expect(tries).toEqual([403, 404, 200]);
    expect((await answerAs(agent, held[0]!.request, { answer: "dismiss" })).status).toBe(409);
  });
});

describe("an agent's own request, asked in its harness (HX-01)", () => {
  const asks = [{ permission: "program.start", scope: ["bash"] }];
  type Made = { status: number; body: { request?: { id: string; status: string }; message?: string; next?: Record<string, unknown> } };
  const request = async (address: BrokerAddress, onHeld?: (request: string, ask?: AskerView) => void): Promise<Made & { ms: number; held: Array<{ request: string; ask?: AskerView }> }> => {
    const held: Array<{ request: string; ask?: AskerView }> = [];
    const began = Date.now();
    const made = (await accessBroker(address, "POST", "/access/requests", { asks, reason: "run the build" }, onHeld === undefined ? {} : {
      onHeld: (one, ask) => {
        held.push({ request: one, ...(ask === undefined ? {} : { ask }) });
        onHeld(one, ask);
      },
    })) as Made;
    const ms = Date.now() - began;
    await Promise.all(answering.splice(0));
    return { ...made, ms, held };
  };

  it("is held, with the agent's reason on the held line, and allowed until the agent disconnects", async () => {
    const agent = harnessAgent();
    const made = await request(agent, (id) => later(async () => answerAs(agent, id, { answer: "session" })));
    expect(made.held).toHaveLength(1);
    expect(made.held[0]!.ask?.reason).toMatchObject({ text: "run the build", by: "agent" });
    expect(made.status).toBe(200);
    expect(made.body.request?.status).toBe("approved");
    expect(made.body.message).toBe("The person allowed it in claude-code's prompt, until this agent disconnects. You may now start bash.");
  });

  it("says the person's no in their words, not to be retried", async () => {
    const agent = harnessAgent();
    const made = await request(agent, (id) => later(async () => answerAs(agent, id, { answer: "deny", reason: "not now" })));
    expect(made.body.request?.status).toBe("denied");
    expect(made.body.message).toBe('The person said no in claude-code\'s prompt: "not now". Nothing was done.');
    expect(made.body.next).toEqual({ kind: "do-not-retry" });
  });

  it("returns at once when dismissed, the request pending", async () => {
    const agent = harnessAgent();
    const made = await request(agent, (id) => later(async () => answerAs(agent, id, { answer: "dismiss" })));
    expect(made.ms).toBeLessThan(HARNESS_MS - 1_000);
    expect(made.body.request?.status).toBe("pending");
    expect(made.body.next?.["kind"]).toBe("tell-person");
  });

  it("is answered at once, as before, when not streamed or not from a harness that can ask", async () => {
    for (const [who, address, streamed] of [
      ["a harness, not streamed", harnessAgent(), false],
      ["a plain agent, streamed", plainAgent(), true],
    ] as const) {
      const made = await request(address, streamed ? () => undefined : undefined);
      expect(made.held, who).toEqual([]);
      expect(made.ms, who).toBeLessThan(ASK_MS);
      expect(made.body.request?.status, who).toBe("pending");
      expect(made.body.message, who).toBeUndefined();
      expect(made.body.next, who).toEqual({ kind: "tell-person", sentence: `I asked Yam for access (request ${made.body.request!.id}). Open Yam, or run yam access watch in a terminal, to answer it.` });
    }
  });
});

describe("what is not a harness that can ask (I1)", () => {
  it("ignores `harness` from a server nested in an agent's tree: refused at once, nobody to ask", async () => {
    // Its parent agent is live, so a server under it is that agent (§3.4).
    await decideBroker(harnessAgent(), "screen.view", "display:primary");
    const { answer, held } = await connectDisplay(harnessAgent(broker, 120), () => undefined);
    expect(held).toEqual([]);
    expect(answer.status).toBe("refused");
    expect(answer.error?.next?.kind).toBe("tell-person");
  });

  it("ignores `harness` from an introduction the broker could not verify", async () => {
    const blind = await startOne(unverifying);
    const { answer, held } = await connectDisplay(harnessAgent(blind), () => undefined);
    expect(held).toEqual([]);
    expect(answer.status).toBe("refused");
    expect(answer.error?.next?.kind).toBe("tell-person");
  });

  it("ignores it for an agent that did not say it, as before", async () => {
    const { answer, held } = await connectDisplay(plainAgent(), () => undefined);
    expect(held).toEqual([]);
    expect(answer.error?.next?.kind).toBe("tell-person");
  });

  it("leaves `/decide` and a call that is not streamed as they were", async () => {
    const agent = harnessAgent();
    const decided = await decideBroker(agent, "screen.view", "display:primary");
    expect(decided.effect).toBe("deny");
    expect(decided.next?.["kind"]).toBe("tell-person");
    const began = Date.now();
    const { answer } = await connectDisplay(agent);
    expect(Date.now() - began).toBeLessThan(ASK_MS);
    expect(answer.status).toBe("refused");
    expect(answer.error?.next?.kind).toBe("tell-person");
  });
});

describe("the audit (D6)", () => {
  it("records that the answer came from the harness, with the reason, and who answered", async () => {
    const agent = harnessAgent();
    let id = "";
    await connectDisplay(agent, (request) => {
      id = request;
      later(async () => answerAs(agent, request, { answer: "deny", reason: "busy" }));
    });
    const read = (await accessBroker(person(), "GET", "/access/log")) as { status: number; body: { entries?: Array<Record<string, unknown>> } };
    expect(read.status).toBe(200);
    const decided = (read.body.entries ?? []).filter((one) => JSON.stringify(one).includes(id) && JSON.stringify(one).includes("access.decided"));
    expect(decided.length).toBeGreaterThan(0);
    const said = JSON.stringify(decided);
    expect(said).toContain('"via":"harness"');
    expect(said).toContain('"reason":"busy"');
    expect(said).toContain("answered in its harness");

    // And a grant it made says who made it, and where.
    const granting = harnessAgent();
    await connectDisplay(granting, (request) => later(async () => answerAs(granting, request, { answer: "session" })));
    const grants = (await accessBroker(person(), "GET", "/access/grants")) as { body: { grants?: Array<{ createdBy?: string; origin?: string }> } };
    expect((grants.body.grants ?? []).some((one) => one.origin === "approval" && /^claude-code \(MCP\).*, answered in its harness$/.test(one.createdBy ?? ""))).toBe(true);
  });
});

describe("attendance (D3)", () => {
  it("holds an attended grant for a harness that can ask, and only for its streamed calls", async () => {
    const agent = harnessAgent();
    const display = nextDisplay();
    const granted = await connectDisplay(agent, (request) => later(async () => answerAs(agent, request, { answer: "session" })), display);
    expect(granted.answer.status, JSON.stringify(granted.answer)).toBe("succeeded");
    // No Yam window is open: the harness is the person present.
    const streamed = await connectDisplay(agent, () => undefined, display);
    expect(streamed.answer.status, JSON.stringify(streamed.answer)).toBe("succeeded");
    // Not streamed, nobody can be asked, and nobody is watching: today's refusal.
    const plain = await connectDisplay(agent, undefined, display);
    expect(plain.answer.status).toBe("refused");
    expect(plain.answer.error?.message).toBe("This needs a person watching, and nobody is. Nothing was done.");
  });
});

describe("targets (I6)", () => {
  type Listed = { status?: string; result?: { targets?: Array<{ adapter: string; access?: Record<string, unknown> }> } };
  const accessOf = async (address: BrokerAddress): Promise<Record<string, unknown> | undefined> =>
    ((await callBroker(address, "targets", {})) as Listed).result?.targets?.find((one) => one.adapter === "display")?.access;

  it("say what an agent would be told about each now, and who it would ask, without asking", async () => {
    expect(await accessOf(harnessAgent())).toEqual({ permission: "screen.view", effect: "ask", source: "default", asks: "harness" });
    expect(await accessOf(plainAgent())).toEqual({ permission: "screen.view", effect: "ask", source: "default", asks: "nobody" });
    const stop = new AbortController();
    await openAccessEvents(person(), stop.signal, "watch");
    try {
      expect((await accessOf(harnessAgent()))?.["asks"]).toBe("both");
      expect((await accessOf(plainAgent()))?.["asks"]).toBe("yam");
    } finally {
      stop.abort();
    }
    // Asking nobody: no request was made.
    const waiting = (await accessBroker(person(), "GET", "/access/requests")) as { body: { requests?: unknown[] } };
    expect(waiting.body.requests).toEqual([]);
  });

  it("say nothing of access to a person", async () => {
    const listed = (await callBroker(person(), "targets", {})) as Listed;
    expect(listed.result?.targets?.find((one) => one.adapter === "display")?.access).toBeUndefined();
  });
});

describe("versions (D7; I5)", () => {
  it("says the broker's version and commit on /health", async () => {
    const health = await brokerHealth({ url: broker.url, token });
    expect(health.alive).toBe(true);
    expect(health.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(typeof health.commit).toBe("string");
    expect(health.commit).not.toBe("");
  });
});
