/**
 * The stdio server says goodbye when its agent goes (computer-control design
 * §5.1, §8; W3B-42).
 *
 * A host ends a stdio server by closing its standard input — the MCP SDK's
 * client does, and waits two seconds before a signal — and a host that dies
 * closes it too. The server waited for its transport to close or for a signal,
 * and the SDK's stdio transport never closes on its input's end: with nothing
 * left to run, the process ended about a tenth of a second later without a
 * goodbye, so the broker never heard the agent leave (the wave 3b
 * verification, checker "policy", `leave2.mjs`: "stdin: ended in 105 ms;
 * agent.left: false"). And ended by a signal, it said goodbye but kept
 * running, its input still open, until the host killed it.
 *
 * Here the server runs as a host runs it — its own process, spoken to over
 * its standard input and output — against a broker of this file's own, and
 * the broker's record says whether it heard the agent leave. Its thirty-second
 * sweep would notice a server gone without a goodbye; these look within five,
 * so they see the goodbye itself.
 *
 * Shown failing on 29045a0a (fix-life/w3b42-mcp-1-failing.txt).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connectToBroker } from "@svatah/yam";
import { discoverBroker } from "@svatah/yam-surface-control";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const MCP = join(HERE, "..", "dist", "bin.js");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";

let state: string;
let before: string | undefined;
/** Every server this file started: none may outlive it, whatever a test found. */
const started: ChildProcessWithoutNullStreams[] = [];

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  state = mkdtempSync(join(tmpdir(), "yam-leaving-"));
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
  await connectToBroker(io, { registry: join(state, "registry") });
}, 60_000);

afterAll(() => {
  if (!posix) return;
  for (const child of started) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  const broker = discoverBroker(state);
  if (broker !== undefined) {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** The server as a host starts it, spoken to line by line; answers the agent it introduced. */
async function server(name: string): Promise<{ child: ChildProcessWithoutNullStreams; agent: string; exited: Promise<number | null> }> {
  const child = spawn(process.execPath, [MCP, "--profile", "computer"], { stdio: "pipe", env: { ...process.env, YAM_BROKER_STATE_DIR: state } });
  started.push(child);
  const exited = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
  let buffer = "";
  const answers = new Map<number, (value: Record<string, unknown>) => void>();
  child.stdout.on("data", (chunk) => {
    buffer += String(chunk);
    for (let at = buffer.indexOf("\n"); at !== -1; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      const message = JSON.parse(line) as { id?: number; result?: Record<string, unknown> };
      if (message.id !== undefined) answers.get(message.id)?.(message.result ?? {});
    }
  });
  let next = 0;
  const ask = (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const id = (next += 1);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return new Promise((done) => answers.set(id, done));
  };
  await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name, version: "0" } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  // Any tool call introduces the agent to the broker; access_status says who it is.
  const status = await ask("tools/call", { name: "access_status", arguments: {} });
  const text = (status["content"] as Array<{ type: string; text?: string }>).find((one) => one.type === "text")!.text!;
  const agent = (JSON.parse(text) as { you: { id: string } }).you.id;
  return { child, agent, exited };
}

/** The agents the broker recorded leaving. */
const left = (): string[] =>
  (existsSync(join(state, "audit")) ? readdirSync(join(state, "audit")).sort() : [])
    .filter((file) => file.endsWith(".jsonl"))
    .flatMap((file) => readFileSync(join(state, "audit", file), "utf8").split("\n"))
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { detail?: { event?: string; agent?: string } })
    .filter((entry) => entry.detail?.event === "agent.left")
    .map((entry) => entry.detail!.agent!);

const within = async <T>(ms: number, until: Promise<T>): Promise<T | "still running"> =>
  await Promise.race([until, new Promise<"still running">((done) => setTimeout(() => done("still running"), ms))]);
const heard = async (agent: string, ms = 5_000): Promise<boolean> => {
  for (const until = Date.now() + ms; Date.now() < until; ) {
    if (left().includes(agent)) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return left().includes(agent);
};

describe.skipIf(!posix)("the stdio server, leaving (W3B-42)", () => {
  it("says goodbye when its standard input ends, and then ends", async () => {
    const one = await server("leaves-by-its-input");
    one.child.stdin.end();
    expect(await within(5_000, one.exited), "the server, five seconds after its input ended").toBe(0);
    expect(await heard(one.agent), "the broker heard the agent leave").toBe(true);
  }, 60_000);

  it.each(["SIGTERM", "SIGINT"] as const)("says goodbye on %s, and then ends though its input is still open", async (signal) => {
    const one = await server(`leaves-by-${signal}`);
    one.child.kill(signal);
    expect(await heard(one.agent), "the broker heard the agent leave").toBe(true);
    expect(await within(5_000, one.exited), "the server, five seconds after the signal").toBe(0);
  }, 60_000);
});
