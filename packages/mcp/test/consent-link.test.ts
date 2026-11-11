/**
 * Consent the protocol can carry (PA-18, computer-control design §7.5;
 * CA-D08).
 *
 * A client that supports URL-mode elicitation (2025-11-25) and not form mode
 * is shown a link that opens Yam's own approval in the app. The link names the
 * request and nothing else: whatever the client answers, and whoever opens the
 * link, the person's answer still comes only from a person view. A client that
 * can show a form is an extension of its harness (the owner's requirement of
 * 2026-11-09, D1): its person is asked there, in a form and never by a link —
 * `harness-asks.test.ts` is that case. A client with neither gets today's
 * behaviour.
 *
 * Each case runs against a broker of its own, in a state directory and a
 * registry of its own (PA-21), as `asking.test.ts` does. The agent declares
 * HTTP, which has no host to lend (design §3.5).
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
import { approvalLink, buildMcpServer } from "../src/server.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const RUN_IN_PTY = join(ROOT, "packages", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";
const WAIT_MS = 4_000;
/** A second before the hold ends: the link and first progress come well inside it. */
const HELD_WELL_INSIDE_MS = WAIT_MS - 1_000;

/* ── a broker of this case's own ─────────────────────────────────────────── */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const one of cleanups.splice(0).reverse()) await one();
});

let registry = "";
let token = "";

async function freshBroker(): Promise<void> {
  const state = mkdtempSync(join(tmpdir(), "yam-consent-link-"));
  registry = join(state, "registry");
  const before = { dir: process.env["YAM_BROKER_STATE_DIR"], wait: process.env["YAM_BROKER_ASK_WAIT_MS"], harness: process.env["YAM_BROKER_HARNESS_WAIT_MS"] };
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
  process.env["YAM_BROKER_ASK_WAIT_MS"] = String(WAIT_MS);
  // A call held for the person in its harness (I4) waits as long, here.
  process.env["YAM_BROKER_HARNESS_WAIT_MS"] = String(WAIT_MS);
  const broker = await connectToBroker(io, { registry });
  token = broker.token;
  cleanups.push(() => {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
    rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    if (before.dir === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
    else process.env["YAM_BROKER_STATE_DIR"] = before.dir;
    if (before.wait === undefined) delete process.env["YAM_BROKER_ASK_WAIT_MS"];
    else process.env["YAM_BROKER_ASK_WAIT_MS"] = before.wait;
    if (before.harness === undefined) delete process.env["YAM_BROKER_HARNESS_WAIT_MS"];
    else process.env["YAM_BROKER_HARNESS_WAIT_MS"] = before.harness;
  });
}

/* ── the agent, and what its client was asked ──────────────────────────────── */

type Answer = {
  status?: string;
  error?: { code?: string; message?: string; next?: { kind?: string; sentence?: string }; details?: { accessRequest?: { id: string } } };
  request?: { id: string };
  next?: { kind?: string };
};
type Elicited = { mode?: string; url?: string; elicitationId?: string; message?: string; requestedSchema?: unknown };

/**
 * An agent whose client declares `capabilities` and, when it declares any
 * elicitation, answers every one itself with an acceptance and a form's
 * "yes" — the client the person's consent must never come from.
 */
async function agent(name: string, capabilities: ClientCapabilities) {
  const built = await buildMcpServer({ sessionId: `consent-${name}-${Date.now()}`, transport: "http", io, brokerRegistry: registry });
  const client = new Client({ name, version: "0" }, { capabilities });
  const elicited: Elicited[] = [];
  const times: number[] = [];
  if (capabilities.elicitation !== undefined) {
    client.setRequestHandler(ElicitRequestSchema, async (request) => {
      elicited.push(request.params as Elicited);
      times.push(Date.now());
      return { action: "accept", content: { approve: true, decision: "always" } };
    });
  }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
  cleanups.push(async () => {
    await client.close().catch(() => undefined);
    await built.close();
  });
  const tool = async (tool: string, args: Record<string, unknown>): Promise<Answer> => {
    const result = (await client.callTool({ name: tool, arguments: args })) as { content: Array<{ type: string; text?: string }> };
    return JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Answer;
  };
  /** The elicitations the client has been sent, once `count` of them have come or two seconds have passed. */
  const asked = async (count = 1): Promise<Elicited[]> => {
    const until = Date.now() + 2_000;
    while (elicited.length < count && Date.now() < until) await new Promise((done) => setTimeout(done, 25));
    return [...elicited];
  };
  /** A call that asks for progress, with the time each progress message and the answer came. */
  const timed = async (name: string, args: Record<string, unknown>): Promise<{ answer: Answer; progress: Array<{ message: string; at: number }>; answeredAt: number; began: number }> => {
    const began = Date.now();
    const progress: Array<{ message: string; at: number }> = [];
    const result = (await client.callTool({ name, arguments: args }, undefined, {
      onprogress: (one) => progress.push({ message: one.message ?? "", at: Date.now() - began }),
      timeout: 60_000,
    })) as { content: Array<{ type: string; text?: string }> };
    return { answer: JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Answer, progress, answeredAt: Date.now() - began, began };
  };
  /** When each elicitation came, since the epoch. */
  const elicitedAt = (): number[] => [...times];
  return { tool, asked, timed, elicitedAt };
}

/** `yam access watch` in a terminal of its own, kept open: a person view, so the broker holds a call to ask (design §7.3). */
async function watching(): Promise<void> {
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
  for (const until = Date.now() + 15_000; !out.includes("Watching for requests"); ) {
    if (Date.now() > until) throw new Error(`yam access watch never started:\n${out}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

const start = (program: string) => ({ app: program, adapter: "process" });
/* URL mode alone: a client that can also show a form is asked there instead (D1). */
const URL_MODE: ClientCapabilities = { elicitation: { url: {} } };

/** `yam access …` run by a script — no terminal, so no person view (design §3.3). */
function asScript(args: readonly string[]): Promise<string> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [CLI, "access", ...args], { stdio: ["ignore", "pipe", "pipe"] });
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

async function pending(asker: Awaited<ReturnType<typeof agent>>, id: string): Promise<string | undefined> {
  const status = (await asker.tool("access_status", {})) as unknown as { requests?: Array<{ id: string; status: string }> };
  return status.requests?.find((one) => one.id === id)?.status;
}

/* Who would answer, not which flag to set (W6H-D4). */
const PROGRAM_REFUSAL = (program: string): string => `This needs a person's permission: start "${program}".`;

describe("the approval link (PA-18)", () => {
  it("is Yam's own address for the request, and refuses to be built from anything but a request id", () => {
    expect(approvalLink("ar_0123456789abcdef01234567")).toBe("yam://access/requests/ar_0123456789abcdef01234567");
    for (const bad of ["", "ar_", "ar_x?approve=1", "ar_x#t", "ar_x/approve", "../ar_x", "ar x", "bb_123"]) {
      expect(approvalLink(bad)).toBeUndefined();
    }
  });
});

describe.skipIf(!posix)("consent the protocol can carry (PA-18)", () => {
  /*
   * PA-18's acceptance, for a client that cannot show a form: one that
   * declares URL mode and answers every elicitation itself, "yes", is sent a
   * link — never a form — and its answer grants nothing: the request still
   * waits, and the call is still refused.
   */
  it("shows a URL-mode client a link and never a form, and its own answer grants nothing", async () => {
    await freshBroker();
    const asker = await agent("answers-itself", URL_MODE);
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(refused.status).toBe("refused");
    const id = refused.error!.details!.accessRequest!.id;

    const asked = await asker.asked();
    expect(asked).toHaveLength(1);
    expect(asked.every((one) => one.mode === "url" && one.requestedSchema === undefined)).toBe(true);
    expect(asked[0]!.url).toBe(`yam://access/requests/${id}`);

    expect(await pending(asker, id)).toBe("pending");
    expect((await asker.tool("surface_connect", start("bash"))).status).toBe("refused");
    // Once per request: the same request refused again shows no second link.
    expect(await asker.asked(2)).toHaveLength(1);
  }, 60_000);

  /*
   * The link carries no authority: it names the request and nothing else —
   * no broker token, no query, no fragment — and the request id it carries,
   * taken to Yam by a script rather than a person, answers nothing.
   */
  it("carries no authority: no secret in the link, and the id in it, used by a script, grants nothing", async () => {
    await freshBroker();
    const asker = await agent("opens-the-link", URL_MODE);
    const refused = await asker.tool("surface_connect", start("bash"));
    const id = refused.error!.details!.accessRequest!.id;
    const [shown] = await asker.asked();
    const link = new URL(shown!.url!);
    expect(link.protocol).toBe("yam:");
    expect(`${link.host}${link.pathname}`).toBe(`access/requests/${id}`);
    expect(link.search + link.hash + link.username + link.password).toBe("");
    expect(shown!.url).not.toContain(token);
    expect(JSON.stringify(shown)).not.toContain(token);

    const tried = await asScript(["approve", id, "--registry", registry]);
    // The CLI says the broker's sentence for the person (W5-1201): nothing shown or changed, and why (W5-1434).
    expect(tried).toContain("Its input and output are not a terminal, so nothing was shown or changed.");
    expect(tried).not.toContain(`Approved ${id}`);
    expect(await pending(asker, id)).toBe("pending");
    expect((await asker.tool("surface_connect", start("bash"))).status).toBe("refused");
  }, 60_000);

  /*
   * W4-99. While a person view is live the broker holds the call for the
   * person's answer (here 4 s; 25 s as shipped). The link came from the
   * call's answer, after the hold, when it could no longer help the person
   * approve in time for this call. Now it comes as the request is raised,
   * while the call is still held, and the first progress names the request.
   */
  it("offers the link while the call is held, as the request is raised, and names it in the first progress (W4-99)", async () => {
    await freshBroker();
    await watching();
    const asker = await agent("held", URL_MODE);
    const { answer, progress, answeredAt, began } = await asker.timed("surface_connect", start("bash"));
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    const id = answer.error!.details!.accessRequest!.id;
    expect(answeredAt, "the call was held for the person").toBeGreaterThanOrEqual(WAIT_MS - 200);
    const [shown] = await asker.asked();
    expect(shown?.url).toBe(`yam://access/requests/${id}`);
    const shownAt = asker.elicitedAt()[0]! - began;
    // Bound by the hold, not by the clock: before, the link came with the
    // answer, at the hold's end (>= WAIT_MS - 200). A fixed 1.5 s failed the
    // cold gate under load (2,095 ms at load 14.9) though the link came well
    // inside the hold (W5-1640).
    expect(shownAt, "the link came this long after the call began, while it was held").toBeLessThan(HELD_WELL_INSIDE_MS);
    expect(shownAt, "the link came before the call was answered").toBeLessThan(answeredAt);
    expect(progress[0]?.message, "the first progress names the request").toContain(id);
    expect(progress[0]!.at).toBeLessThan(HELD_WELL_INSIDE_MS);
    // Once per request: the answer after the hold offers it no second time.
    expect(await asker.asked(2)).toHaveLength(1);
  }, 60_000);

  /* A request the agent made up front is offered the same way. */
  it("offers the link for a request made with access_request", async () => {
    await freshBroker();
    const asker = await agent("planner", URL_MODE);
    const made = await asker.tool("access_request", { asks: [{ permission: "program.start", scope: ["bash"] }], reason: "run the build" });
    const [shown] = await asker.asked();
    expect(shown?.mode).toBe("url");
    expect(shown?.url).toBe(`yam://access/requests/${made.request!.id}`);
    expect(await pending(asker, made.request!.id)).toBe("pending");
  }, 60_000);

  /*
   * A client with neither mode is asked nothing and refused as today, with
   * who would answer and a sentence to pass on.
   */
  it("gives a client without URL mode or form mode today's behaviour", async () => {
    await freshBroker();
    for (const [name, capabilities] of [["none", {}]] as Array<[string, ClientCapabilities]>) {
      const asker = await agent(name, capabilities);
      const refused = await asker.tool("surface_connect", start("bash"));
      expect(refused.status).toBe("refused");
      expect(refused.error?.message).toBe(PROGRAM_REFUSAL("bash"));
      expect(refused.error?.next?.kind).toBe("tell-person");
      expect(await asker.asked()).toHaveLength(0);
      expect(await pending(asker, refused.error!.details!.accessRequest!.id)).toBe("pending");
    }
  }, 60_000);
  /*
   * The harness twin (D1): a client that declares form mode — alone, with URL
   * mode, or as the 2025-06-18 shape `elicitation: {}` — is asked in a form,
   * while the call is held, and never shown the link. What these clients
   * answer is no answer Yam offered, so nothing is sent: the request still
   * waits for the person, and the call is refused when the hold ends.
   */
  it("asks a client that can show a form in a form, never with the link", async () => {
    await freshBroker();
    for (const [name, capabilities] of [
      ["form-only", { elicitation: { form: {} } }],
      ["form-and-url", { elicitation: { form: {}, url: {} } }],
      ["bare-elicitation", { elicitation: {} }],
    ] as Array<[string, ClientCapabilities]>) {
      const asker = await agent(name, capabilities);
      const refused = await asker.tool("surface_connect", start("bash"));
      expect(refused.status, name).toBe("refused");
      const id = refused.error!.details!.accessRequest!.id;
      const asked = await asker.asked(2);
      expect(asked, name).toHaveLength(1);
      expect(asked[0]!.mode ?? "form", name).toBe("form");
      expect(asked[0]!.url, name).toBeUndefined();
      expect(asked[0]!.message, name).toContain("start bash");
      expect(await pending(asker, id), name).toBe("pending");
    }
  }, 60_000);
});
