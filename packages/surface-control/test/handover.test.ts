/**
 * Handover and one place (D1, D2; RC-3, YB-08).
 *
 * The harness form's first answer hands the computer over: it approves the
 * request, and gives the agent, until it disconnects or a person stops it, a
 * grant of `*` over every permission it uses to act on this computer. Nothing
 * else changes: a policy denial and a switch turned Off still refuse; another
 * connection cannot give it. A harness connection's requests say where they
 * are asked, for Yam's window to list without notifying; and a prompt left
 * unanswered is said to have been taken back, Yam open or not.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import { HANDOVER_PERMISSIONS, type Grant } from "@svatah/yam-contract";
import {
  accessBroker,
  callBroker,
  createAdapterFactory,
  decideBroker,
  generateToken,
  openAccessEvents,
  goodbyeBroker,
  harnessWaitMs,
  HARNESS_WAIT_MS,
  REQUEST_LIFETIME_MS,
  startBroker,
  writePolicy,
  readStop,
  type AskerView,
  type BrokerAddress,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";
import { holdView } from "./fixtures/hold-view.js";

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
  // Yam 0.2.13: a browser the agent's host started, listening on 9222 (spec §3.2); 9229 is the person's own, which nobody here started.
  proc(130, 90, { executable: "/usr/bin/chromium", session: 90, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid), listenerOf: async (port) => (port === 9222 ? 130 : undefined) };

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

let policy: Grant[] = [];
const startOne = async (processTable: ProcessTable): Promise<RunningBroker> => {
  const state = mkdtempSync(join(tmpdir(), "yam-handover-"));
  dirs.push(state);
  if (policy.length > 0) writePolicy(state, policy);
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
  policy = [];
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


const decideAs = (address: BrokerAddress, permission: string, target: string) => decideBroker(address, permission, target);
const pending = async (): Promise<Array<{ id: string; askedIn?: { harness: string }; handover?: boolean; asks: Array<{ permission: string; scope: string[] }> }>> =>
  ((await accessBroker(person(), "GET", "/access/requests")).body as { requests: Array<{ id: string; askedIn?: { harness: string }; handover?: boolean; asks: Array<{ permission: string; scope: string[] }> }> }).requests;

/** A person's watch, open for the rest of the case: what makes `/decide` attended, and Yam "open". */
async function watching(): Promise<AbortController> {
  const stop = new AbortController();
  const view = await openAccessEvents(person(), stop.signal, "watch");
  expect(view.status).toBe(200);
  holdView(view);
  return stop;
}

/** Hand the computer over in the harness, on the agent's first connect. */
async function handOver(agent: BrokerAddress): Promise<void> {
  const answers: number[] = [];
  const first = await connectDisplay(agent, (request) => later(async () => answers.push((await answerAs(agent, request, { answer: "handover" })).status)));
  expect(answers).toEqual([200]);
  expect(first.answer.status, JSON.stringify(first.answer)).toBe("succeeded");
}

const LATER_ASKS: ReadonlyArray<readonly [string, string]> = [
  ["screen.view", "TextEdit"],
  ["input.pointer", "TextEdit"],
  ["input.keyboard", "TextEdit"],
  ["app.drive", "TextEdit"],
  ["program.start", "/opt/tools/bin/build-tool"],
];

describe("a handover (D2)", () => {
  it("covers a later screen.view, input.pointer, input.keyboard, app.drive and program.start ask of the same agent with no new request", async () => {
    const agent = harnessAgent();
    await handOver(agent);
    // A later connect, on another display, through the harness: not held at all.
    const again = await connectDisplay(agent, () => undefined);
    expect(again.held).toEqual([]);
    expect(again.answer.status, JSON.stringify(again.answer)).toBe("succeeded");
    // And each of the rest, asked of the one decision point, with a person watching who could be asked.
    const stop = await watching();
    try {
      for (const [permission, target] of LATER_ASKS) {
        const decided = await decideAs(agent, permission, target);
        expect(decided.effect, `${permission} ${target}: ${decided.reason}`).toBe("allow");
      }
      expect(await pending(), "no request was made").toEqual([]);
    } finally {
      stop.abort();
    }
  });

  it("covers web pages, browsers, uploads, web requests and other sessions too, by the owner's answer (2026-11-10)", async () => {
    const agent = harnessAgent();
    await handOver(agent);
    const stop = await watching();
    try {
      for (const [permission, target] of [
        ["web.open", "https://example.com/report"],
        // Yam 0.2.13: a browser the agent started; one on another machine is on the deny list, and the person's own is asked about (twin below).
        ["web.attach", "http://127.0.0.1:9222"],
        ["file.upload", "/Users/someone/Documents/report.pdf"],
        ["http.request", "api.example.com"],
        ["session.observe", "agent:another"],
      ] as const) {
        const decided = await decideAs(agent, permission, target);
        expect(decided.effect, `${permission} ${target}: ${decided.reason}`).toBe("allow");
      }
      expect(await pending(), "no request was made").toEqual([]);
      // `*` still never covers what no grant can: Yam's own windows.
      expect((await decideAs(agent, "app.drive", "Yam")).effect).not.toBe("allow");
    } finally {
      stop.abort();
    }
  });

  // Yam 0.2.13 (spec §3.2, §6.1, §7): a handover does not cover a browser on another machine (the deny list) or the person's own browser on loopback (asked).
  it("does not cover a browser on another machine, nor join the person's own browser unasked (0.2.13)", async () => {
    const agent = harnessAgent();
    await handOver(agent);
    const stop = await watching();
    try {
      const remote = await decideAs(agent, "web.attach", "http://192.168.1.20:9222");
      expect(remote.effect, remote.reason).toBe("deny");
      // The never-allowed list's default, in today's words, which the launch fixture holds (W5-1456).
      expect(remote.reason).toMatch(/loopback only/);
      const theirs = await decideAs(agent, "web.attach", "http://127.0.0.1:9229");
      expect(theirs.effect, theirs.reason).not.toBe("allow");
    } finally {
      stop.abort();
    }
  });

  it("gives every permission of the handover set, `*`, to that agent alone, and the audit says each decision came from a handover in the harness", async () => {
    const agent = harnessAgent();
    await handOver(agent);
    const grants = ((await accessBroker(person(), "GET", "/access/grants")).body as { grants: Grant[] }).grants.filter((one) => one.handover !== undefined);
    expect(grants.map((one) => one.permission).sort()).toEqual([...HANDOVER_PERMISSIONS].sort());
    expect(grants.every((one) => one.scope.join() === "*" && one.lifetime.kind === "disconnect" && one.effect === "allow" && one.handover?.via === "harness")).toBe(true);
    // Not another agent's.
    const other = harnessAgent();
    const stop = await watching();
    try {
      expect((await decideAs(other, "app.drive", "TextEdit")).effect).toBe("deny");
      expect((await decideAs(agent, "app.drive", "TextEdit")).effect).toBe("allow");
    } finally {
      stop.abort();
    }
    const log = (await accessBroker(person(), "GET", "/access/log")).body as { entries: Array<{ kind: string; decision?: Record<string, unknown> }> };
    const handed = log.entries.filter((one) => one.kind === "decision" && one.decision?.["handover"] === true);
    expect(handed.length).toBeGreaterThan(0);
    expect(handed.every((one) => one.decision?.["via"] === "harness")).toBe(true);
  });

  /*
   * YB-21: what a handover does not cover, too long to show a person, was refused as "longer than 500
   * characters" with do-not-retry, and the agent read it as the handover lapsing.
   */
  it("says a request too long to ask is outside what was allowed, and how to go on (YB-21)", async () => {
    const agent = harnessAgent();
    await handOver(agent);
    const stop = await watching();
    try {
      // Yam 0.2.13: a password manager, in the ask set; the terminal this case named is covered by a handover now (asserted after).
      const decided = await decideAs(agent, "input.keyboard", `exe:/${"x".repeat(600)}/1Password`);
      expect(decided.effect, decided.reason).toBe("deny");
      expect(decided.reason).toContain("What you were allowed does not cover this");
      expect(decided.reason).toContain("bring it to the front");
      expect(decided.reason).not.toContain("Ask for fewer things");
      expect(await pending(), "nobody was asked").toEqual([]);
      // Yam 0.2.13 (spec §3.1, §7): a handover covers typing into a terminal now, however long its name.
      expect((await decideAs(agent, "input.keyboard", `exe:/${"x".repeat(600)}/Terminal`)).effect).toBe("allow");
    } finally {
      stop.abort();
    }
  });

  it("does not lift a policy denial or a switch turned Off", async () => {
    policy = [
      {
        id: "g_policy_deny_textedit",
        principal: "agent:*",
        permission: "app.drive",
        scope: ["TextEdit"],
        effect: "deny",
        lifetime: { kind: "always" },
        attendance: "attended",
        origin: "policy",
        createdBy: "the person",
        createdAt: new Date().toISOString(),
      },
    ];
    broker = await startOne(table);
    const agent = harnessAgent();
    await handOver(agent);
    const stop = await watching();
    try {
      const switched = await accessBroker(person(), "POST", "/access/controls/switches", { capability: "programs", state: "off" });
      expect(switched.status).toBe(200);
      const denied = await decideAs(agent, "app.drive", "TextEdit");
      expect(denied.effect).toBe("deny");
      expect(denied.next?.["kind"]).toBe("do-not-retry");
      const off = await decideAs(agent, "program.start", "/opt/tools/bin/build-tool");
      expect(off.effect).toBe("deny");
      expect(off.next?.["kind"]).toBe("do-not-retry");
      // What neither touches still goes ahead.
      expect((await decideAs(agent, "input.keyboard", "TextEdit")).effect).toBe("allow");
      expect(await pending()).toEqual([]);
    } finally {
      stop.abort();
    }
  });

  it("ends when the agent disconnects", async () => {
    const agent = harnessAgent();
    await handOver(agent);
    await goodbyeBroker(agent);
    // The same process, connected again: a new connection, asked again.
    const again = await connectDisplay(agent, (request) => later(async () => answerAs(agent, request, { answer: "deny" })));
    expect(again.held).toHaveLength(1);
    expect(again.answer.status).toBe("refused");
    const left = ((await accessBroker(person(), "GET", "/access/grants")).body as { grants: Grant[] }).grants.filter((one) => one.handover !== undefined);
    expect(left).toEqual([]);
  });

  it("ends at Stop: after a resume the agent is asked again", async () => {
    const agent = harnessAgent();
    await handOver(agent);
    expect((await accessBroker(person(), "POST", "/access/stop", {})).status).toBe(200);
    const stopped = await connectDisplay(agent, () => undefined);
    expect(stopped.answer.status).toBe("refused");
    expect(stopped.answer.error?.code).toBe("ACCESS_STOPPED");
    expect((await accessBroker(person(), "POST", "/access/resume", { at: readStop(dirs[dirs.length - 1]!).at })).status).toBe(200);
    const again = await connectDisplay(agent, (request) => later(async () => answerAs(agent, request, { answer: "deny" })));
    expect(again.held, "the handover went with the stop").toHaveLength(1);
  });

  it("is refused (403) from another token, and from a shell under the agent; the holder's own is taken", async () => {
    const agent = harnessAgent();
    const other = harnessAgent();
    const tries: Array<{ who: string; status: number }> = [];
    const { answer } = await connectDisplay(agent, (request) =>
      later(async () => {
        tries.push({ who: "another agent", status: (await answerAs(other, request, { answer: "handover" })).status });
        tries.push({ who: "a shell under it", status: (await answerAs(shell(), request, { answer: "handover" })).status });
        tries.push({ who: "its own", status: (await answerAs(agent, request, { answer: "handover" })).status });
        tries.push({ who: "its own, twice", status: (await answerAs(agent, request, { answer: "handover" })).status });
      }),
    );
    expect(tries).toEqual([
      { who: "another agent", status: 403 },
      { who: "a shell under it", status: 403 },
      { who: "its own", status: 200 },
      { who: "its own, twice", status: 409 },
    ]);
    expect(answer.status).toBe("succeeded");
  });

  it("asked for with access_request's handover, is one request listing everything it gives, held in the harness and answered by one answer", async () => {
    const agent = harnessAgent();
    const held: AskerView[] = [];
    const asked = (await accessBroker(agent, "POST", "/access/requests", { handover: true, reason: "fix the build in Xcode" }, {
      onHeld: (request, ask) => {
        if (ask !== undefined) held.push(ask);
        later(async () => answerAs(agent, request, { answer: "handover" }));
      },
    })) as { status: number; body: { request: { status: string; handover?: boolean; askedIn?: { harness: string } }; message?: string } };
    await Promise.all(answering.splice(0));
    expect(held).toHaveLength(1);
    expect(held[0]!.handover).toBe(true);
    expect(held[0]!.asks.map((one) => one.permission).sort()).toEqual([...HANDOVER_PERMISSIONS].sort());
    expect(held[0]!.preview[0]).toMatch(/^use this computer until it disconnects: see everything on your screen; .*start programs as you/);
    expect(asked.status).toBe(200);
    expect(asked.body.request).toMatchObject({ status: "approved", handover: true, askedIn: { harness: "claude-code" } });
    expect(asked.body.message).toMatch(/^The person handed this computer over to you in claude-code's prompt, until you disconnect: /);
    // Nothing more is asked.
    const again = await connectDisplay(agent, () => undefined);
    expect(again.held).toEqual([]);
  });

  it("is given in Yam's window too, for a client with no form: the approve's handover", async () => {
    const agent = plainAgent();
    const made = (await accessBroker(agent, "POST", "/access/requests", { asks: [{ permission: "app.drive", scope: ["TextEdit"] }], reason: "drive it" })).body as { request: { id: string; askedIn?: unknown } };
    expect(made.request.askedIn, "a client with no form is asked in Yam").toBeUndefined();
    const timed = await accessBroker(person(), "POST", `/access/requests/${made.request.id}/approve`, { until: "1h", handover: true });
    expect(timed.status, "a handover is never for a time").toBe(409);
    const handed = await accessBroker(person(), "POST", `/access/requests/${made.request.id}/approve`, { handover: true });
    expect(handed.status).toBe(200);
    const grants = (handed.body as { grants: Grant[] }).grants;
    expect(grants.filter((one) => one.handover?.via === "yam").map((one) => one.permission).sort()).toEqual([...HANDOVER_PERMISSIONS].sort());
  });

  it("refuses an access_request that names a time: it was read and dropped (RC-3)", async () => {
    const agent = plainAgent();
    const tried = await accessBroker(agent, "POST", "/access/requests", { asks: [{ permission: "app.drive", scope: ["TextEdit"] }], until: "2h", reason: "drive it" });
    expect(tried.status).toBe(400);
    expect(JSON.stringify(tried.body)).toMatch(/takes no until/);
    expect(await pending()).toEqual([]);
  });
});

describe("one place (D1)", () => {
  it("marks a harness connection's request as asked in its prompt, and a plain client's not", async () => {
    const stop = await watching();
    try {
      const agent = harnessAgent();
      let id = "";
      await connectDisplay(agent, (request) => {
        id = request;
        later(async () => {
          const listed = (await pending()).find((one) => one.id === request);
          expect(listed?.askedIn).toEqual({ harness: "claude-code" });
          await answerAs(agent, request, { answer: "deny" });
        });
      });
      expect(id).toMatch(/^ar_/);
    } finally {
      stop.abort();
    }
  });

  it("says an unanswered prompt was taken back, even with Yam open, and the request still waits there (YB-08)", async () => {
    const stop = await watching();
    try {
      const { answer, held } = await connectDisplay(harnessAgent(), () => undefined);
      expect(answer.status).toBe("refused");
      expect(answer.error?.message).toMatch(new RegExp(`^Nobody answered the prompt in claude-code within 3 seconds, so it was taken back\\. Nothing was done, and request ${held[0]!.request} still waits in Yam until \\d\\d:\\d\\d\\. Once the person has answered \\(access_status shows it\\), make this call again: their answer is kept for it, so they are not asked again\\.$`));
      expect(answer.error?.next).toMatchObject({ kind: "wait-for-person", request: held[0]!.request });
      expect((await pending()).map((one) => one.id)).toContain(held[0]!.request);
    } finally {
      stop.abort();
    }
  });

  it("holds a harness's prompt as long as its request lives, by default (D1)", () => {
    expect(HARNESS_WAIT_MS).toBe(REQUEST_LIFETIME_MS);
    expect(harnessWaitMs({})).toBe(REQUEST_LIFETIME_MS);
    expect(harnessWaitMs({ YAM_BROKER_HARNESS_WAIT_MS: "5000" })).toBe(5_000);
    expect(harnessWaitMs({ YAM_BROKER_HARNESS_WAIT_MS: String(REQUEST_LIFETIME_MS * 2) })).toBe(REQUEST_LIFETIME_MS);
  });
});
