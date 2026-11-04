/**
 * `yam access watch` says each thing once (W5-85).
 *
 * On GNOME's Xorg desktop (p3, shots/hand-1-held-key.png and
 * hand-3-stop-chord.png) the watch printed "Nothing is waiting for you." six
 * times in a row, and the same request block again after every event — a
 * pause, a resume, an agent using the screen — 70 times in one run. A request
 * is now printed once, and again only when it changed, saying what changed;
 * "Nothing is waiting for you." once, when the last request goes.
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
import { discoverBroker, registerBroker, writeStop } from "@svatah/yam-surface-control";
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
  root = mkdtempSync(join(tmpdir(), "yam-watch-once-"));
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
      events.forEach(({ first, ...event }, at) =>
        setTimeout(() => {
          if (typeof first === "function") (first as () => void)();
          response.write(`data: ${JSON.stringify({ ...event, at: new Date().toISOString() })}\n\n`);
        }, 600 * (at + 1)),
      );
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

describe("yam access watch says each thing once (W5-85)", () => {
  it.runIf(process.platform !== "win32")("prints a request once, again only when it changed and with what changed, and Nothing is waiting once when it goes", async () => {
    const copyState = join(root, "copy-once");
    const request = { id: "ar_w585", principal: "p_typist", asks: [{ permission: "input.keyboard", scope: ["gedit"] }], preview: ["press shift in gedit"], risk: "low", status: "pending", expiresAt: new Date(Date.now() + 600_000).toISOString() };
    const now = Date.now();
    const paused = { kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 3_000).toISOString() };
    const quiet = { kind: "display.person", session: "s_1", detectable: true };
    const copy = await copyTelling([
      { kind: "access.requested", request },
      paused,
      quiet,
      { kind: "input.dispatched", by: "typist", applications: ["gedit"] },
      paused,
      quiet,
      // Every agent stopped: the request waits on, and what an answer does now is said under it.
      { kind: "access.stopped", stop: { global: true, agents: [], by: "yam stop" }, revoked: [], first: () => writeStop(copyState, { by: "yam stop" }) },
      paused,
      quiet,
      { kind: "access.decided", request: { ...request, status: "cancelled" }, by: "the stop" },
      paused,
      quiet,
    ]);
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-copy-once", stateDir: copyState, startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("Nothing is waiting for you.");
      await new Promise((done) => setTimeout(done, 2_000));
      const said = view.output();
      // Printed once as it came, and once more under the stop's sentence, which changed what an answer does.
      expect(count(said, "wants to:"), said).toBe(2);
      // The stop said once (W5-205): not again as "Changed since it was shown: agents were stopped." under its sentence.
      const stop = "Every agent was stopped by the command yam stop.";
      expect(count(said, stop), said).toBe(1);
      expect(count(said, "Changed since it was shown"), said).toBe(0);
      expect(said.indexOf(stop)).toBeLessThan(said.lastIndexOf("wants to:"));
      expect(count(said, "Nothing is waiting for you."), said).toBe(1);
      expect(said.indexOf("Nothing is waiting for you.")).toBeGreaterThan(said.lastIndexOf("wants to:"));
      // During a stop a pause is not said: "Agents may use the screen again" beside "Every agent is stopped" said two things.
      const stoppedAt = said.indexOf(stop);
      expect(count(said.slice(stoppedAt), "Paused while you use the keyboard or mouse"), said).toBe(0);
      expect(count(said.slice(stoppedAt), "Agents may use the screen again"), said).toBe(0);
      expect(count(said, "Agents may use the screen again"), said).toBe(2);
    } finally {
      unregister();
      await copy.close();
    }
  }, 120_000);
});
