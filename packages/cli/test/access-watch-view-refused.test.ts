/**
 * `yam access watch` tells the person an agent tried the window where they
 * answer Yam's requests, and was refused (W5-203): once a stretch of tries.
 *
 * The window the watch or a cockpit runs in is refused to every agent before
 * the person is asked (W5-86, W5-204), and the person was told nothing: a
 * refused call is not an access record, so neither Recent nor the watch said
 * it. The broker now records each try and tells the views, with the stretch it
 * belongs to — tries of one agent less than a minute apart — and the watch
 * says a stretch once, by the agent's name, in the words Recent uses: an agent
 * retrying in a loop is one line, not a line a try.
 *
 * And how many tries it was, once the stretch closes (W5-271): Recent says
 * "tried 3 times", and the watch said the first try only. A stretch closes a
 * minute after its last try, as the broker counts them (here a second and a
 * half, through YAM_WATCH_STRETCH_MS), or when the same agent's next stretch
 * begins; a stretch of one try is said once already.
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
  root = mkdtempSync(join(tmpdir(), "yam-watch-view-refused-"));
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
  const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { env: { ...process.env, COLUMNS: "100", YAM_WATCH_STRETCH_MS: "1500" }, stdio: "pipe" });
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

describe("yam access watch says an agent tried the window where you answer Yam, once a stretch (W5-203), and its count when the stretch closes (W5-271)", () => {
  it.runIf(process.platform !== "win32")("says who tried and that it was refused, once for a stretch of tries, again for a later stretch, by the name an agent gave when no copy lists it, and how many tries a stretch was once it closes", async () => {
    const first = new Date(Date.now() - 30_000).toISOString();
    const later = new Date(Date.now() - 10_000).toISOString();
    const aiders = new Date().toISOString();
    const tried = (agent: string, since: string, count: number, label = "cursor (MCP)") => ({ kind: "access.view-refused", agent, operation: "input", application: "GNOME Terminal", since, count, label });
    const copy = await copyTelling([
      tried("p_cursor", first, 1),
      tried("p_cursor", first, 2),
      // cursor's next stretch begins: the first one is over, and its count is said before the next.
      tried("p_cursor", later, 1),
      tried("p_aider", aiders, 1, "aider (MCP)"),
      tried("p_aider", aiders, 2, "aider (MCP)"),
      // aider's stretch closes with no try after it: its count is said when its time is up.
      tried("p_aider", aiders, 3, "aider (MCP)"),
    ]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-one", stateDir: join(root, "copy-one"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      const cursor = "cursor tried to use the program where you answer Yam's requests, and was refused.";
      const cursorTwice = "cursor tried 2 times to use the program where you answer Yam's requests, and was refused each time.";
      const aider = "aider tried to use the program where you answer Yam's requests, and was refused.";
      const aiderThrice = "aider tried 3 times to use the program where you answer Yam's requests, and was refused each time.";
      await view.seen(aiderThrice);
      await new Promise((done) => setTimeout(done, 2_500));
      const said = view.output();
      // Once for each of cursor's stretches, and once for aider's.
      expect(count(said, cursor), said).toBe(2);
      expect(count(said, aider), said).toBe(1);
      // Each count once, after the stretch's first line; cursor's before its next stretch.
      expect(count(said, cursorTwice), said).toBe(1);
      expect(count(said, aiderThrice), said).toBe(1);
      expect(said.indexOf(cursor)).toBeLessThan(said.indexOf(cursorTwice));
      expect(said.indexOf(cursorTwice)).toBeLessThan(said.lastIndexOf(cursor));
      expect(said.indexOf(aider)).toBeLessThan(said.indexOf(aiderThrice));
      // A stretch of one try was said already: no "1 times".
      expect(said).not.toMatch(/1 times/);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});
