/**
 * `yam access watch` tells the person one agent was stopped, by its name, and
 * when it may act again (design §8; W5-201).
 *
 * The watch said a stop of every agent (W5-83) and nothing of a stop of one:
 * a person who stopped Claude Code in the cockpit read nothing in the watch
 * beside it, and a request from it waited on as before.
 *
 * On GNOME's Xorg desktop (p3, shots/hand-3-stop-chord.png) the stop chord
 * stopped every agent and the watch said only "Nothing is waiting for you.",
 * twice, while the cockpit beside it said "Agents stopped · R resumes". The
 * watch now says it once, in the words the cockpit's Access uses: that every
 * agent is stopped, what stopped them, and how to resume — however many
 * copies of Yam tell it — and once when they may act again.
 *
 * A copy of the test's own streams the broker's events; nothing reaches a
 * screen, and this file's broker has its own state and registries.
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
let stopBefore: string | undefined;
const views: ChildProcessWithoutNullStreams[] = [];

beforeAll(async () => {
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-watch-agent-stop-"));
  state = join(root, "state");
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  endWithThisProcess({ stateDir: state });
  stopBefore = process.env["YAM_STOP_REGISTRY"];
  process.env["YAM_STOP_REGISTRY"] = join(root, "stop-registry");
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
  if (stopBefore === undefined) delete process.env["YAM_STOP_REGISTRY"];
  else process.env["YAM_STOP_REGISTRY"] = stopBefore;
  rmSync(root, { recursive: true, force: true });
});

async function watching(): Promise<{ output: () => string; seen: (text: string) => Promise<void> }> {
  const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { env: { ...process.env, COLUMNS: "100" }, stdio: "pipe" });
  views.push(child);
  let out = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  child.stderr.on("data", (chunk) => (out += String(chunk)));
  // Read as a person reads it: a sentence broken across lines is one sentence.
  const flat = (): string => out.replace(/\r\n/g, "\n").replace(/\s+/g, " ");
  const seen = async (text: string): Promise<void> => {
    const until = Date.now() + 20_000;
    while (!flat().includes(text)) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { output: flat, seen };
}

/** A copy of Yam that streams `events`, one every 600 ms after its snapshot. */
async function copyTelling(events: ReadonlyArray<Record<string, unknown>>): Promise<{ port: number; close: () => Promise<void> }> {
  const copy = createServer((request, response) => {
    const send = (body: unknown): void => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.method === "POST" && request.url === "/hello") return send({ connection: "copy", principal: { kind: "person", channel: "terminal", label: "You (terminal)" } });
    if (request.url?.startsWith("/access/events") === true) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`data: ${JSON.stringify({ kind: "access.snapshot", requests: [], presence: [] })}\n\n`);
      events.forEach((event, at) => setTimeout(() => response.write(`data: ${JSON.stringify({ ...event, at: new Date().toISOString() })}\n\n`), 600 * (at + 1)));
      return undefined;
    }
    if (request.url === "/access/agents") return send({ agents: [{ id: "p_cursor", label: "cursor (MCP)", paired: true, configuration: "cfg_cursor" }] });
    return send({ ok: true });
  });
  const port = await new Promise<number>((done) => copy.listen(0, "127.0.0.1", () => done((copy.address() as { port: number }).port)));
  return {
    port,
    close: async () => {
      copy.closeAllConnections();
      await new Promise<void>((done) => copy.close(() => done()));
    },
  };
}

const count = (text: string, of: string): number => text.split(of).length - 1;

describe("yam access watch says a stop of one agent, once (W5-201)", () => {
  it.runIf(process.platform !== "win32")("says the agent's name, who stopped it and how to let it act again, once; and once when it may act again", async () => {
    const one = { global: false, agents: ["p_cursor", "cfg_cursor"], by: "You (the cockpit)", at: new Date().toISOString() };
    const copy = await copyTelling([
      { kind: "access.stopped", stop: one, revoked: [] },
      // Told again, as a stop through Yam reaches every copy.
      { kind: "access.stopped", stop: one, revoked: [] },
      { kind: "access.resumed", stop: { global: false, agents: [] }, by: "You (terminal)" },
      { kind: "access.resumed", stop: { global: false, agents: [] }, by: "You (terminal)" },
    ]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-one", stateDir: join(root, "copy-one"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("may act again");
      await new Promise((done) => setTimeout(done, 1_500));
      const said = view.output();
      const stopped = "You stopped cursor in the cockpit. What it was doing was cancelled, its permissions for a while were taken back, and lasting ones are paused. To let it act again, press R.";
      const resumed = "cursor may act again: you lifted its stop from a terminal.";
      expect(count(said, stopped), said).toBe(1);
      expect(count(said, resumed), said).toBe(1);
      expect(said.indexOf(stopped)).toBeLessThan(said.indexOf(resumed));
      // Not every agent: that is another stop's sentence.
      expect(said).not.toContain("every agent");
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});
