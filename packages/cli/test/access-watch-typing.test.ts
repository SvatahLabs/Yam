/**
 * `yam access watch` while an agent may type into a terminal (design §10.2,
 * §16.3; W3B-56).
 *
 * The wave 3b verification (checker "reach", R-0) had an agent granted xterm
 * type `t` into the watch's terminal and approve its own request. Each broker
 * now refuses a live view's raising call while one of its own agents may type
 * into a terminal (ownership.test.ts), but an agent of one copy of Yam is not
 * known to another copy's broker: the watch answers the requests of every
 * copy, so it asks each who may type, and while anyone may, its keys that
 * allow, and `R`, do nothing here, and it says why. No still answers.
 *
 * The harness is access-watch-copy-gone.test.ts's: a broker of this file's
 * own (its own state and registry), the built `yam access watch` in a
 * terminal of its own (run-in-pty.py), as a person, and another copy that is
 * a small server of this file's own, registered in that registry only, which
 * says an agent there may type into a terminal.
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
  root = mkdtempSync(join(tmpdir(), "yam-watch-typing-"));
  state = join(root, "state");
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
  endWithThisProcess({ stateDir: state });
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
    while (!out.slice(after).replace(/\r\n/g, "\n").includes(text)) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { output: () => out.replace(/\r\n/g, "\n"), press: (key) => child.stdin.write(key), seen };
}

/** Another copy of Yam, where an agent may type into a terminal: what it is asked to do, it records. */
async function anotherCopy(): Promise<{ port: number; posted: string[]; close: () => Promise<void> }> {
  const posted: string[] = [];
  const copy = createServer((request, response) => {
    const send = (body: unknown): void => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.method === "POST" && request.url === "/hello") return send({ connection: "copy", principal: { kind: "person", channel: "terminal", label: "You (terminal)" } });
    if (request.url?.startsWith("/access/events") === true) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        `data: ${JSON.stringify({ kind: "access.snapshot", requests: [{ id: "ar_on_the_copy", principal: "p_copy", asks: [{ permission: "program.start", scope: ["git"] }], preview: ["start git"], risk: "high", status: "pending", expiresAt: "2099-01-01T00:00:00.000Z" }] })}\n\n`,
      );
      return undefined;
    }
    if (request.url === "/access/agents") return send({ agents: [] });
    if (request.method === "GET" && request.url === "/access") return send({ requests: [], terminalTypists: ["Claude Code (MCP) · ~/proj"] });
    posted.push(`${request.method ?? ""} ${request.url ?? ""}`);
    return send({ ok: true });
  });
  const port = await new Promise<number>((done) => copy.listen(0, "127.0.0.1", () => done((copy.address() as { port: number }).port)));
  return {
    port,
    posted,
    close: async () => {
      copy.closeAllConnections();
      await new Promise<void>((done) => copy.close(() => done()));
    },
  };
}

describe("yam access watch while an agent may type into a terminal (W3B-56)", () => {
  it.runIf(process.platform !== "win32")("allows nothing with a key while an agent of any copy may type into a terminal, says why, and still takes no", async () => {
    const copy = await anotherCopy();
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-typing-copy", stateDir: join(root, "a-typing-copy"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("ar_on_the_copy");
      await view.seen("Claude Code may type into a terminal, so this view's answers that allow are off");
      expect(view.output()).not.toContain("[t] allow until it disconnects");
      await new Promise((done) => setTimeout(done, 1_000));
      // t and o allow nothing, and say why.
      for (const key of ["t", "o", "A", "R"]) {
        const pressed = view.output().length;
        view.press(key);
        await view.seen("Nothing was changed.", pressed);
        expect(view.output().slice(pressed)).toContain("yam access approve in a terminal no agent may type into");
      }
      expect(copy.posted, "an answer that allows reached the copy").toEqual([]);
      // No still answers there.
      view.press("n");
      const until = Date.now() + 10_000;
      while (copy.posted.length === 0 && Date.now() < until) await new Promise((done) => setTimeout(done, 50));
      expect(copy.posted).toEqual(["POST /access/requests/ar_on_the_copy/deny"]);
    } finally {
      unregister();
      await copy.close().catch(() => undefined);
    }
  }, 120_000);
});
