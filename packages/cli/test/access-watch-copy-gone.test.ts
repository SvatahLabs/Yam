/**
 * `yam access watch` and a copy of Yam that goes away while it watches it
 * (W2U-72; W3A-55).
 *
 * W2U-72 says so of a copy whose stream does not open when the watch starts.
 * A copy whose stream opened — counted, "Watching for requests on 2
 * brokers", what waits there shown — and then went away was said nowhere,
 * and its request stayed on screen; t then printed "That did not go through:
 * fetch failed". Now the watch says it can no longer reach the copy and drops
 * what waited there, and an answer that cannot reach a copy says so in words.
 *
 * The harness is access-watch-always.test.ts's: a broker of this file's own
 * (its own state and registry), the built `yam access watch` in a terminal
 * of its own (run-in-pty.py), as a person, and another copy that is a small
 * server of this file's own, registered in that registry only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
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
  root = mkdtempSync(join(tmpdir(), "yam-watch-copy-gone-"));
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

/** Another copy of Yam: a server that says hello as a person view's broker would, streams what waits on it, and answers as `answer` says. */
async function anotherCopy(answer: "ok" | "drop"): Promise<{ port: number; stream: () => ServerResponse | undefined; close: () => Promise<void> }> {
  let stream: ServerResponse | undefined;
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
      stream = response;
      return undefined;
    }
    if (request.url === "/access/agents") return send({ agents: [] });
    // An answer that cannot reach it: the connection goes as it is made.
    if (request.method === "POST" && answer === "drop") return request.socket.destroy();
    return send({ ok: true });
  });
  const port = await new Promise<number>((done) => copy.listen(0, "127.0.0.1", () => done((copy.address() as { port: number }).port)));
  return {
    port,
    stream: () => stream,
    close: async () => {
      copy.closeAllConnections();
      await new Promise<void>((done) => copy.close(() => done()));
    },
  };
}

describe("yam access watch and a copy of Yam that goes away (W3A-55)", () => {
  it.runIf(process.platform !== "win32")("says when a copy it watched goes away, and no longer offers what waited there", async () => {
    const copy = await anotherCopy("ok");
    const port = copy.port;
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${port}`, token: "the-copy", stateDir: join(root, "another-copy"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("Watching for requests on 2 brokers.");
      await view.seen("ar_on_the_copy");
      while (copy.stream() === undefined) await new Promise((done) => setTimeout(done, 50));
      // The copy goes away: its stream ends, and it no longer listens.
      const mark = view.output().length;
      copy.stream()?.end();
      await copy.close();
      await view.seen("can no longer reach", mark);
      /*
       * From the line that says so on (W4-148): until the watch knows the copy
       * went, it may draw what waited there once more — a redraw between the
       * stream's end and the watch's next read of the copy, which under load
       * (21.9) came after the mark. What it says once it knows is the claim.
       */
      const after = view.output().slice(view.output().indexOf("can no longer reach", mark));
      expect(after, "what waited on the copy that went is still offered").not.toContain("ar_on_the_copy");
      expect(after).toContain("Nothing is waiting for you.");
      // t has nothing of the copy's to answer, and no raw error is printed.
      const pressed = view.output().length;
      view.press("t");
      await new Promise((done) => setTimeout(done, 2_000));
      expect(view.output().slice(pressed)).not.toContain("fetch failed");
    } finally {
      unregister();
      await copy.close().catch(() => undefined);
    }
  }, 120_000);

  /*
   * W3A-85: a copy that hangs with its stream open — no end, no heartbeat —
   * was never noticed, and what waited on it stayed offered. Its silence is
   * now the sign: past three heartbeats (here, shortened to two seconds) the
   * watch says it stopped answering and offers nothing of it. Shown failing
   * without the silence check: the watch says nothing, and the request stays.
   */
  it.runIf(process.platform !== "win32")("says when a copy it watched hangs with its stream open, and no longer offers what waited there (W3A-85)", async () => {
    const copy = await anotherCopy("ok");
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-hung-copy", stateDir: join(root, "a-hung-copy"), startedAt: new Date().toISOString() }, registry);
    const was = process.env["YAM_WATCH_SILENT_MS"];
    process.env["YAM_WATCH_SILENT_MS"] = "2000";
    try {
      const view = await watching();
      await view.seen("ar_on_the_copy");
      // The copy says nothing more and never ends its stream: hung, as a blocked broker is.
      const mark = view.output().length;
      await view.seen("stopped answering", mark);
      const after = view.output().slice(mark);
      expect(after).toContain("can no longer reach");
      /*
       * Offered no more once the watch says the copy is gone. Before it, the
       * watch may draw the request again (a loaded run's Linux leg did, W3B-17);
       * what matters is what follows the notice.
       */
      const since = after.slice(after.indexOf("can no longer reach"));
      expect(since, "what waited on the hung copy is still offered").not.toContain("ar_on_the_copy");
    } finally {
      if (was === undefined) delete process.env["YAM_WATCH_SILENT_MS"];
      else process.env["YAM_WATCH_SILENT_MS"] = was;
      unregister();
      await copy.close().catch(() => undefined);
    }
  }, 120_000);

  /*
   * W3B-02: the watch followed only the copies running when it started. A
   * copy started after it — the app opened after the terminal's watch, a
   * broker an agent's terminal started — was never watched, and what waited
   * on it was never offered. It now reads the registry again while it runs.
   */
  it.runIf(process.platform !== "win32")("watches a copy of Yam that starts after it did, and offers what waits there (W3B-02)", async () => {
    const view = await watching();
    const copy = await anotherCopy("ok");
    const mark = view.output().length;
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-later-copy", stateDir: join(root, "a-later-copy"), startedAt: new Date().toISOString() }, registry);
    try {
      await view.seen("Now also watching", mark);
      await view.seen("ar_on_the_copy", mark);
      expect(view.output().slice(mark)).toContain("Now also watching another copy of Yam on this computer.");
    } finally {
      unregister();
      await copy.close().catch(() => undefined);
    }
  }, 120_000);

  it.runIf(process.platform !== "win32")("says in words when an answer cannot reach the copy a request waits on", async () => {
    const copy = await anotherCopy("drop");
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${copy.port}`, token: "the-dropping-copy", stateDir: join(root, "a-dropping-copy"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen("ar_on_the_copy");
      await new Promise((done) => setTimeout(done, 1_000));
      const pressed = view.output().length;
      const confirmFrom = view.output().length;
      view.press("t");
      // Confirmed with Return, a moment after the key (YB-57).
      await view.seen("Press Return to", confirmFrom);
      await new Promise((done) => setTimeout(done, 600));
      view.press("\r");
      await view.seen("did not answer", pressed);
      const said = view.output().slice(pressed);
      expect(said).not.toContain("fetch failed");
      expect(said).toContain("That copy of Yam did not answer, so your answer did not reach it: nothing was allowed or refused there.");
    } finally {
      unregister();
      await copy.close().catch(() => undefined);
    }
  }, 120_000);
});
