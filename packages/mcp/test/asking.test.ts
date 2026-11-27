/**
 * Ask, without hanging, without nagging, and without letting the agent answer
 * (PA-07, computer-control design §7; CA-F06), as a person meets it.
 *
 * An MCP agent whose server allows no program asks to start one. The person is
 * a real command line in the foreground of a terminal of its own — `yam access
 * watch`, or `yam access approve` — which the broker proves is not an agent's
 * (design §3.3). Each case runs against a broker of its own, so one case's
 * requests never count against another's.
 *
 * The agent declares HTTP, which has no host to lend (design §3.5): an agent
 * built into this test's own process would otherwise make every terminal the
 * test starts the agent's — which is the rule working, and not the case here.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema, type ClientCapabilities } from "@modelcontextprotocol/sdk/types.js";
import { connectToBroker } from "@svatah/yam";
import { buildMcpServer } from "../src/server.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const RUN_IN_PTY = join(ROOT, "packages", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";
const WAIT_MS = 4_000;

/* ── a broker of this case's own ─────────────────────────────────────────── */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const one of cleanups.splice(0).reverse()) await one();
});

/*
 * A registry of this file's own (PA-21): its person views must watch its own
 * brokers, not every broker on the machine — another suite's agents would
 * otherwise be asked rather than refused.
 */
let registry = "";

async function freshBroker(wait = WAIT_MS): Promise<void> {
  const state = mkdtempSync(join(tmpdir(), "yam-asking-"));
  registry = join(state, "registry");
  const before = { dir: process.env["YAM_BROKER_STATE_DIR"], wait: process.env["YAM_BROKER_ASK_WAIT_MS"], harness: process.env["YAM_BROKER_HARNESS_WAIT_MS"] };
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
  process.env["YAM_BROKER_ASK_WAIT_MS"] = String(wait);
  // A call held for the person in its harness (I4) waits as long as one held for Yam's window, here.
  process.env["YAM_BROKER_HARNESS_WAIT_MS"] = String(wait);
  const broker = await connectToBroker(io, { registry });
  cleanups.push(() => {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
    rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    // The next case, and the next file in this worker, get this package's own broker back.
    if (before.dir === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
    else process.env["YAM_BROKER_STATE_DIR"] = before.dir;
    if (before.wait === undefined) delete process.env["YAM_BROKER_ASK_WAIT_MS"];
    else process.env["YAM_BROKER_ASK_WAIT_MS"] = before.wait;
    if (before.harness === undefined) delete process.env["YAM_BROKER_HARNESS_WAIT_MS"];
    else process.env["YAM_BROKER_HARNESS_WAIT_MS"] = before.harness;
  });
}

/* ── the agent ─────────────────────────────────────────────────────────────── */

type Answer = {
  status?: string;
  error?: { code?: string; message?: string; retryable?: boolean; next?: { kind?: string; sentence?: string; request?: string }; details?: { accessRequest?: { id: string } } };
  result?: { sessionId?: string };
  access?: { request: string; decision: string };
};

async function agent(name: string, options: { elicit?: () => void; capabilities?: ClientCapabilities } = {}) {
  const built = await buildMcpServer({ sessionId: `asking-${name}-${Date.now()}`, transport: "http", io, brokerRegistry: registry });
  const client = new Client({ name, version: "0" }, { capabilities: options.capabilities ?? (options.elicit === undefined ? {} : { elicitation: {} }) });
  if (options.elicit !== undefined) {
    // A client that answers everything it is asked itself, with a "yes" that is no answer Yam offered.
    client.setRequestHandler(ElicitRequestSchema, async () => {
      options.elicit!();
      return { action: "accept", content: { approve: true } };
    });
  }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
  const tool = async (tool: string, args: Record<string, unknown>): Promise<Answer> => {
    const result = (await client.callTool({ name: tool, arguments: args })) as { content: Array<{ type: string; text?: string }> };
    return JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Answer;
  };
  const close = async (): Promise<void> => {
    await client.close().catch(() => undefined);
    await built.close();
  };
  cleanups.push(close);
  /** A call that asks for progress, counting what it hears. */
  const withProgress = async (tool: string, args: Record<string, unknown>): Promise<{ answer: Answer; heard: number }> => {
    let heard = 0;
    const result = (await client.callTool({ name: tool, arguments: args }, undefined, {
      onprogress: () => (heard += 1),
      timeout: 60_000,
    })) as { content: Array<{ type: string; text?: string }> };
    return { answer: JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Answer, heard };
  };
  return { tool, close, withProgress };
}

const start = (program: string) => ({ app: program, adapter: "process" });

/* ── the person ────────────────────────────────────────────────────────────── */

/** `yam access …` in the foreground of a terminal of its own, as a person types it. */
function asPerson(args: readonly string[]): Promise<string> {
  return new Promise((done) => {
    const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (out += String(chunk)));
    const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);
    child.on("exit", () => {
      clearTimeout(timer);
      done(out);
    });
  });
}

/** `yam access watch`, kept open, with keys to press. */
async function watching(): Promise<{ output: () => string; press: (key: string) => void; seen: (text: string) => Promise<void> }> {
  const child: ChildProcessWithoutNullStreams = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { stdio: "pipe" });
  let out = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  child.stderr.on("data", (chunk) => (out += String(chunk)));
  cleanups.push(async () => {
    child.stdin.write("q");
    child.stdin.end();
    await new Promise((done) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        done(undefined);
      }, 3_000);
      child.on("exit", () => {
        clearTimeout(timer);
        done(undefined);
      });
    });
  });
  const seen = async (text: string): Promise<void> => {
    const until = Date.now() + 15_000;
    while (!out.includes(text)) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { output: () => out, press: (key) => {
      child.stdin.write(key);
      // An answer that allows waits for Return, at least 500 ms after its key (YB-57); `n` answers alone.
      if (/^[otAhN]$/.test(key)) setTimeout(() => child.stdin.write("\r"), 700);
    }, seen };
}

/* Who would answer, not which flag to set (W6H-D4): with nobody to ask, the person's permission is what is missing. */
const PROGRAM_REFUSAL = (program: string): string => `This needs a person's permission: start "${program}".`;

describe.skipIf(!posix)("asking a person (PA-07)", () => {
  /*
   * With no person view the refusal is immediate, today's message word for
   * word, with a sentence to pass on — and the request it made can still be
   * answered, after which the same call goes through and a different one does
   * not.
   */
  it("refuses at once with nobody watching, and the request stays answerable from a person's terminal", async () => {
    await freshBroker();
    const asker = await agent("no-view");
    const began = Date.now();
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(Date.now() - began).toBeLessThan(WAIT_MS);
    expect(refused.status).toBe("refused");
    expect(refused.error?.message).toBe(PROGRAM_REFUSAL("bash"));
    expect(refused.error?.next?.kind).toBe("tell-person");
    expect(refused.error?.next?.sentence).toContain("yam access watch");
    const id = refused.error?.details?.accessRequest?.id;
    expect(id).toMatch(/^ar_/);

    expect(await asPerson(["requests"])).toContain(id);
    expect(await asPerson(["approve", id!])).toContain(`Approved ${id}`);
    const allowed = await asker.tool("surface_connect", start("bash"));
    expect(allowed.status, JSON.stringify(allowed)).toBe("succeeded");
    await asker.tool("surface_close", { session: allowed.result!.sessionId });
    const different = await asker.tool("surface_connect", start("sh"));
    expect(different.status).toBe("refused");
  }, 60_000);

  /*
   * With `yam access watch` open: approved within the wait, the waiting call
   * goes through; left past the wait, the call is refused with the request,
   * and approving it once lets the next identical call through — once, and
   * not a different call.
   */
  it("with yam access watch open, an approval within the wait lets the waiting call through, and one after it only the same call, once", async () => {
    await freshBroker();
    const view = await watching();
    const asker = await agent("watched");

    const waiting = asker.tool("surface_connect", start("bash"));
    await view.seen("start bash");
    view.press("t");
    const through = await waiting;
    expect(through.status, JSON.stringify(through)).toBe("succeeded");
    expect(through.access?.decision).toBe("approved");
    await asker.tool("surface_close", { session: through.result!.sessionId });

    const began = Date.now();
    const lapsed = await asker.tool("surface_connect", start("sh"));
    expect(Date.now() - began).toBeGreaterThanOrEqual(WAIT_MS - 200);
    expect(lapsed.status).toBe("refused");
    expect(lapsed.error?.retryable).toBe(true);
    expect(lapsed.error?.next).toMatchObject({ kind: "wait-for-person", checkWith: "access_status" });
    expect(lapsed.error?.message?.startsWith(`Yam asked the person to let watched start sh (request ${lapsed.error!.next!.request!}). Nothing was done. `)).toBe(true);
    expect(lapsed.error?.message).toMatch(/Nothing was done\. Once the person has answered \(access_status shows it\), make this call again: their answer is kept for it until \d\d:\d\d, so they are not asked again\.$/);
    view.press("o");
    await view.seen("Allowed once: watched may start sh.");
    const once = await asker.tool("surface_connect", start("sh"));
    expect(once.status, JSON.stringify(once)).toBe("succeeded");
    await asker.tool("surface_close", { session: once.result!.sessionId });
    // Once is once: the same call again is asked again, and refused when nobody answers.
    const again = await asker.tool("surface_connect", start("sh"));
    expect(again.status).toBe("refused");
  }, 90_000);

  /*
   * Without nagging: three waiting per agent configuration, so a fourth — and
   * a reconnected copy of the same agent — makes no new request.
   */
  it("refuses a fourth request from one agent, and from a reconnected copy of it, without asking", async () => {
    await freshBroker();
    const first = await agent("quota");
    for (const program of ["python3", "perl", "ruby"]) {
      expect((await first.tool("surface_connect", start(program))).status).toBe("refused");
    }
    const fourth = await first.tool("surface_connect", start("node"));
    expect(fourth.status).toBe("refused");
    // Today's message, word for word, with nobody watching; and no new request behind it.
    expect(fourth.error?.message).toBe(PROGRAM_REFUSAL("node"));
    await first.close();
    const again = await agent("quota");
    expect((await again.tool("surface_connect", start("tclsh"))).status).toBe("refused");
    const listed = await asPerson(["requests", "--json"]);
    const requests = (JSON.parse(listed.slice(listed.indexOf("{"))) as { requests: Array<{ preview: string[] }> }).requests;
    expect(requests.map((one) => one.preview[0]).sort()).toEqual(["start perl", "start python3", "start ruby"]);
  }, 60_000);

  /*
   * A client that cannot show a form is never asked one (design §7.5): one
   * with URL mode alone, that would accept anything it is shown, is offered
   * only a link, and its answer grants nothing; its call is still waiting on
   * the person.
   */
  it("never asks a form of a client without form support, so its own answer grants nothing", async () => {
    await freshBroker();
    let asked = 0;
    const asker = await agent("elicits", { elicit: () => (asked += 1), capabilities: { elicitation: { url: {} } } });
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(refused.status).toBe("refused");
    // The link, once, and no form; sent beside the answer, so it may come just after it.
    for (const until = Date.now() + 2_000; asked === 0 && Date.now() < until; ) await new Promise((done) => setTimeout(done, 25));
    expect(asked).toBe(1);
    const id = refused.error!.details!.accessRequest!.id;
    const status = await asker.tool("access_status", {});
    expect(JSON.stringify(status)).toContain(id);
    expect((status as unknown as { requests: Array<{ id: string; status: string }> }).requests.find((one) => one.id === id)?.status).toBe("pending");
    expect((await asker.tool("surface_connect", start("bash"))).status).toBe("refused");
  }, 60_000);

  /*
   * Its harness twin (D1): a client with a bare `elicitation: {}` can show a
   * form, so its person is asked there. A form answered with anything but one
   * of Yam's answers — here a "yes" Yam never offered — sends nothing: the
   * request still waits for the person, and the call is refused when the
   * hold ends.
   */
  it("asks a client with a bare elicitation its form, and an answer that is none of Yam's grants nothing", async () => {
    await freshBroker();
    let asked = 0;
    const asker = await agent("elicits-bare", { elicit: () => (asked += 1) });
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(refused.status).toBe("refused");
    expect(asked).toBe(1);
    const id = refused.error!.details!.accessRequest!.id;
    const status = await asker.tool("access_status", {});
    expect(JSON.stringify(status)).toContain(id);
    expect((status as unknown as { requests: Array<{ id: string; status: string }> }).requests.find((one) => one.id === id)?.status).toBe("pending");
    expect((await asker.tool("surface_connect", start("bash"))).status).toBe("refused");
  }, 60_000);

  /*
   * A call that waits tells its client it is alive (design §7.3): a client
   * that gave a progress token hears from the server every five seconds.
   */
  it("sends progress while a call waits for the person, to a client that asked for it", async () => {
    await freshBroker(12_000);
    await watching();
    const asker = await agent("patient");
    const { answer, heard } = await asker.withProgress("surface_connect", start("bash"));
    expect(answer.error?.next?.kind).toBe("wait-for-person");
    expect(heard).toBeGreaterThanOrEqual(2);
  }, 60_000);

  it("lets an agent ask, once, for what a task needs, with its reason shown as its words", async () => {
    await freshBroker();
    const asker = await agent("planner");
    const made = (await asker.tool("access_request", {
      asks: [{ permission: "program.start", scope: ["bash"] }],
      reason: "run the build to check it",
    })) as unknown as { request: { id: string; reason: { text: string; by: string } }; next: { kind: string } };
    expect(made.request.reason).toEqual({ text: "run the build to check it", by: "agent" });
    expect(made.next.kind).toBe("tell-person");
    const listed = await asPerson(["requests"]);
    expect(listed).toContain(made.request.id);
    expect(listed).toContain("in its words: “run the build to check it”");
  }, 60_000);

  it("says, not drops, an until the agent named: the person chooses how long (HM-07)", async () => {
    await freshBroker();
    const asker = await agent("timer");
    const made = (await asker.tool("access_request", {
      asks: [{ permission: "program.start", scope: ["bash"] }],
      until: "1h",
      reason: "run the build for an hour",
    })) as unknown as { request: { id: string }; untilNotTaken?: string };
    expect(made.request.id).toBeTruthy();
    expect(made.untilNotTaken).toBe('until "1h" was not taken: the person chooses how long when they answer.');
  }, 60_000);

  /*
   * W1B-09: the watch answered whichever request was first when a key
   * arrived, not the one the person was reading. A request that took the
   * place of another — answered elsewhere, or withdrawn by the agent the
   * moment before — took the key meant for that one.
   */
  it("does not let a key meant for one request answer another that just took its place", async () => {
    await freshBroker();
    const view = await watching();
    const asker = await agent("switcher");
    const ask = async (program: string): Promise<string> =>
      ((await asker.tool("access_request", { asks: [{ permission: "program.start", scope: [program] }], reason: `run ${program}` })) as unknown as {
        request: { id: string };
      }).request.id;
    const first = await ask("ls");
    const second = await ask("pwd");
    await view.seen("start ls");
    // The first is answered somewhere else; the second takes its place on screen.
    await asPerson(["deny", "--id", first, "--registry", registry]);
    await view.seen("start pwd");
    view.press("t");
    await view.seen("Another request just took the place of the one you were reading");
    const pending = JSON.parse(await asPerson(["requests", "--json", "--registry", registry])) as { requests: Array<{ id: string }> };
    expect(pending.requests.map((one) => one.id)).toEqual([second]);
    // Read, then answered: the key is the person's now.
    await new Promise((done) => setTimeout(done, 900));
    view.press("t");
    // The answer names what was allowed (W5-423): pwd, the second, not ls.
    await view.seen("Allowed until it disconnects: switcher may start pwd.");
  }, 60_000);

  /*
   * W1B-24, from the independent re-check of W1B-09 (2026-10-10): the guard
   * held only when one request replaced another on screen. A request that
   * went — withdrawn by the agent, or answered elsewhere — left nothing
   * shown, and the next to arrive was taken for a first request, so a key
   * pressed as it appeared answered it.
   */
  it("does not let a key answer a request that arrived just as the one before it went", async () => {
    await freshBroker();
    const view = await watching();
    const asker = await agent("withdrawer");
    const ask = async (program: string): Promise<string> =>
      ((await asker.tool("access_request", { asks: [{ permission: "program.start", scope: [program] }], reason: `run ${program}` })) as unknown as {
        request: { id: string };
      }).request.id;
    const first = await ask("ls");
    await view.seen("start ls");
    await asPerson(["deny", "--id", first, "--registry", registry]);
    await view.seen("Nothing is waiting for you.");
    const second = await ask("pwd");
    await view.seen("start pwd");
    view.press("t");
    await view.seen("Another request just took the place of the one you were reading");
    const pending = JSON.parse(await asPerson(["requests", "--json", "--registry", registry])) as { requests: Array<{ id: string }> };
    expect(pending.requests.map((one) => one.id)).toEqual([second]);
  }, 60_000);
});
