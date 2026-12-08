/**
 * Stop (PA-08, computer-control design §8; CA-F07): the file every trigger
 * writes, and what the broker does about it.
 *
 * The timing — a stop with the broker's event loop held, ten times, by the
 * person's own view — is `packages/mcp/test/stop.test.ts`, against a broker of
 * its own process. Here, a broker as it ships over a process tree written
 * down here, and an adapter that records what reached it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentSurface } from "@svatah/yam-surface";
import type { Grant } from "@svatah/yam-contract";
import {
  CONNECTION_HEADER,
  accessBroker,
  callBroker,
  createAdapterFactory,
  generateToken,
  helloBroker,
  openAccessEvents,
  readPolicy,
  readStop,
  registerHelper,
  signalHelpers,
  startBroker,
  stopPath,
  writePolicy,
  writeResume,
  writeStop,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";
import { confirmAgent } from "./fixtures/confirm.js";

/** Lets a reading that waits on a named pipe go, a while on (W2U-38). */
const OPEN_PIPES = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "open-pipes.mjs");

/* ── the file ──────────────────────────────────────────────────────────────── */

describe("the stop file (design §6, §8)", () => {
  it("is owner-only, a global flag and a set of agents, and a narrower stop never replaces a wider one", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-stop-"));
    try {
      expect(readStop(state)).toEqual({ global: false, agents: [] });
      writeStop(state, { agent: "p_one", by: "a person" });
      expect(readStop(state)).toMatchObject({ global: false, agents: ["p_one"], by: "a person" });
      writeStop(state, { by: "a person" });
      writeStop(state, { agent: "p_two", by: "an agent" });
      expect(readStop(state)).toMatchObject({ global: true, agents: ["p_one", "p_two"] });
      if (process.platform !== "win32") {
        expect(statSync(stopPath(state)).mode & 0o777).toBe(0o600);
        expect(statSync(join(state, "access")).mode & 0o777).toBe(0o700);
      }
      // Resuming one agent leaves the global stop; resuming all clears it.
      expect(writeResume(state, { agent: "p_one" })).toMatchObject({ global: true, agents: ["p_two"] });
      expect(writeResume(state, {})).toEqual({ global: false, agents: [] });
      expect(existsSync(stopPath(state))).toBe(false);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  /*
   * PA-05: "a stop file that cannot be read means stopped". Shown failing by
   * making each unreadable answer "not stopped".
   */
  it("means stopped, for everyone, when it cannot be read", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-stop-"));
    try {
      writeStop(state, { agent: "p_one", by: "a person" });
      if (process.platform !== "win32") {
        chmodSync(stopPath(state), 0o644);
        expect(readStop(state)).toMatchObject({ global: true, unreadable: expect.stringContaining("other accounts") });
        chmodSync(stopPath(state), 0o600);
      }
      writeFileSync(stopPath(state), "not json", { mode: 0o600 });
      expect(readStop(state)).toMatchObject({ global: true, unreadable: expect.stringContaining("could not be read") });
      writeFileSync(stopPath(state), JSON.stringify({ schemaVersion: 99, global: false, agents: [] }), { mode: 0o600 });
      expect(readStop(state)).toMatchObject({ global: true, unreadable: expect.stringContaining("not a stop this build understands") });
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  /*
   * W2U-38: a stop reads the stop file it widens and the record of each
   * helper it signals, before it is done; a named pipe in either place held
   * it as one in the registry of brokers did, until something opened the pipe
   * to write — a stop that never finished. A stop file that is not a plain
   * file cannot be read, which means stopped (PA-05); a helper's record that
   * is not one is no helper's, and goes. A child of this test lets each pipe
   * go five seconds on, so a reading that waits on one is timed rather than
   * left holding the run.
   */
  it.runIf(process.platform !== "win32")("never opens a stop file or a helper's record that is a named pipe (W2U-38)", async () => {
    const state = mkdtempSync(join(tmpdir(), "yam-stop-"));
    const helper = join(state, "helpers", "99999997.json");
    let opener: ChildProcess | undefined;
    try {
      mkdirSync(join(state, "access"), { recursive: true, mode: 0o700 });
      mkdirSync(join(state, "helpers"), { recursive: true, mode: 0o700 });
      execFileSync("mkfifo", ["-m", "600", stopPath(state), helper]);
      opener = spawn(process.execPath, [OPEN_PIPES, "5000", stopPath(state), helper], { stdio: "ignore" });

      let started = Date.now();
      const read = readStop(state);
      expect(Date.now() - started, "the stop file was read by waiting on a named pipe").toBeLessThan(2_500);
      expect(read).toMatchObject({ global: true, unreadable: expect.stringContaining("it is a named pipe, not a file") });
      started = Date.now();
      expect(await signalHelpers(state)).toEqual([]);
      expect(Date.now() - started, "a helper's record was read by waiting on a named pipe").toBeLessThan(2_500);
      expect(existsSync(helper), "a record that is no helper's was kept").toBe(false);

      // A stop written over it is a file again, as wide as the one that could not be read.
      writeStop(state, { agent: "p_one", by: "a person" });
      expect(statSync(stopPath(state)).isFile()).toBe(true);
      expect(readStop(state)).toMatchObject({ global: true, agents: ["p_one"] });
    } finally {
      opener?.kill();
      rmSync(state, { recursive: true, force: true });
    }
  }, 30_000);
});

/* ── the broker ────────────────────────────────────────────────────────────── */

/**
 * The desktop adapter this host's broker accepts. The fake surface stands in
 * for it, but the broker still refuses an adapter another platform owns, so a
 * case written with `ax` alone never ran on Linux or Windows.
 */
const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";

const reached: string[] = [];
const signals: Array<AbortSignal | undefined> = [];
let slowAct: (() => void) | undefined;

function fakeSurface(): AgentSurface {
  return {
    kind: "web",
    capabilities: () => ({}),
    open: async () => undefined,
    close: async () => undefined,
    snapshot: async () => ({ tree: "", hash: "h", nodes: [] }),
    act: async (action: string, _ref?: unknown, args?: { url?: string }, _ref2?: unknown, options?: { signal?: AbortSignal }) => {
      signals.push(options?.signal);
      if (args?.url?.includes("/slow") === true) await new Promise<void>((done) => (slowAct = done));
      reached.push(`${action} ${args?.url ?? ""}`.trim());
      return { ok: true };
    },
    read: async () => "https://example.com/",
    check: async () => ({ ok: true }),
    describe: async () => ({ role: "button", name: "Go" }),
    screenshot: async () => undefined,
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
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(40, 10, { stdinTerminal: false, stdoutTerminal: false }),
  proc(100, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
  proc(200, 10, { terminal: 0, stdinTerminal: false, stdoutTerminal: false }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
/*
 * Who listens on a port, which the decision point asks before it reads the stop
 * for an attach (§5.2, `exclusionOf`): the seam that holds a call at the
 * decision point while a stop is written (W5-184). Armed, the next question
 * waits until the test lets it go.
 */
let atTheDecision: { reached: () => void; release: Promise<void> } | undefined;
const table: ProcessTable = {
  verifies: true,
  read: async (pid) => byPid.get(pid),
  ownsConnection: async (pid) => byPid.has(pid),
  listenerOf: async () => {
    const held = atTheDecision;
    atTheDecision = undefined;
    if (held !== undefined) {
      held.reached();
      await held.release;
    }
    return undefined;
  },
};

let state: string;
let token: string;
let broker: RunningBroker;
const start = async (): Promise<RunningBroker> =>
  await startBroker({
    token,
    stateDir: state,
    processTable: table,
    registeredAdapters: ["playwright", DESKTOP],
    factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright", DESKTOP]),
  });

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-stop-broker-"));
  token = generateToken();
  broker = await start();
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});


/** An agent whose configuration a person has confirmed (D10), so what its flags allow is allowed: this file tests something else. */
const ready = async <A extends Parameters<typeof confirmAgent>[0]>(address: A): Promise<A> => {
  await confirmAgent(address, state);
  return address;
};

let n = 0;
const agent = (pid: number, name: string, url = () => broker.url) => ({
  get url() {
    return url();
  },
  token,
  instance: `agent-${name}-${(n += 1)}`,
  hello: { kind: "agent" as const, transport: "http" as const, client: { name }, pid, launch: { allowApps: ["*"], allowPrograms: ["bash"] } },
});
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const unattributed = () => ({ url: broker.url, token, instance: `script-${(n += 1)}`, hello: { kind: "unattributed" as const, transport: "cli" as const, pid: 40 } });

type Answer = { status: string; error?: { code: string; message: string; next?: { kind: string } }; result?: { sessionId?: string; holder?: string } };
const op = async (address: Parameters<typeof callBroker>[0], operation: Parameters<typeof callBroker>[1], args: Record<string, unknown>): Promise<Answer> =>
  (await callBroker(address, operation, args)) as Answer;
const idOf = async (address: Parameters<typeof helloBroker>[0]): Promise<string> => ((await helloBroker(address)).principal as { id: string }).id;
const resume = async (as: Parameters<typeof accessBroker>[0] = person()) => await accessBroker(as, "POST", "/access/resume", { at: readStop(state).at });

describe("what a stop does in the broker (design §8)", () => {
  /*
   * Stopped means refused ACCESS_STOPPED until a person resumes, and only a
   * person can. Shown failing by having the access point ignore the stop
   * file: the stopped agent's connect is opened.
   */
  it("refuses a stopped agent ACCESS_STOPPED, and leaves another agent alone", async () => {
    const one = await ready(agent(100, "stopped-one"));
    const other = await ready(agent(200, "other-one"));
    const stopped = await accessBroker(unattributed(), "POST", "/access/stop", { agent: await idOf(one) });
    expect(stopped.status).toBe(200);
    const refused = await op(one, "connect", { url: "https://example.com/" });
    expect(refused.status).toBe("refused");
    expect(refused.error).toMatchObject({ code: "ACCESS_STOPPED", next: { kind: "do-not-retry" } });
    expect(broker.sessions.list()).toHaveLength(0);
    const fine = await op(other, "connect", { url: "https://example.com/" });
    expect(fine.status).toBe("succeeded");
    await op(other, "close", { session: fine.result!.sessionId });
    expect((await resume()).status).toBe(200);
    expect((await op(one, "connect", { url: "https://example.com/" })).status).toBe("succeeded");
  });

  /*
   * W1B-05: a stop of one agent named its connection, and every introduction
   * makes a new one — an HTTP client initialising again, a broker restarted
   * after it idled out — so the same agent came back unstopped. Found on the
   * merged head 5536cad: `yam stop --agent p_…`, and the agent's next
   * introduction connected `bash` at once.
   */
  it("keeps one stopped agent stopped when it comes back as a new connection, until a person resumes it", async () => {
    const first = await ready(agent(100, "comes-back"));
    const id = await idOf(first);
    expect((await accessBroker(unattributed(), "POST", "/access/stop", { agent: id })).status).toBe(200);
    // The same process and configuration, introduced again.
    const again = await ready(agent(100, "comes-back"));
    expect(await idOf(again)).not.toBe(id);
    expect((await op(again, "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    const other = await op(agent(200, "not-stopped"), "connect", { url: "https://example.com/" });
    expect(other.status).toBe("succeeded");
    await op(agent(200, "not-stopped"), "close", { session: other.result!.sessionId });

    expect((await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: id })).status).toBe(200);
    const after = await op(again, "connect", { url: "https://example.com/" });
    expect(after.status).toBe("succeeded");
    await op(again, "close", { session: after.result!.sessionId });
    expect(readStop(state).agents).toEqual([]);
  });

  /*
   * W1B-06: a call that waited for the person is decided again once they
   * answer, and that decision refused only computer control and program
   * starts during a stop — so a script in a page the person approved ran,
   * though every agent had been stopped while it waited.
   */
  it("refuses a call that waited for the person, when agents were stopped before the person approved it", async () => {
    const watching = new AbortController();
    const view = await openAccessEvents(person(), watching.signal);
    expect(view.status).toBe(200);
    const one = await ready(agent(100, "waiter"));
    const opened = await op(one, "connect", { url: "https://example.com/" });
    const session = opened.result!.sessionId!;
    const before = reached.length;
    try {
      const waiting = op(one, "act", { session, action: "evaluate", args: { script: "1 + 1" } });
      let id: string | undefined;
      for (let tries = 0; tries < 200 && id === undefined; tries += 1) {
        const listed = (await accessBroker(person(), "GET", "/access/requests")).body as { requests?: Array<{ id: string }> };
        id = listed.requests?.[0]?.id;
        if (id === undefined) await new Promise((done) => setTimeout(done, 10));
      }
      expect(id).toBeDefined();
      expect((await accessBroker(unattributed(), "POST", "/access/stop", {})).status).toBe(200);
      // The stop withdrew the request (W5-75; the owner, 2026-11-01: "Withdraw them (Recommended)"): approving it now does nothing.
      const approved = await accessBroker(person(), "POST", `/access/requests/${id!}/approve`, { until: "once" });
      expect(approved.status).toBe(409);
      expect(JSON.stringify(approved.body)).toMatch(/withdrawn by the stop/);
      const answer = await waiting;
      // Refused as stopped, and nothing ran (W5-150).
      expect(answer.error?.code).toBe("ACCESS_STOPPED");
      expect(reached.slice(before).filter((one) => one.startsWith("evaluate"))).toEqual([]);
    } finally {
      watching.abort();
      await resume();
      await op(one, "close", { session });
    }
  });

  /*
   * W5-150: a call waiting on a request that a stop withdrew was told
   * PERMISSION_REQUIRED, "wait-for-person", naming the withdrawn request.
   * Nothing ran, but the agent was told to wait for a person while it was
   * stopped, on a request nobody could answer any more. It is decided again,
   * as an approved request is, and told what the stop tells any call.
   */
  it("tells a call whose request a stop withdrew that it is stopped, and to wait for no one (W5-150)", async () => {
    const watching = new AbortController();
    const view = await openAccessEvents(person(), watching.signal);
    expect(view.status).toBe(200);
    const one = await ready(agent(100, "withdrawn"));
    const opened = await op(one, "connect", { url: "https://example.com/" });
    const session = opened.result!.sessionId!;
    const before = reached.length;
    try {
      const waiting = op(one, "act", { session, action: "evaluate", args: { script: "2 + 2" } });
      let id: string | undefined;
      for (let tries = 0; tries < 200 && id === undefined; tries += 1) {
        const listed = (await accessBroker(person(), "GET", "/access/requests")).body as { requests?: Array<{ id: string }> };
        id = listed.requests?.[0]?.id;
        if (id === undefined) await new Promise((done) => setTimeout(done, 10));
      }
      expect(id).toBeDefined();
      // Only this agent is stopped: its request is withdrawn, and its call is answered at once.
      expect((await accessBroker(unattributed(), "POST", "/access/stop", { agent: await idOf(one) })).status).toBe(200);
      const answer = await waiting;
      expect(answer.error).toMatchObject({ code: "ACCESS_STOPPED", next: { kind: "do-not-retry" } });
      expect(JSON.stringify(answer.error)).not.toMatch(/wait-for-person/);
      expect(reached.slice(before).filter((each) => each.startsWith("evaluate"))).toEqual([]);
    } finally {
      watching.abort();
      await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: await idOf(one) });
      await op(one, "close", { session });
    }
  });

  /*
   * W2-48: a trigger writes the stop into the broker's state, then tells the
   * broker, whose route wrote it again. A person who resumed between the two
   * had their resume undone by the notice: the desktop e2e's chord case, once
   * the app's notice came as the app (W2-09) and so arrived later.
   */
  it("leaves a stop lifted that a person resumed before the trigger's notice of it came (W2-48)", async () => {
    const one = await ready(agent(100, "resumed-before-notice"));
    // The trigger writes the stop first, as `yam stop` and the app's Stop do.
    const written = writeStop(state, { by: "You (Yam)" }).at!;
    expect((await resume()).status).toBe(200);
    // Its notice, late, says when the stop it tells of was written.
    expect((await accessBroker(unattributed(), "POST", "/access/stop", { written })).status).toBe(200);
    expect(readStop(state).global, "the late notice stopped every agent again").toBe(false);
    const fine = await op(one, "connect", { url: "https://example.com/" });
    expect(fine.status).toBe("succeeded");
    await op(one, "close", { session: fine.result!.sessionId });
    // A notice that comes before any resume is the stop it tells of, as before.
    const again = writeStop(state, { by: "You (Yam)" }).at!;
    expect((await accessBroker(unattributed(), "POST", "/access/stop", { written: again })).status).toBe(200);
    expect(readStop(state).global).toBe(true);
    expect((await op(one, "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    expect((await resume()).status).toBe(200);
  });

  /*
   * W5-200: the trigger that wrote a stop names what made it — the app's
   * tray, its small window, the stop keys, `yam stop` — and the notice that
   * follows is told by whoever the trigger is to the broker (the app, a
   * terminal). The broker wrote its caller's label over the trigger's, so
   * the app's chord, tray and small window were all "You (Yam)", and
   * `yam stop` became "You (terminal)" once its notice landed.
   */
  it("keeps what made a stop the trigger wrote, when its notice comes (W5-200)", async () => {
    const written = writeStop(state, { by: "You (Yam's tray)" }).at!;
    expect((await accessBroker(person(), "POST", "/access/stop", { written })).status).toBe(200);
    expect(readStop(state).by, "the notice wrote its caller over what made the stop").toBe("You (Yam's tray)");
    expect((await resume()).status).toBe(200);
    // A stop the broker is the first to hear of is its caller's, as before.
    expect((await accessBroker(person(), "POST", "/access/stop", {})).status).toBe(200);
    expect(readStop(state).by).toBe("You (terminal)");
    expect((await resume()).status).toBe(200);
  });

  /*
   * W2U-29, from the wave 2U re-check of W2-48 (recheck-broker): the resume
   * W2-48 keeps was lifting a stop the broker had never done. The trigger
   * writes the stop; the person resumes at once, before the broker's watch of
   * the file (every 250 ms) has looked and before anything else read it; the
   * resume marked the stop done, and the trigger's notice, finding it lifted,
   * did nothing either. The agent's running call went on, what it was allowed
   * for an hour stayed, and the audit had a resume with no stop — 17 runs of
   * 17. A stop is done before a resume lifts it (design §8).
   */
  it("does a stop it had not yet done before a person's resume lifts it, though the trigger's notice comes later (W2U-29)", async () => {
    const one = await ready(agent(100, "resumed-at-once"));
    const entries = (): string[] =>
      (existsSync(join(state, "audit")) ? readdirSync(join(state, "audit")).sort() : [])
        .filter((name) => name.endsWith(".jsonl"))
        .flatMap((name) => readFileSync(join(state, "audit", name), "utf8").split("\n"))
        .filter((line) => line.trim() !== "")
        .map((line) => String((JSON.parse(line) as { detail?: { event?: unknown } }).detail?.event ?? ""))
        .filter((event) => event === "access.stopped" || event === "access.resumed");
    const grantsOf = async (): Promise<string[]> =>
      ((await accessBroker(one, "GET", "/access")).body as { grants: Array<{ origin: string }> }).grants.map((grant) => grant.origin);
    // An approval for an hour, and a call running when the stop is written.
    const asked = (await accessBroker(one, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["python3"] }], reason: "x" })).body as { request: { id: string } };
    expect((await accessBroker(person(), "POST", `/access/requests/${asked.request.id}/approve`, { until: "1h" })).status).toBe(200);
    expect(await grantsOf()).toContain("approval");
    const session = (await op(one, "connect", { url: "https://example.com/" })).result!.sessionId!;
    const running = op(one, "act", { session, action: "navigate", args: { url: "https://example.com/slow" } });
    while (slowAct === undefined) await new Promise((done) => setTimeout(done, 5));
    const before = entries().length;
    try {
      // The trigger writes the stop, as the app's chord does; the person resumes at once; then the trigger's notice comes.
      const written = writeStop(state, { by: "You (Yam)" }).at!;
      expect((await resume()).status).toBe(200);
      const notice = await accessBroker(unattributed(), "POST", "/access/stop", { written });
      expect(notice.body, "the resume stands (W2-48)").toMatchObject({ lifted: true });
      expect(readStop(state).global).toBe(false);

      const answer = await Promise.race([running, new Promise<Answer>((done) => setTimeout(() => done({ status: "still running three seconds after the stop" }), 3_000))]);
      expect(answer.error?.code ?? answer.status, "the agent's running call").toBe("OUTCOME_UNKNOWN");
      expect(await grantsOf(), "an approval for a while outlived the stop").not.toContain("approval");
      expect(entries().slice(before), "the audit, from the stop on").toEqual(["access.stopped", "access.resumed"]);
    } finally {
      slowAct?.();
      slowAct = undefined;
      await op(one, "close", { session });
    }
  });

  it("is resumed only by a person", async () => {
    const one = await ready(agent(100, "resumer"));
    await accessBroker(one, "POST", "/access/stop", {});
    expect((await resume(one)).status).toBe(403);
    expect((await resume(unattributed())).status).toBe(403);
    expect(readStop(state).global).toBe(true);
    expect((await resume()).status).toBe(200);
    expect(readStop(state).global).toBe(false);
  });

  it("survives a broker restart", async () => {
    await accessBroker(unattributed(), "POST", "/access/stop", {});
    await broker.close();
    broker = await start();
    const one = await ready(agent(100, "after-restart"));
    expect((await op(one, "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    expect((await resume()).status).toBe(200);
    expect((await op(one, "connect", { url: "https://example.com/" })).status).toBe("succeeded");
  });

  /*
   * W1B-25, from the independent re-check of W1B-05 (2026-10-10). A stop of
   * one agent names its configuration too, which a broker knows only while
   * the agent is connected. Resuming that agent after the broker restarted
   * removed the agent's id and left its configuration: the answer said the
   * agent could act again, and it stayed stopped.
   */
  it("resumes one stopped agent after the broker restarted, its configuration with it", async () => {
    const one = await ready(agent(100, "resumed-after-restart"));
    const id = await idOf(one);
    expect((await accessBroker(unattributed(), "POST", "/access/stop", { agent: id })).status).toBe(200);
    await broker.close();
    broker = await start();
    expect((await op(agent(100, "resumed-after-restart"), "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    expect((await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: id })).status).toBe(200);
    expect(readStop(state), "the agent's configuration stayed stopped").toEqual({ global: false, agents: [] });
    const after = await op(agent(100, "resumed-after-restart"), "connect", { url: "https://example.com/" });
    expect(after.status).toBe("succeeded");
    await op(agent(100, "resumed-after-restart"), "close", { session: after.result!.sessionId });
  });

  /*
   * And a stop written while the broker was not listening — by `yam stop`,
   * by the app, by the person's view — is in force for the next call: the
   * decision point reads the file. Shown failing the same way.
   */
  it("is in force the moment the file is written, whoever wrote it", async () => {
    const one = await ready(agent(100, "file-written"));
    writeStop(state, { by: "yam stop" });
    expect((await op(one, "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    if (process.platform !== "win32") {
      // A file that cannot be read stops everyone (PA-05).
      writeResume(state, {});
      writeStop(state, { agent: "p_nobody", by: "x" });
      chmodSync(stopPath(state), 0o644);
      expect((await op(one, "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
      chmodSync(stopPath(state), 0o600);
    }
    expect((await resume()).status).toBe(200);
  });

  /*
   * The contract's sentence (stop.ts; W5-184): a call the decision point reads
   * after the stop file is written is refused, whatever the broker's event
   * loop does meanwhile. The call is held where the decision point waits — on
   * who listens on the port it attaches to — and the stop is written there, as
   * `yam stop` writes it, without a word to the broker. Shown failing by having
   * the decision point decide on the stop it read before it waited: the call
   * then came back succeeded, its session open, as if no stop had been made.
   */
  it("refuses a call it reads after the stop is written, though the call was waiting at the decision point when it was written (W5-184)", async () => {
    const one = await ready(agent(100, "decided-after"));
    let reached = (): void => undefined;
    const atDecision = new Promise<void>((done) => (reached = done));
    let release = (): void => undefined;
    atTheDecision = { reached, release: new Promise<void>((done) => (release = done)) };
    const call = op(one, "connect", { attach: "http://127.0.0.1:9555" });
    await atDecision;
    expect(existsSync(stopPath(state)), "a stop left over").toBe(false);
    writeStop(state, { by: "yam stop" });
    release();
    expect((await call).error?.code).toBe("ACCESS_STOPPED");
    expect((await resume()).status).toBe(200);
  });

  /*
   * A resume lifts the stop it was shown, and never one made after it (W5-390).
   * A person's resume is a request to the broker; a stop is written on disk at
   * once by whoever makes it. So a resume that reached a busy broker after the
   * person's next ^x lifted that newer stop: their last word was "stop", and
   * the agents could act. The resume now says which stop it lifts — when it
   * was made, as the person's view read it from disk — and one made later
   * stays in force. Shown failing by the resume route as it was: the late
   * resume answered 200 and took the newer stop off the disk.
   */
  it("leaves in force a stop made after the one a person's resume lifts, though the resume reaches the broker after it (W5-390)", async () => {
    const one = await ready(agent(100, "stopped-again"));
    const shown = writeStop(state, { by: "You (yam access watch)" }).at!;
    // The trigger's notice keeps the stop as it was made: its time too.
    expect((await accessBroker(person(), "POST", "/access/stop", { written: shown })).status).toBe(200);
    expect(readStop(state).at).toBe(shown);
    // The person resumes, and stops again before the broker reads the resume.
    const newer = writeStop(state, { by: "You (yam access watch)", now: Date.parse(shown) + 1_000 }).at!;
    const late = await accessBroker(person(), "POST", "/access/resume", { at: shown });
    expect(late.status).toBe(409);
    expect(JSON.stringify(late.body)).toContain("stopped again after you chose to resume");
    expect(readStop(state)).toMatchObject({ global: true, at: newer });
    expect((await op(one, "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    // A resume of the stop in force lifts it.
    expect((await accessBroker(person(), "POST", "/access/resume", { at: newer })).status).toBe(200);
    expect(existsSync(stopPath(state))).toBe(false);
  });

  /*
   * And a resume that names no stop lifts none made with its time (W5-392).
   * W5-390 held only where the resume said which stop it lifts: one that said
   * nothing — the app's and the tray's, through the service, until then, and
   * still an older yam's or a person's own program's — lifted whatever was in
   * force, a stop made after the person chose to resume too. Every way Yam
   * resumes now names the stop; the broker, which every resume reaches, keeps
   * the rule for one that does not. A stop with no time (one that could not be
   * read) is still lifted, or nothing could lift it. Shown failing by the
   * resume route as W5-390 left it: the unnamed resume answered 200.
   */
  it("leaves a stop in force for a resume that does not name it, and says how to resume (W5-392)", async () => {
    const one = await ready(agent(100, "unnamed-resume"));
    const made = writeStop(state, { by: "You (Yam, with the stop keys)" }).at!;
    for (const body of [{}, { agent: await idOf(one) }, { at: "not a time" }]) {
      const unnamed = await accessBroker(person(), "POST", "/access/resume", body);
      expect(unnamed.status, JSON.stringify(body)).toBe(409);
      expect((unnamed.body as { error?: { code?: string; message?: string } }).error).toMatchObject({
        code: "STALE_REFERENCE",
        message:
          "Agents stay stopped: this resume did not say which stop it lifts, so it could have lifted a stop made after you chose to resume. Let agents act again from Yam's Access, its icon in the tray, or yam access resume.",
      });
      expect(readStop(state)).toMatchObject({ global: true, at: made });
    }
    expect((await op(one, "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    expect((await accessBroker(person(), "POST", "/access/resume", { at: made })).status).toBe(200);
    // Nothing stopped: a resume that names nothing has nothing to lift, and is answered.
    expect((await accessBroker(person(), "POST", "/access/resume", {})).status).toBe(200);
  });

  it("cancels a stopped agent's running call, which says its outcome is unknown, and passes the adapter its signal", async () => {
    const one = await ready(agent(100, "running"));
    const session = (await op(one, "connect", { url: "https://example.com/" })).result!.sessionId!;
    const running = op(one, "act", { session, action: "navigate", args: { url: "https://example.com/slow" } });
    while (slowAct === undefined) await new Promise((done) => setTimeout(done, 5));
    const began = Date.now();
    await accessBroker(person(), "POST", "/access/stop", {});
    const answer = await running;
    expect(Date.now() - began).toBeLessThan(1_000);
    expect(answer.error).toMatchObject({ code: "OUTCOME_UNKNOWN", message: expect.stringContaining("stopped while this was running") });
    expect(signals.at(-1)?.aborted).toBe(true);
    slowAct();
    slowAct = undefined;
    await resume();
    await op(one, "close", { session });
  });

  it("releases agents' holds so the person can take any target, and revokes what they were allowed for a while", async () => {
    const one = await ready(agent(100, "holder"));
    const session = (await op(one, "connect", { app: "Notes", adapter: DESKTOP })).result!.sessionId!;
    expect((await op(one, "control", { session, action: "take" })).status).toBe("succeeded");
    // A time-boxed approval for this agent, the way an answered request makes one.
    const made = (await accessBroker(one, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["python3"] }], reason: "x" })).body as {
      request: { id: string };
    };
    expect((await accessBroker(person(), "POST", `/access/requests/${made.request.id}/approve`, { until: "2h" })).status).toBe(200);
    const grantsOf = async (): Promise<string[]> =>
      ((await accessBroker(one, "GET", "/access")).body as { grants: Array<{ origin: string }> }).grants.map((one) => one.origin);
    expect(await grantsOf()).toContain("approval");

    await accessBroker(person(), "POST", "/access/stop", {});
    expect((await op(person(), "control", { session, action: "status" })).result?.holder).toBeUndefined();
    await resume();
    // The approval was temporary and is gone; the launch grants from its configuration are not.
    expect(await grantsOf()).not.toContain("approval");
    expect(await grantsOf()).toContain("launch");
    await op(one, "close", { session });
  });

  /*
   * W1B-13, for one agent. `yam stop --agent` writes the agent's id into the
   * file and gives up on a broker that does not answer in two seconds. The
   * broker did nothing more about it: it refused that connection, but kept
   * its hold, kept what it was allowed for a while, logged nothing, and the
   * same agent introduced again was not stopped, because only the route named
   * its configuration (W1B-05). Nothing here calls the stop route: the file
   * is written as `yam stop` writes it, and the broker finds it.
   */
  /*
   * W1B-13, once. A trigger writes the file and then tells the broker. A
   * broker that read the file in between did the stop then, and did it again
   * when it was told: two entries in the audit, two events for every view.
   * The same for one agent, whose stop names its connection and its
   * configuration.
   */
  it("does a stop once, though it reads the file before the trigger tells it (W1B-13)", async () => {
    const logged = (): number =>
      (existsSync(join(state, "audit")) ? readdirSync(join(state, "audit")) : [])
        .filter((name) => name.endsWith(".jsonl"))
        .reduce((count, name) => count + readFileSync(join(state, "audit", name), "utf8").split("\n").filter((line) => line.includes('"access.stopped"')).length, 0);
    let before = logged();
    writeStop(state, { by: "yam stop" });
    expect((await op(agent(100, "once"), "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    expect((await accessBroker(unattributed(), "POST", "/access/stop", {})).status).toBe(200);
    expect(logged() - before, "everyone's stop").toBe(1);
    expect((await resume()).status).toBe(200);

    const one = await ready(agent(100, "once-alone"));
    const id = await idOf(one);
    before = logged();
    writeStop(state, { agent: id, by: "yam stop" });
    expect((await op(one, "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    expect((await accessBroker(unattributed(), "POST", "/access/stop", { agent: id })).status).toBe(200);
    expect(logged() - before, "one agent's stop").toBe(1);
    expect((await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: id })).status).toBe(200);
    expect(readStop(state)).toEqual({ global: false, agents: [] });
  });

  it("does all of one agent's stop that it only finds on disk, its configuration included (W1B-13)", async () => {
    const one = await ready(agent(100, "from-disk"));
    const id = await idOf(one);
    // The same agent, introduced again, holds a target: the stop names the first connection.
    const twin = await ready(agent(100, "from-disk"));
    const session = (await op(twin, "connect", { app: "Notes", adapter: DESKTOP })).result!.sessionId!;
    expect((await op(twin, "control", { session, action: "take" })).status).toBe("succeeded");
    const made = (await accessBroker(one, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["python3"] }], reason: "x" })).body as {
      request: { id: string };
    };
    expect((await accessBroker(person(), "POST", `/access/requests/${made.request.id}/approve`, { until: "2h" })).status).toBe(200);

    writeStop(state, { agent: id, by: "yam stop" });
    const until = Date.now() + 5_000;
    while (readStop(state).agents.length < 2) {
      if (Date.now() > until) throw new Error("the broker never acted on the stop it found on disk");
      await new Promise((done) => setTimeout(done, 25));
    }
    expect((await op(person(), "control", { session, action: "status" })).result?.holder, "the agent's other connection kept its hold").toBeUndefined();
    expect((await op(agent(100, "from-disk"), "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");
    expect((await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: id })).status).toBe(200);
    const grants = ((await accessBroker(one, "GET", "/access")).body as { grants: Array<{ origin: string }> }).grants.map((grant) => grant.origin);
    expect(grants, "an approval for a while outlived the stop").not.toContain("approval");
    expect(readStop(state)).toEqual({ global: false, agents: [] });
    await op(twin, "close", { session });
  });

  /*
   * W2-19, from the wave 2 re-check of W1B-13 crossed with pairing (recheck-a,
   * V2A-01, 2026-10-10). A stop may name a paired agent's record (`a_…`),
   * which is how a person stops it under any name it connects by (PA-16), and
   * its next calls were refused. But the broker found the running calls to
   * cancel and the approvals to revoke by connection and by configuration,
   * which a record is neither: the paired agent's running call went on, and
   * what it was allowed for an hour outlived the stop — through the route and
   * found on disk alike.
   */
  it("does all of a stop that names a paired agent's record: its running call, its approvals for a while, its holds (W2-19)", async () => {
    for (const trigger of ["the route", "the file"] as const) {
      const made = (await accessBroker(person(), "POST", "/access/agents", { name: `paired, stopped by ${trigger}` })).body as { agent: { id: string }; credential: string };
      const record = made.agent.id;
      const address = agent(100, "whatever its client says");
      // Paired, its configuration is keyed by its record: that is the one a person confirms (D10).
      const one = await ready({ ...address, hello: { ...address.hello, credential: made.credential } });
      // A hold, an approval for an hour, and a call running when the stop comes.
      const held = (await op(one, "connect", { app: "Notes", adapter: DESKTOP })).result!.sessionId!;
      expect((await op(one, "control", { session: held, action: "take" })).status).toBe("succeeded");
      const asked = (await accessBroker(one, "POST", "/access/requests", { asks: [{ permission: "program.start", scope: ["python3"] }], reason: "x" })).body as {
        request: { id: string };
      };
      expect((await accessBroker(person(), "POST", `/access/requests/${asked.request.id}/approve`, { until: "1h" })).status).toBe(200);
      const grantsOf = async (): Promise<string[]> =>
        ((await accessBroker(one, "GET", "/access")).body as { grants: Array<{ origin: string }> }).grants.map((grant) => grant.origin);
      expect(await grantsOf()).toContain("approval");
      const web = (await op(one, "connect", { url: "https://example.com/" })).result!.sessionId!;
      try {
        const running = op(one, "act", { session: web, action: "navigate", args: { url: "https://example.com/slow" } });
        while (slowAct === undefined) await new Promise((done) => setTimeout(done, 5));

        if (trigger === "the route") await accessBroker(person(), "POST", "/access/stop", { agent: record });
        else writeStop(state, { agent: record, by: "yam stop" });
        const answer = await Promise.race([running, new Promise<Answer>((done) => setTimeout(() => done({ status: "still running three seconds after the stop" }), 3_000))]);
        expect(answer.error?.code ?? answer.status, `${trigger}: the paired agent's running call`).toBe("OUTCOME_UNKNOWN");
        expect(signals.at(-1)?.aborted, `${trigger}: the adapter's signal`).toBe(true);
        expect((await op(person(), "control", { session: held, action: "status" })).result?.holder, `${trigger}: its hold`).toBeUndefined();
        expect((await op(one, "connect", { url: "https://example.com/" })).error?.code).toBe("ACCESS_STOPPED");

        expect((await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: record })).status).toBe(200);
        expect(await grantsOf(), `${trigger}: an approval for a while outlived the stop`).not.toContain("approval");
      } finally {
        slowAct?.();
        slowAct = undefined;
        await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: record });
        await op(one, "close", { session: held });
        await op(one, "close", { session: web });
      }
    }
  });

  it("suspends a persistent grant while stopped, and it holds again after resume", async () => {
    const one = await ready(agent(100, "persistent"));
    const id = await idOf(one);
    writePolicy(state, [
      {
        id: "g_persistent",
        principal: id,
        permission: "program.start",
        scope: ["python3"],
        effect: "allow",
        lifetime: { kind: "always" },
        attendance: "attended",
        origin: "policy",
        createdBy: "You (terminal)",
        createdAt: "2026-10-05T00:00:00Z",
      },
    ]);
    try {
      const decided = async (): Promise<string> => {
        const { connection } = await helloBroker(one);
        const response = await fetch(`${broker.url}/decide`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
          body: JSON.stringify({ permission: "program.start", target: "python3" }),
        });
        return ((await response.json()) as { effect: string; code?: string }).code ?? "allow";
      };
      expect(await decided()).toBe("allow");
      await accessBroker(person(), "POST", "/access/stop", {});
      expect(await decided()).toBe("ACCESS_STOPPED");
      await resume();
      expect(await decided()).toBe("allow");
    } finally {
      writePolicy(state, []);
    }
  });

  /* What a person allows, as `yam access grant` and the app's *Allow an agent to do something* do: answers its id. */
  const grantAsPerson = async (body: Record<string, unknown>): Promise<string> => {
    const made = await accessBroker(person(), "POST", "/access/grants", body);
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    return (made.body as { grant: { id: string } }).grant.id;
  };
  /* Every grant a person reads, by id: the person's status. */
  const personsGrants = async (): Promise<string[]> =>
    ((await accessBroker(person(), "GET", "/access")).body as { grants: Array<{ id: string }> }).grants.map((one) => one.id);
  const policyGrants = (): string[] => readPolicy(state).grants.map((one) => one.id);
  const configurationOf = async (id: string): Promise<string> =>
    ((await accessBroker(person(), "GET", "/access/agents")).body as { agents: Array<{ id: string; configuration?: string }> }).agents.find((one) => one.id === id)!.configuration!;
  /* What the decision point answers an agent, as a project's run asks it. */
  const decision = async (address: Parameters<typeof helloBroker>[0], permission: string, target: string): Promise<string> => {
    const { connection } = await helloBroker(address);
    const response = await fetch(`${broker.url}/decide`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
      body: JSON.stringify({ permission, target }),
    });
    return ((await response.json()) as { effect: string; code?: string }).code ?? "allow";
  };
  /* The last stop the audit has, as it was written. */
  const lastStopped = (): Record<string, unknown> | undefined =>
    readdirSync(join(state, "audit"))
      .filter((name) => name.endsWith(".jsonl"))
      .sort()
      .flatMap((name) => readFileSync(join(state, "audit", name), "utf8").split("\n"))
      .filter((line) => line.includes('"access.stopped"'))
      .map((line) => (JSON.parse(line) as { detail: Record<string, unknown> }).detail)
      .at(-1);

  /*
   * W2U-06, from the wave 2U verification's review of the stop banner (sheet
   * review N3). Design §8 step 4 takes back the stopped principals' grants for
   * a while and suspends their lasting ones, and the app's banner tells the
   * person so. The broker took back only what answering a request had made,
   * which lives in memory: a person's own grant for an hour — `yam access
   * grant --until 1h`, the app's *Allow an agent to do something* — lives in
   * the policy, was only suspended by the stop, and held again after Resume.
   */
  it("takes back a person's own grants for a while at a stop, from the policy too, and only suspends a lasting one (W2U-06)", async () => {
    const one = await ready(agent(100, "allowed-for-a-while"));
    const id = await idOf(one);
    const configuration = await configurationOf(id);
    const made = (await accessBroker(person(), "POST", "/access/agents", { name: "allowed always" })).body as { agent: { id: string }; credential: string };
    const address = await ready(agent(100, "allowed always"));
    const paired = { ...address, hello: { ...address.hello, credential: made.credential } };
    // For a while, to every principal a grant can name: a connection, a configuration, every agent, and scripts.
    const forAWhile = [
      await grantAsPerson({ permission: "program.start", scope: ["python3"], agent: id, until: "1h" }),
      await grantAsPerson({ permission: "program.start", scope: ["perl"], agent: configuration, until: "2h" }),
      await grantAsPerson({ permission: "program.start", scope: ["ruby"], agent: "*", until: "1h" }),
      await grantAsPerson({ permission: "app.drive", scope: ["Yam"], agent: "unattributed", until: "30m" }),
    ];
    // What lasts: a paired agent's always, and a refusal for a while, which a stop never takes back — that would raise access.
    const lasting = await grantAsPerson({ permission: "program.start", scope: ["tail"], agent: made.agent.id, until: "always" });
    const refusal: Grant = {
      id: "g_refusal_for_a_while",
      principal: id,
      permission: "program.start",
      scope: ["rm"],
      effect: "deny",
      lifetime: { kind: "until", until: new Date(Date.now() + 3_600_000).toISOString() },
      attendance: "attended",
      origin: "policy",
      createdBy: "You (terminal)",
      createdAt: new Date().toISOString(),
    };
    writePolicy(state, [...readPolicy(state).grants, refusal]);
    const watching = new AbortController();
    try {
      for (const program of ["python3", "perl", "ruby", "tail"]) expect(await decision(program === "tail" ? paired : one, "program.start", program), program).toBe("allow");
      expect(await personsGrants()).toEqual(expect.arrayContaining([...forAWhile, lasting, refusal.id]));

      // A person's view hears the stop, and what it took back.
      const view = await openAccessEvents(person(), watching.signal);
      expect(view.status).toBe(200);
      let heard = "";
      void (async () => {
        const decoder = new TextDecoder();
        for await (const chunk of view.body as unknown as AsyncIterable<Uint8Array>) heard += decoder.decode(chunk, { stream: true });
      })().catch(() => undefined);
      expect((await accessBroker(unattributed(), "POST", "/access/stop", {})).status).toBe(200);
      const told = (): { revoked?: string[] } | undefined => {
        const data = /event: access\.stopped\ndata: (.*)\n/.exec(heard)?.[1];
        return data === undefined ? undefined : (JSON.parse(data) as { revoked?: string[] });
      };
      const until = Date.now() + 5_000;
      while (told() === undefined && Date.now() < until) await new Promise((done) => setTimeout(done, 10));
      watching.abort();
      expect(told()?.revoked, "what the person's views were told the stop took back").toEqual(expect.arrayContaining(forAWhile));
      expect(lastStopped()?.["revoked"], "what the audit says the stop took back").toEqual(expect.arrayContaining(forAWhile));

      // Gone from what the person reads and from the policy itself; what lasts is there, and suspended.
      for (const [where, ids] of [["the person's status", await personsGrants()], ["policy.json", policyGrants()]] as const) {
        expect(ids.filter((each) => forAWhile.includes(each)), `${where}: a grant for a while outlived the stop`).toEqual([]);
        expect(ids, where).toEqual(expect.arrayContaining([lasting, refusal.id]));
      }
      expect(await decision(paired, "program.start", "tail")).toBe("ACCESS_STOPPED");

      // And not back after the resume, when the lasting one holds again.
      expect((await resume()).status).toBe(200);
      for (const [where, ids] of [["the person's status", await personsGrants()], ["policy.json", policyGrants()]] as const) {
        expect(ids.filter((each) => forAWhile.includes(each)), `${where}: a grant for a while came back with the resume`).toEqual([]);
      }
      expect(((await accessBroker(one, "GET", "/access")).body as { grants: Array<{ id: string }> }).grants.map((each) => each.id)).not.toContain(forAWhile[0]);
      expect(await decision(paired, "program.start", "tail")).toBe("allow");
    } finally {
      watching.abort();
      writePolicy(state, []);
      await resume();
    }
  });

  /*
   * W2U-06, for one agent: its own grants for a while go — its connection's,
   * its configuration's — and not another agent's, every agent's or scripts',
   * which name principals this stop did not stop.
   */
  it("takes back only the stopped agent's grants for a while when one agent is stopped (W2U-06)", async () => {
    const stopped = await ready(agent(100, "stopped-alone-for-a-while"));
    const id = await idOf(stopped);
    const theirs = [
      await grantAsPerson({ permission: "program.start", scope: ["python3"], agent: id, until: "1h" }),
      await grantAsPerson({ permission: "program.start", scope: ["perl"], agent: await configurationOf(id), until: "1h" }),
    ];
    const others = [
      await grantAsPerson({ permission: "program.start", scope: ["python3"], agent: await idOf(agent(200, "left-alone-for-a-while")), until: "1h" }),
      await grantAsPerson({ permission: "program.start", scope: ["ruby"], agent: "*", until: "1h" }),
      await grantAsPerson({ permission: "app.drive", scope: ["Yam"], agent: "unattributed", until: "30m" }),
    ];
    try {
      expect((await accessBroker(unattributed(), "POST", "/access/stop", { agent: id })).status).toBe(200);
      for (const [where, ids] of [["the person's status", await personsGrants()], ["policy.json", policyGrants()]] as const) {
        expect(ids.filter((each) => theirs.includes(each)), `${where}: the stopped agent's grant for a while outlived its stop`).toEqual([]);
        expect(ids, `${where}: a grant of a principal nobody stopped was taken back`).toEqual(expect.arrayContaining(others));
      }
      expect(lastStopped()?.["revoked"]).toEqual(expect.arrayContaining(theirs));
      expect((await accessBroker(person(), "POST", "/access/resume", { at: readStop(state).at, agent: id })).status).toBe(200);
      expect((await personsGrants()).filter((each) => theirs.includes(each))).toEqual([]);
    } finally {
      writePolicy(state, []);
      await resume();
    }
  });

  /*
   * W2U-68, from the W2U-06 fix's report. A stop refuses what would touch the
   * display or start a program to anyone but the app (PA-08, design §5.2, §8
   * step 1), and the decision point counted computer control, program starts
   * and runs. Driving an application through its accessibility interface is
   * none of these by the catalogue's flag: a script — or the person's
   * terminal, which an agent's shell can pass for (§3.4) — opened a desktop
   * session through a stop, and acted in one already open, which no check
   * covers at all.
   */
  it("refuses anyone but the app an application, or a browser already running, while every agent is stopped, and leaves Yam's own browser alone (W2U-68)", async () => {
    const opened: string[] = [];
    const open = async (as: Parameters<typeof callBroker>[0], args: Record<string, unknown>): Promise<Answer> => {
      const answer = await op(as, "connect", args);
      if (answer.result?.sessionId !== undefined) opened.push(answer.result.sessionId);
      return answer;
    };
    // Before the stop, a script has an application, a browser that was already running, and a page in Yam's own browser.
    const app = (await open(unattributed(), { app: "Notes", adapter: DESKTOP })).result!.sessionId!;
    /*
     * Yam 0.2.13 (spec §3.2): a loopback browser the script did not start is the
     * person's own and is asked about, so the person names this one for scripts
     * first; the twin case below has the script's join of it without a grant.
     */
    const named = await accessBroker(person(), "POST", "/access/grants", { permission: "web.attach", scope: ["http://127.0.0.1:9222"], agent: "unattributed", until: "15m" });
    expect(named.status, JSON.stringify(named.body)).toBe(200);
    const joined = (await open(unattributed(), { attach: "http://127.0.0.1:9222" })).result!.sessionId!;
    const page = (await open(unattributed(), { url: "https://example.com/" })).result!.sessionId!;
    try {
      expect((await accessBroker(unattributed(), "POST", "/access/stop", {})).status).toBe(200);
      const before = reached.length;
      const refused: Array<[string, Parameters<typeof callBroker>[0], "connect" | "act", Record<string, unknown>]> = [
        ["a script opens an application", unattributed(), "connect", { app: "TextEdit", adapter: DESKTOP }],
        ["a script presses a key in the application it has open", unattributed(), "act", { session: app, action: "press", args: { key: "Enter" } }],
        ["the person's terminal presses a key in it", person(), "act", { session: app, action: "press", args: { key: "Enter" } }],
        ["a script joins a browser already running", unattributed(), "connect", { attach: "http://127.0.0.1:9223" }],
        ["a script presses a key in the browser it joined", unattributed(), "act", { session: joined, action: "press", args: { key: "Enter" } }],
      ];
      for (const [what, as, operation, args] of refused) {
        const answer = operation === "connect" ? await open(as, args) : await op(as, operation, args);
        expect(answer.error?.code ?? answer.status, what).toBe("ACCESS_STOPPED");
      }
      expect(reached.slice(before), "what the stop refused reached the adapter").toEqual([]);
      // Yam's own browser, whose pages reach nothing on the person's display, works as it did (D4).
      expect((await op(unattributed(), "act", { session: page, action: "navigate", args: { url: "https://example.com/next" } })).status).toBe("succeeded");
      // Looking is not acting, and the person may take any target (§8 step 5).
      expect((await op(unattributed(), "snapshot", { session: app })).status).toBe("succeeded");
      expect((await op(person(), "control", { session: app, action: "take" })).status).toBe("succeeded");
      await op(person(), "control", { session: app, action: "release" });
    } finally {
      await resume();
    }
    // And after the resume the script drives its application again.
    expect((await op(unattributed(), "act", { session: app, action: "press", args: { key: "Enter" } })).status).toBe("succeeded");
    for (const session of opened) await op(person(), "close", { session });
    await accessBroker(person(), "DELETE", `/access/grants/${(named.body as { grant: { id: string } }).grant.id}`);
  });

  // Yam 0.2.13 (spec §3.2, §7: "web.attach's allowed on loopback"): a script's join of a loopback browser it did not start, with no grant naming it, is asked about, not done; with nobody to answer, refused.
  it("does not join a script to the person's own loopback browser unasked (0.2.13)", async () => {
    const before = reached.length;
    const answer = await op(unattributed(), "connect", { attach: "http://127.0.0.1:9222" });
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.code).not.toBe("ACCESS_STOPPED");
    expect(reached.slice(before)).toEqual([]);
  });

  /*
   * Every trigger reaches the driver helpers without the broker (design §8),
   * tested now with a fake helper: registered with its pid and its start, as
   * a helper registers itself (W2U-64), and it records the signal.
   */
  it.skipIf(process.platform === "win32")("signals every registered driver helper directly", async () => {
    const heard = join(state, "heard");
    const helper = spawn(
      process.execPath,
      [
        "-e",
        `const fs = require("node:fs");
         process.on("SIGUSR2", () => { fs.writeFileSync(process.argv[1], "released everything"); process.exit(0); });
         console.log("ready"); setInterval(() => {}, 1000);`,
        heard,
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    try {
      await new Promise((done) => helper.stdout.once("data", done));
      const { processStart } = await import("../src/index.js");
      const start = await processStart(helper.pid!);
      expect(start, "the process table could not read the helper's start").toBeDefined();
      registerHelper(state, { pid: helper.pid!, kind: "fake", startedAt: new Date().toISOString(), start: start! });
      writeStop(state, { by: "yam stop" });
      expect(await signalHelpers(state)).toEqual([helper.pid]);
      const until = Date.now() + 5_000;
      while (!existsSync(heard) && Date.now() < until) await new Promise((done) => setTimeout(done, 10));
      expect(readFileSync(heard, "utf8")).toBe("released everything");
    } finally {
      helper.kill();
      writeResume(state, {});
    }
  });

  /*
   * W2U-64: a helper's record names a pid. A helper that was killed, or that
   * exited without removing its record, left one naming a pid the system then
   * gives to whatever process comes next — and a stop signalled that process:
   * SIGUSR2, which ends a process that does not take it. A `sleep` holds the
   * pid here, and the record is one a helper with another start left.
   */
  it.skipIf(process.platform === "win32")("never signals a process that is not the helper its record names, and removes the record (W2U-64)", async () => {
    const own = mkdtempSync(join(tmpdir(), "yam-stop-"));
    const bystander = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
    try {
      await new Promise((done) => bystander.once("spawn", done));
      const pid = bystander.pid!;
      const record = join(own, "helpers", `${String(pid)}.json`);
      mkdirSync(join(own, "helpers"), { recursive: true, mode: 0o700 });
      writeFileSync(record, JSON.stringify({ pid, kind: "gone", startedAt: "2026-10-01T00:00:00.000Z", start: "1.000000" }), { mode: 0o600 });
      // And one that names nothing at all, which a stop removes without failing.
      const nothing = join(own, "helpers", "nothing.json");
      writeFileSync(nothing, "null\n", { mode: 0o600 });
      expect(await signalHelpers(own), "a stop signalled a process that is not the helper its record names").toEqual([]);
      await new Promise((done) => setTimeout(done, 500));
      expect(bystander.signalCode, "the process that has the pid now was ended").toBeNull();
      expect(bystander.exitCode).toBeNull();
      expect(existsSync(record), "the record of a helper that is gone was kept").toBe(false);
      expect(existsSync(nothing), "a record that names no helper was kept").toBe(false);
    } finally {
      bystander.kill();
      rmSync(own, { recursive: true, force: true });
    }
  });
});
