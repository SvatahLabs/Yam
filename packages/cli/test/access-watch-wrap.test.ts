/**
 * `yam access watch` breaks its pause lines at the terminal's width, between
 * words (W5-202, W5-154).
 *
 * "Paused while you use the keyboard or mouse. Agents' clicks and keys wait
 * until 3 seconds after the keyboard and mouse are left alone." was one line
 * of 125 characters, which an 80-column terminal broke mid-word; the request
 * and the stop were already fitted.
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
  root = mkdtempSync(join(tmpdir(), "yam-watch-wrap-"));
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

async function watching(columns: number): Promise<{ output: () => string; raw: () => string; seen: (text: string) => Promise<void> }> {
  const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { env: { ...process.env, COLUMNS: String(columns) }, stdio: "pipe" });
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
  return { output: flat, raw: () => out.replace(/\r\n/g, "\n"), seen };
}

/** A copy of Yam that streams `events`, one every 600 ms after its snapshot. */
async function copyTelling(events: ReadonlyArray<Record<string, unknown>>, requests: ReadonlyArray<Record<string, unknown>> = []): Promise<{ port: number; close: () => Promise<void> }> {
  const copy = createServer((request, response) => {
    const send = (body: unknown): void => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.method === "POST" && request.url === "/hello") return send({ connection: "copy", principal: { kind: "person", channel: "terminal", label: "You (terminal)" } });
    if (request.url?.startsWith("/access/events") === true) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`data: ${JSON.stringify({ kind: "access.snapshot", requests, presence: [] })}\n\n`);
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

// The terminal's colour and cursor codes, which take no column.
// eslint-disable-next-line no-control-regex
const ESCAPES = /\u001b\[[0-9;?]*[A-Za-z]/g;

describe("yam access watch fits its pause lines to the terminal (W5-202)", () => {
  for (const columns of [80, 120]) {
    it.runIf(process.platform !== "win32")(`at ${String(columns)} columns`, async () => {
      const now = Date.now();
      const copy = await copyTelling([
        { kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 3_000).toISOString() },
        { kind: "display.person", session: "s_1", detectable: true },
        { kind: "display.person", session: "s_2", detectable: false, reason: "This screen cannot tell a person's keyboard and mouse from Yam's, because it is a virtual screen with no input devices of its own. Use a real screen." },
      ]);
      const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: `the-copy-wrap-${String(columns)}`, stateDir: join(root, `copy-wrap-${String(columns)}`), startedAt: new Date().toISOString() }, registry);
      try {
        const view = await watching(columns);
        await view.seen("Not detectable here");
        await new Promise((done) => setTimeout(done, 800));
        const lines = view.raw().split("\n").map((one) => one.replace(ESCAPES, ""));
        const said = view.output();
        for (const sentence of ["Paused while you use the keyboard or mouse.", "Agents may use the screen again", "Not detectable here"]) expect(said, said).toContain(sentence);
        // A word wider than the terminal (a long path) stays whole on a line of its own; nothing else runs past the edge.
        const long = lines.filter((one) => [...one].length > columns && one.trim().includes(" "));
        expect(long, view.raw()).toEqual([]);
      } finally {
        unregister();
        await copy.close();
      }
    }, 120_000);
  }
});

/*
 * The request as p2b+1's watch-pending-80.png drew it (W5-294): "(risk high,
 * id ar_1e62a0762a3fad2d4c48346c)", a raw id put to a person who answers
 * with a key, and "it would: · click in G1Oracle", a bullet with nothing
 * before it.
 */
describe("yam access watch says a request's id only in the command a person types (W5-294)", () => {
  it.runIf(process.platform !== "win32")("at 80 columns", async () => {
    const id = "ar_1e62a0762a3fad2d4c48346c";
    const request = {
      id,
      principal: "p_p2b",
      batch: "sha256:5f1c",
      asks: [
        { permission: "input.pointer", scope: ["G1Oracle"] },
        { permission: "input.keyboard", scope: ["G1Oracle"] },
      ],
      preview: ["click in G1Oracle"],
      risk: "high",
      status: "pending",
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    };
    const copy = await copyTelling([], [request]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-request-80", stateDir: join(root, "copy-request-80"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching(80);
      await view.seen("yam access approve");
      await new Promise((done) => setTimeout(done, 300));
      const lines = view.raw().split("\n").map((one) => one.replace(ESCAPES, ""));
      const said = view.output();
      expect(said, view.raw()).toContain("(risk high)");
      expect(said, view.raw()).not.toMatch(/, id ar_/);
      expect(said.split(id), view.raw()).toHaveLength(2);
      expect(said, view.raw()).toContain(`To allow it from another terminal: yam access approve ${id}`);
      expect(said, view.raw()).toContain("it would: click in G1Oracle");
      expect(lines.filter((one) => one.includes("·")), view.raw()).toEqual([]);
      expect(lines.filter((one) => [...one].length > 80), view.raw()).toEqual([]);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});
