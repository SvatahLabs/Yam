/**
 * Every refusal the launch fixture holds is one whole envelope on every path
 * (W5-1456, W4-47, W5-1285).
 *
 * launch-refusals.test.ts compares each path's code and message with the
 * oracle; this compares the whole envelope between the paths, `details` and
 * `next` included, as an agent reads it:
 *
 * 1. through MCP, over the real stdio binary (`packages/mcp/dist/bin.js`);
 * 2. through the command line attributed to an agent, run beside a server
 *    configured with exactly the case's flags, as a host's shell tool runs it;
 * 3. through a raw /op call that introduces itself with the case's flags.
 *
 * Each path starts each case from a broker of its own. W5-1285's cause was
 * state carried between cases: a server with three requests waiting is asked
 * no more (W2U-07), and the broker opens no more than its requests a minute,
 * so whichever program case came later named no request on the paths that
 * shared a server or a minute, and one did on the path that did not. From a
 * fresh broker each call is the first of its kind, on every path alike.
 *
 * What differs by nature is left out: the request id, the timing, and the
 * access request's own id and expiry.
 */
import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { connectToBroker } from "@svatah/yam";
import { callBroker, goodbyeBroker, type LaunchPolicy } from "@svatah/yam-surface-control";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const MCP = join(ROOT, "packages", "mcp", "dist", "bin.js");
const HOST = join(HERE, "fixtures", "test-host.mjs");
const FIXTURE = JSON.parse(readFileSync(join(ROOT, "packages", "surface-control", "test", "fixtures", "launch-refusals.json"), "utf8")) as {
  cases: Array<{ name: string; policy: LaunchPolicy; operation: "connect" | "act"; args: Record<string, unknown>; expect: { status: string; code: string; message: string } | null }>;
};
type Case = (typeof FIXTURE.cases)[number];
const REFUSED = FIXTURE.cases.filter((one) => one.expect !== null);

const io = { out: () => undefined, err: () => undefined };
// The command line's path needs the broker to attribute a host's shell from the process table (W1A-09).
const posix = process.platform === "linux" || process.platform === "darwin";
const NO_SESSION = "s_000000000000";
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "yam-envelopes-"));
  made.push(dir);
  return dir;
};

const argsOf = (one: Case): Record<string, unknown> => (one.operation === "act" ? { session: NO_SESSION, ...one.args } : one.args);
const flagsOf = (policy: LaunchPolicy): string[] => [
  ...(policy.allowPrograms ?? []).flatMap((one) => ["--allow-program", one]),
  ...(policy.allowApps ?? []).flatMap((one) => ["--allow-app", one]),
  ...(policy.allowFileUrls === true ? ["--allow-file-urls"] : []),
  ...(policy.allowUpload === true ? ["--allow-upload"] : []),
];

/** The envelope without what differs by nature: its request id, its timing, and its access request's id and expiry. */
export function comparable(answer: Record<string, unknown>): string {
  const { requestId: _request, timing: _timing, ...rest } = answer;
  const error = rest["error"] as { details?: { accessRequest?: Record<string, unknown> } } | undefined;
  const asked = error?.details?.accessRequest;
  if (error !== undefined && asked !== undefined) {
    const { id: _id, expiresAt: _expires, ...kept } = asked;
    rest["error"] = { ...error, details: { ...error.details, accessRequest: kept } };
  }
  return JSON.stringify(rest);
}

/**
 * A broker of the case's own, in a state directory of its own, for `run`:
 * ended after it, and with this process however it ends (W4-80). The package's
 * own broker is given back after (W5-1404).
 */
async function fresh<T>(run: (state: string, broker: Awaited<ReturnType<typeof connectToBroker>>) => Promise<T>): Promise<T> {
  const state = scratch();
  const before = process.env["YAM_BROKER_STATE_DIR"];
  process.env["YAM_BROKER_STATE_DIR"] = state;
  endWithThisProcess({ stateDir: state });
  let pid: number | undefined;
  try {
    const broker = await connectToBroker(io, { registry: join(state, "registry") });
    pid = broker.pid;
    return await run(state, broker);
  } finally {
    const ended = pid === undefined || (await endBroker(pid));
    if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
    else process.env["YAM_BROKER_STATE_DIR"] = before;
    /*
     * The state removed once its broker has gone, so its watcher ends too: it
     * asks `ps` three times a tick, twice a second, until its state is gone.
     * Left for afterAll, the file's 54 brokers' watchers all ran to its end,
     * some three hundred `ps` a second by the last cases, and on a CI runner
     * the cases slowed until they timed out, or a broker under that load
     * could not read the MCP server that introduced itself ("The process you
     * named has gone"). A broker that has not gone is left to its watcher.
     */
    if (ended) rmSync(state, { recursive: true, force: true });
  }
}

/** Ends a case's broker and waits, up to ten seconds, until it has gone. */
async function endBroker(pid: number): Promise<boolean> {
  const alive = (): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  };
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return true;
  }
  const until = Date.now() + 10_000;
  while (alive()) {
    if (Date.now() > until) return false;
    await new Promise((done) => setTimeout(done, 50));
  }
  return true;
}

const childEnv = (state: string, extra: Record<string, string> = {}): Record<string, string> => ({
  ...(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined)) as Record<string, string>),
  YAM_BROKER_STATE_DIR: state,
  ...extra,
});

/** 1. Over the real stdio binary, started with exactly the case's flags. */
async function throughMcp(one: Case, at: number): Promise<string> {
  return fresh(async (state) => {
    const transport = new StdioClientTransport({ command: process.execPath, args: [MCP, ...flagsOf(one.policy)], env: childEnv(state), cwd: scratch(), stderr: "ignore" });
    const client = new Client({ name: `envelopes-mcp-${String(at)}`, version: "0" });
    await client.connect(transport);
    try {
      const result = (await client.callTool({ name: one.operation === "connect" ? "surface_connect" : "surface_act", arguments: argsOf(one) })) as { content: Array<{ text?: string }> };
      return comparable(JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>);
    } finally {
      await client.close();
    }
  });
}

/** 3. A raw /op call with an agent's identity and the case's flags. */
async function throughRaw(one: Case, at: number): Promise<string> {
  return fresh(async (_state, broker) => {
    const address = { ...broker, instance: `envelopes-raw-${String(at)}`, hello: { kind: "agent" as const, transport: "stdio" as const, embedded: true, client: { name: `envelopes-raw-${String(at)}` }, launch: one.policy } };
    try {
      return comparable((await callBroker(address, one.operation, argsOf(one))) as Record<string, unknown>);
    } finally {
      await goodbyeBroker(address);
    }
  });
}

const q = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** 2. `yam surface …` from beside a server configured with exactly the case's flags. */
async function throughCli(one: Case): Promise<string> {
  return fresh(async (state) => {
    const dir = scratch();
    const out = join(dir, "out.json");
    const yam = `${q(process.execPath)} ${q(CLI)} surface`;
    let line: string;
    if (one.operation === "act") {
      const input = join(dir, "input.json");
      writeFileSync(input, JSON.stringify((one.args as { args?: unknown }).args ?? {}));
      line = `${yam} act --session ${NO_SESSION} --action ${String((one.args as { action: string }).action)} --input ${q(input)} --json > ${q(out)} 2>/dev/null`;
    } else {
      const args = one.args as { url?: string; attach?: string; app?: string; adapter?: string; launch?: unknown };
      const parts = [
        ...(args.url === undefined ? [] : ["--url", q(args.url)]),
        ...(args.attach === undefined ? [] : ["--attach", q(args.attach)]),
        ...(args.app === undefined ? [] : ["--app", q(args.app)]),
        ...(args.adapter === undefined ? [] : ["--adapter", q(args.adapter)]),
        ...(args.launch === undefined ? [] : ["--launch", q(JSON.stringify(args.launch))]),
      ];
      line = `${yam} connect ${parts.join(" ")} --json > ${q(out)} 2>/dev/null`;
    }
    await new Promise<void>((done, fail) => {
      // From a directory of its own: the directory is part of the configuration (D10).
      const host = spawn(process.execPath, [HOST, MCP, line, ...flagsOf(one.policy)], { cwd: scratch(), env: childEnv(state, { YAM_TEST_HOST_FLAGS: "exact" }), stdio: ["ignore", "ignore", "pipe"] });
      let errors = "";
      host.stderr.on("data", (chunk) => (errors += String(chunk)));
      host.on("exit", (code) => (code === 0 ? done() : fail(new Error(`host exited ${String(code)}: ${errors}`))));
    });
    expect(existsSync(out), `no answer from the command line for "${one.name}"`).toBe(true);
    return comparable(JSON.parse(readFileSync(out, "utf8")) as Record<string, unknown>);
  });
}

describe("what differs by nature between two envelopes", () => {
  it("is the request id, the timing and the access request's id and expiry, and nothing else", () => {
    const one = { schemaVersion: "1.0", requestId: "r_1", status: "refused", timing: { ms: 3 }, error: { code: "PERMISSION_REQUIRED", details: { kind: "grant", accessRequest: { id: "ar_1", status: "pending", expiresAt: "t1" } } } };
    const other = { ...one, requestId: "r_2", timing: { ms: 9 }, error: { ...one.error, details: { ...one.error.details, accessRequest: { id: "ar_2", status: "pending", expiresAt: "t2" } } } };
    expect(comparable(one)).toBe(comparable(other));
    // A request named on one path and not on another is a difference (W5-1285).
    expect(comparable(one)).not.toBe(comparable({ ...one, error: { ...one.error, details: { kind: "grant" } } }));
  });
});

describe.skipIf(!posix)("every refusal the launch fixture holds, whole, on every path (W5-1456)", () => {
  it("holds 18 refusals", () => {
    expect(REFUSED).toHaveLength(18);
  });

  it.each(REFUSED.map((one, at) => [one.name, one, at] as const))("%s: one envelope through MCP, the attributed command line and raw /op, each from a broker of its own", async (_name, one, at) => {
    const mcp = await throughMcp(one, at);
    const cli = await throughCli(one);
    const raw = await throughRaw(one, at);
    expect(JSON.parse(raw), "raw /op").toMatchObject({ status: one.expect!.status, error: { code: one.expect!.code, message: one.expect!.message } });
    expect({ mcp, cli }).toEqual({ mcp: raw, cli: raw });
  }, 120_000);
});
