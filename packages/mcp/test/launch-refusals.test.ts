/**
 * Today's launch refusals, unchanged, through every path (PA-01, computer-
 * control design §18, CA-F04).
 *
 * The oracle is `packages/surface-control/test/fixtures/launch-refusals.json`:
 * every case the MCP server's launch rules answered, extracted from those rules
 * as they were at `e5cd7c2`. The rules now live in the broker, and the promise
 * is that each refusal is the same code and the same message, byte for byte:
 *
 * 1. **through MCP**, which asks the broker as every client does (W3B-40);
 * 2. **through the command line attributed to an agent** — run by a stand-in
 *    agent host beside an MCP server configured with the case's flags, the way
 *    a host's own shell tool runs it — which reached the broker with no rules
 *    at all before this task;
 * 3. **through a raw broker call** that introduces itself as an agent with the
 *    case's flags.
 *
 * Each with an isolated state directory (this package's vitest configuration
 * names one) and no person view — there is none before wave 1b — so `ask` is
 * `deny` and the message is today's (design §4). A case the oracle allowed must
 * not be refused by any path.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { connectToBroker } from "@svatah/yam";
import { CONNECTION_HEADER, callBroker, goodbyeBroker, helloBroker, type LaunchPolicy } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";
import { INTRODUCTION_REFUSED } from "./fixtures/windows-introduction.js";

// The run's own broker, which this file's commands start, ended with the run however it ends, and a test process the run left running (W4-80).
endWithThisProcess({});

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const MCP = join(ROOT, "packages", "mcp", "dist", "bin.js");
const HOST = join(HERE, "fixtures", "test-host.mjs");
const WRITER = join(HERE, "fixtures", "profile-writer.mjs");
const FIXTURE = JSON.parse(
  readFileSync(join(ROOT, "packages", "surface-control", "test", "fixtures", "launch-refusals.json"), "utf8"),
) as {
  extractedFrom: string;
  cases: Array<{
    name: string;
    policy: LaunchPolicy;
    operation: "connect" | "act";
    args: Record<string, unknown>;
    expect: { status: string; code: string; message: string } | null;
  }>;
  templates: Record<"heldTarget" | "closeHeld", { status: string; code: string; message: string }>;
  /*
   * An amendment of a template (W4-47), or of a rule's sentence across the
   * cases it decides (W6H-D4: `rule`, with `${name}` for what it names).
   */
  amended: Array<
    { id: string; was: string; now: string; decided: string; changelog: string } & (
      | { template: "heldTarget" | "closeHeld" }
      | { rule: string; cases: string[] }
    )
  >;
};

const io = { out: () => undefined, err: () => undefined };
/*
 * Paths 2 and the coordination cases need the broker to attribute a host's
 * shell to its agent from the process table: Linux and macOS read theirs
 * (W1A-09). Windows' table has not run on Windows yet, so they stay off there.
 */
const posix = process.platform === "linux" || process.platform === "darwin";
const NO_SESSION = "s_000000000000";
const made: string[] = [];
/** The browsers this file started and has not ended yet (W2U-22). */
const browsers = new Set<ChildProcess>();
afterAll(async () => {
  /*
   * Nothing this file started is running when its directories go (W2U-22).
   *
   * The Linux leg failed this removal twice, with `ENOTEMPTY` on a profile's
   * `Default` (W2-08 at b2f4722, W2U-22 at ff45ec6). The profile belonged to
   * the browser the held-target case starts itself — the broker only attaches
   * to it — and the case killed the browser's first process and went on, so
   * this began while the browser was still running: on Linux about ten
   * processes, which go only once they notice the first has. A file it was
   * writing then landed in `Default` after `rmSync` had listed it (Chromium
   * writes a profile's files through temporary ones beside them).
   *
   * W2-08's retries could not help. `rmSync` lists a directory once and then
   * retries only its `rmdir`, so a file added after the listing fails every
   * retry — eleven seconds of them, which is the eleven seconds the failing run
   * spent here. With nothing left writing, the removal needs no retries.
   */
  for (const browser of browsers) await end(browser);
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
}, 60_000);
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "yam-refusals-"));
  made.push(dir);
  return dir;
};

type Answer = { status?: string; error?: { code?: string; message?: string } };
const shapeOf = (answer: Answer) => ({ status: answer.status, code: answer.error?.code, message: answer.error?.message });

/**
 * What D10 changed (the owner's answer of 2026-10-12; design §5.3, §18):
 * what `--allow-program` and `--allow-app` allow is held as asking until a
 * person confirms the configuration. With no person view, as here, a case the
 * oracle allowed by one of those flags is refused, with this sentence; every
 * refusal the oracle holds is unchanged, byte for byte. Confirmed, it is
 * allowed again: "D10, confirmed" below.
 */
const D10_HELD = "This agent's configuration allows this, and a person has not confirmed that configuration yet. Nothing was done.";
const heldByD10 = (one: (typeof FIXTURE.cases)[number]): boolean =>
  one.expect === null && ((one.policy.allowPrograms ?? []).length > 0 || (one.policy.allowApps ?? []).length > 0);

/** What the oracle says each path must answer, as D10 left it. */
function expectAs(answer: Answer, one: (typeof FIXTURE.cases)[number], path: string): void {
  const { expect: expected, name } = one;
  if (heldByD10(one)) {
    expect(shapeOf(answer), `${path}: "${name}" (held by D10)`).toEqual({ status: "refused", code: "PERMISSION_REQUIRED", message: D10_HELD });
    return;
  }
  if (expected === null) {
    expect(answer.error?.code, `${path}: "${name}" was refused: ${JSON.stringify(answer.error)}`).not.toBe("PERMISSION_REQUIRED");
    return;
  }
  expect(shapeOf(answer), `${path}: "${name}"`).toEqual(expected);
}

/** The arguments a case's operation takes, with a session that does not exist for an act. */
const argsOf = (one: (typeof FIXTURE.cases)[number]): Record<string, unknown> =>
  one.operation === "act" ? { session: NO_SESSION, ...one.args } : one.args;

describe("the launch-refusal fixture (design §18)", () => {
  it("was extracted from the rules at e5cd7c2, and refuses most of what it holds", () => {
    expect(FIXTURE.extractedFrom).toBe("e5cd7c2");
    expect(FIXTURE.cases.filter((one) => one.expect !== null).length).toBeGreaterThanOrEqual(15);
  });

  /*
   * W4-47 (the owner, 2026-10-25): an amendment is the owner's, listed in the
   * fixture with what e5cd7c2 said, told in the changelog, and the old sentence
   * is gone from every place that gave it. Byte-identity through the three
   * paths is the cases below.
   */
  it("lists each amendment with its old sentence, its changelog line, and the old sentence gone from the code", () => {
    const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
    /*
     * Every section since the last published version (tagged v0.2.0): cutting a
     * build moves Unreleased's lines into it (0.2.1), and the builds handed
     * over while experimenting (0.2.1, 0.2.2…, versioning.md) are not published.
     * Move PUBLISHED on the next publish.
     */
    const PUBLISHED = "0.2.0";
    const start = changelog.indexOf("## [Unreleased]");
    const published = changelog.indexOf(`\n## [${PUBLISHED}]`, start + 1);
    expect(published, `CHANGELOG.md has a ${PUBLISHED} section`).toBeGreaterThan(start);
    const unreleased = changelog.slice(start, published);
    expect(FIXTURE.amended.map((one) => one.id)).toContain("W4-47");
    for (const amendment of FIXTURE.amended) {
      if ("template" in amendment) {
        expect(FIXTURE.templates[amendment.template].message, amendment.id).toBe(amendment.now);
      } else {
        // Each case it names is in the fixture and answers the new sentence, for what that case names.
        expect(amendment.cases.length, amendment.id).toBeGreaterThan(0);
        for (const name of amendment.cases) {
          const one = FIXTURE.cases.find((each) => each.name === name);
          expect(one, `${amendment.id} names "${name}", which is no case`).toBeDefined();
          const named = /"?(\S+?)"?\.$/.exec(one!.expect?.message ?? "")?.[1] ?? "";
          expect(one!.expect?.message, `${amendment.id}: "${name}"`).toBe(amendment.now.replace("${name}", named));
        }
      }
      expect(amendment.now, amendment.id).not.toBe(amendment.was);
      expect(unreleased, `${amendment.id} has no line in CHANGELOG.md since the last published version`).toContain(`(${amendment.id})`);
      // What follows what the sentence names: the holder's name (W4-47), or the program's or the application's (W6H-D4).
      const said = amendment.was.split(/\$\{(?:holder|name)\}/).at(-1)!.replace(/^"\s*/, "");
      for (const file of [join(ROOT, "packages", "mcp", "src", "server.ts"), join(ROOT, "packages", "surface-control", "src", "launch-rules.ts")]) {
        expect(readFileSync(file, "utf8"), `${file} still says ${amendment.id}'s old sentence`).not.toContain(said);
      }
    }
  });
});

describe("D10: what the fixture allowed by --allow-program and --allow-app", () => {
  it("is exactly the two cases a flag allowed a program or an application, and nothing the oracle refuses", () => {
    expect(FIXTURE.cases.filter(heldByD10).map((one) => one.name)).toEqual(["a terminal's program, allowed", "a running application, allowed"]);
  });
});

// Needs an introduced agent: refused on Windows (fixtures/windows-introduction.ts).
describe.skipIf(INTRODUCTION_REFUSED)("1. through MCP", () => {
  it("gives every case its e5cd7c2 answer", async () => {
    for (const one of FIXTURE.cases) {
      const built = await buildMcpServer({ ...one.policy, sessionId: `fixture-${one.name}`, io });
      const client = new Client({ name: "fixture-agent", version: "0" });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
      try {
        const tool = one.operation === "connect" ? "surface_connect" : "surface_act";
        const result = (await client.callTool({ name: tool, arguments: argsOf(one) })) as { content: Array<{ text?: string }> };
        const answer = JSON.parse(result.content[0]?.text ?? "{}") as Answer & Record<string, unknown>;
        expectAs(answer, one, "MCP");
        const opened = (answer as { result?: { sessionId?: string } }).result?.sessionId;
        if (opened !== undefined) await client.callTool({ name: "surface_close", arguments: { session: opened } });
      } finally {
        await client.close();
        await built.close();
      }
    }
  }, 300_000);
});

// Needs an introduced agent: refused on Windows (fixtures/windows-introduction.ts).
describe.skipIf(INTRODUCTION_REFUSED)("3. through a raw broker call with an agent's identity", () => {
  it("gives every case its e5cd7c2 answer", async () => {
    const broker = await connectToBroker(io);
    for (const one of FIXTURE.cases) {
      const address = {
        ...broker,
        instance: `raw-${one.name}`,
        // This test process is the agent and its own host: nothing else it started is the agent's (design §3.4).
        hello: { kind: "agent" as const, transport: "stdio" as const, embedded: true, client: { name: "raw-agent" }, launch: one.policy },
      };
      const answer = (await callBroker(address, one.operation, argsOf(one))) as Answer & { result?: { sessionId?: string } };
      expectAs(answer, one, "raw /op");
      if (answer.result?.sessionId !== undefined) await callBroker(address, "close", { session: answer.result.sessionId });
      // Leaving, as a server does when its client goes: its host stops lending its name.
      await goodbyeBroker(address);
    }
  }, 300_000);
});

/*
 * The whole refusal, not its code and message alone (the wave 3b
 * verification, checker "policy", W3B-40). MCP refused a navigation to a page
 * the rules refuse before the broker was asked: the same code and message, but
 * no `details` and no `next`, so an agent through MCP was not told that the
 * same call would never succeed, and its attempt was in no audit entry — while
 * the command line and a raw call got the broker's refusal, recorded. Each act
 * the fixture refuses is one envelope through MCP and through a raw call, but
 * for its request id, and MCP's attempt is in the audit as the raw call's is.
 */
// Needs an introduced agent: refused on Windows (fixtures/windows-introduction.ts).
describe.skipIf(INTRODUCTION_REFUSED)("an act the fixture refuses, whole and recorded, through MCP as through a raw call", () => {
  type Envelope = Record<string, unknown> & { error?: { next?: unknown; details?: { accessRequest?: Record<string, unknown> } } };
  /** The envelope but its ids: the call's, and the request each path made, which are each path's own. */
  const whole = (answer: Envelope): Envelope => {
    const { requestId: _id, ...rest } = answer;
    const asked = rest.error?.details?.accessRequest;
    if (asked === undefined) return rest;
    const { id: _request, expiresAt: _expires, ...kept } = asked;
    return { ...rest, error: { ...rest.error, details: { ...rest.error!.details, accessRequest: kept } } };
  };
  /** Every decision the audit holds for an agent by this name, as `permission target`. */
  const decided = (name: string): string[] => {
    const dir = join(String(process.env["YAM_BROKER_STATE_DIR"]), "audit");
    const lines = existsSync(dir) ? readdirSync(dir).filter((one) => one.endsWith(".jsonl")).flatMap((one) => readFileSync(join(dir, one), "utf8").split("\n")) : [];
    return lines
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as { kind?: string; principal?: { label?: string }; decision?: { permission?: string; target?: string } })
      .filter((entry) => entry.kind === "decision" && entry.principal?.label?.includes(name) === true)
      .map((entry) => `${String(entry.decision?.permission)} ${String(entry.decision?.target)}`);
  };

  it("is one envelope on both paths, and MCP's attempt is recorded (W3B-40)", async () => {
    const broker = await connectToBroker(io);
    const refused = FIXTURE.cases.filter((one) => one.operation === "act" && one.expect !== null);
    expect(refused.map((one) => one.name)).toEqual(expect.arrayContaining(["navigating to a file: page", "navigating to a javascript: page"]));
    for (const [at, one] of refused.entries()) {
      const name = `whole-mcp-${String(at)}`;
      const built = await buildMcpServer({ ...one.policy, sessionId: `whole-${one.name}`, io });
      const client = new Client({ name, version: "0" });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
      let mcp: Envelope;
      try {
        const result = (await client.callTool({ name: "surface_act", arguments: argsOf(one) })) as { content: Array<{ text?: string }> };
        mcp = JSON.parse(result.content[0]?.text ?? "{}") as Envelope;
      } finally {
        await client.close();
        await built.close();
      }
      const address = {
        ...broker,
        instance: `whole-raw-${String(at)}`,
        hello: { kind: "agent" as const, transport: "stdio" as const, embedded: true, client: { name: `whole-raw-${String(at)}` }, launch: one.policy },
      };
      const raw = (await callBroker(address, "act", argsOf(one))) as Envelope;
      await goodbyeBroker(address);
      expect(whole(mcp), `MCP and a raw call: "${one.name}"`).toEqual(whole(raw));
      // What the early refusal left out: what it was about, and what to do next — for a page no flag allows, nothing.
      expect(mcp.error?.details, `"${one.name}" says what it needs`).toBeDefined();
      expect(mcp.error?.next, `"${one.name}" says what to do next`).toBeDefined();
      if ((one.args as { action?: string }).action === "navigate") expect(mcp.error?.next).toEqual({ kind: "do-not-retry" });
      expect(decided(name), `MCP's attempt at "${one.name}" is recorded`).toEqual(decided(`whole-raw-${String(at)}`));
      expect(decided(name).length, `MCP's attempt at "${one.name}" is recorded`).toBeGreaterThan(0);
    }
  }, 300_000);
});

/** The command line, as a host's own shell tool runs it, for every case of one policy. */
function hostRun(policy: LaunchPolicy, script: string): Promise<void> {
  const flags = [
    ...(policy.allowPrograms ?? []).flatMap((one) => ["--allow-program", one]),
    ...(policy.allowApps ?? []).flatMap((one) => ["--allow-app", one]),
    ...(policy.allowFileUrls === true ? ["--allow-file-urls"] : []),
    ...(policy.allowUpload === true ? ["--allow-upload"] : []),
  ];
  /*
   * From a directory of its own: the directory is part of the configuration
   * (D10), and another file of this suite (attribution.test.ts) confirms a host
   * with --allow-program bash from the package's — in the policy every file
   * here shares. Run after it, this file's "held by D10" case was allowed.
   */
  const cwd = scratch();
  return new Promise((done, fail) => {
    const host = spawn(process.execPath, [HOST, MCP, script, ...flags], { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let errors = "";
    host.stderr.on("data", (chunk) => (errors += String(chunk)));
    host.on("exit", (code) => (code === 0 ? done() : fail(new Error(`host exited ${code}: ${errors}`))));
  });
}

const q = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** One `yam surface …` line for a case, its answer written to `out`. */
function cliLine(one: (typeof FIXTURE.cases)[number], dir: string, out: string): string {
  const yam = `${q(process.execPath)} ${q(CLI)} surface`;
  if (one.operation === "act") {
    const input = join(dir, `${out}.input.json`);
    writeFileSync(input, JSON.stringify((one.args as { args?: unknown }).args ?? {}));
    const action = String((one.args as { action: string }).action);
    return `${yam} act --session ${NO_SESSION} --action ${action} --input ${q(input)} --json > ${q(join(dir, out))} 2>/dev/null`;
  }
  const args = one.args as { url?: string; attach?: string; app?: string; adapter?: string; launch?: unknown };
  const parts = [
    ...(args.url === undefined ? [] : ["--url", q(args.url)]),
    ...(args.attach === undefined ? [] : ["--attach", q(args.attach)]),
    ...(args.app === undefined ? [] : ["--app", q(args.app)]),
    ...(args.adapter === undefined ? [] : ["--adapter", q(args.adapter)]),
    ...(args.launch === undefined ? [] : ["--launch", q(JSON.stringify(args.launch))]),
  ];
  return `${yam} connect ${parts.join(" ")} --json > ${q(join(dir, out))} 2>/dev/null`;
}

describe.skipIf(!posix)("2. through the command line attributed to an agent", () => {
  it("gives every case its e5cd7c2 answer, from beside a server configured with the case's flags", async () => {
    const byPolicy = new Map<string, Array<(typeof FIXTURE.cases)[number]>>();
    for (const one of FIXTURE.cases) {
      const key = JSON.stringify(one.policy);
      byPolicy.set(key, [...(byPolicy.get(key) ?? []), one]);
    }
    const dir = scratch();
    let n = 0;
    const outputs = new Map<string, string>();
    for (const [key, cases] of byPolicy) {
      const lines = cases.map((one) => {
        n += 1;
        const out = `case-${n}.json`;
        outputs.set(one.name, out);
        return cliLine(one, dir, out);
      });
      await hostRun(JSON.parse(key) as LaunchPolicy, lines.join("; "));
    }
    for (const one of FIXTURE.cases) {
      const file = join(dir, outputs.get(one.name)!);
      expect(existsSync(file), `no answer for "${one.name}" in ${readdirSync(dir).join(", ")}`).toBe(true);
      const answer = JSON.parse(readFileSync(file, "utf8")) as Answer & { result?: { sessionId?: string } };
      expectAs(answer, one, "attributed CLI");
      if (answer.result?.sessionId !== undefined) {
        const broker = await connectToBroker(io);
        await callBroker(broker, "close", { session: answer.result.sessionId });
      }
    }
  }, 600_000);
});

describe.skipIf(!posix)("the two coordination refusals, through every path", () => {
  let broker: Awaited<ReturnType<typeof connectToBroker>>;
  let session: string;
  beforeAll(async () => {
    broker = await connectToBroker(io);
    const opened = (await callBroker(broker, "connect", { app: "bash", adapter: "process" })) as { result: { sessionId: string } };
    session = opened.result.sessionId;
    await callBroker(broker, "control", { session, action: "take", holder: "the person" });
  }, 60_000);
  afterAll(async () => {
    await callBroker(broker, "control", { session, action: "release", holder: "the person" });
    await callBroker(broker, "close", { session });
  });

  const closeHeld = { ...FIXTURE.templates.closeHeld, message: FIXTURE.templates.closeHeld.message.replace("${holder}", "the person") };

  it("an agent may not close a session somebody else holds: MCP, raw, and the attributed command line", async () => {
    const built = await buildMcpServer({ sessionId: "fixture-close", io });
    const client = new Client({ name: "fixture-agent", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    try {
      const result = (await client.callTool({ name: "surface_close", arguments: { session } })) as { content: Array<{ text?: string }> };
      expect(shapeOf(JSON.parse(result.content[0]?.text ?? "{}") as Answer)).toEqual(closeHeld);
    } finally {
      await client.close();
      await built.close();
    }

    const raw = { ...broker, instance: "raw-close", hello: { kind: "agent" as const, transport: "stdio" as const, embedded: true, client: { name: "raw-agent" } } };
    expect(shapeOf((await callBroker(raw, "close", { session })) as Answer)).toEqual(closeHeld);
    await goodbyeBroker(raw);

    const dir = scratch();
    await hostRun({}, `${q(process.execPath)} ${q(CLI)} surface close --session ${session} --json > ${q(join(dir, "close.json"))} 2>/dev/null`);
    expect(shapeOf(JSON.parse(readFileSync(join(dir, "close.json"), "utf8")) as Answer)).toEqual(closeHeld);
  }, 120_000);
});

/** A Chromium this machine can start, for a real debugging endpoint to hold. */
function chromium(): string | undefined {
  const roots = [
    process.env["PLAYWRIGHT_BROWSERS_PATH"],
    join(process.env["HOME"] ?? "", ".cache", "ms-playwright"),
    join(process.env["HOME"] ?? "", "Library", "Caches", "ms-playwright"),
    "/opt/pw-browsers",
  ];
  for (const root of roots) {
    if (root === undefined || !existsSync(root)) continue;
    for (const entry of readdirSync(root)) {
      for (const candidate of [
        join(root, entry, "chrome-linux", "headless_shell"),
        join(root, entry, "chrome-headless-shell-linux64", "chrome-headless-shell"),
        join(root, entry, "chrome-linux", "chrome"),
        join(root, entry, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"),
        join(root, entry, "chrome-headless-shell-mac-x64", "chrome-headless-shell"),
      ]) {
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

/**
 * Start a browser of this file's own, in a process group of its own (W2U-22).
 *
 * The process `spawn` returns is only the first of a browser's. Chromium starts
 * its network and storage services, a GPU process and renderers beside it, and
 * the services write into the profile too. A group holds all of them, so `end`
 * can find every one and see that it has gone. (Its crash handler, on Linux,
 * starts a session of its own; it writes outside the profile and goes with the
 * browser.)
 *
 * A group of its own is out of reach of a terminal's ^C as well. Descriptors 3
 * and 4 give that back: they are the pipe `--remote-debugging-pipe` talks over,
 * and Chromium exits when it closes, which it does when this worker goes.
 */
function startBrowser(executable: string, args: readonly string[]): ChildProcess {
  const browser = spawn(executable, args, { detached: true, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
  browsers.add(browser);
  return browser;
}

/**
 * End a browser this file started — every process of it — and return once none
 * is running (W2U-22).
 *
 * `kill` signals one process and returns at once. This kills whatever of the
 * browser's group is still running, and looks again, until nothing is.
 */
async function end(browser: ChildProcess): Promise<void> {
  const group = browser.pid;
  if (group !== undefined) {
    const deadline = Date.now() + 30_000;
    for (let left = runningIn(group); left.length > 0; left = runningIn(group)) {
      if (Date.now() > deadline) throw new Error(`the browser's processes ${left.join(", ")} were still running after 30 s of SIGKILL`);
      for (const pid of left) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // It went between the list and the signal.
        }
      }
      await new Promise((done) => setTimeout(done, 50));
    }
  }
  browsers.delete(browser);
}

/**
 * The processes of a group that are still running.
 *
 * Not the zombies: a zombie writes nothing, and in a container whose first
 * process never reaps, a browser's re-parented helper stays one for good.
 */
function runningIn(group: number): number[] {
  return execFileSync("ps", ["-A", "-o", "pid=,pgid=,stat="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([, pgid, state]) => Number(pgid) === group && state !== undefined && !state.startsWith("Z"))
    .map(([pid]) => Number(pid));
}

describe.skipIf(!posix || chromium() === undefined)("a second session on a target somebody holds, through every path", () => {
  it("is refused CONTROL_BUSY with the oracle's sentence (e5cd7c2's, as W4-47 amended it): MCP, raw, and the attributed command line", async () => {
    const profile = scratch();
    const browser = startBrowser(chromium()!, [
      "--headless",
      "--no-sandbox",
      "--remote-debugging-port=0",
      "--remote-debugging-pipe",
      `--user-data-dir=${profile}`,
      "about:blank",
    ]);
    try {
      const endpoint = await new Promise<string>((done, fail) => {
        let seen = "";
        const timer = setTimeout(() => fail(new Error(`no DevTools endpoint: ${seen}`)), 30_000);
        browser.stderr!.on("data", (chunk) => {
          seen += String(chunk);
          const found = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(seen);
          if (found !== null) {
            clearTimeout(timer);
            done(`http://127.0.0.1:${found[1]}`);
          }
        });
      });
      const broker = await connectToBroker(io);
      const opened = (await callBroker(broker, "connect", { attach: endpoint })) as { status: string; result?: { sessionId: string } };
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      const session = opened.result!.sessionId;
      await callBroker(broker, "control", { session, action: "take", holder: "the person" });
      const held = { ...FIXTURE.templates.heldTarget, message: FIXTURE.templates.heldTarget.message.replace("${holder}", "the person") };
      try {
        const built = await buildMcpServer({ sessionId: "fixture-held", io });
        const client = new Client({ name: "fixture-agent", version: "0" });
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
        try {
          const result = (await client.callTool({ name: "surface_connect", arguments: { attach: endpoint } })) as { content: Array<{ text?: string }> };
          expect(shapeOf(JSON.parse(result.content[0]?.text ?? "{}") as Answer)).toEqual(held);
        } finally {
          await client.close();
          await built.close();
        }

        const raw = { ...broker, instance: "raw-held", hello: { kind: "agent" as const, transport: "stdio" as const, embedded: true, client: { name: "raw-agent" } } };
        expect(shapeOf((await callBroker(raw, "connect", { attach: endpoint })) as Answer)).toEqual(held);
        await goodbyeBroker(raw);

        const dir = scratch();
        await hostRun({}, `${q(process.execPath)} ${q(CLI)} surface connect --attach ${q(endpoint)} --json > ${q(join(dir, "held.json"))} 2>/dev/null`);
        /*
         * Yam 0.2.13 (the owner: "Ask for my browser"): the attributed command
         * line is the host's agent, and this browser is not one its host
         * started, so joining it is asked before the hold is reached; with
         * nobody watching, refused as the person's browser.
         */
        const asked = JSON.parse(readFileSync(join(dir, "held.json"), "utf8")) as Answer;
        expect(asked.status, JSON.stringify(asked)).toBe("refused");
        expect(asked.error?.code).toBe("PERMISSION_REQUIRED");
        expect(asked.error?.message).toContain(`join your browser at ${endpoint}`);
      } finally {
        await callBroker(broker, "control", { session, action: "release", holder: "the person" });
        await callBroker(broker, "close", { session });
      }
    } finally {
      await end(browser);
    }
  }, 120_000);
});

describe.skipIf(!posix)("ending a browser this file started (W2U-22)", () => {
  it("leaves none of its processes writing into the profile", async () => {
    const profile = scratch();
    const browser = startBrowser(process.execPath, [WRITER, profile]);
    const helper = await new Promise<number>((done, fail) => {
      let seen = "";
      const timer = setTimeout(() => fail(new Error(`the stand-in never started writing: ${seen}`)), 30_000);
      browser.stderr!.on("data", (chunk) => {
        seen += String(chunk);
        const found = /writing as (\d+)/.exec(seen);
        if (found !== null) {
          clearTimeout(timer);
          done(Number(found[1]));
        }
      });
    });
    try {
      await end(browser);
      const ended = readdirSync(join(profile, "Default")).length;
      // The helper adds a file every 5 ms while it runs: sixty chances to show it does.
      await new Promise((done) => setTimeout(done, 300));
      expect(readdirSync(join(profile, "Default")).length, "something of the browser wrote into its profile after `end`").toBe(ended);
    } finally {
      // Should `end` ever miss the helper again, it goes now rather than writing on.
      try {
        process.kill(helper, "SIGKILL");
      } catch {
        // Gone, as it should be.
      }
    }
  }, 60_000);
});

describe("a raw call that skips the introduction is refused, not decided (design §3.2)", () => {
  it("has no anonymous path round the decision point", async () => {
    const broker = await connectToBroker(io);
    const hello = await helloBroker(broker);
    const response = await fetch(`${broker.url}/op`, {
      method: "POST",
      headers: { authorization: `Bearer ${broker.token}`, "content-type": "application/json" },
      body: JSON.stringify({ operation: "connect", args: { url: "file:///etc/passwd" } }),
    });
    expect(response.status).toBe(428);
    expect(hello.connection.length).toBeGreaterThan(10);
    void CONNECTION_HEADER;
  });
});
