/**
 * `yam access watch` and an agent using the screen that it cannot find among
 * the agents (CA-K05; W3A-21; W3B-48).
 *
 * W3B-48 marks the watch's "<agent> is using gedit." line "(not paired)" for
 * an agent the broker lists and nobody paired. It read the agents after the
 * event and marked only an agent it found: one that had left by then — an
 * agent that clicks and disconnects — or a list that did not answer in time
 * left the line unmarked, and a client nobody paired that calls itself
 * "Claude Code" was "Claude Code is using gedit." again, the impersonation
 * W3A-21 is about. Found re-checking W3B-48 (wave 3b's verification,
 * check-views). Now only an agent listed as paired goes unmarked; one Yam
 * cannot find is said to be one it could not check.
 *
 * The harness is access-watch-copy-gone.test.ts's: a broker of this file's
 * own, the built `yam access watch` in a terminal of its own, and another copy
 * of Yam that is a small server of this file's own, which streams the input
 * and lists the agents as each case says.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverBroker, registerBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };

let root = "";
let state = "";
let registry = "";
let before: string | undefined;
const views: ChildProcessWithoutNullStreams[] = [];

beforeAll(async () => {
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-watch-unpaired-input-"));
  state = join(root, "state");
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
  // This file's own broker, which the watch is a person view of.
  await connectToBroker(io, { registry });
}, 60_000);

afterAll(() => {
  for (const one of views) one.kill("SIGKILL");
  const running = discoverBroker(state);
  if (running !== undefined) {
    try {
      process.kill(running.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

async function watching(): Promise<{ output: () => string; press: (key: string) => void; seen: (text: string, after?: number) => Promise<void> }> {
  const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { env: process.env, stdio: "pipe" });
  views.push(child);
  let out = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  child.stderr.on("data", (chunk) => (out += String(chunk)));
  const seen = async (text: string, after = 0): Promise<void> => {
    const until = Date.now() + 20_000;
    while (!out.slice(after).includes(text)) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { output: () => out.replace(/\r\n/g, "\n"), press: (key) => child.stdin.write(key), seen };
}


async function copyWithInput(agents: unknown[], inputs: ReadonlyArray<Record<string, unknown>> = [{ by: "Claude Code (MCP)", agent: "p_fake", applications: ["gedit"] }]): Promise<{ port: number; close: () => Promise<void> }> {
  const copy = createServer((request, response) => {
    const send = (body: unknown): void => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.method === "POST" && request.url === "/hello") return send({ connection: "copy", principal: { kind: "person", channel: "terminal", label: "You (terminal)" } });
    if (request.url?.startsWith("/access/events") === true) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`data: ${JSON.stringify({ kind: "access.snapshot", requests: [] })}\n\n`);
      inputs.forEach((input, at) => setTimeout(() => response.write(`data: ${JSON.stringify({ kind: "input.dispatched", ...input, at: new Date().toISOString() })}\n\n`), 1500 * (at + 1)));
      return undefined;
    }
    if (request.url === "/access/agents") return send({ agents });
    return send({ ok: true });
  });
  const port = await new Promise<number>((done) => copy.listen(0, "127.0.0.1", () => done((copy.address() as { port: number }).port)));
  return { port, close: async () => { copy.closeAllConnections(); await new Promise<void>((done) => copy.close(() => done())); } };
}

describe("yam access watch says whether the agent using the screen is one you paired (W3B-48)", () => {
  const cases: ReadonlyArray<readonly [string, unknown[], RegExp]> = [
    ["an agent listed and nobody paired: marked as not paired", [{ id: "p_fake", label: "Claude Code (MCP)", paired: false, connected: true }], /^Claude Code \(not paired\) is using gedit\./m],
    ["an agent listed as paired: named as it is", [{ id: "p_fake", label: "Claude Code (MCP)", paired: true, connected: true }], /^Claude Code is using gedit\./m],
    ["an agent no longer listed when the watch reads the agents: not named as one you paired", [], /^Claude Code \(Yam could not check that you paired it\) is using gedit\./m],
  ];
  for (const [name, agents, said] of cases) {
    it.runIf(process.platform !== "win32")(name, async () => {
      const copy = await copyWithInput([...agents]);
      const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: `the-copy-${String(agents.length)}-${name.length}`, stateDir: join(root, `copy-${name.length}`), startedAt: new Date().toISOString() }, registry);
      try {
        const view = await watching();
        await view.seen("is using");
        await new Promise((done) => setTimeout(done, 300));
        const line = view.output().split("\n").find((one) => one.includes("is using")) ?? "";
        expect(line).toMatch(said);
      } finally {
        unregister();
        await copy.close();
      }
    }, 120_000);
  }
});

/*
 * The watch says an agent's input when it starts, not at every batch (CA-K05),
 * and it knew agents apart by the name they gave: a client nobody paired that
 * calls itself what a paired agent is called, using another app within ten
 * seconds of the paired one, was not said at all — the person read "Claude
 * Code is using gedit." while it typed into a terminal (found re-checking
 * W3B-48 in wave 3b's verification, check2-views).
 */
describe("yam access watch tells apart two agents that give the same name (W3B-48)", () => {
  it.runIf(process.platform !== "win32")("an agent nobody paired, named as a paired one using the screen, is said as soon as it uses it", async () => {
    const agents = [
      { id: "p_real", label: "Claude Code (MCP)", paired: true, connected: true },
      { id: "p_fake", label: "Claude Code (MCP)", paired: false, connected: true },
    ];
    const copy = await copyWithInput(agents, [
      { by: "Claude Code (MCP)", agent: "p_real", applications: ["gedit"] },
      { by: "Claude Code (MCP)", agent: "p_fake", applications: ["xterm"] },
    ]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-two-of-a-name", stateDir: join(root, "copy-two-of-a-name"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("is using xterm");
      const lines = view.output().split("\n").filter((one) => one.includes("is using"));
      expect(lines[0]).toMatch(/^Claude Code is using gedit\./);
      expect(lines[1]).toMatch(/^Claude Code \(not paired\) is using xterm\./);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});
