/**
 * `yam access watch` tells the person the agents were stopped, and when they
 * may act again (design §8, CC-16; W5-83).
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
  root = mkdtempSync(join(tmpdir(), "yam-watch-stop-said-"));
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
    if (request.url === "/access/agents") return send({ agents: [] });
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

describe("yam access watch says a stop, once (W5-83)", () => {
  it.runIf(process.platform !== "win32")("says every agent is stopped, by what and how to resume, once however many copies tell it; and once when agents may act again", async () => {
    const chord = { global: true, agents: [], by: "The stop keys (Ctrl+Alt+Shift+Escape)", at: new Date().toISOString() };
    const copy = await copyTelling([
      { kind: "access.stopped", stop: chord, revoked: [] },
      // Every copy on the account is stopped by the one chord, and each tells its views.
      { kind: "access.stopped", stop: chord, revoked: [] },
      { kind: "display.person", session: "s_1", detectable: true },
      { kind: "access.resumed", stop: { global: false, agents: [] }, by: "You (terminal)" },
      { kind: "access.resumed", stop: { global: false, agents: [] }, by: "You (terminal)" },
      { kind: "display.person", session: "s_1", detectable: true },
    ]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-stop", stateDir: join(root, "copy-stop"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("Agents may act again");
      await new Promise((done) => setTimeout(done, 1_500));
      const said = view.output();
      // Who did it, and how, in this system's names for the keys; what it did; what to do (W5-205).
      const keys = process.platform === "darwin" ? "Control-Option-Shift-Escape" : "Ctrl+Alt+Shift+Esc";
      /*
       * In the words the app and the cockpit use, with the key that does it on a key line (W5-705):
       * "To let them act again, press R." stood alone, and the watch's key line was gone.
       */
      const stopped = `You stopped every agent with the stop keys (${keys}). What they were doing was cancelled, permissions for a while were taken back, and lasting ones are paused until you let agents act again.`;
      expect(said, "the stop's key line").toMatch(/\[R\] let agents act again\s+\[q\] leave/u);
      expect(said).not.toContain("To let them act again, press R.");
      const resumed = "Agents may act again: you lifted the stop from a terminal.";
      expect(count(said, stopped), said).toBe(1);
      expect(count(said, resumed), said).toBe(1);
      expect(said.indexOf(stopped)).toBeLessThan(said.indexOf(resumed));
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});
