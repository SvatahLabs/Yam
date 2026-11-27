/**
 * A broker of its own (PA-21, requirements scenario 13; CA-F11).
 *
 * An agent's configuration sets `YAM_BROKER_STATE_DIR` to a temporary
 * directory, so the broker its MCP server starts keeps its state where the
 * person's own commands never look. It registers all the same: `yam access
 * status` lists it, with a warning; its agent's requests reach the person's
 * `yam access watch`; and `yam stop` stops it.
 *
 * The brokers here are listed in a registry of this file's own as well as the
 * account's (`--registry`, which nothing that ships sets), and every view and
 * stop here reads only that one: a stop that reached every broker on the
 * machine would stop the other suites running beside this one. The flag never
 * keeps a broker out of the account's registry (W1B-01). That the account's
 * registry is found from the account and not the environment is
 * `packages/surface-control/test/registry.test.ts`.
 *
 * And the first client's `PATH` and `PYTHONPATH` choose nothing the broker
 * runs: a client whose `PATH` puts a fake `expect` and `python3` first starts a
 * broker that opens a terminal with the real ones.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { connectToBroker } from "@svatah/yam";
import { discoverBroker, isProcessAlive, registeredBrokers, registryDir, stopPath } from "@svatah/yam-surface-control";
import { buildMcpServer } from "../src/server.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const RUN_IN_PTY = join(ROOT, "packages", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";

let root: string;
let registry: string;
let person: string;
let agentState: string;
let before: string | undefined;
const killLater: number[] = [];

beforeAll(() => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-registry-journey-"));
  registry = join(root, "registry");
  person = join(root, "person");
  agentState = join(root, "agent-configuration");
  // Each broker state here ended with this file's process, or with the run, however either ends: killed part-way, the file left them running, re-parented to 1 (W4-80).
  for (const dir of [person, agentState, join(root, "elsewhere-state"), join(root, "path")]) endWithThisProcess({ stateDir: dir });
});

afterAll(() => {
  if (!posix) return;
  for (const dir of [person, agentState, join(root, "path")]) {
    const broker = discoverBroker(dir);
    if (broker !== undefined) killLater.push(broker.pid);
  }
  for (const pid of killLater) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

/** The person's command line, in a terminal of its own unless `terminal` is false. */
function asPerson(args: readonly string[], terminal = true): Promise<{ out: string; code: number | null }> {
  const env = { ...process.env, YAM_BROKER_STATE_DIR: person };
  return new Promise((done) => {
    const child = terminal
      ? spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, ...args, "--registry", registry], { stdio: ["ignore", "pipe", "pipe"], env })
      : spawn(process.execPath, [CLI, ...args, "--registry", registry], { stdio: ["ignore", "pipe", "pipe"], env });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (out += String(chunk)));
    child.on("exit", (code) => done({ out, code }));
  });
}

describe.skipIf(!posix)("a broker of its own (PA-21, scenario 13)", () => {
  it("is listed with a warning, its agent's requests reach the person, and yam stop stops it", async () => {
    // The person's own broker, where their commands look.
    process.env["YAM_BROKER_STATE_DIR"] = person;
    await connectToBroker(io, { registry });

    // An agent whose configuration moved the broker's state.
    process.env["YAM_BROKER_STATE_DIR"] = agentState;
    const built = await buildMcpServer({ sessionId: "registry-agent", transport: "http", io, brokerRegistry: registry });
    const client = new Client({ name: "elsewhere", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    const tool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text?: string }> };
      return JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Record<string, unknown>;
    };
    let view: ChildProcessWithoutNullStreams | undefined;
    try {
      await tool("surface_sessions", {});
      expect(discoverBroker(agentState)).toBeDefined();
      process.env["YAM_BROKER_STATE_DIR"] = person;

      // Listed, with a warning, by the person's own command line.
      const status = await asPerson(["access", "status"]);
      expect(status.code, status.out).toBe(0);
      expect(status.out).toContain(agentState);
      expect(status.out).toContain("warning: its state is not in the usual place");

      // Its agent's requests reach the person's view.
      view = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], {
        stdio: "pipe",
        env: { ...process.env, YAM_BROKER_STATE_DIR: person },
      });
      let out = "";
      view.stdout.on("data", (chunk) => (out += String(chunk)));
      const seen = async (text: string): Promise<void> => {
        const until = Date.now() + 15_000;
        while (!out.includes(text)) {
          if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
          await new Promise((done) => setTimeout(done, 50));
        }
      };
      await seen("Watching for requests on 2 brokers");
      expect(out).toContain(agentState);
      const waiting = tool("surface_connect", { app: "bash", adapter: "process" });
      await seen("start bash");
      view.stdin.write("t");
      // An answer that allows waits for Return, at least 500 ms after its key (YB-57).
      await new Promise((done) => setTimeout(done, 700));
      view.stdin.write("\r");
      const through = await waiting;
      expect(through["status"], JSON.stringify(through)).toBe("succeeded");
      await tool("surface_close", { session: (through["result"] as { sessionId: string }).sessionId });

      /*
       * And `yam stop`, run by the person, stops it — wherever its state is,
       * and even while it is too busy to answer: the agent's broker is held
       * (SIGSTOP), so only the file `yam stop` writes into its state can stop it.
       */
      const held = discoverBroker(agentState)!;
      process.kill(held.pid, "SIGSTOP");
      let stopped: { out: string; code: number | null };
      try {
        stopped = await asPerson(["stop"], false);
        expect(existsSync(stopPath(agentState)), "yam stop did not reach the broker's own state").toBe(true);
      } finally {
        process.kill(held.pid, "SIGCONT");
      }
      expect(stopped.code, stopped.out).toBe(0);
      expect(((await tool("surface_connect", { app: "bash", adapter: "process" }))["error"] as { code: string }).code).toBe("ACCESS_STOPPED");
      const resumed = await asPerson(["access", "resume"]);
      expect(resumed.code, resumed.out).toBe(0);
      expect(existsSync(stopPath(agentState))).toBe(false);
    } finally {
      view?.stdin.write("q");
      view?.stdin.end();
      await client.close().catch(() => undefined);
      await built.close();
    }
  }, 120_000);

  /*
   * W1B-01. An agent's configuration names a command, and a command that is a
   * shell can start `yam surface broker --registry <elsewhere>`, with a state
   * of its own, before `yam mcp` — which then finds that broker by its state.
   * `--registry` exists so a suite's views and stops keep to its own brokers;
   * it listed such a broker *only* there, so the person's `yam access status`
   * never showed it and their `yam stop` never wrote into its state. Every
   * broker the command line starts is in the account's registry now, and the
   * one it names lists it as well. Not shown by running `yam stop`: against the
   * account's registry that would stop every broker on the machine, the
   * person's own among them; `everyBroker()` reads this same registry.
   */
  it("is in the account's registry even when its command line names another (W1B-01)", async () => {
    const elsewhere = join(root, "elsewhere-registry");
    const state = join(root, "elsewhere-state");
    const started = spawn(process.execPath, [CLI, "surface", "broker", "--registry", elsewhere], {
      stdio: "ignore",
      env: { ...process.env, YAM_BROKER_STATE_DIR: state },
    });
    killLater.push(started.pid!);
    const until = Date.now() + 30_000;
    while (discoverBroker(state) === undefined) {
      if (Date.now() > until) throw new Error("the broker never published its descriptor");
      await new Promise((done) => setTimeout(done, 50));
    }
    const broker = discoverBroker(state)!;
    /*
     * The registry the person's own views and stops read, for this broker:
     * the account's — or, in this suite, the test's own inside the broker's
     * state (W3A-05), which this file's configuration names so that no test
     * broker joins the owner's real one. Either way not the one its command
     * line named.
     */
    const account = registryDir(process.platform, { ...process.env, YAM_BROKER_STATE_DIR: state });
    const listed = (dir: string = account): Array<{ pid: number; stateDir: string; canonical: boolean }> =>
      registeredBrokers(dir).map((one) => ({ pid: one.pid, stateDir: one.stateDir, canonical: one.canonical }));
    expect(listed(), "the person's yam access status and yam stop would not find it").toContainEqual({ pid: broker.pid, stateDir: state, canonical: false });
    expect(listed(elsewhere)).toContainEqual({ pid: broker.pid, stateDir: state, canonical: false });

    // And it leaves both when it goes.
    process.kill(broker.pid, "SIGTERM");
    const gone = Date.now() + 15_000;
    while (isProcessAlive(broker.pid)) {
      if (Date.now() > gone) throw new Error("the broker did not exit");
      await new Promise((done) => setTimeout(done, 50));
    }
    expect(listed().map((one) => one.pid)).not.toContain(broker.pid);
    expect(listed(elsewhere).map((one) => one.pid)).not.toContain(broker.pid);
  }, 60_000);

  /*
   * A `PATH` that puts a fake `expect` and `python3` first, and a `PYTHONPATH`
   * beside it, on the client that starts the broker. Each fake leaves a mark
   * and fails. Shown failing by starting the broker with the client's own
   * environment again: the broker's terminal probe runs the fake.
   */
  it("runs nothing the first client's PATH or PYTHONPATH chose", async () => {
    const state = join(root, "path");
    const fake = join(root, "fake-bin");
    mkdirSync(fake, { recursive: true });
    const mark = join(root, "fake-ran");
    for (const name of ["expect", "python3"]) {
      writeFileSync(join(fake, name), `#!/bin/sh\necho "${name} $*" >> ${JSON.stringify(mark)}\nexit 1\n`);
      chmodSync(join(fake, name), 0o755);
    }
    const env = { ...process.env, YAM_BROKER_STATE_DIR: state, PATH: `${fake}:${process.env["PATH"] ?? ""}`, PYTHONPATH: fake };
    const run = (args: readonly string[]): Promise<string> =>
      new Promise((done) => {
        const child = spawn(process.execPath, [CLI, ...args], { stdio: ["ignore", "pipe", "pipe"], env });
        let out = "";
        child.stdout.on("data", (chunk) => (out += String(chunk)));
        child.on("exit", () => done(out));
      });
    const opened = JSON.parse(await run(["surface", "connect", "--app", "bash", "--adapter", "process", "--json"])) as {
      status: string;
      result?: { sessionId: string };
    };
    expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
    await run(["surface", "close", "--session", opened.result!.sessionId, "--json"]);
    expect(existsSync(mark), "the broker ran a program the client's PATH chose").toBe(false);
  }, 60_000);
});
